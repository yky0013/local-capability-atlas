"""A self-contained, invented dataset for an offline checkout of the atlas."""
import hashlib

def make_snapshot():
    date = '2026-12-10T00:00:00+00:00'
    catalog = {
        'exploratory-data-analysis':'查看实验数据的结构和缺失值。','statistical-analysis':'汇总重复实验并估计区间。',
        'scientific-figure-making':'将数据整理成论文图。','comsol-model-engineering':'整理仿真模型和结果。',
        'matplotlib':'绘制坐标图。','scientific-visualization':'比较多个工况的图件。',
        'research-writing-skill':'整理研究问题和证据。','svg-scientific-figures':'绘制可编辑示意图。',
        'good-story':'确定图件要传达的结论。','happy-figure-skill':'撰写图形摘要提示词。','imagegen':'生成位图草图。'}
    docs, skills = {}, []
    for name, summary in catalog.items():
        key = 'demo-'+name
        text = '# '+name+'\n\n'+summary+'\n'
        if name == 'research-writing-skill':
            text += '\n此示例将图示绘制转交给 svg-scientific-figures。\n'
        docs[key] = text
        sha = hashlib.sha256(text.encode()).hexdigest()
        skills.append(dict(id=key,name=name,bareName=name,folder=name,summary=summary,description=summary,
            path='demo/skills/'+name+'/SKILL.md',category='科研示例',origin='演示数据',visibility='host',
            sha256=sha,snapshotSha256=sha,bytes=len(text.encode()),lineCount=len(text.splitlines()),modified=date,
            historical=None,frontmatterValid=True,redactedLines=[],links=[],missingLinks=[],runtimeBindings=[],
            references=[],explicitReferences=0,workflow=False,candidateReferences=0))
    owner=next(s for s in skills if s['name']=='research-writing-skill')
    owner['explicitReferences']=1
    owner['references']=[dict(kind='handoff',target='svg-scientific-figures',targetId='demo-svg-scientific-figures',
        targetVisibility='host',line=5,quote=docs[owner['id']].splitlines()[-1])]
    def entry(kind, name, group, ident):
        return dict(id='demo-'+kind+'-'+name,entryType=kind,identity=name,name=name,category=group,group=group,
                    identifier=ident,summary='离线演示条目。',status='演示数据',observation='host',evidence=['仓库自带示例'])
    return dict(schemaVersion=1,capturedAt=date,auditDate=date[:10],title='能力图谱演示',skills=skills,documents=docs,
        plugins=[],mcp=[],namespaces=[],runtimeChecks=[],issues=[],observations={},translations={},
        environment=dict(version=1,capturedAt=date,methodsObservedAt=None,cli=[entry('cli','git','开发工具','git')],
                         api=[entry('api','matplotlib','Python 包接口','import matplotlib')]),
        summary=dict(activeSkills=len(skills),skillDocuments=len(skills),installedPlugins=0,enabledPlugins=0,configuredMcp=0,
                     explicitReferenceSkills=1,sessionSkills=0,cliCommands=1,apiEntries=1))
