'use strict';

const Knowledge = (function knowledgeClient(){
  const cache=new Map(), missing=new Set(), loadingCards=new Set();
  let libraryCache=null, libraryRequest=null, epoch=0, viewVersion=0, selectedLibrary='', sqliteChoice=null;
  let paletteKey=null, paletteRows=[], paletteTotal=0, paletteProblem='';
  const signal='capability-atlas-knowledge-revision-v1';
  async function request(action,args={}){
    const config=JSON.parse(document.getElementById('atlas-auto-config')?.textContent || 'null');
    if(!config) throw Error('此网页尚未配置本机助手。');
    let response;
    try {
      response=await fetch(config.url+'/api/knowledge/'+action,{method:'POST',headers:{'X-Atlas-Token':config.token,'Content-Type':'application/json'},
        body:JSON.stringify(args),credentials:'omit',cache:'no-store'});
    } catch { throw Error('未能连接本机知识库助手。'); }
    const payload=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(payload.error || '知识库请求未完成。');
    return payload;
  }
  function remember(rows){
    return rows.map(r=>{
      const e={...r,entryType:'kb',identity:r.id,category:r.resource==='library'?'知识库':'笔记',
        group:r.source||r.name,identifier:r.location,path:r.location};
      cache.set(e.id,e);byId.set(e.id,e);entryKeys.add(AtlasTags.keyFor(e));return e;
    });
  }
  function libraries(){
    if(libraryCache) return Promise.resolve(libraryCache);
    if(!libraryRequest){
      const version=epoch;
      libraryRequest=request('libraries').then(r=>{
        if(epoch!==version)return libraries();
        libraryCache=remember(r.items);return libraryCache;
      }).finally(()=>{if(epoch===version)libraryRequest=null;});
    }
    return libraryRequest;
  }
  function invalidate(broadcast=false){
    epoch++;viewVersion++;
    for(const item of cache.values()){byId.delete(item.id);entryKeys.delete(AtlasTags.keyFor(item));}
    cache.clear();missing.clear();loadingCards.clear();libraryCache=null;libraryRequest=null;paletteKey=null;paletteRows=[];paletteTotal=0;paletteProblem='';
    if(broadcast){try{localStorage.setItem(signal,crypto.randomUUID());}catch{}}
    window.dispatchEvent(new Event('atlas-knowledge-changed'));
  }
  window.addEventListener('storage',e=>{if(e.key===signal)invalidate();});
  async function hydrate(ids,notify){
    const wanted=[...new Set(ids)].filter(id=>id&&!cache.has(id)&&!missing.has(id)&&!loadingCards.has(id));
    if(!wanted.length)return;
    const version=epoch;
    wanted.forEach(id=>loadingCards.add(id));
    try{
      for(let i=0;i<wanted.length;i+=64){
        const batch=wanted.slice(i,i+64),r=await request('cards',{ids:batch});
        if(version!==epoch)return;
        remember(r.items);
        batch.forEach(id=>{if(!cache.has(id))missing.add(id);});
      }
      notify?.();
    }catch{ /* Stored canvas labels remain available while the helper is offline. */ }
    finally{if(epoch===version)wanted.forEach(id=>loadingCards.delete(id));}
  }
  function status(message,failed=false){const box=$('kbStatus');box.textContent=message;box.dataset.error=String(failed);}
  function busy(value){for(const el of document.querySelectorAll('#kbConnectBox button,#kbConnectBox select'))el.disabled=value;}
  function closeSetup(){sqliteChoice=null;$('kbSqliteForm').hidden=true;}
  function tableColumns(){
    const selected=sqliteChoice?.options.find(o=>o.table===$('kbTable').value);
    if(!selected)return;
    $('kbColumnFields').hidden=!selected.fields.length;
    for(const [id,col] of [['kbTitleColumn','title'],['kbBodyColumn','body']]){
      $(id).replaceChildren(...selected.fields.map(f=>new Option(f,f)));$(id).value=selected[col]||'';
    }
  }
  async function choose(kind){
    closeSetup();busy(true);status('请在本机文件选择器中选择资料。');
    try{
      const r=await request('choose',{kind});
      if(r.cancelled){status('已取消选择。');return;}
      if(r.ticket){
        sqliteChoice=r;$('kbSqliteLabel').textContent=r.name;
        $('kbTable').replaceChildren(...r.options.map(o=>new Option(o.label,o.table)));
        tableColumns();$('kbSqliteForm').hidden=false;status('请选择要检索的数据表和文本列。');
      }else{status(`已接入 ${r.count} 篇资料。`);selectedLibrary='';invalidate(true);}
    }catch(e){status(e.message,true);}
    finally{busy(false);}
  }
  async function connectSqlite(event){
    event.preventDefault();if(!sqliteChoice)return;
    const settings={table:$('kbTable').value,title:$('kbTitleColumn').value,body:$('kbBodyColumn').value};
    busy(true);status('正在建立本机检索索引…');
    try{const r=await request('connect-sqlite',{ticket:sqliteChoice.ticket,settings});
      closeSetup();status(`已接入 ${r.count} 篇资料。`);selectedLibrary='';invalidate(true);
    }catch(e){status(e.message,true);}finally{busy(false);}
  }
  function row(entry){
    const e=escapeHtml,lib=entry.resource==='library';
    return `<article class="skill-row knowledge-row" data-kb-id="${entry.id}"><div>
      <button class="skill-name" data-open="${entry.id}">${e(entry.name)}</button><p class="entry-synopsis">${e(entry.summary)}</p>
      </div><div class="row-meta">${lib?`<button type="button" class="text-button" data-kb-browse="${entry.id}">浏览资料</button>`:`<small>${e(entry.source)}</small>`}
      <details class="entry-options"><summary>更多操作</summary>${personalTags(entry)}
      <button type="button" class="text-button" data-place-entry="${entry.id}">放到画布</button>
      ${lib?`<button type="button" class="text-button" data-kb-refresh="${entry.id}">重新索引</button><button type="button" class="text-button" data-kb-disconnect="${entry.id}">断开连接</button>`:''}</details></div></article>`;
  }
  function header(name,total,back=false){
    return `<div class="results-heading"><h2>${escapeHtml(name)} <small> / ${total} 项</small></h2>${back?'<button type="button" class="text-button" data-kb-back>返回知识库列表</button>':''}</div>`;
  }
  async function show(){
    const version=++viewVersion,query=state.query;
    const current=()=>version===viewVersion&&state.view==='knowledge';
    $('view').innerHTML='<p class="hint" role="status">正在读取本地知识库…</p>';
    try{
      const libs=await libraries();if(!current())return;
      const library=libs.find(s=>s.id===selectedLibrary);
      if(!library)selectedLibrary='';
      if(!query&&!library){
        $('view').innerHTML=header('已接入的知识库',libs.length)+(libs.length?Disclosure.list('kb-libraries',libs,row,'skill-list','libraries'):
          '<div class="empty"><h3>还没有接入知识库</h3><p>展开「接入本地知识库」，选择资料文件夹或 SQLite 数据库。</p></div>');return;
      }
      const lib=selectedLibrary;
      const renderPage=async(offset)=>{
        const r=await request('search',{library:lib,query,offset,limit:12});
        if(!current())return;
        const items=remember(r.items),next=offset+items.length;
        if(!offset)$('view').innerHTML=header(library?.name||'全文检索结果',r.total,true)+'<div id="kbResults" class="skill-list"></div>';
        $('kbMore')?.remove();
        $('kbResults').insertAdjacentHTML('beforeend',items.map(row).join('') || (offset?'':'<p class="hint">没有匹配的资料。</p>'));
        if(next<r.total){
          const button=document.createElement('button');button.type='button';button.id='kbMore';button.className='more-results';button.textContent=`继续显示（${next} / ${r.total}）`;
          button.onclick=async()=>{button.disabled=true;try{await renderPage(next);}catch(e){if(current()){status(e.message,true);button.disabled=false;}}};
          $('view').append(button);
        }
      };
      await renderPage(0);
    }catch(e){
      if(current())$('view').innerHTML=`<div class="empty"><h3>本机知识库暂不可用</h3><p>${escapeHtml(e.message)}</p><button type="button" data-kb-retry>重新连接</button></div>`;
    }
  }
  function browse(id){
    selectedLibrary=id;setView('knowledge');
  }
  async function manage(action,id){
    const item=cache.get(id);if(!item)return;
    if(action==='disconnect'&&!confirm(`断开「${item.name}」并移除它在图谱中的索引？原资料保留在本机。`))return;
    status(action==='refresh'?'正在重新读取本机资料…':'正在断开连接…');
    try{const r=await request(action,{id});status(action==='refresh'?`已更新 ${r.count} 篇资料。`:'已断开连接。');
      if(action==='disconnect'&&selectedLibrary===id)selectedLibrary='';invalidate(true);
    }catch(e){status(e.message,true);}
  }
  function init(){
    $('kbChooseFolder').onclick=()=>choose('folder');$('kbChooseSqlite').onclick=()=>choose('sqlite');
    $('kbTable').onchange=tableColumns;$('kbSqliteForm').onsubmit=connectSqlite;
    $('kbSqliteCancel').onclick=()=>{closeSetup();status('已取消接入。');};
    document.addEventListener('click',e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.dataset.kbBrowse){if(state.reader)closeReader();browse(b.dataset.kbBrowse);}
      if(b.hasAttribute('data-kb-back'))browse('');
      if(b.hasAttribute('data-kb-retry')){invalidate();}
      if(b.dataset.kbRefresh)manage('refresh',b.dataset.kbRefresh);
      if(b.dataset.kbDisconnect)manage('disconnect',b.dataset.kbDisconnect);
    });
  }
  function readText(entry){
    const c=$('readerContent');c.innerHTML='<section class="reader-panel"><p id="kbReadStatus" role="status">正在读取正文…</p><pre id="kbText"></pre><button type="button" id="kbReadMore" hidden></button></section>';
    const pre=$('kbText'),button=$('kbReadMore'),info=$('kbReadStatus');
    let offset=0;
    async function next(){
      button.disabled=true;
      try{const r=await request('read',{id:entry.id,offset});
        if(!pre.isConnected)return;pre.append(document.createTextNode(r.text));offset=r.next;
        info.textContent=`已显示 ${offset} / ${r.length} 字`;button.hidden=offset>=r.length;button.textContent='继续阅读';
      }catch(e){if(pre.isConnected){info.textContent=e.message;button.hidden=false;button.textContent='重试';}}
      finally{button.disabled=false;}
    }
    button.onclick=next;next();
  }
  function details(entry){
    const pairs=[['资料类型',entry.resource==='library'?(entry.kind==='folder'?'资料文件夹':'SQLite 数据库'):'笔记／数据记录'],
      ['来源',entry.source||entry.name],['位置',entry.location],['上次索引',entry.updatedAt]];
    $('readerContent').innerHTML=`<section class="reader-panel"><h3>来源信息</h3><dl class="meta-pairs">${pairs.map(([k,v])=>`<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl><details class="reader-disclosure" id="kbOriginDisclosure"><summary>查看原始位置</summary><p class="path" id="kbOrigin"></p></details></section>`;
    const origin=$('kbOrigin'),disclosure=$('kbOriginDisclosure');
    let requested=false;
    disclosure.addEventListener('toggle',async()=>{
      if(!disclosure.open||requested)return;
      requested=true;
      try{const r=await request('source',{id:entry.id});if(origin.isConnected)origin.textContent=[r.path,r.position].filter(Boolean).join(' · ');}
      catch(e){requested=false;if(origin.isConnected)origin.textContent=e.message;}
    });
  }
  async function copyOrigin(entry){
    try{const r=await request('source',{id:entry.id});await copyText([r.path,r.position].filter(Boolean).join(' · '),'来源');}
    catch(e){toast(e.message);}
  }
  function palette(query,notify){
    if(paletteKey===query)return;
    paletteKey=query;paletteRows=[];paletteTotal=0;paletteProblem='';
    const version=epoch;
    (async()=>{
      const libs=await libraries();
      const q=query.toLocaleLowerCase();
      const named=libs.filter(l=>!q||l.name.toLocaleLowerCase().includes(q));
      const r=query?await request('search',{query,limit:12}):{items:[],total:0};
      if(epoch!==version||paletteKey!==query)return;
      paletteRows=[...named,...remember(r.items)];
      paletteTotal=r.total;
    })().catch(e=>{if(epoch===version&&paletteKey===query)paletteProblem=e.message;})
      .finally(()=>{if(epoch===version&&paletteKey===query)notify();});
  }
  return {init,show,row,browse,details,copyOrigin,readText,hydrate,palette,cached:()=>[...cache.values()],rows:()=>paletteRows,
    get total(){return paletteTotal;},get problem(){return paletteProblem;},
    searchAll(query){selectedLibrary='';setView('knowledge');$('search').value=query;state.query=query;show();}
  };
})();
