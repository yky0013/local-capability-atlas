"""Compare the checked-in Python baseline and this installation, including subprocess and DB overhead."""
import argparse
from contextlib import closing
import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import platform
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
import environment_catalog
import knowledge_store
from native_scan import relative_worker

BASELINE = '57d9b7cdf745d4e0504e934c8821fa9d7835f32d'

def previous(tmp, revision, module):
    raw=subprocess.check_output(['git','show',revision+':'+module+'.py'],cwd=ROOT)
    path=tmp/(module+'.py');path.write_bytes(raw)
    spec=importlib.util.spec_from_file_location('baseline_'+module,path)
    result=importlib.util.module_from_spec(spec);spec.loader.exec_module(result)
    return result

def timed(fn):
    start=time.perf_counter_ns();result=fn()
    return result,(time.perf_counter_ns()-start)/1e6

def summarize(samples):
    return {'median_ms':round(statistics.median(samples),3),'samples_ms':[round(x,3) for x in samples]}

def paired(old,new,comparison,rounds):
    series={'before':[],'after':[]}
    for i in range(rounds+1):
        results={}
        order=[('before',old),('after',new)] if i%2==0 else [('after',new),('before',old)]
        for label,fn in order:
            results[label],elapsed=timed(fn)
            if i:series[label].append(elapsed)
        if comparison(results['before'])!=comparison(results['after']):
            raise AssertionError('Baseline and optimized results differ')
    return {k:summarize(v) for k,v in series.items()}

def inventory_result(value):
    return {k:v for k,v in value.items() if k!='capturedAt'}

def knowledge_result(value):
    return {**value,'items':[{k:v for k,v in row.items() if k!='updatedAt'} for row in value['items']]}

def benchmark_catalog(old,rounds):
    data=ROOT/'data'; metrics={}
    full=paired(lambda:old.collect(data),lambda:environment_catalog.collect(data,backend='go',metrics=metrics),
                inventory_result,rounds)
    metrics={}
    latest=environment_catalog.collect(data,backend='go',metrics=metrics)
    compatibility=[]
    for i in range(rounds+1):
        fallback,elapsed=timed(lambda:environment_catalog.collect(data,backend='python'))
        if inventory_result(fallback)!=inventory_result(latest): raise AssertionError('Python compatibility path differs')
        if i:compatibility.append(elapsed)
    manifest=environment_catalog.load_json(Path.home()/'.codex/skill-runtimes/manifest.json',{})
    def runtime(mod,go=False):
        inv=mod.Inventory()
        if go: mod.scan_runtime(inv,manifest,backend='go')
        else: mod.scan_runtime(inv,manifest)
        return inv.items('cli'),inv.items('api')
    only=paired(lambda:runtime(old),lambda:runtime(environment_catalog,True),lambda x:x,rounds)
    return {'cli':len(latest['cli']),'api':len(latest['api']),'metadata':metrics,
            'complete_inventory':full,'current_python_only':summarize(compatibility),'registered_environments':only}

def fixture(path,n):
    with closing(sqlite3.connect(path)) as c,c:
        c.execute('CREATE TABLE records(id INTEGER PRIMARY KEY,title TEXT,body TEXT)')
        terms=('temperature','current','potential','pressure','electrolyte','conversion','voltage','transport')
        def records():
            for i in range(n):
                lines=[f'沿程记录电解槽流道的温度、流速和电位。 Sample group {(i+j)%59}, {terms[(i*7+j)%len(terms)]} measured at point {(17*i+3*j)%1009}.' for j in range(24)]
                if i%97==0:lines.append('稀有工况 HMF-rate-7')
                yield i,f'Sample {i:06d}','\n'.join(lines)
        c.executemany('INSERT INTO records VALUES(?,?,?)',records())

def benchmark_knowledge(tmp,old,count,rounds):
    src=tmp/'synthetic.sqlite3';fixture(src,count)
    settings={'table':'records','title':'title','body':'body'}
    dbs={'before':old.KnowledgeIndex(tmp/'legacy'),'after':knowledge_store.KnowledgeIndex(tmp/'current')}
    build={};libs={};sizes={}
    for key,index in dbs.items():
        (tmp/('legacy' if key=='before' else 'current')).mkdir(exist_ok=True)
        result,ms=timed(lambda:index.connect(src,'sqlite',settings))
        libs[key]=result['id'];build[key]=round(ms,3)
        sizes[key]=index.file.stat().st_size
    if not dbs['after'].trigram_ready: raise RuntimeError('SQLite trigram acceleration is unavailable in this build')
    queries={}
    for label,q in [('rare_zh','稀有工况'),('rare_ascii','hmf-RATE-7'),('missing','不存在的专用指标'),('common_2zh','流速'),('common_4zh','沿程记录'),('browse','')]:
        def run(key):return dbs[key].search(libs[key],q)
        benchmark=paired(lambda:run('before'),lambda:run('after'),knowledge_result,rounds)
        queries[label]={'query':q,'total':run('after')['total'],**benchmark}
    refresh=paired(lambda:dbs['before'].refresh(libs['before']),lambda:dbs['after'].refresh(libs['after']),
                   lambda r:(r['id'],r['count']),max(3,rounds//2))
    return {'synthetic_notes':count,'source_bytes':src.stat().st_size,'index_build_ms':build,
            'index_bytes':sizes,'unchanged_refresh':refresh,'queries':queries}

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--rounds',type=int,default=7);p.add_argument('--notes',type=int,default=12000)
    p.add_argument('--baseline',default=BASELINE);p.add_argument('--output',type=Path)
    p.add_argument('--only',choices=('both','catalog','knowledge'),default='both')
    args=p.parse_args()
    if args.rounds<1 or args.notes<1:p.error('rounds and notes must be positive')
    report={'at':dt.datetime.now().astimezone().isoformat(),'baseline':args.baseline,'rounds':args.rounds,
            'python':platform.python_version(),'sqlite':sqlite3.sqlite_version,'system':platform.platform(),'machine':platform.machine()}
    with tempfile.TemporaryDirectory(prefix='atlas-native-benchmark-') as temp:
        tmp=Path(temp)
        if args.only!='knowledge':
            report['catalog']=benchmark_catalog(previous(tmp,args.baseline,'environment_catalog'),args.rounds)
            binary=ROOT/relative_worker()
            report['worker']={'version':subprocess.check_output([binary,'--version'],text=True).strip(),
                              'bytes':binary.stat().st_size,'sha256':hashlib.sha256(binary.read_bytes()).hexdigest()}
        if args.only!='catalog':report['knowledge']=benchmark_knowledge(tmp,previous(tmp,args.baseline,'knowledge_store'),args.notes,args.rounds)
    content=json.dumps(report,ensure_ascii=False,indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True,exist_ok=True)
        args.output.write_text(content+'\n',encoding='utf8')
    print(content)

if __name__=='__main__':main()
