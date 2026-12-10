"""Read-only local knowledge sources. The HTTP boundary accepts source IDs, never paths or SQL."""
from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
from itertools import islice
import json
import os
from pathlib import Path
import secrets
import sqlite3
import stat
import subprocess
import sys
import threading
import time
import knowledge_search

TEXT_SUFFIXES = {'.md', '.markdown', '.txt'}
SKIP_DIRS = {'node_modules', '__pycache__'}
SCHEMA = """
CREATE TABLE IF NOT EXISTS libraries(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,
 path TEXT NOT NULL,settings TEXT NOT NULL,updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notes(id TEXT PRIMARY KEY,library TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
 location TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS notes_by_library ON notes(library,title,id);
"""
def key(prefix, *parts):
    return prefix + hashlib.sha256(json.dumps(parts,ensure_ascii=False).encode()).hexdigest()[:32]

def identifier(value):
    return '"' + value.replace('"','""') + '"'

def local_path(value):
    p=Path(value).resolve(strict=True)
    if str(p).startswith(('\\\\','//')):
        raise ValueError('请选择本机磁盘上的资料。')
    return p

def linked(p):
    s=p.lstat()
    return stat.S_ISLNK(s.st_mode) or bool(getattr(s,'st_file_attributes',0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)

def folder_notes(root):
    def fail(error): raise error
    for folder, dirs, files in os.walk(root,onerror=fail):
        parent=Path(folder)
        dirs[:]=sorted(d for d in dirs if not d.startswith('.') and d not in SKIP_DIRS and not linked(parent/d))
        for name in sorted(files):
            p=parent/name
            if name.startswith('.') or p.suffix.casefold() not in TEXT_SUFFIXES or linked(p) or not p.is_file():
                continue
            if not p.resolve(strict=True).is_relative_to(root):
                continue
            raw=p.read_bytes()
            encoding='utf-16' if raw.startswith((b'\xff\xfe',b'\xfe\xff')) else 'utf-8-sig'
            try: body=raw.decode(encoding).replace('\r\n','\n').replace('\r','\n')
            except UnicodeError as exc: raise ValueError('无法读取文本编码：'+p.relative_to(root).as_posix()) from exc
            title=next((line[2:].strip() for line in body.splitlines() if line.startswith('# ') and line[2:].strip()),p.stem)
            loc=p.relative_to(root).as_posix()
            yield os.path.normcase(loc),loc,title,body

@contextlib.contextmanager
def source_db(p):
    conn=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True,timeout=8)
    try:
        conn.execute('PRAGMA query_only=ON')
        conn.execute('PRAGMA trusted_schema=OFF')
        yield conn
    finally: conn.close()

def tables(conn):
    result={}
    for schema,name,kind,*_ in conn.execute('PRAGMA table_list'):
        if schema!='main' or kind!='table' or name.startswith('sqlite_'): continue
        fields=list(conn.execute('SELECT name,type,pk FROM pragma_table_info(?)',(name,)))
        texts=[n for n,t,_ in fields if not t or any(v in t.upper() for v in ('TEXT','CHAR','CLOB','JSON'))]
        if not texts: continue
        pk=[n for n,t,k in sorted(fields,key=lambda f:f[2]) if k]
        names={c[0].lower() for c in fields}
        row_id=next((v for v in ('_rowid_','rowid','oid') if v not in names),None)
        keys=pk or ([row_id] if row_id else [])
        if keys:
            result[name]={'fields':texts,'keys':keys}
    return result

def sqlite_options(p):
    with source_db(p) as conn: available=tables(conn)
    opts=[]
    c=available.get('candidates',{}).get('fields',[])
    s=available.get('source_summaries',{}).get('fields',[])
    if set(('platform','platform_id','title'))<=set(c) and set(('platform','platform_id','summary'))<=set(s):
        opts.append({'table':'@topic-library','label':'主题库 · 条目标题与来源摘要','fields':[]})
    for name,info in sorted(available.items()):
        if name=='@topic-library': continue
        fields=info['fields']
        def guess(preferences,default):
            return next((field for label in preferences for field in fields if field.lower()==label),default)
        opts.append({'table':name,'label':name,'fields':fields,
                     'title':guess(('title','name','heading','标题'),fields[0]),
                     'body':guess(('content','body','text','summary','正文'),fields[-1])})
    if not opts: raise ValueError('数据库中没有可索引的普通文本表。')
    return opts

def sqlite_notes(p,settings):
    with source_db(p) as conn:
        available=tables(conn); table=settings['table']
        if table=='@topic-library':
            if not any(o['table']==table for o in sqlite_options(p)): raise ValueError('主题库表结构已改变。')
            query='SELECT c.platform,c.platform_id,c.title,s.summary FROM candidates c JOIN source_summaries s USING(platform,platform_id)'
        else:
            info=available.get(table)
            if not info or any(settings.get(k) not in info['fields'] for k in ('title','body')):
                raise ValueError('所选数据表或文本列不存在。')
            cols=[*info['keys'],settings['title'],settings['body']]
            query='SELECT '+','.join(map(identifier,cols))+' FROM '+identifier(table)
        for row in conn.execute(query):
            keys=row[:-2]; title,body=row[-2:]
            if not isinstance(body,str) and body is not None: continue
            if not isinstance(title,str) and title is not None: continue
            ids=[v.hex() if isinstance(v,bytes) else v for v in keys]
            loc=table+' / '+' · '.join(str(v) for v in ids)
            yield ids,loc,(title or loc).strip() or loc,body or ''

def native_pick(kind):
    binary=Path(sys.executable)
    if binary.name.casefold()=='pythonw.exe': binary=binary.with_name('python.exe')
    p=subprocess.run([str(binary),str(Path(__file__).resolve()),'--pick',kind],capture_output=True,
                     encoding='utf8',env={**os.environ,'PYTHONIOENCODING':'utf-8'},creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if p.returncode: raise ValueError('无法打开本机文件选择器，请检查 Python 是否安装 Tk。')
    return p.stdout.strip()

class KnowledgeIndex:
    def __init__(self,root,picker=None,*,use_trigram=True):
        self.file=Path(root)/'local-knowledge/index.sqlite3'
        self.picker=picker or native_pick
        self.tickets={}
        self.ticket_lock=threading.Lock()
        self.pick_lock=threading.Lock()
        self.schema_lock=threading.Lock()
        self.initialized=False
        self.use_trigram=use_trigram
        self.trigram_ready=False
        self.search_checked=False
        self.ascii_lower=False

    @contextlib.contextmanager
    def db(self,write=False,*,lookup=False):
        self.file.parent.mkdir(exist_ok=True,parents=True)
        existed=self.file.exists()
        c=sqlite3.connect(self.file,timeout=30)
        c.row_factory=sqlite3.Row
        try:
            c.execute('PRAGMA foreign_keys=ON')
            if not self.initialized or not existed:
                with self.schema_lock:
                    if not self.initialized or not existed:
                        c.execute('PRAGMA journal_mode=WAL')
                        c.executescript(SCHEMA)
                        self.trigram_ready=False
                        self.search_checked=False
                        self.ascii_lower=c.execute("SELECT lower('AÄ')").fetchone()[0]=='aÄ'
                        self.initialized=True
            if (write or lookup) and self.use_trigram and not self.search_checked:
                with self.schema_lock:
                    if not self.search_checked:
                        self.trigram_ready=knowledge_search.prepare(c)
                        self.search_checked=True
            if write: c.execute('BEGIN IMMEDIATE')
            with c:
                yield c
                if write and self.trigram_ready:
                    c.execute('SAVEPOINT atlas_update_postings')
                    try:
                        knowledge_search.sync(c)
                    except sqlite3.DatabaseError:
                        if not c.in_transaction: raise
                        c.execute('ROLLBACK TO atlas_update_postings')
                        self.trigram_ready=False
                    c.execute('RELEASE atlas_update_postings')
        finally: c.close()

    def choose(self,kind):
        if kind not in ('folder','sqlite'): raise ValueError('未知的资料来源类型。')
        if not self.pick_lock.acquire(blocking=False): raise ValueError('已有文件选择窗口，请先完成选择。')
        try: selected=self.picker(kind)
        finally: self.pick_lock.release()
        if not selected: return {'cancelled':True}
        path=local_path(selected)
        if kind=='folder':
            if not path.is_dir(): raise ValueError('请选择一个资料文件夹。')
            return self.connect(path,kind,{})
        if not path.is_file(): raise ValueError('请选择 SQLite 数据库。')
        options=sqlite_options(path);ticket=secrets.token_urlsafe(24)
        with self.ticket_lock:
            self.tickets={t:v for t,v in self.tickets.items() if v[0]>time.monotonic()}
            self.tickets[ticket]=(time.monotonic()+900,path)
        return {'ticket':ticket,'name':path.stem,'options':options}

    def finish_sqlite(self,ticket,settings):
        with self.ticket_lock: selected=self.tickets.get(ticket)
        if not selected or selected[0]<time.monotonic(): raise ValueError('文件选择已过期，请重新选择数据库。')
        if not isinstance(settings,dict) or not all(isinstance(v,str) for v in settings.values()): raise ValueError('列选择无效。')
        options=sqlite_options(selected[1]); table=settings.get('table')
        opt=next((o for o in options if o['table']==table),None)
        if not opt: raise ValueError('请从清单中选择数据表。')
        clean={'table':table}
        if opt['fields']:
            for k in ('title','body'):
                if settings.get(k) not in opt['fields']: raise ValueError('请从清单中选择文本列。')
                clean[k]=settings[k]
        result=self.connect(selected[1],'sqlite',clean)
        with self.ticket_lock: self.tickets.pop(ticket,None)
        return result

    def _index(self,c,lib,path,kind,settings):
        if not path.exists(): raise ValueError('找不到原资料，请检查文件夹或数据库的位置。')
        if linked(path) or path.resolve(strict=True)!=path: raise ValueError('原资料的位置已改变，请重新选择来源。')
        entries=folder_notes(path) if kind=='folder' else sqlite_notes(path,settings)
        rows=((key('kbdoc-',lib,ident),lib,loc,title,body) for ident,loc,title,body in entries)
        c.execute('CREATE TEMP TABLE atlas_seen(id TEXT PRIMARY KEY) WITHOUT ROWID')
        while batch:=list(islice(rows,256)):
            c.executemany('INSERT INTO atlas_seen(id) VALUES(?)',((row[0],) for row in batch))
            c.executemany('''INSERT INTO notes(id,library,location,title,body) VALUES(?,?,?,?,?)
                ON CONFLICT(id) DO UPDATE SET location=excluded.location,title=excluded.title,body=excluded.body
                WHERE notes.location IS NOT excluded.location OR notes.title IS NOT excluded.title
                   OR notes.body IS NOT excluded.body''',batch)
        c.execute('''DELETE FROM notes WHERE library=?
            AND NOT EXISTS(SELECT 1 FROM atlas_seen s WHERE s.id=notes.id)''',(lib,))
        updated=dt.datetime.now().astimezone().isoformat(timespec='seconds')
        c.execute('UPDATE libraries SET updated=? WHERE id=?',(updated,lib))
        return {'id':lib,'count':c.execute('SELECT COUNT(*) FROM notes WHERE library=?',(lib,)).fetchone()[0],'updatedAt':updated}

    def connect(self,path,kind,settings):
        path=local_path(path)
        if kind=='folder' and not path.is_dir(): raise ValueError('请选择文件夹。')
        if path==self.file.resolve(): raise ValueError('不能把图谱自身的索引作为来源。')
        encoded=json.dumps(settings,ensure_ascii=False,sort_keys=True)
        lib=key('kb-',os.path.normcase(str(path)),kind,encoded)
        name=path.name if kind=='folder' else path.stem+' · '+('来源摘要' if settings['table']=='@topic-library' else settings['table'])
        with self.db(True) as c:
            c.execute('INSERT OR IGNORE INTO libraries VALUES(?,?,?,?,?,?)',(lib,name,kind,str(path),encoded,''))
            return self._index(c,lib,path,kind,settings)

    def refresh(self,lib):
        with self.db(True) as c:
            row=c.execute('SELECT * FROM libraries WHERE id=?',(lib,)).fetchone()
            if not row: raise KeyError('资料库已断开。')
            return self._index(c,lib,Path(row['path']),row['kind'],json.loads(row['settings']))

    def disconnect(self,lib):
        with self.db(True) as c:
            c.execute('DELETE FROM libraries WHERE id=?',(lib,))
        return {'id':lib}

    @staticmethod
    def library_row(row):
        return dict(id=row['id'],name=row['name'],resource='library',library=row['id'],kind=row['kind'],
                    count=row['n'],updatedAt=row['updated'],summary=f"{row['n']} 篇资料",location=row['name'])

    def libraries(self):
        if not self.file.exists(): return []
        with self.db() as c:
            return [self.library_row(r) for r in c.execute('SELECT l.*, (SELECT COUNT(*) FROM notes n WHERE n.library=l.id) n FROM libraries l ORDER BY l.name,l.id')]

    @staticmethod
    def note_row(row):
        return dict(id=row['id'],library=row['library'],name=row['title'],resource='note',location=row['location'],
                    summary=' '.join(row['snippet'].split())[:190],source=row['source'],updatedAt=row['updated'])

    def search(self,lib='',query='',offset=0,limit=12):
        if not self.file.exists(): return {'items':[],'total':0}
        limit=max(1,min(int(limit),50));offset=max(0,int(offset));q=query.strip()
        with self.db(lookup=len(q)>=3) as c:
            c.execute('BEGIN')
            predicates,values=[],[]
            if lib:
                predicates.append('n.library=?');values.append(lib)
            snippet='substr(n.body,1,210)'
            snippet_args=[]
            folded=''
            if q:
                folded=c.execute('SELECT lower(?)',(q,)).fetchone()[0]
                # Stock SQLite folds only ASCII A-Z. A Chinese-only (or numeric)
                # needle therefore matches the original bytes without a lower(body) copy.
                raw=self.ascii_lower and '\x00' not in q and not any('a'<=ch<='z' for ch in folded)
                def haystack(col): return 'n.'+col if raw else 'lower(n.'+col+')'
                predicates.append('('+' OR '.join('instr('+haystack(col)+',?)' for col in ('title','location','body'))+')')
                values.extend([folded]*3)
                snippet='substr(n.body,max(1,instr('+haystack('body')+',?)-35),210)'
                snippet_args=[folded]
            fields='SELECT n.id,n.library,n.title,n.location,l.name source,l.updated,'+snippet+' snippet'
            def page(source, params):
                clause=' FROM '+source+' JOIN libraries l ON l.id=n.library'
                if predicates: clause+=' WHERE '+' AND '.join(predicates)
                total=c.execute('SELECT COUNT(*)'+clause,params).fetchone()[0]
                if offset>=total: return {'items':[],'total':total}
                rows=c.execute(fields+clause+' ORDER BY n.title,n.id LIMIT ? OFFSET ?',[*snippet_args,*params,limit,offset])
                return {'items':[self.note_row(r) for r in rows],'total':total}
            if self.trigram_ready and len(folded)>=3:
                try:
                    gram=knowledge_search.candidate(c,folded,lib)
                    if gram is not None:
                        return page(knowledge_search.CANDIDATE_SOURCE,[gram,*values])
                except sqlite3.DatabaseError:
                    # A query or an optional FTS index may be unavailable; retry on
                    # the original note tables inside the same read transaction.
                    pass
            return page('notes n',values)

    def cards(self,ids):
        if not ids or not self.file.exists(): return []
        if not isinstance(ids,list) or len(ids)>100 or not all(isinstance(v,str) for v in ids): raise ValueError('卡片批次无效。')
        marks=','.join('?' for _ in ids)
        with self.db() as c:
            notes=c.execute('SELECT n.id,n.library,n.title,n.location,l.name source,l.updated,substr(n.body,1,210) snippet FROM notes n JOIN libraries l ON l.id=n.library WHERE n.id IN ('+marks+')',ids)
            libs=c.execute('SELECT l.*, (SELECT COUNT(*) FROM notes n WHERE n.library=l.id) n FROM libraries l WHERE l.id IN ('+marks+')',ids)
            return [self.library_row(r) for r in libs]+[self.note_row(r) for r in notes]

    def read(self,note,offset=0):
        offset=max(0,int(offset));limit=6000
        if not self.file.exists(): raise KeyError('资料已断开或移除。')
        with self.db() as c:
            row=c.execute('SELECT length(body) size, substr(body,?,?) text FROM notes WHERE id=?',(offset+1,limit,note)).fetchone()
            if not row: raise KeyError('资料已断开或移除。')
            return {'text':row['text'],'length':row['size'],'next':offset+len(row['text'])}

    def source(self,entry):
        with self.db() as c:
            lib=c.execute('SELECT path FROM libraries WHERE id=?',(entry,)).fetchone()
            if lib: return {'path':lib['path'],'position':''}
            note=c.execute('SELECT l.path,l.kind,n.location FROM notes n JOIN libraries l ON l.id=n.library WHERE n.id=?',(entry,)).fetchone()
            if not note: raise KeyError('资料已断开或移除。')
            if note['kind']=='folder': return {'path':str(Path(note['path'])/note['location']),'position':''}
            return {'path':note['path'],'position':note['location']}

    def dispatch(self,action,args):
        for field in ('id','library','kind','query','ticket'):
            if field in args and not isinstance(args[field],str): raise ValueError('请求参数类型无效。')
        if action=='libraries': return {'items':self.libraries()}
        if action=='search': return self.search(args.get('library',''),args.get('query',''),args.get('offset',0),args.get('limit',12))
        if action=='cards': return {'items':self.cards(args.get('ids',[]))}
        if action=='read': return self.read(args['id'],args.get('offset',0))
        if action=='source': return self.source(args['id'])
        if action=='choose': return self.choose(args.get('kind'))
        if action=='connect-sqlite': return self.finish_sqlite(args.get('ticket',''),args.get('settings'))
        if action=='refresh': return self.refresh(args['id'])
        if action=='disconnect': return self.disconnect(args['id'])
        raise KeyError('未知知识库操作。')

if __name__=='__main__' and len(sys.argv)==3 and sys.argv[1]=='--pick':
    import tkinter as tk
    from tkinter import filedialog
    window=tk.Tk();window.withdraw();window.attributes('-topmost',True)
    try:
        if sys.argv[2]=='folder':
            result=filedialog.askdirectory(parent=window,title='选择 Markdown、TXT 或 Obsidian 知识库',mustexist=True)
        else:
            result=filedialog.askopenfilename(parent=window,title='选择本地 SQLite 知识库',filetypes=[('SQLite','*.sqlite3 *.sqlite *.db'),('所有文件','*')])
        print(result or '')
    finally: window.destroy()
