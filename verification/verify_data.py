import hashlib,json,pathlib,collections,re,argparse
parser=argparse.ArgumentParser(description='Verify the page snapshot, optionally against currently installed source files.')
parser.add_argument('--snapshot-only',action='store_true',help='Validate a UI rebuild against its existing snapshot without requiring historical plugin paths to remain installed.')
args=parser.parse_args()
R=pathlib.Path(__file__).resolve().parents[1]
a=json.loads((R/'data/atlas.json').read_text(encoding='utf-8'))
translation_file=R/'data/translations-zh.json'
if translation_file.exists():a['translations']=json.loads(translation_file.read_text(encoding='utf-8'))
checks=[]
def check(name,ok,details=None):checks.append({'name':name,'passed':bool(ok),'details':details})
ids={s['id'] for s in a['skills']}
environment=a.get('environment',{})
env_rows=environment.get('cli',[])+environment.get('api',[])
check('environment snapshot matches the collector',environment==json.loads((R/'data/environment-catalog.json').read_text(encoding='utf-8')))
check('CLI and API counts match summary',len(environment.get('cli',[]))==a['summary'].get('cliCommands') and len(environment.get('api',[]))==a['summary'].get('apiEntries'))
check('environment identifiers distinct from skills',len({r['id'] for r in env_rows})==len(env_rows) and not ids.intersection(r['id'] for r in env_rows))
check('environment sources and session timestamps available',bool(environment.get('methodsObservedAt')) and all(r['evidence'] and r['status'] for r in env_rows))
check('unique skill document ids',len(ids)==len(a['skills']))
check('all documents embedded',ids==set(a['documents']))
check('all visibility buckets reconcile',sum(a['summary'][k] for k in ['activeSkills','disabledSkills','referenceSkills','diskOnlySkills'])==a['summary']['skillDocuments'])
check('session catalogue count',sum(s['sessionVisible'] for s in a['skills'])==a['summary']['sessionSkills'])
check('plugin installed count',sum(p['installed'] is True for p in a['plugins'])==a['summary']['installedPlugins'])
check('plugin enabled count',sum(p['installed'] is True and p['enabled'] is True for p in a['plugins'])==a['summary']['enabledPlugins'])
reference_count=0;source_errors=[];link_errors=[];quote_errors=[]
for s in a['skills']:
    if not args.snapshot_only:
        try:
            raw=pathlib.Path(s['path']).read_bytes()
            if hashlib.sha256(raw).hexdigest()!=s['sha256']:source_errors.append(s['path'])
        except OSError as exc:source_errors.append({'path':s['path'],'error':type(exc).__name__})
    snapshot=(R/'dist/sources'/f"{s['id']}-SKILL.md").read_bytes()
    if hashlib.sha256(snapshot).hexdigest()!=s['snapshotSha256']:source_errors.append('snapshot:'+s['id'])
    lines=a['documents'][s['id']].splitlines()
    if len(lines)!=s['lineCount']:source_errors.append('lines:'+s['id'])
    for ref in s['references']:
        if ref.get('targetId') and ref['targetId'] not in ids:link_errors.append(ref)
        qlines=ref['quote'].splitlines();actual=lines[ref['line']-1:ref['line']-1+len(qlines)]
        if actual!=qlines:quote_errors.append({'owner':s['name'],'line':ref['line'],'target':ref['target']})
        if ref['kind'] in ['call','handoff','reference']:reference_count+=1
    workflow=any(ref['kind']=='call' and ref['targetVisibility'] in ['session','host'] for ref in s['references'])
    check('workflow evidence '+s['id'],s['workflow']==workflow)
check('snapshot hashes agree' if args.snapshot_only else 'live source and snapshot hashes agree',not source_errors,source_errors)
check('all reference targets resolve when marked found',not link_errors,link_errors)
check('all quotations match exact current main-file lines',not quote_errors,quote_errors)
pending=sum(bool(s['candidateReferences']) for s in a['skills'] if s['visibility'] in ['session','host'])
if args.snapshot_only:
    check('pending classification candidates are counted',pending==a['summary']['candidateReferenceSkills'])
else:
    check('no active unresolved classification candidates',not pending)
check('all runtime interpreter checks pass',len(a['runtimeChecks'])>=10 and all(x.get('probe',{}).get('ok') for x in a['runtimeChecks']))
check('audit date follows current scan',a['auditDate']==a['capturedAt'][:10])
check('fixed maintenance entry retained',a.get('maintenance',{}).get('canonicalEntry')=='打开分类网页.html')
for name in ['sessionSkills','sessionTools','hostSkills','hostPlugins','runtimeChecks']:
    check('observation timestamp '+name,bool(a.get('observations',{}).get(name,{}).get('capturedAt')))
translation_errors=[];fallbacks=0
for skill in a['skills']:
    tr=a.get('translations',{}).get(skill['id'],{})
    if tr.get('sourceSha256')!=skill['sha256'] or len(tr.get('text','').splitlines())!=skill['lineCount']:
        fallbacks+=1
        if not args.snapshot_only:translation_errors.append(skill['name'])
    elif hashlib.sha256(tr['text'].encode()).hexdigest()!=tr.get('sha256'):
        translation_errors.append('translation hash:'+skill['name'])
check('usable Chinese copies pass hash verification' if args.snapshot_only else 'all Chinese copies match current originals and line counts',not translation_errors,translation_errors)
translation_ids=set(a.get('translations',{}))
check('translation catalog matches source catalog',translation_ids<=ids if args.snapshot_only else translation_ids==ids)
check('no source copies missing',all((R/'dist/sources'/f'{i}-SKILL.md').exists() for i in ids))
html=(R/'dist/index.html').read_text(encoding='utf-8')
embedded=json.loads(re.search(r'<script id="atlas-data" type="application/json">(.*?)</script>',html,re.S).group(1))
check('single file data matches snapshot',embedded==a)
check('page has no embedded repair records','repairs' not in embedded)
check('no external script/style dependencies',not re.search(r'<script[^>]+src=|<link[^>]+href="(?!data:)',html,re.I))
check('launcher and dist identical',(R/'打开分类网页.html').read_bytes()==(R/'dist/index.html').read_bytes())
check('old audit not called current',all(not s['historical'].get('currentValidation') for s in a['skills'] if s['historical']))
out={'passed':all(x['passed'] for x in checks),'scope':'existing-snapshot' if args.snapshot_only else 'snapshot-and-live-sources','checks':len(checks),'failed':[x for x in checks if not x['passed']],'sourceDocuments':len(ids),'referenceQuotations':reference_count,'pendingClassificationSkills':pending,'originalLanguageFallbacks':fallbacks,'details':checks}
(R/'verification'/('snapshot-checks.json' if args.snapshot_only else 'data-checks.json')).write_text(json.dumps(out,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({k:v for k,v in out.items() if k!='details'},ensure_ascii=False,indent=2))
raise SystemExit(0 if out['passed'] else 1)
