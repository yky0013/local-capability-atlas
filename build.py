"""Build a standalone offline page with an optional authenticated loopback updater."""
import base64,json,pathlib,os,tempfile
R=pathlib.Path(__file__).resolve().parent
snapshot=R/'data/atlas.json'
if snapshot.is_file():
    a=json.loads(snapshot.read_text(encoding='utf-8'))
else:
    from examples.demo_atlas import make_snapshot
    a=make_snapshot()
translation_path=R/'data/translations-zh.json'
if translation_path.exists():
    a['translations']=json.loads(translation_path.read_text(encoding='utf-8'))
html=(R/'src/index.html').read_text(encoding='utf-8')
html=html.replace('/*__ICON__*/',base64.b64encode((R/'src/atlas.ico').read_bytes()).decode('ascii'))
html=html.replace('/*__STYLE__*/',(R/'src/style.css').read_text(encoding='utf-8'))
html=html.replace('/*__CANVAS_STYLE__*/',(R/'src/skill-canvas.css').read_text(encoding='utf-8'))
html=html.replace('/*__READER_STYLE__*/',(R/'src/reader-connections.css').read_text(encoding='utf-8'))
html=html.replace('/*__DATA__*/',json.dumps(a,ensure_ascii=False,separators=(',',':')).replace('<','\\u003c').replace('\u2028','\\u2028').replace('\u2029','\\u2029'))
html=html.replace('/*__APP__*/',(R/'src/app.js').read_text(encoding='utf-8'))
html=html.replace('/*__SKILL_TAGS__*/',(R/'src/skill-tags.js').read_text(encoding='utf-8'))
html=html.replace('/*__CANVAS_BOARDS__*/',(R/'src/canvas-boards.js').read_text(encoding='utf-8'))
html=html.replace('/*__SKILL_CANVAS__*/',(R/'src/skill-canvas.js').read_text(encoding='utf-8'))
html=html.replace('/*__READER_CONNECTIONS__*/',(R/'src/reader-connections.js').read_text(encoding='utf-8'))
html=html.replace('/*__ENVIRONMENT__*/',(R/'src/environment.js').read_text(encoding='utf-8'))
html=html.replace('/*__DISCLOSURE__*/',(R/'src/disclosure.js').read_text(encoding='utf-8'))
html=html.replace('/*__KNOWLEDGE__*/',(R/'src/knowledge.js').read_text(encoding='utf-8'))
cfg_path=R/'data/auto-update-config.json'
cfg=json.loads(cfg_path.read_text(encoding='utf-8')) if cfg_path.exists() else None
browser_cfg={'url':f"http://127.0.0.1:{cfg['port']}",'token':cfg['token'],'mode':'on-open' if snapshot.is_file() else 'knowledge-only'} if cfg else None
html=html.replace('/*__AUTO_CONFIG__*/',json.dumps(browser_cfg,ensure_ascii=False).replace('<','\\u003c'))
html=html.replace('/*__AUTO_UPDATE__*/',(R/'src/auto-update.js').read_text(encoding='utf-8'))
for target in (R/'dist/index.html',R/'打开分类网页.html'):
    target.parent.mkdir(parents=True,exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent,prefix='.atlas-',delete=False) as stream:
        temporary=pathlib.Path(stream.name);stream.write(html.encode('utf-8'))
    os.replace(temporary,target)
print('Built',len(html.encode('utf-8')),'bytes; sources:',len(a['documents']))
