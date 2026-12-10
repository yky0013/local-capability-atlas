"""Read-only host inventory. Never serializes credentials or environment values."""
import json, pathlib, subprocess, threading, queue, time, shutil, re, os, argparse, datetime
from session_inventory import find_session, read_catalog

ROOT = pathlib.Path(__file__).resolve().parent
OUT = ROOT / 'data'
OUT.mkdir(exist_ok=True)
parser = argparse.ArgumentParser()
parser.add_argument('--session-file', type=pathlib.Path)
parser.add_argument('--preserve-session',action='store_true',help='Keep the dated session snapshot during unattended local updates.')
args = parser.parse_args()
session = None if args.preserve_session else args.session_file or find_session(pathlib.Path.home()/'.codex/sessions', os.environ.get('CODEX_THREAD_ID'))
catalog, observed_at = read_catalog(session)
captured_at = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
if catalog:
    (OUT/'session-skills.json').write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding='utf-8')
    (OUT/'session-skills-meta.json').write_text(json.dumps({'capturedAt':captured_at,'observedAt':observed_at,'source':'current-chat-injected-catalog','count':len(catalog)},ensure_ascii=False,indent=2),encoding='utf-8')
else:
    print('No current chat catalog found; previous session snapshot and its timestamp are retained.',flush=True)

proc = subprocess.Popen([shutil.which('codex'),'app-server','--stdio'], stdin=subprocess.PIPE,
                        stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8',
                        creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
q = queue.Queue()
def read_lines():
    for line in proc.stdout:
        try: q.put(json.loads(line))
        except json.JSONDecodeError: pass
threading.Thread(target=read_lines,daemon=True).start()
# Discard diagnostics instead of persisting potentially sensitive config text.
threading.Thread(target=lambda: [None for _ in proc.stderr], daemon=True).start()
def request(i,method,params):
    proc.stdin.write(json.dumps({'id':i,'method':method,'params':params})+'\n');proc.stdin.flush()
def get_response(i, seconds=25):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        try: item=q.get(timeout=min(1,max(0.01,end-time.monotonic())))
        except queue.Empty: continue
        if item.get('id')==i:return item
    return {'error':{'message':'read-only inventory timed out'}}
results={}
try:
    request(1,'initialize',{'clientInfo':{'name':'local_capability_audit','version':'1.0.0'},'capabilities':{'experimentalApi':True}})
    init=get_response(1)
    if 'result' not in init:
        raise RuntimeError('Host initialization unavailable; previous inventory retained.')
    else:
        proc.stdin.write(json.dumps({'method':'initialized'})+'\n');proc.stdin.flush()
        for i,method,params in [(2,'skills/list',{'cwds':['F:/skills试用'],'forceReload':True}),
                                (3,'plugin/list',{'cwds':['F:/skills试用'],'forceRefetch':False})]:
            request(i,method,params)
            response=get_response(i,40)
            # Keep installed/cached plugins only. Drop remote image signatures and marketplace entries.
            if method=='plugin/list' and 'result' in response:
                for market in response['result'].get('marketplaces',[]):
                    all_plugins=market.get('plugins',[])
                    market['catalogTotal']=len(all_plugins)
                    market['plugins']=[{k:v for k,v in p.items() if k in ['id','remotePluginId','name','installed','enabled','version','localVersion','availability','disabledReason','source','keywords']}|{'interface':{k:v for k,v in (p.get('interface') or {}).items() if k in ['displayName','shortDescription','category','capabilities','logo','composerIcon']}} for p in all_plugins if p.get('installed') or p.get('localVersion')]
            if 'result' not in response:
                raise RuntimeError('Host inventory unavailable for '+method+'; previous snapshot retained.')
            if method=='plugin/list' and response['result'].get('marketplaceLoadErrors'):
                raise RuntimeError('Plugin inventory is incomplete; previous snapshot retained.')
            response['_capturedAt']=datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).isoformat()
            results[method]=response
            (OUT/('host-'+method.replace('/','-')+'.json')).write_text(json.dumps(response,ensure_ascii=False,indent=2),encoding='utf-8')
            print(json.dumps({'method':method,'ok':'result' in response,'keys':list(response.get('result',{}))},ensure_ascii=False),flush=True)
finally:
    proc.terminate()
    try:proc.wait(timeout=5)
    except subprocess.TimeoutExpired:proc.kill()
print(json.dumps({'session_skills':len(catalog),'finished':True},ensure_ascii=False))
