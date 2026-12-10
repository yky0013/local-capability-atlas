"""On-demand local inventory refresh, staged before publishing to the fixed file URL."""
from __future__ import annotations
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote
from environment_catalog import validate as validate_environment
from native_scan import relative_worker

ROOT=pathlib.Path(__file__).resolve().parent
HIDDEN=getattr(subprocess,'CREATE_NO_WINDOW',0)

def read_json(path,default=None):
    try:return json.loads(pathlib.Path(path).read_text(encoding='utf-8-sig'))
    except (OSError,ValueError):return default

def atomic_write(path,content):
    path=pathlib.Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    temp=None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent,prefix='.'+path.name+'-',delete=False) as stream:
            temp=pathlib.Path(stream.name);stream.write(content);stream.flush();os.fsync(stream.fileno())
        os.replace(temp,path)
    finally:
        if temp and temp.exists():temp.unlink()

def write_json(path,value):atomic_write(path,json.dumps(value,ensure_ascii=False,indent=2).encode('utf-8'))

def semantic_inventory(skills,plugins):
    ss=[{k:s.get(k) for k in ('name','description','path','enabled','scope','pluginId')} for g in skills.get('result',{}).get('data',[]) for s in g.get('skills',[])]
    pp=[]
    for market in plugins.get('result',{}).get('marketplaces',[]):
        for p in market.get('plugins',[]):
            row={k:p.get(k) for k in ('id','name','installed','enabled','localVersion','disabledReason')}
            row['interface']={k:(p.get('interface') or {}).get(k) for k in ('displayName','shortDescription','category')};pp.append(row)
    return json.dumps({'skills':sorted(ss,key=lambda s:(s['path'] or '',s['name'] or '')),'plugins':sorted(pp,key=lambda p:p['id'] or '')},ensure_ascii=False,sort_keys=True,separators=(',',':'))

def sync_translations(atlas,previous,archive=None):
    by_hash={}
    for record in list((archive or {}).values())+list(previous.values()):
        if isinstance(record,dict) and record.get('sourceSha256') and isinstance(record.get('text'),str):by_hash[record['sourceSha256']]=record
    output={}
    for s in atlas['skills']:
        record=by_hash.get(s['sha256'])
        if record and len(record['text'].splitlines())==s['lineCount']:output[s['id']]=dict(record)
        elif s['id'] in previous:output[s['id']]=previous[s['id']] # Reader explicitly falls back on a stale hash.
    return output

def tool_environment(root):
    cfg=read_json(root/'data/auto-update-config.json',{})
    codex=shutil.which('codex') or cfg.get('codexExecutable')
    if not codex or not pathlib.Path(codex).exists():
        found=subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',"(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation"],capture_output=True,text=True,timeout=20,creationflags=HIDDEN)
        codex=str(pathlib.Path(found.stdout.strip())/'app/resources/codex.exe')
    if not pathlib.Path(codex).is_file():raise RuntimeError('未找到本机 Codex 安装清单工具')
    rg=shutil.which('rg') or str(pathlib.Path(codex).with_name('rg.exe'))
    if not pathlib.Path(rg).is_file():rg=cfg.get('rgExecutable','')
    if not pathlib.Path(rg).is_file():raise RuntimeError('未找到本机文件扫描工具')
    env=os.environ.copy();env.pop('CODEX_THREAD_ID',None)
    env.update(PYTHONIOENCODING='utf-8',ATLAS_UTC_OFFSET_MINUTES=str(cfg.get('utcOffsetMinutes',540)))
    env['PATH']=os.pathsep.join([str(pathlib.Path(codex).parent),str(pathlib.Path(rg).parent),env.get('PATH','')])
    return env,rg

def inputs_fingerprint(root,stage,rg,env):
    codex=pathlib.Path.home()/'.codex'
    roots=[codex/'skills',pathlib.Path.home()/'.agents/skills',codex/'plugins/cache',codex/'project-resources/skill-variants',root.parents[1]/'.agents/skills',root.parents[1]/'.codex/skills']
    files=set()
    for folder in roots:
        if not folder.exists():continue
        result=subprocess.run([rg,'--files','--hidden','-g','SKILL.md','-g','plugin.json','-g','!**/node_modules/**','-g','!**/.git/**',str(folder)],capture_output=True,text=True,encoding='utf-8',timeout=25,env=env,creationflags=HIDDEN)
        if result.returncode not in (0,1):raise RuntimeError('本地技能文件扫描未完成')
        files.update(pathlib.Path(line) for line in result.stdout.splitlines())
    files.update(root.glob('*.py'));files.update((root/'src').glob('*'))
    worker = relative_worker()
    if worker and (root/worker).is_file(): files.add(root/worker)
    files.update([codex/'config.toml',codex/'skill-runtimes/manifest.json'])
    files.update(root/'data'/name for name in ['reference-review.json','summaries-zh.json','session-skills.json','session-tools-final.json','mcp-probes.json'])
    digest=hashlib.sha256()
    for path in sorted(files,key=lambda p:str(p).lower()):
        digest.update(str(path).replace('\\','/').lower().encode())
        if path.is_file():
            raw=path.read_bytes();digest.update(hashlib.sha256(raw).digest())
            if path.name.lower()=='skill.md':
                # Use the current source, not the previously generated atlas, as input.
                for target in re.findall(r'\]\(([^)]+)\)',raw.decode('utf-8-sig',errors='replace')):
                    target=target.strip('<> ').split(' "')[0]
                    if not target or target.startswith('#') or re.match(r'(?:https?|mailto|data|skill|plugin|app):',target) or any(c in target for c in '*{}<>$'):continue
                    target=unquote(target.split('#')[0]);linked=pathlib.Path(target) if re.match(r'^[A-Za-z]:[\\/]',target) else path.parent/target
                    digest.update(str(linked).encode());digest.update(str(linked.exists()).encode())
        else:digest.update(b'missing')
    digest.update(semantic_inventory(read_json(stage/'data/host-skills-list.json',{}),read_json(stage/'data/host-plugin-list.json',{})).encode())
    environment = read_json(stage/'data/environment-catalog.json', {})
    digest.update(json.dumps({k:v for k,v in environment.items() if k!='capturedAt'},ensure_ascii=False,sort_keys=True).encode())
    return digest.hexdigest()

def validate_snapshot(stage):
    atlas=read_json(stage/'data/atlas.json');skills=atlas['skills'];ids={s['id'] for s in skills}
    environment=atlas['environment']
    validate_environment(environment)
    if environment!=read_json(stage/'data/environment-catalog.json') or atlas['summary'].get('cliCommands')!=len(environment['cli']) or atlas['summary'].get('apiEntries')!=len(environment['api']):
        raise RuntimeError('CLI / API 目录与采集记录不一致')
    if not skills or len(ids)!=len(skills) or ids!=set(atlas['documents']):raise RuntimeError('新目录的主文件索引校验失败')
    if sum(atlas['summary'][k] for k in ('activeSkills','disabledSkills','referenceSkills','diskOnlySkills'))!=len(skills):raise RuntimeError('新目录的分类数量校验失败')
    for s in skills:
        document=atlas['documents'][s['id']];lines=document.splitlines()
        if len(lines)!=s['lineCount'] or hashlib.sha256(document.encode()).hexdigest()!=s['snapshotSha256']:raise RuntimeError('新目录的原文快照校验失败')
        for ref in s['references']:
            q=ref['quote'].splitlines();actual=lines[ref['line']-1:ref['line']-1+len(q)]
            if q!=actual or (ref.get('targetId') and ref['targetId'] not in ids):raise RuntimeError('新目录的指向证据校验失败')
    page=(stage/'打开分类网页.html').read_bytes()
    if page!=(stage/'dist/index.html').read_bytes():raise RuntimeError('两个网页入口不一致')
    match=re.search(r'<script id="atlas-data" type="application/json">(.*?)</script>',page.decode(),re.S)
    expected=dict(atlas);expected['translations']=read_json(stage/'data/translations-zh.json',{})
    if not match or json.loads(match.group(1))!=expected:raise RuntimeError('网页内嵌数据校验失败')
    if b'/*__' in page:raise RuntimeError('网页构建占位符未替换')
    return atlas

def run_refresh(root=ROOT):
    root=pathlib.Path(root);env,rg=tool_environment(root)
    work=root/'updates/.working';work.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='on-open-',dir=work) as folder:
        stage=pathlib.Path(folder)
        if not stage.resolve().is_relative_to(work.resolve()):raise RuntimeError('临时构建目录越界')
        shutil.copytree(root/'data',stage/'data');shutil.copytree(root/'src',stage/'src')
        for name in ('collect_host.py','session_inventory.py','check_runtimes.py','environment_catalog.py','native_scan.py','audit.py','build.py'):shutil.copy2(root/name,stage/name)
        def run(name,*args):
            # Child helper processes may outlive the collector briefly on Windows.
            # Keep their working directory out of the temporary tree to allow cleanup.
            result=subprocess.run([sys.executable,str(stage/name),*args],cwd=root,capture_output=True,text=True,encoding='utf-8',env=env,timeout=150,creationflags=HIDDEN)
            if result.returncode:
                label={'collect_host.py':'读取本机安装清单','check_runtimes.py':'检查运行环境','environment_catalog.py':'采集 CLI 和 API','audit.py':'扫描技能目录','build.py':'生成新网页'}[name]
                raise RuntimeError(label+'未完成，当前页面已保留。')
            return result.stdout
        run('collect_host.py','--preserve-session')
        scan_stats=json.loads(run('environment_catalog.py','--worker-root',str(root.resolve()),'--stats-json'))
        revision=inputs_fingerprint(root,stage,rg,env)
        previous=read_json(root/'data/auto-update-state.json',{})
        atlas_before=read_json(root/'data/atlas.json',{})
        if previous.get('revision')==revision and atlas_before.get('buildRevision')==revision:
            return {'revision':revision,'changed':False,'capturedAt':atlas_before.get('capturedAt'),'environmentScan':scan_stats}
        run('check_runtimes.py');run('audit.py')
        atlas=read_json(stage/'data/atlas.json');atlas['buildRevision']=revision;atlas['updateMode']='on-open'
        write_json(stage/'data/atlas.json',atlas)
        translations=read_json(root/'data/translations-zh.json',{});archive=read_json(root/'data/translations-archive.json',{})
        for record in translations.values():
            if record.get('sourceSha256'):archive[record['sourceSha256']]=record
        write_json(stage/'data/translations-archive.json',archive)
        write_json(stage/'data/translations-zh.json',sync_translations(atlas,translations,archive))
        run('build.py');validate_snapshot(stage)
        stamp=dt.datetime.now(dt.timezone(dt.timedelta(minutes=int(env['ATLAS_UTC_OFFSET_MINUTES'])))).strftime('%Y%m%d-%H%M%S-%f')
        backup=root/'updates/snapshots'/('auto-'+stamp);backup.mkdir(parents=True)
        shutil.copytree(root/'data',backup/'data')
        for rel in ('打开分类网页.html','dist/index.html'):
            dest=backup/rel;dest.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(root/rel,dest)
        publish=[(path,root/'data'/path.name) for path in (stage/'data').glob('*.json') if not path.name.startswith('auto-update-')]
        publish += [(path,root/'dist/sources'/path.name) for path in (stage/'dist/sources').glob('*.md')]
        publish += [(stage/'dist/index.html',root/'dist/index.html'),(stage/'打开分类网页.html',root/'打开分类网页.html')]
        try:
            for source,destination in publish:atomic_write(destination,source.read_bytes())
        except OSError:
            for old in (backup/'data').glob('*.json'):atomic_write(root/'data'/old.name,old.read_bytes())
            for rel in ('dist/index.html','打开分类网页.html'):atomic_write(root/rel,(backup/rel).read_bytes())
            raise RuntimeError('发布新网页失败，已恢复上一版')
        result={'revision':revision,'changed':True,'capturedAt':atlas['capturedAt'],'backup':str(backup.relative_to(root)).replace('\\','/'),'environmentScan':scan_stats}
        write_json(root/'data/auto-update-state.json',result)
        return result
