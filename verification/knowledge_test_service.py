"""Private temporary sources and a real authenticated HTTP server for browser verification."""
import json
from contextlib import closing
from pathlib import Path
import re
import sqlite3
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from auto_update_service import make_server

def main():
    root=Path(sys.argv[1]).resolve();root.mkdir(exist_ok=True)
    folder=root/'测试笔记';folder.mkdir()
    for i in range(27):
        (folder/f'note-{i:02d}.md').write_text(f'# 资料 {i:02d}\n\n索引关键词 独立重复 第 {i} 组\n'+('HMF数据 ' * 2000 if i==0 else ''),encoding='utf8')
    db=root/'source.sqlite3'
    with closing(sqlite3.connect(db)) as c, c:
        c.execute('CREATE TABLE notes(id INTEGER PRIMARY KEY,title TEXT,body TEXT)')
        c.execute('INSERT INTO notes VALUES(7,?,?)',('数据库资料','这里是 SQLite 检索词'))
    cfg={'port':0,'token':'test-only-local-fixture'}
    server=make_server(root,cfg,runner=lambda:{'changed':False,'revision':'fixture'},knowledge_picker=lambda k:str(folder if k=='folder' else db))
    settings={'url':'http://127.0.0.1:'+str(cfg['port']),'token':cfg['token'],'mode':'knowledge-only'}
    page=Path(sys.argv[2]).read_text(encoding='utf8')
    page=re.sub(r'(<script id="atlas-auto-config" type="application/json">).*?(</script>)',lambda m:m[1]+json.dumps(settings)+m[2],page,flags=re.S)
    (root/'test.html').write_text(page,encoding='utf8')
    print(json.dumps({'port':cfg['port']}),flush=True)
    server.serve_forever()
if __name__=='__main__':main()
