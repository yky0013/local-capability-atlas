"""Cross-check the accelerated paths against the original SQL and metadata rules."""
import contextlib
import json
from pathlib import Path
import random
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import environment_catalog as catalog
import knowledge_search as search
from knowledge_store import KnowledgeIndex, SCHEMA
from native_scan import read_batch, relative_worker

ROOT = Path(__file__).resolve().parents[1]

def original(page,library,query,offset=0,limit=12):
    q=query.strip()
    clause=" FROM notes n JOIN libraries l ON l.id=n.library WHERE (?='' OR n.library=?)"
    values=[library,library]
    if q:
        clause+=' AND (instr(lower(n.title),lower(?)) OR instr(lower(n.location),lower(?)) OR instr(lower(n.body),lower(?)))'
        values.extend([q,q,q])
    fields='SELECT n.id,n.library,n.title,n.location,l.name source,l.updated,substr(n.body,max(1,instr(lower(n.body),lower(?))-35),210) snippet'
    with page.db() as conn:
        conn.execute('BEGIN')
        total=conn.execute('SELECT count(*)'+clause,values).fetchone()[0]
        rows=conn.execute(fields+clause+' ORDER BY n.title,n.id LIMIT ? OFFSET ?',[q,*values,min(max(1,limit),50),max(0,offset)])
        return {'total':total,'items':[page.note_row(r) for r in rows]}

class KnowledgePerformanceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.root=Path(self.tmp.name)
        self.index=KnowledgeIndex(self.root)
        self.index.file.parent.mkdir()
        with contextlib.closing(sqlite3.connect(self.index.file)) as c,c:
            c.executescript(SCHEMA)
            for lib in ('a','b'):c.execute('INSERT INTO libraries VALUES(?,?,?,?,?,?)',(lib,lib,'folder','demo','{}','2026-01-01'))
            rows=[('ascii','a','eXPeRiMENT','图像/Ωmega','before '+('x'*91)+' HmF-Rate7 流速'),
                  ('quoted','a','不同','quoted.txt','literal "a"b  + - COL:tag OR NOT NEAR * % _  *'),
                  ('unicode','b','实验数据 αΒΓ','备忘/日本語','大小写 ÄÖÜ äöü ẞ ß İ ı K K 😀😁😂 e\u0301 é'),
                  ('nul','b','file\x00AFTER','id\0GHI','pre\x00aFTeR NUL 尾部数据'),
                  ('boundary','a','abc','def','ghi apple xxx pie'),
                  ('empty','b','','','')]
            for i in range(135):
                rows.append((f'ordinary-{i}','a' if i%2==0 else 'b',f'记录{i:03}','folder/'+str(i),'repeat common 高命中率 same group '+str(i)))
            c.executemany('INSERT INTO notes VALUES(?,?,?,?,?)',rows)
        self.equal=lambda lib,q,offset=0,limit=12:self.assertEqual(
            self.index.search(lib,q,offset,limit),original(self.index,lib,q,offset,limit),(lib,repr(q),offset,limit))
    def test_literal_queries_and_page_order(self):
        queries={'',' ','experiment','xper','hmf-Rate7','流速','实验数据','跨字段','cde','applepie','xyz',
                 'near','OR NOT','"a"','"b ', '* %','  *','[x]','%','_','\x00','AFTER NUL','尾部数据','尾部','ΩMEGA','ÄÖÜ','äöü','ÁBC','😀😁😂','e\u0301','\t'}
        with self.index.db() as c:
            text='\n'.join(' '.join(row) for row in c.execute("select title,location,body from notes where id not like 'ordinary-%'"))
        rng=random.Random(19)
        for _ in range(180):
            i=rng.randrange(len(text));queries.add(text[i:i+rng.randrange(1,10)])
        for q in sorted(queries):
            self.equal('',q)
        for q in ('common','高命中率','AFTER','流速','','NOT','Ω','😀😁😂'):
            for lib in ('','a','b','absent'):
                for offset in (0,7,500):
                    self.equal(lib,q,offset,3)
    def test_migration_and_old_writer(self):
        self.equal('','experiment')
        if not self.index.trigram_ready:self.skipTest('exact FTS feature unavailable')
        with self.index.db() as c:
            self.assertIsNotNone(search.candidate(c,'experiment',''))
            self.assertIsNone(search.candidate(c,'高命中率',''))
            self.assertIsNone(search.candidate(c,'流速',''))
        # Simulate an older writer which is unaware of the accelerator.
        with contextlib.closing(sqlite3.connect(self.index.file)) as c,c:
            c.execute("UPDATE notes SET body='新检索词 and SOMETHING' WHERE id='ascii'")
            c.execute("DELETE FROM notes WHERE id='unicode'")
        self.equal('','新检索词');self.equal('','hmf-rate7');self.equal('','😀😁😂')
        with self.index.db() as c:self.assertIsNone(search.candidate(c,'新检索词','a'))
        self.index=KnowledgeIndex(self.root)
        self.equal('a','新检索词')
        with self.index.db() as c:
            self.assertFalse(c.execute(f'SELECT 1 FROM {search.DIRTY} LIMIT 1').fetchone())
            self.assertIsNotNone(search.candidate(c,'新检索词','a'))
        with contextlib.closing(sqlite3.connect(self.index.file)) as c:c.execute('VACUUM')
        self.equal('','新检索词')
    def test_feature_missing_and_runtime_fallback(self):
        with contextlib.closing(sqlite3.connect(':memory:')) as c:
            c.executescript(SCHEMA)
            c.set_authorizer(lambda op,*args:sqlite3.SQLITE_DENY if op==sqlite3.SQLITE_CREATE_VTABLE else sqlite3.SQLITE_OK)
            self.assertFalse(search.prepare(c))
            self.assertFalse(c.execute("SELECT 1 FROM sqlite_schema WHERE name=?",(search.KEYS,)).fetchone())
        self.index=KnowledgeIndex(self.root,use_trigram=False);self.equal('','literal')
        self.assertFalse(self.index.trigram_ready)
        self.index=KnowledgeIndex(self.root);self.equal('','literal')
        with patch('knowledge_search.candidate',side_effect=sqlite3.OperationalError('optional index unavailable')):
            self.equal('','literal')
        with patch('knowledge_search.candidate',return_value='"'):
            self.equal('','literal')
    def test_refresh_rolls_back_and_disconnect_removes_only_its_postings(self):
        p=self.root/'vault';p.mkdir()
        note=p/'a.md';note.write_text('# 标题\nfirst-stage 内容',encoding='utf8')
        a=self.index.connect(p,'folder',{})
        self.equal(a['id'],'first-stage')
        bad=p/'z.md';bad.write_bytes(b'\xff\xff')
        note.write_text('# 标题\nsecond-stage',encoding='utf8')
        with self.assertRaises(ValueError):self.index.refresh(a['id'])
        self.equal(a['id'],'first-stage');self.assertEqual(self.index.search(a['id'],'second-stage')['total'],0)
        bad.unlink();self.index.refresh(a['id']);self.equal(a['id'],'second-stage')
        self.assertEqual(self.index.search(a['id'],'first-stage')['total'],0)
        self.index.disconnect(a['id']);self.equal('','second-stage');self.equal('b','尾部数据')
        self.assertTrue(note.exists())

    def test_interrupted_optional_index_keeps_committed_notes_searchable(self):
        self.equal('','experiment')
        if not self.index.trigram_ready:self.skipTest('exact FTS feature unavailable')
        def interrupted(c):
            c.execute(f'DELETE FROM {search.DIRTY}')
            raise sqlite3.OperationalError('index maintenance failed')
        with patch('knowledge_search.sync',side_effect=interrupted), self.index.db(True) as c:
            c.execute("UPDATE notes SET body='recovered 正文' WHERE id='ascii'")
        self.assertFalse(self.index.trigram_ready)
        self.assertEqual(self.index.search('a','recovered')['total'],1)
        with self.index.db() as c:
            self.assertTrue(c.execute(f"SELECT 1 FROM {search.DIRTY} WHERE id='ascii'").fetchone())
        self.index=KnowledgeIndex(self.root)
        self.equal('','recovered')
        self.assertTrue(self.index.trigram_ready)

class NativeScanTests(unittest.TestCase):
    def test_missing_and_broken_worker_falls_back(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);self.assertIsNone(read_batch(root,[root]))
            with self.assertRaises(RuntimeError):read_batch(root,[root],'go')
            relative=relative_worker()
            if relative is not None:
                p=root/relative;p.parent.mkdir(parents=True);p.write_text('fixture',encoding='utf8')
                with patch('native_scan.subprocess.run') as mockrun:
                    for output in (b'{',b'{"protocol":2,"sites":[]}',b'{"protocol":1,"sites":[{"bad":[false,1]}]}'):
                        mockrun.return_value.stdout=output
                        self.assertIsNone(read_batch(root,[root]))
    def test_go_and_python_on_mixed_metadata(self):
        relative=relative_worker()
        if not relative or not (ROOT/relative).is_file():self.skipTest('build native worker to exercise its batch protocol')
        with tempfile.TemporaryDirectory() as tmp:
            folder=Path(tmp)
            def put(stem,contents,top):
                d=folder/stem;d.mkdir();(d/('PKG-INFO' if stem.endswith('.egg-info') else 'METADATA')).write_bytes(contents)
                (d/'top_level.txt').write_bytes(top)
            (folder/'fixture_mod.py').write_text('raise Exception("must never import")',encoding='utf8')
            put('Fixture_Pkg-1.dist-info',b'Metadata-Version: 2.1\r\nName: Fixture-Pkg\r\nVersion: 1.0\r\n\r\nLong description',b'fixture_mod\r\ntests\r\n')
            put('Alt-1.dist-info',b'Metadata-Version: 2.1\nAuthor: Ada\nName: Alt\nVersion: 2\n',b'fixture_mod\n')
            put('Legacy.egg-info',b'Metadata-Version: 1.2\nName: Legacy\nVersion: 0.2\n',b'fixture_mod')
            put('Bad_meta-1.dist-info',b'Metadata-Version: 2.4\nName: Bad-meta\nVersion: 1\n\n\xff',b'fixture_mod')
            put('Bad_top-1.dist-info',b'Metadata-Version: 2.4\nName: Bad-top\nVersion: 1\n',b'\xff')
            [batch]=read_batch(ROOT,[folder],'go')
            self.assertIn('Fixture_Pkg-1.dist-info',batch);self.assertNotIn('Bad_meta-1.dist-info',batch)
            old,new=catalog.Inventory(),catalog.Inventory();metrics={}
            catalog.scan_python(old,folder,'fixture')
            catalog.scan_python(new,folder,'fixture',batch,metrics)
            self.assertEqual(old.items('api'),new.items('api'))
            self.assertEqual(len(new.items('api')),3)
            self.assertGreater(metrics['goHeaders'],0);self.assertGreater(metrics['pythonHeaders'],0)
            (folder/'Fixture_Pkg-1.dist-info/METADATA').write_bytes(b'Metadata-Version: 2.4\nName: Fixture-Pkg\nVersion: 1234\n')
            updated=catalog.Inventory()
            catalog.scan_python(updated,folder,'fixture',batch)
            row=next(r for r in updated.items('api') if r['name']=='Fixture-Pkg')
            self.assertTrue(row['evidence'][0].endswith('Fixture-Pkg 1234'))

if __name__=='__main__':unittest.main()
