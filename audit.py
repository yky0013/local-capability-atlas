"""Refresh this machine's capability catalogue without modifying installed assets.

Inputs: current host catalogue, current session catalogue, whitelisted local roots.
No credentials, environment values or complete MCP config are exported.
"""
from __future__ import annotations
import base64, collections, datetime as dt, hashlib, json, os, pathlib, re, shutil, subprocess, tomllib
from urllib.parse import unquote, urlsplit

ROOT=pathlib.Path(__file__).resolve().parent
LOCAL_TZ=dt.timezone(dt.timedelta(minutes=int(os.environ.get('ATLAS_UTC_OFFSET_MINUTES','540'))))
CAPTURED_AT=dt.datetime.now(LOCAL_TZ).isoformat()
DATA=ROOT/'data'; SRC=ROOT/'src'; DIST=ROOT/'dist'
for p in (DATA,SRC,DIST,DIST/'sources'):p.mkdir(exist_ok=True,parents=True)
HOME=pathlib.Path('C:/Users/yky'); CODEX=HOME/'.codex'
ROOTS=[('用户 Skill',CODEX/'skills'),('Agents Skill',HOME/'.agents/skills'),
       ('插件 Skill',CODEX/'plugins/cache'),('参考归档',CODEX/'project-resources/skill-variants'),
       ('项目 Skill',pathlib.Path('F:/skills试用/.agents/skills')),
       ('项目 Skill',pathlib.Path('F:/skills试用/.codex/skills'))]
def readj(p, default=None):
    try:return json.loads(pathlib.Path(p).read_text(encoding='utf-8-sig'))
    except (OSError,ValueError):return default
def norm(p):return os.path.abspath(os.fspath(p)).replace('\\','/').lower()
def posix(p):return os.path.abspath(os.fspath(p)).replace('\\','/')
def digest(b):return hashlib.sha256(b).hexdigest()
def sid(p):return digest(norm(p).encode())[:14]
def frontmatter(text):
    if not text.lstrip('\ufeff').startswith('---'):return {},False
    fm=text.lstrip('\ufeff').split('---',2)
    if len(fm)<3:return {},False
    out={}
    for key in ('name','description'):
        m=re.search(r'^'+key+r':\s*(.*?)(?=\n[^\s#][^\n]*:|\Z)',fm[1],re.M|re.S)
        if m:
            val=m.group(1).strip()
            if val.startswith(('>','|')):val=' '.join(val.splitlines()[1:]).strip()
            if len(val)>1 and val[0]==val[-1] and val[0] in '\"\'':val=val[1:-1]
            out[key]=val
    return out,bool(out.get('name') and out.get('description'))

CATS={
'计算化学与材料': 'catmap comp-chem-workflow cp2k deepmd gaussian gromacs hpc-submit lammps literature-to-calculation lobster mlp multiwfn ovito phonopy report research-orchestrator review-response rsess structure-prep vasp vaspkit',
'COMSOL 与多物理场':'comsol-docs comsol-model-engineering comsol-parameter-save-as',
'文献与科研写作':'analyze-figures bgpt-paper-search citation-management compare-papers evidence-based-qa good-story import-to-library library-analysis literature-review literature-workflow paper-lookup paper-search peer-review pyzotero qinyan-paper-polish reorganize-library research-paper-writing research-proposal research-writing-skill scholar-evaluation scientific-brainstorming scientific-critical-thinking scientific-writing write-note zotero',
'数据分析与机器学习':'aeon dask exploratory-data-analysis get-available-resources matlab networkx polars pymc pymoo scikit-learn scikit-survival scientific-toolkit-skill shap simpy statistical-analysis statsmodels sympy timesfm-forecasting umap-learn vaex zarr-python',
'绘图与视觉设计':'academic-figure-prompt academic-figure-prompt-pastel huashu-design imagegen infographic-builder matplotlib plotly rebuild-svg-layout scientific-figure-making scientific-visualization seaborn svg-scientific-figures visualize cowart-open-canvas cowart-image-gen cowart-image-edit cowart-film-gen',
'文档与演示':'artifact-template-buct-v1 artifact-template-v1 docx documents frontend-slides image-to-editable-ppt latex-posters markitdown nature-paper2ppt office-academic-skill pdf ppt-master pptx pptx-posters presentations sci-html sci-ppt spreadsheets xlsx excel-live-control template-creator',
'开发与自动化':'code-indexer code-review-excellence codex-debug flutter-dart-code-review flutter-reviewer playwright computer-use open-defense-factory',
'知识与云端协作':'google-drive google-docs google-sheets google-slides google-drive-comments curate-project-memory maintain-space manage-schedules organize-space write-page write-like-me humanizer sites sites-remix',
'思考与创意':'consciousness-council dhdna-profiler what-if-oracle',
'生活与支付':'1688-shopping-advisor alipay-authenticate-wallet alipay-payment-skill pets create-pet update-pet',
'技能与环境管理':'find-skill openai-docs skill-creator skill-installer plugin-management',
}
CATMAP={s:cat for cat,names in CATS.items() for s in names.split()}
CATMAP.update({'review-agent':'开发与自动化','playwright-trace':'开发与自动化','markdown-mermaid-writing':'绘图与视觉设计','web-search':'文献与科研写作','happy-figure-skill':'绘图与视觉设计','zotero-literature-visualizer':'文献与科研写作'})
def category(name,folder,plugin=''):
    if plugin=='data-analytics':return '数据分析与机器学习'
    if plugin=='superpowers':return '开发与自动化'
    if plugin=='openai-templates' or name.startswith('artifact-template-'):return '文档与演示'
    return CATMAP.get(folder,CATMAP.get(name.split(':')[-1],'其他与参考'))

session=readj(DATA/'session-skills.json',[])
session_meta=readj(DATA/'session-skills-meta.json',{})
try:
    session_observed=dt.datetime.fromisoformat((session_meta.get('observedAt') or session_meta.get('capturedAt') or '').replace('Z','+00:00'))
    session_fresh=abs((dt.datetime.now(LOCAL_TZ)-session_observed).total_seconds())<86400
except (ValueError,TypeError):session_fresh=False
host_response=readj(DATA/'host-skills-list.json',{})
host_groups=host_response.get('result',{}).get('data',[])
host_skills=[x for group in host_groups for x in group.get('skills',[])]
session_map={norm(x['path']):x for x in session}; host_map={norm(x['path']):x for x in host_skills}
config=tomllib.loads((CODEX/'config.toml').read_text(encoding='utf-8-sig'))
plugin_response=readj(DATA/'host-plugin-list.json',{}).get('result',{})
host_plugins={p['id']:p for m in plugin_response.get('marketplaces',[]) for p in m.get('plugins',[])}
tools=readj(DATA/'session-tools.json',[])
current_tools=readj(DATA/'session-tools-final.json',tools)

# Discover exact skill documents, including explicitly labelled reference variants.
files={}; root_reports=[]
for origin,p in ROOTS:
    paths=[]
    if p.exists():
        r=subprocess.run(['rg','--files','--hidden','-g','SKILL.md','-g','!node_modules/**','-g','!.git/**',str(p)],
                         capture_output=True,text=True,encoding='utf-8',creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
        paths=[pathlib.Path(x) for x in r.stdout.splitlines()]
        for f in paths:files[norm(f)]=(f,origin)
    root_reports.append({'path':posix(p),'origin':origin,'exists':p.exists(),'skillFiles':len(paths)})
for s in session+host_skills:
    p=pathlib.Path(s['path'])
    if norm(p) not in files and p.exists():
        files[norm(p)]=(p,'主程序发现')
        root_reports.append({'path':posix(p.parent),'origin':'主程序发现','exists':True,'skillFiles':1})

old=readj('F:/skills试用/outputs/skill-runtime-audit-20261028/runtime-results.json',{})
oldmap={norm(s['path']):s for s in old.get('entries',[])}
old_catalog=readj('F:/skills试用/outputs/skill-runtime-audit-20261028/catalog-at-start.json',{}).get('items',[])
old_summaries={norm(s['path']):s for s in old_catalog if s.get('type')=='skill' and s.get('path')}
summary_overrides=readj(DATA/'summaries-zh.json',{})
manifest=readj(CODEX/'skill-runtimes/manifest.json',{})
bindings={norm(s['skillPath']):s for s in manifest.get('bindings',[])}
skills=[]; docs={}
for key,(p,origin) in sorted(files.items()):
    rawbytes=p.read_bytes();raw=rawbytes.decode('utf-8-sig');fm,valid=frontmatter(raw)
    historical_ss=session_map.get(key);ss=historical_ss if session_fresh else None;hh=host_map.get(key);folder=p.parent.name;plugin='';version='';market=''
    if origin=='插件 Skill':
        parts=p.relative_to(CODEX/'plugins/cache').parts
        market,plugin,version=parts[:3]
    plugin_key=plugin+'@'+market if plugin else ''
    hp=host_plugins.get(plugin_key,{})
    plugin_enabled=bool(plugin and hp.get('installed') and hp.get('enabled') and hp.get('localVersion')==version)
    enabled=hh.get('enabled') if hh else (True if ss or plugin_enabled else None)
    selectors={x for x in [ss.get('name') if ss else None,hh.get('name') if hh else None,fm.get('name'),plugin+':'+fm.get('name','')] if x}
    explicit_disabled=any(not c.get('enabled',True) and ((c.get('name') is not None and c['name'] in selectors) or (c.get('path') is not None and norm(c['path'])==key)) for c in config.get('skills',{}).get('config',[]))
    if explicit_disabled or enabled is False or hp.get('enabled') is False: visibility='disabled'
    elif ss: visibility='session'
    elif hh and enabled: visibility='host'
    elif plugin_enabled: visibility='host'
    elif origin=='参考归档': visibility='reference'
    else:visibility='disk'
    name=(ss or hh or fm).get('name',folder)
    if plugin and ':' not in name:name=plugin+':'+name
    source_id=sid(p)
    # Keep line positions when masking actual credential-like assignments, if any.
    redacted=[];lines=raw.splitlines()
    for i,line in enumerate(lines):
        if re.search(r'(?:sk-[A-Za-z0-9_-]{24,}|-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----)',line):
            lines[i]='[本行包含疑似凭据，离线副本已遮蔽；本机原文件未修改]';redacted.append(i+1)
    display='\n'.join(lines)+ ('\n' if raw.endswith('\n') else '')
    docs[source_id]=display
    (DIST/'sources'/f'{source_id}-SKILL.md').write_bytes(display.encode('utf-8'))
    # Literal Markdown links only: code examples and glob patterns are not broken-file verdicts.
    links=[]; in_fence=False
    for i,line in enumerate(raw.splitlines(),1):
        if re.match(r'^\s*(```|~~~)',line):in_fence=not in_fence;continue
        if in_fence:continue
        for mm in re.finditer(r'(?<!!)\[([^\]]+)\]\(([^)]+)\)',line):
            label,target=mm.groups();target=target.strip('<> ').split(' "')[0]
            if re.match(r'(?:https?|mailto|data|skill|plugin|app):',target) or target.startswith('#'):continue
            target=unquote(target.split('#')[0])
            if not target or any(c in target for c in '*{}<>$'):continue
            dest=pathlib.Path(target) if re.match(r'^[A-Za-z]:[\\/]',target) else p.parent/target
            links.append({'line':i,'label':label,'target':target,'path':posix(dest),'exists':dest.exists(),'skillId':sid(dest) if dest.name.lower()=='skill.md' and dest.exists() else None})
    history=oldmap.get(key)
    historical=None
    if history:
        historical={k:history.get(k) for k in ['status','testedMode','reason','blockers','testLevel']}
        historical['date']=old.get('generatedAt');historical['currentValidation']=False
    runtime=[]
    for rt in bindings.get(key,{}).get('routes',[]):
        record={k:rt[k] for k in ['mode','python','node','cwd','entrypoint','limit'] if k in rt}
        record['pathChecks']=[{'path':v,'exists':pathlib.Path(v).exists()} for k,v in record.items() if k in ['python','node','cwd','entrypoint'] and isinstance(v,str)]
        runtime.append(record)
    item={'id':source_id,'name':name,'bareName':fm.get('name',folder),'folder':folder,'description':(ss or hh or fm).get('description',''),
          'category':category(fm.get('name',folder),folder,plugin),'origin':origin,'path':posix(p),'sha256':digest(rawbytes),
          'bytes':len(rawbytes),'lineCount':len(lines),'modified':dt.datetime.fromtimestamp(p.stat().st_mtime,LOCAL_TZ).isoformat(),
          'visibility':visibility,'sessionVisible':bool(ss),'sessionSnapshotVisible':bool(historical_ss),'hostVisible':bool(hh),'installedPluginVisible':plugin_enabled,'enabled':enabled,
          'plugin':plugin,'pluginId':plugin_key,'version':version,'frontmatterValid':valid,'links':links,
          'missingLinks':sum(not x['exists'] for x in links),'runtimeBindings':runtime,'historical':historical,
          'redactedLines':redacted,'snapshotSha256':digest(display.encode('utf-8')),'references':[],'workflow':False,'workflowEvidence':[]}
    prior_summary=old_summaries.get(key,{})
    prior_fm,_=frontmatter(prior_summary.get('content',''))
    compatible=prior_fm.get('description','').strip()==fm.get('description','').strip()
    item['summary']=summary_overrides.get(name,summary_overrides.get(folder,prior_summary.get('summary') if compatible else None)) or item['description']
    if folder=='huashu-design':
        referenced=set(re.findall(r'(?:references|assets|scripts|demos)/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+',raw))
        required=sorted(referenced-{'assets/google.svg','assets/xxx.jsx','references/xxx.md','scripts/xxx.sh'})
        item['companions']={'requiredCount':len(required),'foundCount':sum((p.parent/x).exists() for x in required),'missing':[x for x in required if not (p.parent/x).exists()],
            'directories':{x:(p.parent/x).is_dir() for x in ['references','assets','scripts','demos']},'provenance':readj(p.parent/'.repair-source.json')}
    skills.append(item)
byid={s['id']:s for s in skills};bypath={norm(s['path']):s for s in skills}

# Match named skill references against actual catalog identities, not packages/scripts.
aliases=collections.defaultdict(list)
for s in skills:
    for alias in {s['name'],s['bareName'],s['folder']}:
        if len(alias)>2:aliases[alias.lower()].append(s)
def resolve(alias,owner):
    options=[x for x in aliases.get(alias.lower(),[]) if x['id']!=owner['id']]
    options.sort(key=lambda x:(x['visibility'] not in ['session','host'],x['plugin']!=owner['plugin'],-len(os.path.commonpath([norm(x['path']),norm(owner['path'])])),x['origin']=='参考归档'))
    return options[0] if options else None
def add_ref(owner,target,label,line,quote,kind,review='current-main-md'):
    if target and target['id']==owner['id']:return
    identity=(target['id'] if target else label.lower(),line)
    existing=next((r for r in owner['references'] if (r.get('targetId') or r['target'].lower(),r['line'])==identity),None)
    rec={'target':target['name'] if target else label,'targetId':target['id'] if target else None,'line':line,'quote':quote,'kind':kind,'review':review,
         'targetVisibility':target['visibility'] if target else 'unresolved'}
    if not existing:owner['references'].append(rec)
    elif {'mention':0,'candidate':1,'reference':2,'handoff':3,'call':4}.get(kind,0)>{'mention':0,'candidate':1,'reference':2,'handoff':3,'call':4}.get(existing['kind'],0):existing.update(rec)

for s in skills:
    lines=docs[s['id']].splitlines();current_section=''
    for idx,line in enumerate(lines,1):
        if line.startswith('#'):current_section=line
        candidates=[]
        # Backticked skill identifiers, qualified names, and literal SKILL.md links.
        for token in re.findall(r'`([^`\n]+)`',line):
            trimmed=token.strip().lower()
            if trimmed in aliases:candidates.append((token,resolve(token,s)))
            elif re.fullmatch(r'(?:[a-z][a-z0-9]*:)?[a-z][a-z0-9]*(?:-[a-z0-9]+)+',trimmed) and re.search(r'\bskills?\b|技能',line,re.I):candidates.append((token,None))
        for link in s['links']:
            if link['line']==idx and link.get('skillId'):
                t=byid.get(link['skillId'])
                if t:
                    candidates.append((t['name'],t))
                    add_ref(s,t,t['name'],idx,line,'reference')
        # Exact named skills outside code spans only with an explicit skill cue.
        if re.search(r'\bskills?\b|技能|invoke|调用|route to|交给',line,re.I):
            for alias in aliases:
                if len(alias)<5:continue
                if '-' not in alias and ':' not in alias and not re.search(r'\$'+re.escape(alias)+r'\b|\b'+re.escape(alias)+r'\s+(?:skills?|技能)\b',line,re.I):continue
                if re.search(r'(?<![a-zA-Z0-9_/-])'+re.escape(alias)+r'(?![a-zA-Z0-9_/-])',line,re.I):candidates.append((alias,resolve(alias,s)))
        for label,t in candidates:
            if t and t['id']==s['id']:continue
            if label.lower() in [s['name'].lower(),s['bareName'].lower(),s['folder'].lower()]:continue
            context=line+' '+current_section
            cue=bool(re.search(r'\bskills?\b|技能|SKILL\.md|REQUIRED SUB-SKILL',context,re.I))
            action=bool(re.search(r'\b(use|invoke|load|read|call|route|delegate|compose|orchestrat\w*|follow|dispatch|first|then|handoff|paired|hand off)\b|调用|转交|交给|路由|先用|必须.*读|选用|配合|使用|转到|委派|组合|切换',context,re.I))
            kind='candidate' if cue and action else 'mention'
            add_ref(s,t,label,idx,line,kind)

# Prior evidence is only carried forward after its quotation is located in current source.
# This does not carry forward runtime validation, and does not infer unmentioned dependencies.
previous=readj('F:/skills试用/outputs/skill-workflow-atlas-web-20261028/src/main-md-audit.json',[])
for row in previous:
    owner=bypath.get(norm(row.get('source','')))
    if not owner or not row.get('eligible'):continue
    raw=docs[owner['id']]
    for call in row.get('calls',[]):
        quote=call.get('quote','').replace('\r\n','\n')
        if not quote or quote not in raw:continue
        line=raw[:raw.index(quote)].count('\n')+1
        target=bypath.get(norm(call.get('targetSource',''))) or resolve(call.get('name',''),owner)
        if not target:continue
        add_ref(owner,target,call['name'],line,quote,'call','quotation-rechecked')
        if target['visibility'] in ['session','host']:
            owner['workflow']=True
            owner['workflowEvidence'].append({'targetId':target['id'],'line':line,'quote':quote})

overrides=readj(DATA/'reference-review.json',{})
for s in skills:
    # A version/path change alone does not invalidate an unchanged reviewed quotation.
    for evidence in overrides.get('_quotes',[]):
        if evidence['owner']!=s['name'] or evidence.get('origin')!=s['origin']:continue
        quote=evidence['quote']; raw=docs[s['id']]
        if not quote or quote not in raw:continue
        line=raw[:raw.index(quote)].count('\n')+1
        add_ref(s,resolve(evidence['target'],s),evidence['target'],line,quote,evidence['kind'],'quotation-rechecked')
        for ref in s['references']:
            if ref['line']==line and ref['target']==evidence['target']:
                ref.update(kind=evidence['kind'],review='quotation-rechecked')
    expected=overrides.get('_sourceHashes',{}).get(s['id'])
    owner_review=overrides.get(s['name'],{}) if expected==s['sha256'] else {}
    for extra in overrides.get('_additional',[]):
        if extra['owner']!=s['name'] or expected!=s['sha256']:continue
        if extra.get('ownerId') and extra['ownerId']!=s['id']:continue
        line=extra['line'];source_lines=docs[s['id']].splitlines()
        if line<1 or line>len(source_lines):continue
        quote=source_lines[line-1]
        if extra['target'].split(':')[-1].lower() in quote.lower():
            add_ref(s,resolve(extra['target'],s),extra['target'],line,quote,extra['kind'],'manual-current-main-md')
    for ref in s['references']:
        decision=owner_review.get(str(ref['line'])+'|'+ref['target'],owner_review.get(ref['target']))
        if decision:
            ref['kind']=decision
            ref['review']='manual-current-main-md'
    # A workflow needs at least one checked call to an independently exposed skill.
    for r in s['references']:
        if r['kind']=='call' and r['targetVisibility'] in ['session','host']:
            s['workflow']=True
    s['references'].sort(key=lambda r:(r['line'],r['target']))
    s['explicitReferences']=sum(r['kind'] in ['call','handoff','reference'] for r in s['references'])
    s['candidateReferences']=sum(r['kind']=='candidate' for r in s['references'])

# Plugins: include installed entries and physically cached entries, never the marketplace catalog.
plugins=[]
PLUGIN_CATEGORIES={
 'documents':'文档与演示','pdf':'文档与演示','spreadsheets':'文档与演示','presentations':'文档与演示','template-creator':'文档与演示','openai-templates':'文档与演示','latex':'文档与演示',
 'cowart':'视觉与画布','visualize':'视觉与画布','remotion':'视觉与画布','data-analytics':'数据分析','zotero':'文献与科研',
 'google-drive':'云端协作','gmail':'沟通与日程','google-calendar':'沟通与日程','pages':'知识与记忆','project-memory-core':'知识与记忆',
 'github':'开发与环境','superpowers':'开发与环境','plugin-management':'开发与环境','codex-app-tools':'开发与环境','defense-factory':'开发与环境',
 'browser':'浏览器与桌面','chrome':'浏览器与桌面','computer-use':'浏览器与桌面','unified-computer-use':'浏览器与桌面','sites':'网站与发布','write-like-me':'写作与表达','work-pets':'创意与宠物'}
cache=CODEX/'plugins/cache'
plugin_paths={}
for p in cache.glob('*/*/*/.codex-plugin/plugin.json'):
    rel=p.relative_to(cache).parts;pid=rel[1]+'@'+rel[0]
    plugin_paths.setdefault(pid,[]).append(p)
for pid in sorted(set(host_plugins)|set(plugin_paths)):
    hp=host_plugins.get(pid,{})
    manifests=plugin_paths.get(pid,[])
    selected=next((p for p in manifests if p.parts[-3]==hp.get('localVersion')),None) or (manifests[-1] if manifests else None)
    pm=readj(selected,{}) if selected else {}
    folder=selected.parent.parent if selected else None
    iface=pm.get('interface') or hp.get('interface') or {}
    pname=hp.get('name') or pm.get('name') or pid.split('@')[0]
    simplify=lambda v:re.sub(r'[^a-z0-9]','',v.lower())
    tool_matches=[t for t in current_tools if any(simplify(x)==simplify(pname) for x in re.findall(r'plugin `([^`]+)`',t.get('description',''),re.I))]
    tool_prefix={'codex-app-tools':'mcp__codex_app__','google-drive':'mcp__codex_apps__google_drive_','google-calendar':'mcp__codex_apps__google_calendar_',
                 'github':'mcp__codex_apps__github_','gmail':'mcp__codex_apps__gmail_','pages':'mcp__codex_apps__chatgpt_space_',
                 'sites':'mcp__codex_apps__sites_','defense-factory':'mcp__codex_apps__codex_security_cloud_','cowart':'mcp__cowart_mcp__',
                 'plugin-management':'mcp__codex_apps__plugin_management_','data-analytics':'mcp__data__'}.get(pname)
    if tool_prefix:tool_matches=[t for t in current_tools if t['name'].startswith(tool_prefix)]
    if pname=='data-analytics':tool_matches=[t for t in current_tools if t['name'].startswith('mcp__data__')]
    if pname=='spreadsheets':tool_matches += [t for t in current_tools if t['name'].startswith('mcp__artifact_session__')]
    if pname=='unified-computer-use':tool_matches = [t for t in current_tools if t['name'].startswith('mcp__cua_repl__')]
    ps=[s for s in skills if s['pluginId']==pid]
    logo=None
    for loc in [iface.get('logo'),iface.get('composerIcon')]:
        if not loc:continue
        icon=pathlib.Path(loc) if pathlib.Path(loc).is_absolute() else (folder/loc if folder else None)
        if icon and icon.exists() and icon.suffix.lower() in ['.svg','.png','.jpg','.webp']:
            mime={'.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp'}[icon.suffix.lower()]
            if icon.stat().st_size<250000:logo='data:'+mime+';base64,'+base64.b64encode(icon.read_bytes()).decode();break
    manifest_summary={k:pm.get(k) for k in ['name','version','description','skills'] if k in pm}
    plugins.append({'id':pid,'name':pname,'displayName':iface.get('displayName') or pname,'description':iface.get('shortDescription') or pm.get('description',''),
                    'installed':hp.get('installed'),'enabled':hp.get('enabled'),'availability':hp.get('availability'),'disabledReason':hp.get('disabledReason'),
                    'version':hp.get('localVersion') or pm.get('version'),'marketplace':pid.split('@')[-1],
                    'category':PLUGIN_CATEGORIES.get(pname,iface.get('category') or '未标注'),'manifestCategory':iface.get('category'),'path':posix(folder) if folder else None,'manifestPath':posix(selected) if selected else None,
                    'manifest':manifest_summary,'cachedVersions':[p.parts[-3] for p in manifests],
                    'skillIds':[s['id'] for s in ps],'sessionSkillCount':sum(s['sessionVisible'] for s in ps),
                    'tools':[t['name'] for t in tool_matches],'logo':logo,'runtime':'未逐项执行业务操作'})

probe_map={x['name']:x for x in readj(DATA/'mcp-probes.json',[])}
probe_labels={
 'comsol_docs':('passed','只读调用成功','文档库统计返回 62,984 个片段、19,032 个来源；仅证明检索数据库响应。'),
 'node_repl':('passed','最小执行成功','JavaScript 算术探针返回 4；仅证明基础执行通道。'),
 'comsol_gui':('not-ready','应用未就绪','状态接口有响应，但没有 COMSOL 进程、窗口或 Java Shell。'),
 'blender':('not-ready','连接未就绪','状态工具返回无法连接 Blender；未启动 Blender 或改动场景。')}
mcp=[]
MCP_CATEGORIES={'node_repl':'代码运行','blender':'三维创作','comsol_gui':'仿真与建模','comsol_multiphysics':'仿真与建模','comsol_docs':'文档检索','bgpt':'文献检索','shopping_1688':'购物服务'}
for name,cfg in config.get('mcp_servers',{}).items():
    tool_start=[t['name'] for t in tools if t['name'].startswith('mcp__'+name+'__')]
    tool_end=[t['name'] for t in current_tools if t['name'].startswith('mcp__'+name+'__')]
    command=cfg.get('command');cwd=cfg.get('cwd');url=cfg.get('url')
    state,label,note=('unverified','业务调用未验证','配置和工具可见性已检查，未执行该服务的业务操作。')
    evaluation=probe_map.get(name,{}).get('evaluation')
    if evaluation:state,label,note=evaluation['status'],evaluation['statusLabel'],evaluation['note']
    probe_stamp=probe_map.get(name,{}).get('checkedAt','')
    try:probe_date=dt.datetime.fromisoformat(probe_stamp.replace('Z','+00:00')).astimezone(LOCAL_TZ).date().isoformat()
    except ValueError:probe_date=''
    if evaluation and probe_date!=CAPTURED_AT[:10]:
        state,label,note='unverified','历史探针 · 当前未重测',f'历史检查日期 {probe_date or "未知"}。'+note+' 当前运行状态不确定。'
    if not cfg.get('enabled',True):state,label='disabled','配置禁用'
    if tool_start and not tool_end:note+=' 本轮开始时存在工具，后续会话移除了该命名空间；当前可用性不确定。'
    mcp.append({'id':name,'name':name,'category':MCP_CATEGORIES.get(name,'其他服务'),'source':'config.toml','transport':'HTTP' if url else 'stdio','enabled':cfg.get('enabled',True),
                'command':command,'commandExists':pathlib.Path(command).exists() if command and pathlib.Path(command).is_absolute() else (bool(shutil.which(command)) if command else None),
                'cwd':cwd,'cwdExists':pathlib.Path(cwd).exists() if cwd else None,'endpointHost':urlsplit(url).hostname if url else None,
                'environmentVariableNames':list(cfg.get('env',{})),'tools':tool_end,'initialToolCount':len(tool_start),'currentToolCount':len(tool_end),
                'status':state,'statusLabel':label,'note':note,'probe':probe_map.get(name)})
# Tool namespaces contributed by plugins/host are a separate view, not extra config servers.
groups=collections.defaultdict(list)
for t in current_tools:
    n=t['name']
    if n.startswith('mcp__'):groups[n.split('__')[1]].append(n)
namespaces=[{'name':n,'toolCount':len(ts),'tools':ts,'configured':n in config.get('mcp_servers',{})} for n,ts in sorted(groups.items())]

runtime_checks=[]
runtime_probes={x['name']:x for x in readj(DATA/'runtime-probes.json',{}).get('checks',[])}
for e in manifest.get('environments',[]):
    p=e.get('python') or e.get('node')
    runtime_checks.append({'name':e['name'],'kind':e.get('kind'),'path':p,'exists':pathlib.Path(p).exists() if p else None,
                          'historicalStatus':e.get('status'),'historicalDate':manifest.get('generatedAt'),'currentRun':bool(runtime_probes.get(e['name'])),'probe':runtime_probes.get(e['name'])})
active=[s for s in skills if s['visibility'] in ['session','host']]
issues=[]
for s in skills:
    if s['missingLinks'] and s['visibility'] in ['session','host']:
        issues.append({'type':'missing-links','id':s['id'],'name':s['name'],'severity':'review','description':f"{s['missingLinks']} 个主文件中的字面 Markdown 本地链接未找到；不等同于整个 skill 不可用。"})
    if not s['frontmatterValid']:issues.append({'type':'frontmatter','id':s['id'],'name':s['name'],'severity':'review','description':'未解析到完整 name/description，请查看原文。'})
    if s.get('companions',{}).get('missing'):issues.append({'type':'missing-support','id':s['id'],'name':s['name'],'severity':'review','description':f"主文件仍有 {len(s['companions']['missing'])} 个实际配套路径未找到。"})
by_bare=collections.defaultdict(list)
for s in active:by_bare[s['bareName'].lower()].append(s)
for name,ss in by_bare.items():
    if len(ss)>1:
        for s in ss:
            suffix='Zotero' if 'zotero-agent-' in s['path'] else '科研工具包' if '/scientific-skills/' in s['path'] else (f"v{s['version']} · {'会话' if s['sessionVisible'] else '主程序'}" if s['plugin'] else s['origin'])
            s['displayName']=s['name']+' · '+suffix
        issues.append({'type':'duplicate-name','id':ss[0]['id'],'ids':[s['id'] for s in ss],'name':ss[0]['bareName'],'severity':'info','description':'原始入口同名；网页已用来源区分显示名，保留原名与完整路径。'})

atlas={'schemaVersion':1,'capturedAt':CAPTURED_AT,
 'auditDate':CAPTURED_AT[:10],'title':'本机能力图谱','roots':root_reports,'skills':skills,'documents':docs,'plugins':plugins,'mcp':mcp,'namespaces':namespaces,'issues':issues,'runtimeChecks':runtime_checks,
 'observations':{'sessionSkills':readj(DATA/'session-skills-meta.json',{}),'sessionTools':readj(DATA/'session-tools-meta.json',{}),'hostSkills':{'capturedAt':host_response.get('_capturedAt')},'hostPlugins':{'capturedAt':readj(DATA/'host-plugin-list.json',{}).get('_capturedAt')},'runtimeChecks':{'capturedAt':readj(DATA/'runtime-probes.json',{}).get('checkedAt')}},
 'maintenance':{'canonicalEntry':'打开分类网页.html','canonicalRoute':'#relations','policy':'后续在当前工程和固定入口上持续更新；日期只用于快照和备份。'},
 'summary':{'skillDocuments':len(skills),'sessionSkills':sum(s['sessionVisible'] for s in skills),'hostSkills':len(host_skills),'activeSkills':len(active),
            'disabledSkills':sum(s['visibility']=='disabled' for s in skills),'referenceSkills':sum(s['visibility']=='reference' for s in skills),'diskOnlySkills':sum(s['visibility']=='disk' for s in skills),
            'installedPlugins':sum(p['installed'] is True for p in plugins),'enabledPlugins':sum(p['installed'] is True and p['enabled'] is True for p in plugins),'cachedPluginEntries':len(plugins),
            'configuredMcp':len(mcp),'toolNamespaces':len(namespaces),'currentTools':len(current_tools),
            'explicitReferenceSkills':sum(s['explicitReferences']>0 for s in active),'workflowSkills':sum(s['workflow'] for s in active),'candidateReferenceSkills':sum(s['candidateReferences']>0 for s in active)},
 'boundaries':['范围为当前用户和当前项目的标准技能目录、插件缓存、主程序目录与指定参考归档；不是对所有硬盘中任意备份的穷尽搜索。',
 '状态分别来自磁盘、主程序 skills/list 与 plugin/list、本次聊天注入清单、只读探针；目录存在不等于能够完整运行。',
 'SKILL.md 指向关系仅取主文件正文及行号。普通库名、脚本、角色和内部阶段不算独立 skill 调用。',
 '明确指向包含调用、组合、转交和显式交叉引用；仅有建议、范围退出的转交不会被自动标为独立技能编排。',
 '原文是本轮只读快照，文件路径与 SHA-256 可用于核对。快照不会自动追踪后续修改。',
 '2026-10-28 的运行结果只作为历史记录展示，本轮未重跑整套科学计算或外部业务。']}
from environment_catalog import attach as attach_environment, collect as collect_environment
environment = readj(DATA/'environment-catalog.json') or collect_environment(DATA)
attach_environment(atlas, environment)
(DATA/'atlas.json').write_text(json.dumps(atlas,ensure_ascii=False,indent=2),encoding='utf-8')
# Compact review worklist. Full original documents remain in the reader.
work=[]
for s in skills:
    if s['visibility'] not in ['session','host']:continue
    refs=[r for r in s['references'] if r['kind']=='candidate']
    if refs:work.append({'name':s['name'],'id':s['id'],'references':refs})
(DATA/'reference-candidates.json').write_text(json.dumps(work,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps(atlas['summary'],ensure_ascii=False,indent=2))
print('candidate owners',len(work),'candidate refs',sum(len(w['references']) for w in work))
