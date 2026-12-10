"""Record source-bound editorial decisions after reviewing current main-file quotations."""
import json,pathlib
R=pathlib.Path(__file__).resolve().parent/'data'
a=json.loads((R/'atlas.json').read_text(encoding='utf-8'))
review={'_sourceHashes':{s['id']:s['sha256'] for s in a['skills']},'_additional':[]}
def setkind(owner,target,kind,line=None):
    review.setdefault(owner,{})[(str(line)+'|' if line else '')+target]=kind
for s in a['skills']:
    for ref in s['references']:
        if ref.get('review')=='manual-current-main-md':setkind(s['name'],ref['target'],ref['kind'],ref['line'])
        if ref['kind']=='candidate':setkind(s['name'],ref['target'],'mention',ref['line'])
        if s['plugin']=='data-analytics' and ref['target'].startswith('data-analytics:'):
            kind='reference' if ref['target']=='data-analytics:index' else 'call'
            setkind(s['name'],ref['target'],kind,ref['line'])
    if s['name']=='data-analytics:index':
        setkind(s['name'],'data-analytics:visualize-data','mention',82)
    if s['name']=='data-analytics:analyze-data-quality':setkind(s['name'],'data-analytics:validate-data','handoff',30)
    if s['name']=='data-analytics:publish-artifact-to-sites':setkind(s['name'],'data-analytics:build-report','reference',8)
    if s['name']=='data-analytics:visualize-data':
        setkind(s['name'],'data-analytics:build-report','handoff',8)
        setkind(s['name'],'data-analytics:build-dashboard','handoff',8)
        setkind(s['name'],'data-analytics:build-dashboard','reference',122)

calls={
'write-note':['analyze-figures'],
'visualize:visualize':['sites:sites'],
'data-analytics:market-sizing':['spreadsheets:Spreadsheets'],
'data-analytics:visualize-data':['visualize:visualize'],
'google-drive:google-sheets':['spreadsheets:Spreadsheets'],
'pages:manage-schedules':['pages:write-page','pages:maintain-space','pages:organize-space'],
'sites:sites-remix':['sites:sites'],
'superpowers:brainstorming':['superpowers:writing-plans'],
'superpowers:systematic-debugging':['superpowers:test-driven-development','superpowers:verification-before-completion'],
'superpowers:using-superpowers':['superpowers:brainstorming','superpowers:systematic-debugging'],
'superpowers:writing-plans':['superpowers:subagent-driven-development','superpowers:executing-plans'],
'template-creator:template-creator':['google-drive:google-drive','google-drive:google-docs','google-drive:google-slides','google-drive:google-sheets'],
'comp-chem-workflow':['hpc-submit','structure-prep'],
'hpc-submit':['rsess'],
'latex-posters':['svg-scientific-figures','imagegen'],
'markitdown':['svg-scientific-figures'],
'mlp':['deepmd'],
'peer-review':['svg-scientific-figures'],
'scholar-evaluation':['svg-scientific-figures','peer-review'],
'scientific-critical-thinking':['svg-scientific-figures'],
'citation-management':['svg-scientific-figures','literature-review'],
'literature-review':['svg-scientific-figures'],
'scientific-writing':['paper-lookup','web-search','venue-templates'],
'vaspkit':['vasp'],
'alipay-payment-skill':['alipay-authenticate-wallet'],
'cp2k':['hpc-submit'],
'gaussian':['hpc-submit','structure-prep'],
'gromacs':['hpc-submit'],
'lammps':['mlp'],
'vasp':['hpc-submit','structure-prep'],
}
handoffs={
'google-drive:google-slides':['presentations:Presentations'],
'work-pets:pets':['work-pets:create-pet','work-pets:update-pet'],
'spreadsheets:excel-live-control':['spreadsheets:Spreadsheets'],
'office-academic-skill':['research-writing-skill'],
'pptx-posters':['latex-posters'],
'research-writing-skill':['office-academic-skill','scientific-toolkit-skill'],
'sci-html':['sci-ppt'],
'scientific-toolkit-skill':['office-academic-skill','research-writing-skill'],
'alipay-authenticate-wallet':['alipay-payment-skill'],
'gromacs':['comp-chem-workflow'],
'structure-prep':['vasp','gaussian','gromacs','lammps'],
'timesfm-forecasting':['statsmodels','aeon','scikit-learn'],
'vasp':['lobster'],
}
references={
'superpowers:writing-skills':['superpowers:test-driven-development'],
'superpowers:writing-plans':['superpowers:using-git-worktrees'],
'markdown-mermaid-writing':['scientific-writing','svg-scientific-figures','literature-review'],
'flutter-reviewer':['flutter-dart-code-review'],
}
for table,kind in [(calls,'call'),(handoffs,'handoff'),(references,'reference')]:
    for owner,targets in table.items():
        for s in a['skills']:
            if s['name']!=owner:continue
            for ref in s['references']:
                if ref['target'] in targets:setkind(owner,ref['target'],kind,ref['line'])
# Scoped exceptions: statements about naming, libraries, or forbidden calls are not invocation edges.
for target in ['google-drive:google-docs','google-drive:google-slides','google-drive:google-sheets','imagegen','product-design']:
    setkind('template-creator:template-creator',target,'mention',30)
setkind('vaspkit','vasp','reference',8)
setkind('superpowers:using-superpowers','superpowers:systematic-debugging','reference',28)
for target in ['comp-chem-workflow','review-response']:
    setkind('research-orchestrator',target,'mention',9)
for target in ['structure-prep','ovito','report']:
    setkind('research-orchestrator',target,'reference',15)
for line in [496,510]:setkind('alipay-authenticate-wallet','alipay-payment-skill','reference',line)
for target,line in [('statsmodels',562),('statsmodels',564),('matplotlib',580),('scientific-visualization',580),('exploratory-data-analysis',584)]:
    setkind('timesfm-forecasting',target,'reference',line)
for target,line in [('huashu-gpt-image',241),('huashu-gpt-image',275),('huashu-gpt-image',282),('frontend-design',22)]:
    review['_additional'].append({'owner':'huashu-design','target':target,'line':line,'kind':'handoff' if target=='frontend-design' else ('reference' if line==282 else 'call')})
for s in a['skills']:
    if s['visibility'] not in ['session','host']:continue
    for i,line in enumerate(a['documents'][s['id']].splitlines(),1):
        if s['name']=='literature-review' and s['origin']=='用户 Skill':
            for target in ['parallel-web','gget','bioservices','datacommons-client','pydeseq2','scanpy','anndata','biopython','matplotlib','seaborn','brand-guidelines','internal-comms']:
                if (target+' skill' in line or (590<i<630 and '**'+target+'**' in line) or (i==16 and target in line)):
                    review['_additional'].append({'owner':s['name'],'ownerId':s['id'],'target':target,'line':i,'kind':'call' if target=='parallel-web' and i in [16,85] else 'reference'})
        if s['name']=='svg-scientific-figures' and i==3:
            review['_additional'].append({'owner':s['name'],'target':'scientific-diagram-generation','line':i,'kind':'reference'})
# Markdown section headings can be cross-references, not calls; keep exact quotations inspectable.
for s in a['skills']:
    if s['name']=='huashu-design':continue
    for ref in s['references']:
        key=str(ref['line'])+'|'+ref['target']
        if ref['quote'].lstrip().startswith('#') and review.get(s['name'],{}).get(key)=='call':
            setkind(s['name'],ref['target'],'reference',ref['line'])
(R/'reference-review.json').write_text(json.dumps(review,ensure_ascii=False,indent=2),encoding='utf-8')
print('review decisions',sum(len(v) for k,v in review.items() if not k.startswith('_')))
