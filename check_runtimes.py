"""Only start bound interpreters and print their version; no scientific calculations."""
import concurrent.futures,json,pathlib,subprocess,datetime
R=pathlib.Path(__file__).resolve().parent
m=json.loads(pathlib.Path('C:/Users/yky/.codex/skill-runtimes/manifest.json').read_text(encoding='utf-8'))
def probe(e):
    exe=e.get('python') or e.get('node')
    command=[exe,'--version'] if exe else None
    if not command:return {'name':e['name'],'ok':False,'note':'No interpreter binding'}
    try:
        r=subprocess.run(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,encoding='utf-8',timeout=15,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        return {'name':e['name'],'ok':r.returncode==0,'version':(r.stdout or r.stderr).strip()[:120],'mode':'interpreter-version-only','exitCode':r.returncode}
    except (OSError,subprocess.TimeoutExpired) as exc:return {'name':e['name'],'ok':False,'error':type(exc).__name__,'mode':'interpreter-version-only'}
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:checks=list(pool.map(probe,m['environments']))
out={'checkedAt':datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat(),'checks':checks}
(R/'data/runtime-probes.json').write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'total':len(checks),'passed':sum(c['ok'] for c in checks)},ensure_ascii=False))
