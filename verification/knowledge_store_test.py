import hashlib
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from knowledge_store import KnowledgeIndex

class KnowledgeTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.root=Path(self.temp.name)
        self.vault=self.root/'笔记库'
        self.vault.mkdir()
        self.index=KnowledgeIndex(self.root,lambda kind:str(self.vault))
    def tearDown(self): self.temp.cleanup()

    def test_folder_search_pages_and_refresh(self):
        (self.vault/'.obsidian').mkdir()
        (self.vault/'.obsidian'/'内部.md').write_text('should not be read',encoding='utf8')
        (self.vault/'curve.txt').write_text('Independent repeat · 中文正文',encoding='utf16')
        for i in range(20):
            (self.vault/f'{i}.md').write_text(f'# 工作 {i}\n\n证据文本 '+('HMF'*2600),encoding='utf8')
        added=self.index.choose('folder');self.assertEqual(added['count'],21)
        first=self.index.search(added['id'],'证据文本');second=self.index.search(added['id'],'证据文本',12)
        self.assertEqual((len(first['items']),len(second['items']),first['total']),(12,8,20))
        self.assertFalse({i['id'] for i in first['items']}&{i['id'] for i in second['items']})
        note=first['items'][0];self.assertNotIn('body',note)
        p=self.vault/note['location'];self.assertEqual(self.index.read(note['id'])['next'],6000)
        self.assertEqual(Path(self.index.source(note['id'])['path']),p)
        self.assertEqual(self.index.read(note['id'])['text']+self.index.read(note['id'],6000)['text'],p.read_text(encoding='utf8'))
        p.write_text('# 新标题\n变化后的正文',encoding='utf8')
        self.index.refresh(added['id']);self.assertEqual(self.index.cards([note['id']])[0]['name'],'新标题')
        self.assertEqual(self.index.search(query='变化后的正文')['total'],1)
        p.unlink();self.index.refresh(added['id']);self.assertFalse(self.index.cards([note['id']]))
        self.assertEqual(self.index.search(query='中文正文')['total'],1)
    def test_failure_is_atomic_and_disconnect_preserves_source(self):
        f=self.vault/'a.md';f.write_text('# 保留\nsome text',encoding='utf8')
        item=self.index.choose('folder')
        (self.vault/'bad.txt').write_bytes(b'\xff\xff\xff')
        with self.assertRaises(ValueError):self.index.refresh(item['id'])
        self.assertEqual(self.index.libraries()[0]['count'],1)
        self.index.disconnect(item['id']);self.assertEqual(self.index.search()['total'],0)
        self.assertTrue(f.is_file())
        self.index.picker=lambda _:'';self.assertEqual(self.index.choose('sqlite'),{'cancelled':True})
    def test_sqlite_schema_selection_and_source_bytes(self):
        p=self.root/'notes.db'
        with closing(sqlite3.connect(p)) as c, c:
            c.execute('CREATE TABLE docs(id INTEGER PRIMARY KEY, heading TEXT, body TEXT)')
            c.execute('INSERT INTO docs VALUES(9,?,?)',('源标题','示例知识'))
        before=hashlib.sha256(p.read_bytes()).digest()
        self.index.picker=lambda _:str(p)
        choice=self.index.choose('sqlite')
        self.assertEqual(choice['options'][0]['title'],'heading')
        with self.assertRaises(ValueError):self.index.finish_sqlite(choice['ticket'],{'table':'other','title':'heading','body':'body'})
        result=self.index.finish_sqlite(choice['ticket'],{'table':'docs','title':'heading','body':'body'})
        record=self.index.search(query='示例知识')['items'][0]
        self.assertEqual(self.index.read(record['id'])['text'],'示例知识')
        self.assertEqual(self.index.source(record['id']),{'path':str(p),'position':'docs / 9'})
        self.index.disconnect(result['id']);self.assertEqual(hashlib.sha256(p.read_bytes()).digest(),before)
    def test_topic_library_composite_keys(self):
        p=self.root/'topic.sqlite3'
        with closing(sqlite3.connect(p)) as c, c:
            c.execute('CREATE TABLE candidates(platform TEXT,platform_id TEXT,title TEXT,PRIMARY KEY(platform,platform_id))')
            c.execute('CREATE TABLE source_summaries(platform TEXT,platform_id TEXT,summary TEXT,PRIMARY KEY(platform,platform_id))')
            for platform in ('a','b'):
                c.execute('INSERT INTO candidates VALUES(?,?,?)',(platform,'1','同名'))
                c.execute('INSERT INTO source_summaries VALUES(?,?,?)',(platform,'1','资料 '+platform))
        self.index.picker=lambda _:str(p)
        choice=self.index.choose('sqlite');self.assertEqual(choice['options'][0]['table'],'@topic-library')
        self.index.finish_sqlite(choice['ticket'],{'table':'@topic-library'})
        rows=self.index.search()['items']
        self.assertEqual(len({r['id'] for r in rows}),2)
        self.assertEqual({self.index.read(r['id'])['text'] for r in rows},{'资料 a','资料 b'})

if __name__=='__main__':unittest.main()
