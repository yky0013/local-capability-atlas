'use strict';

function atlasConnectorPath(a,b,reciprocal,{width,height,horizontalOnly=false,self=false,startPort=0,endPort=0,laneWidth=10}={}) {
  const aw=a.width??width, ah=a.height??height, bw=b.width??width, bh=b.height??height;
  const ax=a.x+aw/2, ay=a.y+ah/2, bx=b.x+bw/2, by=b.y+bh/2;
  if(self) {
    const right=a.x+aw+3;
    return `M ${right} ${ay-12} C ${right+53} ${ay-48}, ${right+53} ${ay+48}, ${right} ${ay+12}`;
  }
  const dx=bx-ax,dy=by-ay;
  const horizontal=horizontalOnly||Math.abs(dx)/(aw+bw)>=Math.abs(dy)/(ah+bh);
  const nx=horizontal?(Math.sign(dx)||1):0,ny=horizontal?0:(Math.sign(dy)||1),lane=reciprocal?laneWidth:0;
  const sx=ax+nx*(aw/2+2)-ny*lane,sy=ay+ny*(ah/2+2)+nx*lane+startPort;
  const tx=bx-nx*(bw/2+3)-ny*lane,ty=by-ny*(bh/2+3)+nx*lane+endPort;
  const bend=Math.max(12,Math.min(180,Math.abs(horizontal?tx-sx:ty-sy)/2));
  return `M ${sx} ${sy} C ${sx+nx*bend} ${sy+ny*bend}, ${tx-nx*bend} ${ty-ny*bend}, ${tx} ${ty}`;
}

const ReaderConnections = (function readerConnectionsModule() {
  const pageSize=4;
  let adjacency=null, current=null, observer=null, frame=0;

  function index() {
    if(adjacency)return adjacency;
    const grouped=new Map(), incident=new Map();
    function attach(id,edge){if(!incident.has(id))incident.set(id,[]);incident.get(id).push(edge);}
    for(const owner of A.skills){
      for(const [refIndex,ref] of owner.references.entries()){
        if(!explicit(ref))continue;
        const to=ref.targetId||'unresolved:'+ref.target;
        const key=JSON.stringify([owner.id,to]);
        let edge=grouped.get(key);
        if(!edge){
          edge={key,from:owner.id,to,fromName:owner.displayName||owner.name,
            toName:byId.get(to)?.displayName||byId.get(to)?.name||ref.target,records:[]};
          grouped.set(key,edge);attach(owner.id,edge);
          if(to!==owner.id&&ref.targetId)attach(to,edge);
        }
        edge.records.push({owner,ref,refIndex});
      }
    }
    adjacency=incident;return incident;
  }
  function incident(id){return index().get(id)||[];}
  function peers(skill,edges){
    const grouped=new Map();
    for(const edge of edges){
      const out=edge.from===skill.id, id=out?edge.to:edge.from;
      if(id===skill.id)continue;
      let peer=grouped.get(id);
      if(!peer){
        peer={id,name:out?edge.toName:edge.fromName,out:false,incoming:false};
        grouped.set(id,peer);
      }
      if(out)peer.out=true;else peer.incoming=true;
    }
    const rank=p=>p.incoming&&p.out?0:p.out?1:2;
    return [...grouped.values()].sort((a,b)=>rank(a)-rank(b)||a.name.localeCompare(b.name,'zh-CN')||a.id.localeCompare(b.id));
  }
  function card(id,name,isCurrent){
    const item=byId.get(id),safeId=escapeHtml(id),safeName=escapeHtml(name);
    const title=isCurrent||!item?`<strong>${safeName}</strong>`:
      `<button type="button" class="connection-name" data-open="${safeId}" title="打开 ${safeName}">${safeName}</button>`;
    const tags=item?skillTags.get(item):[];
    return `<article class="connection-card${isCurrent?' current':''}" data-connection-node="${safeId}" aria-label="${safeName}">
      <div class="connection-card-head"><span class="connection-port" aria-hidden="true"></span>${title}</div>
      <div class="connection-card-meta">${item?`<button type="button" class="connection-tags" data-open="${safeId}" data-open-tab="tags" aria-label="编辑 ${safeName} 的标签" title="${escapeHtml(tags.join(' · ')||'编辑标签')}">${escapeHtml(tags.join(' · ')||'＋ 标签')}</button>`:'<span class="tag red">目标未找到</span>'}
      ${item&&!active(item)?tag(visibility[item.visibility]||'其他来源'):''}${isCurrent?'<span class="connection-current">当前条目</span>':''}</div></article>`;
  }
  function suspend(){
    if(observer)observer.disconnect();
    observer=null;cancelAnimationFrame(frame);frame=0;
  }
  function reset(){suspend();current=null;}
  function recordRow(owner,ref,refIndex,open=false,includeTarget=false){
    return `<details class="edge-evidence connection-record" data-evidence-owner="${escapeHtml(owner.id)}" data-ref-index="${refIndex}"${open?' open':''}>
      <summary>${escapeHtml(kinds[ref.kind])} · ${includeTarget?escapeHtml(ref.target)+' · ':''}第 ${ref.line} 行</summary><div>${open?evidenceHtml(ref,owner):''}</div></details>`;
  }
  function evidence(edge){
    if(!edge)return '';
    const record=({owner,ref,refIndex})=>recordRow(owner,ref,refIndex,ref===edge.records[0].ref);
    return `<h3>${escapeHtml(edge.fromName)} <span class="connection-direction">→</span> ${escapeHtml(edge.toName)}</h3>
      ${Disclosure.list('connection-records',edge.records,record,'',edge.key)}`;
  }
  function render(skill) {
    suspend();
    const edges=incident(skill.id),neighbors=peers(skill,edges);
    if(!current||current.id!==skill.id)current={id:skill.id,page:0,selected:null};
    const pages=Math.max(1,Math.ceil(neighbors.length/pageSize));
    current.page=Math.min(current.page,pages-1);
    const offset=current.page*pageSize, shown=neighbors.slice(offset,offset+pageSize);
    const shownIds=new Set([skill.id,...shown.map(p=>p.id)]);
    const links=edges.filter(e=>shownIds.has(e.from)&&shownIds.has(e.to));
    if(!links.some(e=>e.key===current.selected))current.selected=null;
    const column=items=>items.length?`<div class="connection-column">${items.map(n=>card(n.id,n.name,false)).join('')}</div>`:'';
    const other=skill.references.filter(ref=>!explicit(ref));
    const steps=pages>1?`<div class="connection-pages"><button type="button" data-connection-page="-1" ${current.page===0?'disabled':''}>上一组</button><span>${offset+1}–${offset+shown.length} / ${neighbors.length} 个关联条目</span><button type="button" data-connection-page="1" ${current.page+1===pages?'disabled':''}>下一组</button></div>`:'';
    $('readerContent').innerHTML=`<section class="reader-connections" aria-label="连接结构">
      <div class="connection-scroll" role="region" tabindex="0" aria-label="直接连接图"><div class="connection-stage" id="readerGraphStage">
        <svg class="connection-wires" width="100%" height="100%" aria-label="有向连接"><defs><marker id="readerGraphArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 0 L10 5 L0 10 Z"></path></marker></defs>
          ${links.map((edge,i)=>`<g class="connection-edge" role="button" tabindex="0" data-connection-edge="${i}" data-from="${escapeHtml(edge.from)}" data-to="${escapeHtml(edge.to)}" aria-pressed="${edge.key===current.selected}" aria-label="${escapeHtml(edge.fromName+' → '+edge.toName)}，${edge.records.length} 处证据"><path class="connection-hit"></path><path class="connection-line" marker-end="url(#readerGraphArrow)"></path></g>`).join('')}
        </svg>
        ${column(shown.filter(n=>!n.out))}<div class="connection-column">${card(skill.id,skill.displayName||skill.name,true)}</div>${column(shown.filter(n=>n.out))}
      </div></div>
      <div class="connection-caption"><span>${edges.length?`${edges.length} 条直接连接 · 点选箭头查看证据`:'当前索引没有已核对的直接连接。'}</span>${steps}</div>
      <section id="connectionEvidence" aria-label="所选连接的证据" hidden></section>
      ${other.length?`<details class="connection-other"><summary>其他提及与待核对记录 · ${other.length} 处</summary>${Disclosure.list('connection-other',other,ref=>recordRow(skill,ref,skill.references.indexOf(ref),false,true),'',skill.id)}</details>`:''}
    </section>`;
    const panel=$('readerContent').firstElementChild,stage=$('readerGraphStage');
    const nodeEls=[...stage.querySelectorAll('[data-connection-node]')],edgeEls=[...stage.querySelectorAll('[data-connection-edge]')];
    const linkKeys=new Set(links.map(e=>e.key));
    function draw(){
      if(!stage.isConnected)return;
      const base=stage.getBoundingClientRect(),boxes=new Map(nodeEls.map(el=>{
        const box=el.getBoundingClientRect();
        return [el.dataset.connectionNode,{x:box.left-base.left,y:box.top-base.top,width:box.width,height:box.height}];
      }));
      const center=boxes.get(skill.id),ports=new Map();
      for(const side of [shown.filter(p=>!p.out),shown.filter(p=>p.out)]){
        const step=side.length>1?Math.min(22,(center.height-30)/(side.length-1)):0;
        side.forEach((p,i)=>ports.set(p.id,{offset:(i-(side.length-1)/2)*step,lane:step?Math.min(7,step/3):10}));
      }
      for(const [i,el] of edgeEls.entries()){
        const e=links[i],out=e.from===skill.id,port=ports.get(out?e.to:e.from);
        const d=atlasConnectorPath(boxes.get(e.from),boxes.get(e.to),linkKeys.has(JSON.stringify([e.to,e.from])),
          {horizontalOnly:true,self:e.from===e.to,startPort:out?port?.offset||0:0,endPort:out?0:port?.offset||0,laneWidth:port?.lane||10});
        for(const path of el.querySelectorAll('path'))path.setAttribute('d',d);
      }
    }
    function showEvidence(edge){
      current.selected=edge?.key||null;
      for(const [i,el] of edgeEls.entries())el.setAttribute('aria-pressed',String(links[i].key===current.selected));
      const detail=$('connectionEvidence');
      detail.hidden=!edge;detail.innerHTML=evidence(edge);
    }
    function select(target){
      const el=target.closest('[data-connection-edge]');
      if(!el)return;
      const e=links[Number(el.dataset.connectionEdge)];
      showEvidence(current.selected===e.key?null:e);
      const heading=$('connectionEvidence').querySelector('h3');
      if(heading&&heading.getBoundingClientRect().bottom>$('readerContent').getBoundingClientRect().bottom)heading.scrollIntoView({block:'nearest'});
    }
    stage.addEventListener('click',e=>select(e.target));
    stage.addEventListener('keydown',e=>{
      if((e.key==='Enter'||e.key===' ')&&e.target.closest('[data-connection-edge]')){e.preventDefault();select(e.target);}
    });
    panel.addEventListener('click',e=>{
      const b=e.target.closest('[data-connection-page]');if(!b)return;
      const delta=Number(b.dataset.connectionPage);
      current.page+=delta;current.selected=null;render(skill);
      const buttons=[...$('readerContent').querySelectorAll('[data-connection-page]:not(:disabled)')];
      (buttons.find(el=>Number(el.dataset.connectionPage)===delta)||buttons[0])?.focus({preventScroll:true});
    });
    if(current.selected)showEvidence(links.find(e=>e.key===current.selected));
    draw();
    observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);});
    observer.observe(stage);for(const el of nodeEls)observer.observe(el);
  }
  return {count:id=>incident(id).length,render,suspend,reset};
})();
