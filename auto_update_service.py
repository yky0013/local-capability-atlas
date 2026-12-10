"""Loopback helper for daily on-open checks and explicit manual updates."""
from __future__ import annotations
import argparse
import datetime as dt
import hmac
import json
import os
import pathlib
import secrets
import shutil
import socket
import sqlite3
import threading
import uuid
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from update_engine import ROOT,read_json,write_json,run_refresh
from knowledge_store import KnowledgeIndex

def now():return dt.datetime.now(dt.timezone.utc).isoformat()

def local_date(stamp):
    return dt.datetime.fromisoformat(stamp).astimezone().date().isoformat()

class UpdateController:
    def __init__(self,root,runner):
        self.root = pathlib.Path(root)
        self.runner = runner
        self.lock = threading.Lock()
        self.status_file = self.root / 'data/auto-update-status.json'
        saved = read_json(self.status_file, {})
        published = read_json(self.root / 'data/auto-update-state.json', {})
        self.state = {'phase':'idle', 'runId':None, 'checkedAt':None, **published, **saved}
        # Old clients used one endpoint for both kinds of check. Count their latest
        # recorded check once when upgrading, without starting another scan.
        if 'lastAutomaticDate' not in self.state:
            checked = saved.get('checkedAt')
            self.state['lastAutomaticDate'] = local_date(checked) if checked else None
        if self.state['phase'] == 'checking':
            self.state.update(phase='error', changed=False, message='上一次检查中断，可手动重试。')
            if published.get('revision'):
                self.state['revision'] = published['revision']
    def snapshot(self):
        with self.lock:return dict(self.state)
    def start(self, *, manual=False):
        with self.lock:
            if self.state['phase'] == 'checking':
                return dict(self.state)
            today = local_date(now())
            if not manual and self.state['lastAutomaticDate'] == today:
                return {**self.state, 'dailyLimitReached':True}
            pending = {**self.state, 'phase':'checking', 'runId':uuid.uuid4().hex,
                       'message':'正在检查本机目录', 'changed':False}
            if not manual:
                pending['lastAutomaticDate'] = today
            # Reserve the automatic slot before starting work, including across an
            # unexpected restart. A failed write must never launch an untracked scan.
            try:
                write_json(self.status_file, pending)
            except OSError:
                return {**self.state, 'phase':'error', 'message':'无法保存检查状态，本次检查暂缓。'}
            self.state = pending
            threading.Thread(target=self._run, daemon=True).start()
            return dict(pending)
    def _run(self):
        try:
            result=self.runner()
            update={**result,'phase':'ready','checkedAt':now(),'message':'已更新目录' if result.get('changed') else '目录没有变化'}
        except Exception as exc:
            try:write_json(self.root/'data/auto-update-error.json',{'errorType':type(exc).__name__,'errno':getattr(exc,'errno',None),'winerror':getattr(exc,'winerror',None),'filename':str(getattr(exc,'filename','') or ''),'checkedAt':now()})
            except OSError:pass
            update={'phase':'error','checkedAt':now(),'message':str(exc) if isinstance(exc,RuntimeError) else '本次更新未完成，当前网页已保留','changed':False}
        with self.lock:
            next_state={**self.state,**update}
            try:write_json(self.status_file,next_state)
            except OSError:next_state.update(phase='error',message='无法保存检查状态，当前页面仍可使用')
            self.state=next_state

def ensure_config(root=ROOT):
    path=root/'data/auto-update-config.json';cfg=read_json(path,{})
    if not cfg:
        port=None
        for candidate in range(48731,48751):
            with socket.socket() as sock:
                try:sock.bind(('127.0.0.1',candidate));port=candidate;break
                except OSError:continue
        if port is None:raise RuntimeError('本机更新助手没有可用端口')
        cfg={'version':1,'host':'127.0.0.1','port':port,'token':secrets.token_urlsafe(32),'mode':'on-open','utcOffsetMinutes':540}
    cfg.update(codexExecutable=shutil.which('codex') or cfg.get('codexExecutable'),rgExecutable=shutil.which('rg') or cfg.get('rgExecutable'))
    write_json(path,cfg);return cfg

def make_server(root,cfg,runner=None,knowledge_picker=None):
    controller=UpdateController(root,runner or (lambda:run_refresh(root)))
    knowledge=KnowledgeIndex(root,knowledge_picker)
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*args):pass
        def origin_allowed(self):return self.headers.get('Origin') in (None,'null',f"http://127.0.0.1:{cfg['port']}",f"http://localhost:{cfg['port']}")
        def host_allowed(self):return self.headers.get('Host') in (f"127.0.0.1:{cfg['port']}",f"localhost:{cfg['port']}")
        def reply(self,status,value):
            body=json.dumps(value,ensure_ascii=False).encode();self.send_response(status)
            if self.origin_allowed():
                self.send_header('Access-Control-Allow-Origin',self.headers.get('Origin') or 'null')
                self.send_header('Access-Control-Allow-Private-Network','true')
                self.send_header('Vary','Origin')
            self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Cache-Control','no-store');self.send_header('Content-Length',str(len(body)));self.end_headers()
            try:self.wfile.write(body)
            except (BrokenPipeError,ConnectionResetError):pass
        def authorized(self):return self.host_allowed() and self.origin_allowed() and hmac.compare_digest(self.headers.get('X-Atlas-Token',''),cfg['token'])
        def do_OPTIONS(self):
            if not self.host_allowed() or not self.origin_allowed():return self.reply(403,{'error':'origin'})
            self.send_response(204);self.send_header('Access-Control-Allow-Origin',self.headers.get('Origin') or 'null');self.send_header('Access-Control-Allow-Methods','GET, POST, OPTIONS');self.send_header('Access-Control-Allow-Headers','Content-Type, X-Atlas-Token');self.send_header('Access-Control-Allow-Private-Network','true');self.send_header('Access-Control-Max-Age','600');self.end_headers()
        def do_GET(self):
            if self.path=='/health' and self.host_allowed():return self.reply(200,{'service':'local-capability-atlas','mode':'on-open','pid':os.getpid()})
            if not self.authorized():return self.reply(403,{'error':'unauthorized'})
            if self.path=='/api/status':return self.reply(200,controller.snapshot())
            return self.reply(404,{'error':'not found'})
        def do_POST(self):
            if not self.authorized():return self.reply(403,{'error':'unauthorized'})
            is_knowledge=self.path.startswith('/api/knowledge/')
            try: length=int(self.headers.get('Content-Length','0'))
            except ValueError:return self.reply(400,{'error':'invalid length'})
            if length<0 or length>(16384 if is_knowledge else 4096):return self.reply(413,{'error':'too large'})
            body=self.rfile.read(length)
            if is_knowledge:
                try:
                    args=json.loads(body or b'{}')
                    if not isinstance(args,dict) or any(k not in {'id','ids','kind','library','query','offset','limit','ticket','settings'} for k in args):
                        raise ValueError('知识库请求字段无效。')
                    return self.reply(200,knowledge.dispatch(self.path.removeprefix('/api/knowledge/'),args))
                except KeyError:return self.reply(404,{'error':'资料或操作不存在。'})
                except (TypeError,ValueError) as exc:return self.reply(400,{'error':str(exc)})
                except (OSError,sqlite3.Error):return self.reply(409,{'error':'无法完成本地读写。请检查资料位置、数据库格式和磁盘空间。'})
            if self.path in ('/api/check', '/api/check/manual'):
                result = controller.start(manual=self.path == '/api/check/manual')
                return self.reply(202 if result['phase'] == 'checking' else 200, result)
            if self.path=='/api/stop':
                self.reply(200,{'stopped':True});threading.Thread(target=self.server.shutdown,daemon=True).start();return
            return self.reply(404,{'error':'not found'})
    server=ThreadingHTTPServer(('127.0.0.1',cfg['port']),Handler);server.daemon_threads=True;server.controller=controller
    cfg['port']=server.server_address[1]
    return server

def main():
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['init','serve','check'],default='serve',nargs='?');args=parser.parse_args()
    cfg=ensure_config()
    if args.action=='init':print(json.dumps({'configured':True,'port':cfg['port'],'mode':cfg['mode']}));return
    if args.action=='check':print(json.dumps(run_refresh(),ensure_ascii=False));return
    try:server=make_server(ROOT,cfg)
    except OSError:return # An existing instance keeps the same fixed address.
    write_json(ROOT/'data/auto-update-process.json',{'pid':os.getpid(),'startedAt':now(),'mode':'on-open'})
    try:server.serve_forever(poll_interval=.5)
    finally:server.server_close()

if __name__=='__main__':main()
