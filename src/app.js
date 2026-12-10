'use strict';
const A=JSON.parse(document.getElementById('atlas-data').textContent);
const atlasDocumentTitle='本机能力图谱 · 更新 '+A.capturedAt.slice(0,10);
const $=id=>document.getElementById(id);
const escapeHtml=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const allEntries=[...A.skills,...(A.environment?.cli||[]),...(A.environment?.api||[])];
const byId=new Map(allEntries.map(s=>[s.id,s]));
const skillTags=AtlasTags.createStore({getItem:key=>localStorage.getItem(key),setItem:(key,value)=>localStorage.setItem(key,value)});
const entryKeys=new Set(allEntries.map(AtlasTags.keyFor));
const active=s=>['session','host'].includes(s.visibility);
const activeSkills=A.skills.filter(active);
const explicit=r=>['call','handoff','reference'].includes(r.kind);
const visibility={session:'本次会话可见',host:'主程序 / 启用插件',disabled:'已禁用',disk:'仅磁盘副本',reference:'参考归档',unresolved:'目标未找到'};
const kinds={call:'调用 / 组合',handoff:'转交',reference:'交叉参考',mention:'仅提及',candidate:'待核对'};
const readerModes=new Set(['zh','original','bilingual']);
const state={view:'skills',canvasId:CanvasBoards.preferred(),category:'',pluginCategory:'',mcpCategory:'',tagCategory:'',cliCategory:'',apiCategory:'',query:'',scope:'active',relation:'all',fulltext:false,owner:null,reader:null,readerTab:'source',readerMode:'zh',readerModeOverride:null,line:null,readerHistory:[]};
const navs=[['skills','Skills',A.summary.activeSkills],['cli','CLI',A.environment?.cli.length||0],['api','API',A.environment?.api.length||0],['plugins','插件',A.summary.installedPlugins],['mcp','MCP',A.summary.configuredMcp],['knowledge','本地知识库'],['relations','指向关系',A.summary.explicitReferenceSkills],['canvas','组合画布']];
const titles={skills:'Skills',cli:'CLI 命令行工具',api:'API 接口',knowledge:'本地知识库',plugins:'插件',mcp:'MCP',relations:'指向关系',tags:'我的标签',canvas:'技能组合画布'};
const categoriesByView={skills:'category',relations:'category',cli:'cliCategory',api:'apiCategory',plugins:'pluginCategory',mcp:'mcpCategory',tags:'tagCategory'};
const hasAdvancedFilters=()=>state.view==='skills'||state.view==='relations';
let searchTimer,skillCanvas;
function taggedSkills(){
 const byKey=new Map();
 for(const s of [...allEntries,...Knowledge.cached()]){
  if(!skillTags.get(s).length)continue;
  const key=AtlasTags.keyFor(s),previous=byKey.get(key);
  if(!previous||(active(s)&&!active(previous)))byKey.set(key,s);
 }
 return [...byKey.values()];
}
function normalizeReaderMode(value){return readerModes.has(value)?value:'zh'}
function splitLines(text){const lines=String(text??'').split('\n');if(lines.at(-1)==='')lines.pop();return lines}
function translationFor(s){
 const record=A.translations?.[s.id];
 if(!record||typeof record.text!=='string')return {state:'missing',record:null};
 if(record.sourceSha256!==s.sha256)return {state:'stale',record};
 if(splitLines(record.text).length!==s.lineCount)return {state:'misaligned',record};
 return {state:'valid',record};
}
function translationStatus(record){return record.status==='already-chinese'?'原文已为中文':record.status==='agent-translated'?'智能体翻译':record.status==='machine-translated'?'机器翻译':record.status==='reviewed-refresh'?'已核对更新的中文译本':'中文参考译本'}
function readerPresentation(s){
 const requested=normalizeReaderMode(state.readerModeOverride||state.readerMode),translation=translationFor(s);
 return {requested,mode:requested==='original'||translation.state!=='valid'?'original':requested,translation,originalLines:splitLines(A.documents[s.id])};
}
function translatedSearchText(s){const t=translationFor(s);return t.state==='valid'?t.record.text:''}
function tag(text,kind=''){return `<span class="tag ${kind}">${escapeHtml(text)}</span>`}
function toast(text){$('toast').textContent=text;$('toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('toast').hidden=true,2600)}
function setView(route){
 let canvasId=CanvasBoards.idFromRoute(route);
 let view=canvasId!==null?'canvas':route;
 if(!Object.hasOwn(titles,view))view='skills';
 clearTimeout(searchTimer);
 if(view==='canvas'){
  const boards=CanvasBoards.names();
  if(!boards.has(canvasId)){
   if(canvasId!==CanvasBoards.personal)toast('这张画布已删除，或尚未保存在当前浏览器。');
   canvasId=CanvasBoards.first(boards);
  }
 }
 if(state.view==='canvas'&&(view!=='canvas'||state.canvasId!==canvasId))skillCanvas?.leave();
 if(view==='canvas'){state.canvasId=canvasId;CanvasBoards.remember(canvasId)}
 document.title=atlasDocumentTitle;
 state.view=view;state.query='';$('search').value='';
 if(view==='tags')state.tagCategory='';
 $('advancedFilters').open=false;
 render();
 window.scrollTo({top:0,behavior:'instant'});
 const hash='#'+(view==='canvas'?CanvasBoards.routeFor(canvasId):view);
 if(location.hash!==hash)history.replaceState(null,'',hash);
}
function readRoute(){
 const route=location.hash.slice(1);
 if(Object.hasOwn(titles,route)||route==='checks'||CanvasBoards.idFromRoute(route)!==null){setView(route);return true}
 return false;
}
function match(s){
 const q=state.query.toLocaleLowerCase();
 const fulltext=hasAdvancedFilters()&&state.fulltext;
 if(q&&!`${s.name} ${s.summary} ${s.description||''} ${s.category} ${s.path||''} ${s.identifier||''} ${s.group||''} ${skillTags.get(s).join(' ')} ${fulltext?`${A.documents[s.id]} ${translatedSearchText(s)}`:''}`.toLocaleLowerCase().includes(q))return false;
 const category=state[categoriesByView[state.view]];
 if(category&&s.category!==category)return false;
 if(state.view==='tags')return true;
 if(state.scope==='active'&&!active(s))return false;
 if(!['active','all'].includes(state.scope)&&s.visibility!==state.scope)return false;
 if(state.relation==='explicit'&&!s.explicitReferences)return false;
 if(state.relation==='workflow'&&!s.workflow)return false;
 if(state.relation==='unresolved'&&!s.references.some(r=>explicit(r)&&!r.targetId))return false;
 if(state.relation==='none'&&s.explicitReferences)return false;
 return true;
}
function selectedSkills(collection=A.skills){return collection.filter(match).sort((a,b)=>a.name.localeCompare(b.name,'zh-CN'))}
function renderNav(tagged){
 $('nav').innerHTML=navs.map(([id,label,count])=>`<button class="nav-button ${state.view===id?'active':''}" data-view="${id}" ${state.view===id?'aria-current="page"':''}><span>${label}</span>${count===undefined?'':`<span class="count">${count}</span>`}</button>`).join('');
 $('categoryBrowser').hidden=state.view==='knowledge'||state.view==='canvas';
 $('categorySelect').hidden=state.view==='knowledge'||state.view==='canvas';
 if(state.view==='canvas'||state.view==='knowledge')return;
 const collection={plugins:A.plugins,mcp:A.mcp,tags:tagged,cli:A.environment?.cli,api:A.environment?.api}[state.view]||activeSkills;
 const prop=categoriesByView[state.view];
 const categories=new Map();
 for(const item of collection)categories.set(item.category,(categories.get(item.category)||0)+1);
 if(state.view==='tags'&&!categories.has(state[prop]))state[prop]='';
 $('categories').innerHTML=[...categories].map(([c,count])=>`<button class="category-button ${c===state[prop]?'active':''}" data-category="${escapeHtml(c)}" data-category-type="${prop}"><span>${escapeHtml(c)}</span><span>${count}</span></button>`).join('');
 $('clearCategory').disabled=!state[prop];
 $('categorySelect').innerHTML='<option value="">全部用途分类</option>'+[...categories].map(([c,count])=>`<option value="${escapeHtml(c)}">${escapeHtml(c)} (${count})</option>`).join('');
 $('categorySelect').value=state[prop];
}
function renderStats(){
 const stats=[['skills','当前技能入口',A.summary.activeSkills,'个入口',`共 ${A.summary.skillDocuments} 份主文件可读`],['plugins','已安装插件',A.summary.installedPlugins,'个插件',`${A.summary.enabledPlugins} 个启用 · ${A.summary.installedPlugins-A.summary.enabledPlugins} 个禁用`],['mcp','配置中的 MCP',A.summary.configuredMcp,'个服务',`${A.mcp.filter(m=>m.probe).length} 项探针记录，日期见详情`],['relations','主文件明确指向',A.summary.explicitReferenceSkills,'个当前入口','点击查看行号与原句']];
 $('stats').innerHTML=stats.map(([view,label,count,unit,note])=>`<button class="stat" data-view="${view}"><span class="stat-label">${label}</span><span class="stat-main"><strong>${count}</strong><em>${unit}</em></span><span class="stat-note">${note}</span></button>`).join('');
}
function render(){
 const onCanvas=state.view==='canvas',onTags=state.view==='tags',tagged=onTags?taggedSkills():[];
 document.body.classList.toggle('canvas-view',onCanvas);
 $('canvasLibrary').hidden=$('canvasWorkspace').hidden=!onCanvas;
 $('view').hidden=onCanvas;
 $('kbTools').hidden=state.view!=='knowledge';
 renderNav(tagged);
 if(!onCanvas){$('pageTitle').textContent=titles[state.view];$('pageTitle').removeAttribute('title')}
 $('showTagged').classList.toggle('active',onTags);
 if(onTags)$('showTagged').setAttribute('aria-current','page');else $('showTagged').removeAttribute('aria-current');
 $('taggedCount').textContent=skillTags.entries().length;
 $('advancedFilters').hidden=!hasAdvancedFilters();
 if(onCanvas){
  $('view').replaceChildren();
  skillCanvas??=createSkillCanvas();
  skillCanvas.show(state.canvasId);
  return;
 }
 $('scope').value=state.scope;$('relationFilter').value=state.relation;$('fulltext').checked=state.fulltext;
 const filterCount=Number(state.scope!=='active')+Number(state.relation!=='all')+Number(state.fulltext);
 $('activeFilters').hidden=!filterCount;$('activeFilters').textContent=filterCount+' 项已启用';
 $('search').placeholder={knowledge:'检索知识库中的标题、路径或正文…',plugins:'搜索插件名称、用途或来源…',mcp:'搜索服务或工具名称…',tags:'搜索标签或条目…',cli:'搜索命令、安装位置或标签…',api:'搜索接口、服务、程序包或标签…'}[state.view]||'搜索名称、用途、标签或路径…';
 if(state.view==='knowledge')Knowledge.show();
 if(onTags)Knowledge.hydrate(skillTags.entries().map(([k])=>k.startsWith('kb:')?k.slice(3):null),()=>{if(state.view==='tags')render()});
 if(state.view==='cli'||state.view==='api')renderEnvironmentDirectory();
 if(state.view==='skills'||onTags)renderSkills(tagged);
 if(state.view==='plugins')renderPlugins();
 if(state.view==='mcp')renderMcp();
 if(state.view==='relations')renderRelations();
}
function empty(message){return `<div class="empty"><h3>没有匹配的条目</h3><p>${message||'尝试减少关键词，或放宽分类与状态筛选。'}</p><button data-reset="true">重置筛选</button></div>`}
function tagChips(names){
 return names.map(name=>`<span class="personal-tag" title="${escapeHtml(name)}"><span class="personal-tag-text">${escapeHtml(name)}</span></span>`).join('');
}
function personalTags(s){
 const names=skillTags.get(s);
 return `<div class="personal-tags" aria-label="我的标签">${tagChips(names)}<button class="text-button tag-edit" data-open="${s.id}" data-open-tab="tags" aria-label="${escapeHtml(s.name)}：编辑我的标签">${names.length?'编辑标签':'+ 标签'}</button></div>`;
}
let tagComposing=false;
function renderTagEditor(s){
 tagComposing=false;
 const names=skillTags.get(s),full=names.length>=AtlasTags.MAX_TAGS;
 $('readerContent').innerHTML=`<section class="reader-panel tag-editor" aria-labelledby="tagEditorTitle"><div class="tag-editor-heading"><div><p class="eyebrow">我的分类 / PERSONAL TAGS</p><h3 id="tagEditorTitle">我的标签</h3></div><span id="tagCount" class="tag-count" aria-live="polite">${names.length} / ${AtlasTags.MAX_TAGS}</span></div><p>为这个条目添加便于自己查找的标签，最多 ${AtlasTags.MAX_TAGS} 个。</p><div class="tag-editor-list">${names.length?names.map(name=>`<span class="personal-tag"><span class="personal-tag-text">${escapeHtml(name)}</span><button type="button" data-tag-skill="${s.id}" data-remove-tag="${escapeHtml(name)}" aria-label="删除标签 ${escapeHtml(name)}" title="删除标签">×</button></span>`).join(''):'<p class="tag-empty">还没有标签，可以从“常用”或“待学习”开始。</p>'}</div><form id="skillTagForm" data-skill="${s.id}" autocomplete="off"><label for="newSkillTag">新标签</label><div class="tag-input-row"><input id="newSkillTag" type="text" placeholder="输入一个标签" aria-describedby="tagLimitNote tagFeedback" ${full?'disabled':''}><button id="addSkillTag" type="submit" ${full?'disabled':''}>添加标签</button></div><p id="tagLimitNote" class="tag-limit-note">${full?'已达到 5 个标签的上限。删除一个后即可继续添加。':'输入后按 Enter 或点击添加；相同标签不会重复添加。'}</p></form><p id="tagFeedback" class="tag-feedback" role="status" aria-live="polite">${skillTags.problem?'标签数据暂时无法读取或保存，请检查浏览器是否允许本地存储。':''}</p><details class="tag-storage-note"><summary>标签如何保存</summary><p>同一浏览器打开这个地址，刷新和网页更新后仍会保留。更换浏览器或清除浏览器数据后，标签不会自动带过去。</p><p>在页面搜索框中输入标签，也能找到相应的条目。</p></details></section>`;
}
function finishTagEdit(result,previousValue=''){
 render();renderReader();
 const messages={empty:'请输入标签名称。',duplicate:'已有这个标签，无需重复添加。',limit:'每个条目最多 5 个标签，请先删除一个。',missing:'这个标签已不存在，已更新列表。',storage:'标签未能保存，请检查浏览器是否允许本地存储；原有数据未被覆盖。'};
 $('tagFeedback').textContent=result.ok?'已保存。':messages[result.reason]||'标签未能保存。';
 $('tagFeedback').dataset.kind=result.ok?'success':'error';
 if(!result.ok&&!$('newSkillTag').disabled)$('newSkillTag').value=previousValue;
 const focusTarget=$('newSkillTag').disabled?document.querySelector('.tag-editor [data-remove-tag]'):$('newSkillTag');
 focusTarget?.focus();
}
function skillRow(s){
 return `<article class="skill-row" data-skill-row="${s.id}">
   <div><button class="skill-name" data-open="${s.id}" title="查看概览">${escapeHtml(s.displayName||s.name)}</button>
    <p class="entry-synopsis">${escapeHtml(s.summary)}</p></div>
   <div class="row-meta">${tag(s.category)}<details class="entry-options"><summary>更多操作</summary>${personalTags(s)}${!active(s)?tag(visibility[s.visibility]):''}${s.explicitReferences?`<button class="text-button" data-open="${s.id}" data-open-tab="evidence">指向证据 · ${s.explicitReferences} 处</button>`:''}<button class="text-button" data-place-entry="${s.id}">放到画布</button></details></div>
  </article>`;
}
function unmatchedTags(){
 if(state.tagCategory)return '';
 const query=state.query.toLocaleLowerCase();
 const entries=skillTags.entries().filter(([key,names])=>!entryKeys.has(key)&&`${key} ${names.join(' ')}`.toLocaleLowerCase().includes(query));
 if(!entries.length)return '';
 return `<details id="unmatchedTags" class="unmatched-tags">
  <summary>目录未找到对应条目 · ${entries.length} 项</summary>
  <ul>${entries.map(([key,names])=>{
   const path=key.replace(/^source:/,'');
   return `<li><strong>${escapeHtml(key.startsWith('source:')?(path.split('/').at(-2)||path):key)}</strong><div class="personal-tags">${tagChips(names)}</div><p class="path">${escapeHtml(path)}</p></li>`;
  }).join('')}</ul>
 </details>`;
}
function renderSkills(tagged){
 const onTags=state.view==='tags';
 const items=selectedSkills(onTags?tagged:A.skills);
 const unmatched=onTags?unmatchedTags():'';
 const category=state[categoriesByView[state.view]];
 const signature=[state.view,state.query,category,state.scope,state.relation,state.fulltext].join('|');
 const content=items.length?Disclosure.list(onTags?'tags':'skills',items,s=>s.entryType==='kb'?Knowledge.row(s):s.entryType?environmentRow(s):skillRow(s),'skill-list',signature):unmatched?'':onTags&&!skillTags.entries().length
  ?`<div class="empty"><h3>${skillTags.problem?'暂时无法读取标签':'还没有标签'}</h3><button data-view="skills">浏览 Skills</button></div>`:empty();
 $('view').innerHTML=`<div class="results-heading"><h2>${escapeHtml(category||(onTags?'已标记的条目':'全部用途'))} <small> / ${items.length} 项</small></h2></div>${unmatched}${content}`;
}
function renderPlugins(){
 const q=state.query.toLocaleLowerCase();
 const plugins=A.plugins.filter(p=>(!state.pluginCategory||p.category===state.pluginCategory)&&`${p.name} ${p.displayName} ${p.description} ${p.marketplace} ${p.category}`.toLocaleLowerCase().includes(q));
 const card=p=>`<article class="plugin-item" data-plugin="${escapeHtml(p.id)}">
  <div class="plugin-heading">${p.logo?`<img class="plugin-logo" src="${p.logo}" alt="" loading="lazy">`:''}<h3>${escapeHtml(p.displayName)}</h3></div>
  <div class="row-tags">${tag(p.installed?'已安装':'仅缓存',p.installed?'green':'')}${tag(p.enabled?'已启用':'未启用',p.enabled?'':'red')}</div>
  <p>${escapeHtml(p.description)}</p>
  <details class="item-details"><summary>所含 Skills 与详情 · ${p.skillIds.length} 份主文件</summary>
   <div class="linked-skills">${p.skillIds.map(id=>byId.get(id)).filter(Boolean).map(s=>`<button data-open="${s.id}">${escapeHtml(s.name)}${s.visibility==='disabled'?'（禁用）':''}</button>`).join('')||'<p>没有扫描到此插件的 SKILL.md。</p>'}</div>
   <p>${escapeHtml(p.category)} · 版本 ${escapeHtml(p.version||'未知')} · ${p.sessionSkillCount} 个会话快照入口</p>
   <p class="path">${escapeHtml(p.id)}<br>${escapeHtml(p.path||'本地缓存未找到')}</p>
   ${p.tools.length?`<details><summary>${p.tools.length} 项会话工具</summary>${Disclosure.list('plugin-tools-'+A.plugins.indexOf(p),p.tools,n=>`<div>${escapeHtml(n)}</div>`,'mono-box',p.id)}</details>`:''}
   <p>${escapeHtml(p.runtime)}</p>
  </details>
 </article>`;
 $('view').innerHTML=`<div class="results-heading"><h2>${escapeHtml(state.pluginCategory||'本机插件')} <small> / ${plugins.length} 项</small></h2></div>${plugins.length?Disclosure.list('plugins',plugins,card,'plugin-grid',state.pluginCategory+'|'+q):empty()}`;
}
function renderMcp(){
 const q=state.query.toLocaleLowerCase();
 const items=A.mcp.filter(m=>(!state.mcpCategory||m.category===state.mcpCategory)&&`${m.name} ${m.category} ${m.command} ${m.note} ${m.tools.join(' ')}`.toLocaleLowerCase().includes(q));
 const card=m=>`<article class="mcp-item">
  <div><h3>${escapeHtml(m.name)}</h3>${tag(m.statusLabel,m.status==='passed'?'green':m.status==='not-ready'?'red':'')}</div>
  <div><p class="mcp-summary">${tag(m.transport)}${tag(m.enabled?'配置启用':'配置禁用')}${tag(`${m.currentToolCount} 项工具可见`)}</p>
   <details class="item-details"><summary>配置与探针依据</summary>
    <p>${escapeHtml(m.note)}</p><p class="path">${escapeHtml(m.command||m.endpointHost||'')}</p>
    <dl class="meta-pairs">
     <dt>工作目录</dt><dd class="path">${escapeHtml(m.cwd||'未单独设置')}</dd>
     <dt>目录检查</dt><dd>${m.cwdExists===null?'不适用':m.cwdExists?'目录存在':'目录未找到'}</dd>
     ${m.commandExists!==null?`<dt>启动文件</dt><dd>${m.commandExists?'存在':'缺失'}</dd>`:''}
     <dt>探针日期</dt><dd>${escapeHtml(m.probe?.checkedAt||'未执行')}</dd>
     <dt>工具清单时间</dt><dd>${escapeHtml(A.observations?.sessionTools?.capturedAt||'未知')}</dd>
    </dl>
    ${m.probe?`<details><summary>查看探针结果</summary><div class="mono-box">${escapeHtml(probeText(m.probe))}</div></details>`:'<p>当前业务可用性不确定。</p>'}
    ${m.tools.length?`<details><summary>工具名称</summary>${Disclosure.list('mcp-tools-'+A.mcp.indexOf(m),m.tools,n=>`<div>${escapeHtml(n)}</div>`,'mono-box',m.id)}</details>`:''}
   </details>
  </div>
 </article>`;
 const namespaces=A.namespaces.filter(n=>`${n.name} ${n.tools.join(' ')}`.toLocaleLowerCase().includes(q));
 $('view').innerHTML=`<div class="results-heading"><h2>${escapeHtml(state.mcpCategory||'用户配置的 MCP')} <small> / ${items.length} 项</small></h2></div>${items.length?Disclosure.list('mcp',items,card,'',state.mcpCategory+'|'+q):empty()}
  ${namespaces.length?`<details class="namespaces"><summary>会话工具命名空间 · ${namespaces.length} 项</summary>${Disclosure.list('namespaces',namespaces,n=>`<details><summary>${escapeHtml(n.name)} · ${n.toolCount} 项工具</summary>${Disclosure.list('ns-tools-'+A.namespaces.indexOf(n),n.tools,v=>`<div>${escapeHtml(v)}</div>`,'mono-box',n.name)}</details>`,'mini-grid',q)}</details>`:''}`;
}

function probeText(p){const v=p.probe?.value;if(!v)return JSON.stringify(p.probe,null,2);return(v.content||[]).filter(c=>c.type==='text').map(c=>c.text).join('\n')||JSON.stringify(v.structuredContent||{},null,2)}
function translatedEvidence(r,owner){
 const translation=translationFor(owner);if(translation.state!=='valid')return '';
 const source=splitLines(A.documents[owner.id]),translated=splitLines(translation.record.text);
 let start=r.line-1,end=Math.min(source.length,start+splitLines(r.quote).length);
 const boundary=line=>!line?.trim()||/^\s*(?:#{1,6}\s|\||`{3,}|~{3,})/.test(line);
 const item=line=>/^\s*(?:[-*+]\s|\d+[.)]\s)/.test(line);
 if(!boundary(source[start])){
  for(let i=0;i<12&&start>0&&!item(source[start])&&!boundary(source[start-1]);i++){start--;if(item(source[start]))break}
  for(let i=0;i<12&&end<source.length&&!boundary(source[end])&&!item(source[end]);i++)end++;
 }
 const text=translated.slice(start,end).join('\n');return text!==source.slice(start,end).join('\n')?text:'';
}
function evidenceHtml(r,owner){
 const translated=translatedEvidence(r,owner);
 const quote=translated?`<p class="path">中文参考（含相邻上下文）</p><blockquote lang="zh-CN">${escapeHtml(translated)}</blockquote><details><summary>查看原文证据</summary><blockquote>${escapeHtml(r.quote)}</blockquote></details>`:`<blockquote>${escapeHtml(r.quote)}</blockquote>`;
 return `${quote}<button class="text-button" data-evidence-line="${r.line}" data-owner="${owner.id}">主 SKILL.md 第 ${r.line} 行 · 查看上下文 ↗</button>`;
}
function edgeHtml(r,owner){
 const target=r.targetId?byId.get(r.targetId):null;
 return `<article class="edge"><span class="arrow" aria-hidden="true">→</span><div>
   ${target?`<button class="edge-name" data-open="${target.id}">${escapeHtml(r.target)} ↗</button>`:`<strong class="edge-name">${escapeHtml(r.target)}</strong>`}
   <div class="edge-tags">${tag(kinds[r.kind],r.kind==='call'?'green':explicit(r)?'gold':'')}${!target?tag('目标未找到',explicit(r)?'red':''):!active(target)?tag(visibility[target.visibility]):''}</div>
   <details class="edge-evidence" data-evidence-owner="${owner.id}" data-ref-index="${owner.references.indexOf(r)}"><summary>查看第 ${r.line} 行的证据</summary><div></div></details>
  </div></article>`;
}
document.addEventListener('toggle',event=>{
 const box=event.target;
 if(!box.matches?.('details[data-evidence-owner]')||!box.open||box.lastElementChild.childElementCount)return;
 const owner=byId.get(box.dataset.evidenceOwner),ref=owner?.references[Number(box.dataset.refIndex)];
 if(ref)box.lastElementChild.innerHTML=evidenceHtml(ref,owner);
},true);
function renderRelations(){
 const owners=selectedSkills().filter(s=>s.explicitReferences).sort((a,b)=>b.explicitReferences-a.explicitReferences||a.name.localeCompare(b.name));
 if(!owners.length){$('view').innerHTML=empty('当前筛选下没有经核对的明确指向。');return}
 const chosen=owners.find(s=>s.id===state.owner);
 const ownerRow=s=>`<button class="rel-owner ${s.id===chosen?.id?'active':''}" data-owner-select="${s.id}" aria-pressed="${s.id===chosen?.id}">${escapeHtml(s.name)}<small>${new Set(s.references.filter(explicit).map(r=>r.target)).size} 个目标 · ${s.explicitReferences} 处证据</small></button>`;
 let panel='<div class="hint">选择一个条目，查看它指向的目标与证据。</div>';
 if(chosen){
  const unique=new Map();for(const r of chosen.references.filter(explicit)){const k=(r.targetId||r.target)+'|'+r.kind;if(!unique.has(k))unique.set(k,r)}
  panel=`<div class="rel-source"><h3>${escapeHtml(chosen.name)}</h3><p>${escapeHtml(chosen.summary)}</p><details class="entry-options"><summary>更多操作</summary>${personalTags(chosen)}<button data-open="${chosen.id}" data-open-tab="evidence">查看全部 ${chosen.explicitReferences} 处证据</button></details></div>${Disclosure.list('relation-targets',[...unique.values()],r=>edgeHtml(r,chosen),'',chosen.id)}`;
 }
 $('view').innerHTML=`<div class="results-heading"><h2>主文件中的指向 <small> / ${owners.length} 个入口</small></h2></div><div class="rel-grid"><div class="rel-owners" aria-label="有明确指向的 Skills">${Disclosure.list('relation-owners',owners,ownerRow,'',[state.query,state.category,state.scope,state.relation].join('|'))}</div><div>${panel}</div></div>`;
}

let beforeReaderFocus=null;
function openReader(id,tab='overview',line=null,push=true,modeOverride=null){
 const s=byId.get(id);if(!s){toast('本轮索引中未找到该主文件');return}
 if(state.reader&&push)state.readerHistory.push({id:state.reader,tab:state.readerTab,line:state.line,modeOverride:state.readerModeOverride});
 if(!$('overlay').hidden){}else beforeReaderFocus=document.activeElement;
 state.reader=id;state.readerTab=tab;state.readerModeOverride=modeOverride;state.line=line;
 $('readerTitle').textContent=s.displayName||s.name;$('readerPath').textContent=s.entryType?s.identifier:s.path;$('overlay').hidden=false;document.body.classList.add('modal-open');
 renderReader();$('closeReader').focus();
}
function closeReader(){
 state.reader=null;state.readerModeOverride=null;state.readerHistory=[];
 $('overlay').hidden=true;document.body.classList.remove('modal-open');
 $('readerContent').replaceChildren();$('readerTitle').textContent='';$('readerPath').textContent='';
 const previous=beforeReaderFocus;
 let target=previous?.isConnected&&!previous.closest('[hidden]')?previous:null;
 if(!target&&previous?.dataset.open){
  target=[...document.querySelectorAll('button[data-open]')].find(b=>!b.closest('[hidden]')&&b.dataset.open===previous.dataset.open&&b.dataset.openTab===previous.dataset.openTab);
 }
 if(target){
  for(let panel=target.parentElement?.closest('details');panel;panel=panel.parentElement?.closest('details'))panel.open=true;
  target.focus({preventScroll:true});
 }
 if(!target||document.activeElement!==target)$(state.view==='canvas'?(state.canvasId?'canvasSearch':'canvasBoardNew'):'search').focus();
}
function renderReader(){
 const s=byId.get(state.reader);if(!s)return;
 const isKb=s.entryType==='kb',isEnv=!!s.entryType&&!isKb;
 if((isEnv||isKb)&&state.readerTab==='evidence')state.readerTab='details';
 if((isEnv||(isKb&&s.resource==='library'))&&state.readerTab==='source')state.readerTab='overview';
 $('tabSource').hidden=isEnv||(isKb&&s.resource==='library');$('tabEvidence').hidden=!!s.entryType;
 $('downloadSource').hidden=$('readerMode').closest('label').hidden=!!s.entryType||state.readerTab!=='source';
 $('copyPath').hidden=$('readerPath').hidden=state.readerTab!=='details'&&state.readerTab!=='source';
 $('readerEyebrow').textContent=isKb?'本地知识库':isEnv?entryTypeLabel(s)+' / 环境条目':'主文件阅读器';
 $('tabDetails').textContent=isKb?'资料来源':isEnv?'入口与来源':'状态与文件信息';
 $('copyPath').textContent=isKb?'复制来源':isEnv?'复制入口':'复制路径';
 document.querySelectorAll('[data-reader-tab]').forEach(b=>b.setAttribute('aria-selected',String(b.dataset.readerTab===state.readerTab)));
 if(isKb)$('tabSource').textContent='阅读正文';
 if(!s.entryType){
  const presentation=readerPresentation(s);
  $('readerMode').value=presentation.requested;
  $('tabSource').textContent=presentation.mode==='zh'?'SKILL.md 中文':presentation.mode==='bilingual'?'SKILL.md 双语':'SKILL.md 原文';
  $('tabEvidence').textContent=`指向证据 (${s.explicitReferences})`;
  updateDownloadAction(s,presentation);
 }
 $('tabTags').textContent=`我的标签 (${skillTags.get(s).length}/${AtlasTags.MAX_TAGS})`;
 if(state.readerTab==='overview'){
  $('readerContent').innerHTML=`<section class="reader-panel entry-overview"><h3>${escapeHtml(s.category||entryTypeLabel(s))}</h3><p>${escapeHtml(s.summary||s.name)}</p>${s.status?`<p>${escapeHtml(s.status)}</p>`:''}${isKb&&s.resource==='library'?`<button data-kb-browse="${s.id}">浏览 ${s.count} 篇资料</button>`:''}</section>`;
 }
 if(state.readerTab==='source'){if(isKb)Knowledge.readText(s);else renderSource(s)}
 if(state.readerTab==='evidence')renderEvidence(s);
 if(state.readerTab==='details'){if(isKb)Knowledge.details(s);else if(isEnv)renderEnvironmentDetails(s);else renderDetails(s)}
 if(state.readerTab==='tags')renderTagEditor(s);
 let back=$('backReader');if(!back){back=document.createElement('button');back.id='backReader';back.textContent='← 上个文件';back.onclick=()=>{const p=state.readerHistory.pop();if(p)openReader(p.id,p.tab,p.line,false,p.modeOverride)};document.querySelector('.reader-actions').prepend(back)}back.hidden=!state.readerHistory.length;
}
function updateDownloadAction(s,presentation=readerPresentation(s)){
 const b=$('downloadSource');
 if(presentation.mode==='original'){b.textContent='下载原文 ↓';b.title='下载网页内保留的原始 SKILL.md 快照';return}
 if(presentation.requested==='bilingual'){b.textContent='双语模式：下载中文 ↓';b.title='双语阅读模式下载中文副本；原文可切换后下载';return}
 b.textContent='下载中文副本 ↓';b.title='下载与当前原文哈希相符的中文阅读副本';
}
function translationNotice(presentation){
 const t=presentation.translation;
 if(presentation.mode==='original'){
  if(presentation.requested==='original')return '';
  const stale=t.state==='stale',misaligned=t.state==='misaligned',note=t.record?.note?`<span>${escapeHtml(t.record.note)}</span>`:'';
  const title=stale?'中文译本对应旧版主文件，已回退原文。':misaligned?'中文译本行号未对齐，已回退原文。':'中文译本暂缺，已回退原文。';
  const reason=stale?'译本记录的源哈希与当前 SKILL.md 不一致。':misaligned?'译文行数与原文不一致，无法保证证据行号准确。':'本轮快照没有可用的中文副本。';
  return `<div class="translation-notice warning"><strong>${title}</strong><span>${reason}运行仍用原文件。</span>${note}</div>`;
 }
 const record=t.record,status=translationStatus(record);
 return `<div class="translation-notice"><strong>${record.status==='already-chinese'?'中文阅读副本':'中文参考译本'}，关键约束请切回原文核对；运行仍用原文件。</strong><span>${status}${record.note?` · ${escapeHtml(record.note)}`:''}</span></div>`;
}
function renderSource(s){
 const presentation=readerPresentation(s),originalLines=presentation.originalLines;
 const translatedLines=presentation.translation.state==='valid'?splitLines(presentation.translation.record.text):[];
 const mode=presentation.mode;
 const searchLines=originalLines.map((original,i)=>mode==='original'?original:mode==='zh'?(translatedLines[i]??''):`${translatedLines[i]??''}\n${original}`);
 const headingRows=originalLines.map((original,i)=>({original,translated:translatedLines[i]??'',line:i+1})).filter(h=>/^#{1,4}\s/.test(h.original)||/^#{1,4}\s/.test(h.translated));
 const headings=headingRows.map(h=>{const original=h.original.replace(/^#+\s*/,''),translated=h.translated.replace(/^#+\s*/,''),text=mode==='original'?original:mode==='zh'?(translated||original):(translated&&translated!==original?`${translated} / ${original}`:translated||original);return `<button data-jump-line="${h.line}">${escapeHtml(text)}</button>`}).join('');
 const lineHtml=originalLines.map((original,i)=>{
  const translated=translatedLines[i]??'',heading=/^#{1,6}\s/.test(original)||/^#{1,6}\s/.test(translated);
  if(mode==='bilingual')return `<div class="code-line ${heading?'heading':''}" data-line="${i+1}"><span class="line-number">${i+1}</span><span class="line-text line-zh" lang="zh-CN">${escapeHtml(translated)||' '}</span><span class="line-text line-original">${escapeHtml(original)||' '}</span></div>`;
  const text=mode==='original'?original:translated;
  return `<div class="code-line ${heading?'heading':''}" data-line="${i+1}"><span class="line-number">${i+1}</span><span class="line-text"${mode==='zh'?' lang="zh-CN"':''}>${escapeHtml(text)||' '}</span></div>`;
 }).join('');
 const label=mode==='original'?'完整原文':mode==='zh'?'中文副本':'中文 / 原文对照',findLabel=mode==='original'?'查找主文件原文':mode==='zh'?'查找中文译本':'查找中文或原文';
 const bilingualLabels=mode==='bilingual'?'<div class="bilingual-labels" aria-hidden="true"><span></span><strong>中文</strong><strong>原文</strong></div>':'';
 $('readerContent').innerHTML=`<div class="source-layout"><aside class="outline"><p>文件目录 · 原文 ${s.lineCount} 行</p>${headings||'<p>没有 Markdown 标题</p>'}</aside><div class="source-main">${translationNotice(presentation)}<div class="source-search"><input id="sourceFind" type="search" aria-label="${findLabel}" placeholder="在这份 SKILL.md 中查找…"><span id="sourceMatches">${label} · 只读快照</span><button id="findNext">下一个 ↓</button></div>${bilingualLabels}<div id="codeLines" class="code-lines ${mode==='bilingual'?'bilingual':''}" tabindex="0" aria-label="带原文行号的 ${label}">${lineHtml}</div></div></div>`;
 let matches=[],cursor=-1;
 function find(advance=false){const q=$('sourceFind').value.toLocaleLowerCase();document.querySelectorAll('.code-line.match').forEach(x=>x.classList.remove('match'));if(!advance){matches=q?searchLines.flatMap((l,i)=>l.toLocaleLowerCase().includes(q)?[i+1]:[]):[];cursor=-1}if(matches.length){cursor=(cursor+1)%matches.length;for(const n of matches)$('codeLines').querySelector(`[data-line="${n}"]`).classList.add('match');jumpLine(matches[cursor]);$('sourceMatches').textContent=`${cursor+1} / ${matches.length} 处`}else $('sourceMatches').textContent=q?'没有找到匹配':`${label} · 只读快照`}
 $('sourceFind').addEventListener('input',()=>find());$('findNext').onclick=()=>find(true);$('sourceFind').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find(true)}};
 if(state.line)requestAnimationFrame(()=>jumpLine(state.line));
}
function jumpLine(n){const c=$('codeLines');if(!c)return;const line=c.querySelector(`[data-line="${n}"]`);if(!line)return;c.querySelectorAll('.highlight').forEach(el=>el.classList.remove('highlight'));line.classList.add('highlight');c.scrollTo({top:c.scrollTop+line.getBoundingClientRect().top-c.getBoundingClientRect().top-35,behavior:'instant'});state.line=n}
function renderEvidence(s){
 const refs=s.references.filter(explicit),mentions=s.references.filter(r=>!explicit(r));
 $('readerContent').innerHTML=`<div class="reader-panel"><div class="hint">${s.workflow?'主文件中存在经核对的调用 / 组合，且至少一个目标为独立可见入口。':'当前没有满足「调用 / 组合独立入口」口径的编排标记。'}明确指向共 ${refs.length} 处，分别保留其关系类型。${s.references.some(r=>explicit(r)&&!r.targetId)?' 部分目标未在本轮索引中找到。':''}</div>${refs.length?Disclosure.list('evidence',refs,r=>edgeHtml(r,s),'',s.id):'<div class="empty"><h3>未标记明确指向</h3><p>这不影响查看或使用该 skill；不根据职责、脚本或库名推断依赖。</p></div>'}${mentions.length?`<details><summary>另外 ${mentions.length} 处仅提及 / 非指向记录</summary>${Disclosure.list('mentions',mentions,r=>edgeHtml(r,s),'',s.id)}</details>`:''}</div>`;
}
function companionDetails(s){
 const c=s.companions;
 if(!c)return '';
 return `<p><strong>${c.missing.length?'配套文件有缺项':'配套文件齐全'}</strong>，找到 ${c.foundCount} / ${c.requiredCount} 项。${c.missing.length?`缺少 ${escapeHtml(c.missing.join('、'))}。`:''}</p>`;
}
function renderDetails(s){
 const h=s.historical,t=translationFor(s);
 const translationMeta={valid:t.record?translationStatus(t.record):'',stale:'源哈希不一致，阅读器会显示原文',misaligned:'行数与原文不一致，阅读器会显示原文',missing:'本轮快照暂无中文副本'}[t.state];
 $('readerContent').innerHTML=`<div class="reader-panel">
  <h3>文件与入口状态</h3>
  <dl class="meta-pairs">
   <dt>可见性</dt><dd>${tag(visibility[s.visibility],s.visibility==='session'?'green':'')}</dd>
   <dt>来源与类别</dt><dd>${escapeHtml(s.origin)} / ${escapeHtml(s.category)}</dd>
   <dt>文件信息</dt><dd>${s.lineCount} 行 · ${s.bytes.toLocaleString()} 字节 · ${escapeHtml(s.modified.slice(0,19).replace('T',' '))}</dd>
   <dt>中文副本</dt><dd>${escapeHtml(translationMeta)}</dd>
  </dl>
  <details class="reader-disclosure"><summary>原始说明与校验</summary>
   <p>${escapeHtml(s.description)}</p>
   <dl class="meta-pairs">
    <dt>SHA-256</dt><dd class="path">${escapeHtml(s.sha256)}</dd>
    <dt>主文件解析</dt><dd>${s.frontmatterValid?'已识别 name / description':'元数据需核对'}</dd>
   </dl>
   ${s.redactedLines.length?`<p>快照中的疑似凭据行已遮蔽。${s.redactedLines.join('、')}</p>`:''}
  </details>
  <details class="reader-disclosure"><summary>本地链接与配套文件</summary>
   ${companionDetails(s)}
   ${s.links.length?`<div class="table-wrap"><table><thead><tr><th>行号</th><th>目标</th><th>状态</th></tr></thead><tbody>${s.links.map(l=>`<tr><td><button class="text-button" data-evidence-line="${l.line}" data-owner="${s.id}">L${l.line}</button></td><td class="path">${escapeHtml(l.target)}</td><td>${l.exists?'已找到':'未找到'}</td></tr>`).join('')}</tbody></table></div>`:'<p>没有可核对的 Markdown 本地链接。</p>'}
  </details>
  <details class="reader-disclosure"><summary>运行环境与验证依据</summary>
   ${s.runtimeBindings.length?`<div class="mono-box">${escapeHtml(JSON.stringify(s.runtimeBindings,null,2))}</div>`:'<p>没有集中登记的运行环境绑定。</p>'}
   ${h?`<p><strong>${escapeHtml(h.date.slice(0,10))} 的运行记录</strong> · ${escapeHtml(h.status)} · ${escapeHtml(h.testedMode||h.testLevel||'')}<br>${escapeHtml(h.reason||'')}</p>`:'<p>没有匹配路径的历史测试记录，当前完整执行能力不确定。</p>'}
  </details>
 </div>`;
}

function download(name,text,type='text/plain;charset=utf-8'){const blob=new Blob([text],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000)}
async function copyText(text,label='路径'){try{await navigator.clipboard.writeText(text);toast(label+'已复制')}catch{const t=document.createElement('textarea');t.value=text;t.style.position='fixed';t.style.left='-9999px';document.body.append(t);t.select();const ok=document.execCommand('copy');t.remove();toast(ok?label+'已复制':'浏览器未允许复制，可以在详情中手动选择文本')}}
document.addEventListener('click',e=>{
 if(!$('readingSettings').contains(e.target))$('readingSettings').open=false;
 const b=e.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-remove-tag')){const s=byId.get(b.dataset.tagSkill);if(s)finishTagEdit(skillTags.remove(s,b.dataset.removeTag));return}
 if(b.dataset.view)setView(b.dataset.view==='canvas'?CanvasBoards.routeFor(state.canvasId):b.dataset.view);
 if(b.dataset.category){state[b.dataset.categoryType]=b.dataset.category;render();window.scrollTo({top:0,behavior:'instant'})}
 if(b.dataset.open)openReader(b.dataset.open,b.dataset.openTab||'overview');
 if(b.dataset.placeEntry){setView(CanvasBoards.routeFor(state.canvasId));skillCanvas.addSkill(b.dataset.placeEntry)}
 if(b.dataset.readerTab){state.readerTab=b.dataset.readerTab;renderReader()}
 if(b.dataset.evidenceLine)openReader(b.dataset.owner,'source',Number(b.dataset.evidenceLine),state.reader!==b.dataset.owner,'original');
 if(b.dataset.jumpLine)jumpLine(Number(b.dataset.jumpLine));
 if(b.dataset.ownerSelect){
  const scrollTop=b.closest('.rel-owners').scrollTop;
  state.owner=b.dataset.ownerSelect;renderRelations();
  document.querySelector('.rel-owners').scrollTop=scrollTop;
  document.querySelector('.rel-owner.active').focus({preventScroll:true});
 }
 if(b.dataset.reset){
  clearTimeout(searchTimer);state[categoriesByView[state.view]]='';state.query='';$('search').value='';
  if(hasAdvancedFilters()){state.scope='active';state.relation='all';state.fulltext=false}
  render();$('search').focus();
 }
});
document.addEventListener('submit',e=>{
 if(e.target.id!=='skillTagForm')return;e.preventDefault();if(tagComposing)return;
 const s=byId.get(e.target.dataset.skill);if(!s)return;
 const value=$('newSkillTag').value;finishTagEdit(skillTags.add(s,value),value);
});
document.addEventListener('compositionstart',e=>{if(e.target.id==='newSkillTag')tagComposing=true});
document.addEventListener('compositionend',e=>{if(e.target.id==='newSkillTag')tagComposing=false});
window.addEventListener('storage',e=>{
 if(e.key!==AtlasTags.STORAGE_KEY&&e.key!==null)return;
 const draft=$('newSkillTag')?.value||'',hadFocus=document.activeElement?.id==='newSkillTag';
 skillTags.reload();render();
 if(state.reader){$('tabTags').textContent=`我的标签 (${skillTags.get(byId.get(state.reader)).length}/${AtlasTags.MAX_TAGS})`;if(state.readerTab==='tags'){renderTagEditor(byId.get(state.reader));if(!$('newSkillTag').disabled){$('newSkillTag').value=draft;if(hadFocus)$('newSkillTag').focus()}}}
});
$('closeReader').onclick=closeReader;$('overlay').onclick=e=>{if(e.target===$('overlay'))closeReader()};
$('placeOnCanvas').onclick=()=>{
 const id=state.reader;
 closeReader();setView(CanvasBoards.routeFor(state.canvasId));skillCanvas.addSkill(id);
};
$('copyPath').onclick=()=>{const item=byId.get(state.reader);if(item.entryType==='kb')Knowledge.copyOrigin(item);else copyText(item.entryType?item.identifier:item.path,item.entryType?'入口':'路径')};
$('downloadSource').onclick=()=>{const s=byId.get(state.reader),presentation=readerPresentation(s);if(presentation.mode==='original')download(s.folder+'-SKILL.md',A.documents[s.id],'text/markdown;charset=utf-8');else download('SKILL.zh-CN.md',presentation.translation.record.text,'text/markdown;charset=utf-8')};
$('exportIndex').onclick=()=>download('本机能力分类清单-'+A.capturedAt.slice(0,10).replaceAll('-','')+'.json',JSON.stringify({capturedAt:A.capturedAt,summary:A.summary,environment:A.environment,skills:A.skills.map(({historical,runtimeBindings,links,...s})=>s),plugins:A.plugins.map(({logo,...p})=>p),mcp:A.mcp.map(({probe,...m})=>m)},null,2),'application/json;charset=utf-8');
$('clearCategory').onclick=()=>{state[categoriesByView[state.view]]='';render()};
$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>{state.query=$('search').value.trim();render()},100)});
$('scope').onchange=()=>{state.scope=$('scope').value;render()};$('relationFilter').onchange=()=>{state.relation=$('relationFilter').value;render()};$('fulltext').onchange=()=>{state.fulltext=$('fulltext').checked;render()};
$('categorySelect').onchange=()=>{state[categoriesByView[state.view]]=$('categorySelect').value;render()};
function save(key,value){try{localStorage.setItem('capability-atlas-'+key,value)}catch{}}function load(key,fallback){try{return localStorage.getItem('capability-atlas-'+key)||fallback}catch{return fallback}}
$('readerMode').onchange=()=>{state.readerMode=normalizeReaderMode($('readerMode').value);state.readerModeOverride=null;save('reader-language',state.readerMode);renderReader()};
function theme(value){if(!['paper','blueprint','night'].includes(value))value='paper';document.documentElement.dataset.theme=value;$('theme').value=value;save('theme',value)}
$('theme').onchange=()=>theme($('theme').value);
function density(value){document.body.classList.toggle('compact',value);$('density').setAttribute('aria-pressed',String(value));$('density').textContent=value?'舒适行距':'紧凑行距';save('density',String(value))}
$('density').onclick=()=>density(!document.body.classList.contains('compact'));
document.addEventListener('keydown',e=>{
 if($('canvasDeleteDialog').open)return;
 if(e.key==='Escape'&&!$('overlay').hidden){closeReader();return}
 if(e.key==='Escape'&&$('readingSettings').open){$('readingSettings').open=false;$('readingSettings').querySelector('summary').focus();return}
 if(e.key==='/'&&$('overlay').hidden&&!['INPUT','TEXTAREA','SELECT'].includes(document.activeElement.tagName)){e.preventDefault();$(state.view==='canvas'?(state.canvasId?'canvasSearch':'canvasBoardNew'):'search').focus()}
 if(e.key==='Tab'&&!$('overlay').hidden){const els=[...$('reader').querySelectorAll('button,input,select,summary,[tabindex="0"]')].filter(x=>!x.disabled&&x.offsetParent!==null);const first=els[0],last=els.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}}
});
state.readerMode=normalizeReaderMode(load('reader-language','zh'));
theme(load('theme','paper'));density(load('density','false')==='true');
document.title=atlasDocumentTitle;
$('snapshotTime').textContent='目录采集 '+A.capturedAt.slice(0,19).replace('T',' ')+'（UTC'+A.capturedAt.slice(-6)+'）';
$('snapshotSources').textContent=`会话技能清单 ${A.observations?.sessionSkills?.capturedAt||'日期未知'} · 会话工具清单 ${A.observations?.sessionTools?.capturedAt||'日期未知'}`;
renderStats();
Knowledge.init();
window.addEventListener('atlas-knowledge-changed',()=>{
 if(state.reader&&!byId.has(state.reader))closeReader();
 if(['canvas','knowledge','tags'].includes(state.view))render();
});
window.addEventListener('hashchange',readRoute);
if(!readRoute())render();
window.__atlasReady=true;
