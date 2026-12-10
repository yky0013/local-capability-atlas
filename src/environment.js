'use strict';

function entryKind(entry){return entry?.entryType || 'skill';}

function entryTypeLabel(entry){return {skill:'Skill',cli:'CLI',api:'API',kb:entry?.resource==='note'?'笔记':'知识库'}[entryKind(entry)];}

function environmentRow(entry){
  const name = escapeHtml(entry.name);
  return `<article class="skill-row environment-row" data-environment-id="${entry.id}">
    <div><button class="skill-name" data-open="${entry.id}" title="查看入口与来源">${name}</button>
      <p class="entry-synopsis">${escapeHtml(entry.summary)}</p></div>
    <div class="row-meta">${tag(entry.category)}<details class="entry-options"><summary>更多操作</summary>${personalTags(entry)}
      <button class="text-button" data-place-entry="${entry.id}">放到画布</button></details></div></article>`;
}

function renderEnvironmentDirectory(){
  const kind = state.view, collection = A.environment?.[kind] || [], category = state[categoriesByView[kind]];
  const q = state.query.toLocaleLowerCase();
  const items = collection.filter(e => (!category || e.category === category) &&
    (!q || [e.name,e.identifier,e.group,e.category,e.summary,...e.evidence,...skillTags.get(e)].join(' ').toLocaleLowerCase().includes(q)));
  $('view').innerHTML = `<div class="results-heading"><h2>${escapeHtml(category || (kind === 'cli' ? '命令行工具' : '接口目录'))} <small> / ${items.length} 项</small></h2></div>` +
    (items.length ? Disclosure.list(kind,items,environmentRow,'skill-list',category+'|'+q) : empty());
}

function renderEnvironmentDetails(entry){
  const date = entry.observation === 'session' ? A.environment.methodsObservedAt : A.environment.capturedAt;
  const host = /^https?:\/\/[^/]+$/.test(entry.identifier);
  const fields = [['类型',entryTypeLabel(entry)+' · '+entry.category], ['来源分组',entry.group],
    [entry.entryType === 'cli' ? '命令入口' : host ? '服务主机' : '接口标识',entry.identifier], ['确认状态',entry.status], ['观察时间',date || '不确定']];
  $('readerContent').innerHTML = `<section class="reader-panel"><h3>入口信息</h3><p>${escapeHtml(entry.summary)}</p>
    <dl class="meta-pairs">${fields.map(([k,v])=>`<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(v)}</dd>`).join('')}</dl>
    <details class="reader-disclosure"><summary>登记依据 · ${entry.evidence.length} 项</summary>${Disclosure.list('entry-evidence',entry.evidence,s=>`<div>${escapeHtml(s)}</div>`,'environment-evidence',entry.id)}</details></section>`;
}
