"""Optional SQLite C/FTS5 acceleration for literal substring searches in the private cache."""
import sqlite3

DIRTY = 'atlas_pending_v1'
KEYS = 'atlas_note_keys_v1'
FTS = 'atlas_trigrams_v1'
VOCAB = 'atlas_trigram_vocab_v1'

def _mark(ref):
    # An outer UPSERT can override INSERT OR IGNORE in a trigger.
    return f'INSERT INTO {DIRTY}(id) SELECT {ref}.id WHERE NOT EXISTS(SELECT 1 FROM {DIRTY} WHERE id={ref}.id);'

# Ordinary triggers also work when another process has an older SQLite build.
# They only record IDs. Bodies, search postings and deletions commit together.
_DDL = (
    f'CREATE TABLE {DIRTY}(id TEXT PRIMARY KEY) WITHOUT ROWID',
    f'CREATE TABLE {KEYS}(seq INTEGER PRIMARY KEY, note_id TEXT NOT NULL UNIQUE, scan_only INTEGER NOT NULL)',
    f'CREATE INDEX atlas_scan_only_v1 ON {KEYS}(note_id) WHERE scan_only=1',
    f"""CREATE VIRTUAL TABLE {FTS} USING fts5(title,location,body,content='',contentless_delete=1,
           detail=none,tokenize='trigram case_sensitive 1')""",
    f"CREATE VIRTUAL TABLE {VOCAB} USING fts5vocab({FTS}, 'row')",
    f'''CREATE TRIGGER atlas_note_added_v1 AFTER INSERT ON notes BEGIN
        {_mark('NEW')} END''',
    f'''CREATE TRIGGER atlas_note_removed_v1 AFTER DELETE ON notes BEGIN
        {_mark('OLD')} END''',
    f'''CREATE TRIGGER atlas_note_changed_v1 AFTER UPDATE OF id,title,location,body ON notes BEGIN
        {_mark('OLD')} {_mark('NEW')} END''',
    f'INSERT INTO {DIRTY}(id) SELECT id FROM notes',
)


def sync(conn):
    """Replace only changed postings. Caller owns the surrounding write transaction."""
    if not conn.execute(f'SELECT 1 FROM {DIRTY} LIMIT 1').fetchone():
        return
    conn.execute(f'''DELETE FROM {FTS} WHERE rowid IN (
        SELECT k.seq FROM {DIRTY} d JOIN {KEYS} k ON k.note_id=d.id WHERE k.scan_only=0)''')
    conn.execute(f'DELETE FROM {KEYS} WHERE note_id IN (SELECT id FROM {DIRTY})')
    conn.execute(f'''INSERT INTO {KEYS}(note_id,scan_only)
        SELECT n.id, (instr(n.title,char(0)) OR instr(n.location,char(0)) OR instr(n.body,char(0)))
        FROM {DIRTY} d JOIN notes n ON n.id=d.id''')
    conn.execute(f'''INSERT INTO {FTS}(rowid,title,location,body)
        SELECT k.seq,lower(n.title),lower(n.location),lower(n.body)
        FROM {DIRTY} d JOIN notes n ON n.id=d.id JOIN {KEYS} k ON k.note_id=d.id WHERE k.scan_only=0''')
    conn.execute(f'DELETE FROM {DIRTY}')


def prepare(conn):
    """Migrate the derived cache under a transaction; the source library is never opened here."""
    try:
        # Probe the exact tokenizer and contentless deletion support, not just a version string.
        conn.execute("""CREATE VIRTUAL TABLE temp.atlas_probe USING fts5(x,content='',contentless_delete=1,
                      detail=none,tokenize='trigram case_sensitive 1')""")
        conn.execute('DROP TABLE temp.atlas_probe')
        if (conn.execute("SELECT 1 FROM sqlite_schema WHERE name=?", (FTS,)).fetchone()
                and not conn.execute(f'SELECT 1 FROM {DIRTY} LIMIT 1').fetchone()):
            return True
        conn.execute('BEGIN IMMEDIATE')
        first = not conn.execute("SELECT 1 FROM sqlite_schema WHERE name=?", (FTS,)).fetchone()
        if first:
            for statement in _DDL:
                conn.execute(statement)
        sync(conn)
        if first: conn.execute(f"INSERT INTO {FTS}({FTS}) VALUES('integrity-check')")
        conn.commit()
        return True
    except sqlite3.DatabaseError:
        conn.rollback()
        return False


def candidate(conn, folded, library):
    """Return a necessary literal trigram, or None for an ordinary exact scan."""
    if len(folded) < 3 or '\x00' in folded:
        return None
    if conn.execute(f'SELECT 1 FROM {DIRTY} LIMIT 1').fetchone():
        return None
    # Each sampled gram must occur in a true match. Select the rarest; position and
    # field boundaries are still verified against the original title, path and body.
    last = len(folded)-3
    terms = dict.fromkeys(folded[i:i+3] for i in (0,last//2,last))
    best, frequency = None, None
    for term in terms:
        row = conn.execute(f'SELECT doc FROM {VOCAB} WHERE term=?',(term,)).fetchone()
        n = row[0] if row else 0
        if frequency is None or n < frequency:
            best, frequency = term,n
        if n == 0:
            break
    if frequency:
        if library:
            population = conn.execute('SELECT count(*) FROM notes WHERE library=?',(library,)).fetchone()[0]
        else:
            population = conn.execute(f'SELECT count(*) FROM {KEYS}').fetchone()[0]
        if frequency > max(32, population//4):
            return None
    # The FTS query grammar treats a doubled quote as a literal quote in a quoted phrase.
    return '"' + best.replace('"','""') + '"'


CANDIDATE_SOURCE = f'''(
    SELECT k.note_id FROM {FTS} JOIN {KEYS} k ON k.seq={FTS}.rowid WHERE {FTS} MATCH ?
    UNION ALL SELECT note_id FROM {KEYS} WHERE scan_only=1
) AS hit CROSS JOIN notes n ON n.id=hit.note_id'''
