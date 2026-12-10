'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium,selectConnection}=require('./browser_support.cjs');

const root=path.resolve(__dirname,'..'), out=process.env.ATLAS_QA_OUT||__dirname;
const url=pathToFileURL(path.join(root,'打开分类网页.html')).href;
const atlas=JSON.parse(fs.readFileSync(path.join(root,'data/atlas.json'),'utf8'));
const active=name=>atlas.skills.find(s=>s.name===name&&['session','host'].includes(s.visibility));
const wallet=active('alipay-authenticate-wallet'),payment=active('alipay-payment-skill'),shopping=active('1688-shopping-advisor'),busy=active('comp-chem-workflow');
const isExplicit=r=>['call','handoff','reference'].includes(r.kind);
const checks=[],errors=[],fontChecks=[];
function check(name,condition){assert.ok(condition,name);checks.push(name);}
async function open(page,skill){
  await page.locator('#nav [data-view="skills"]').click();
  await page.locator('#search').fill(skill.name);
  await page.locator('#view [data-skill-row="'+skill.id+'"] .skill-name').click();
  await page.locator('#readerGraphStage').waitFor();
}
async function textFloor(page,scene){
  const result=await page.evaluate(()=>{
    const walk=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT),problems=[];
    let n,seen=0,minimum=Infinity;
    while((n=walk.nextNode())){
      const el=n.parentElement;
      if(!el||el.closest('script,style,template')||!n.textContent.trim())continue;
      if(!el.checkVisibility({opacityProperty:true,visibilityProperty:true,contentVisibilityAuto:true}))continue;
      const range=document.createRange();range.selectNodeContents(n);
      const rect=range.getBoundingClientRect();if(rect.width<=0||rect.height<=0)continue;
      const font=parseFloat(getComputedStyle(el).fontSize);
      const layer=el.closest('#canvasNodes,#canvasPathNotes');
      const scale=layer?new DOMMatrix(getComputedStyle(layer).transform).d:1;
      const effective=font*scale;
      minimum=Math.min(minimum,effective);seen++;
      if(font+0.008<12||effective+0.008<12)problems.push({tag:el.tagName,cls:el.className,font,effective});
    }
    return {seen,minimum,problems:problems.slice(0,8)};
  });
  assert.ok(result.seen>0&&result.problems.length===0,scene+' '+JSON.stringify(result));
  fontChecks.push({scene,seen:result.seen,min:Math.round(result.minimum*100)/100});
}
async function edgeMid(edge){
  return edge.locator('.connection-hit').evaluate(p=>{
    const pt=p.getPointAtLength(p.getTotalLength()/2).matrixTransform(p.getScreenCTM());
    return {x:pt.x,y:pt.y};
  });
}

(async()=>{
 fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch();let passed=false;
 try{
  const ctx=await browser.newContext({viewport:{width:1440,height:920},deviceScaleFactor:1.25});
  const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));
  await ctx.route(/^https?:/,r=>r.abort());
  await page.goto(url+'#skills');await page.waitForFunction(()=>window.__atlasReady);
  const originalCounts=await page.evaluate(()=>A.skills.map(s=>{
    const expected=new Set();
    for(const owner of A.skills)for(const r of owner.references)
      if(explicit(r)&&(owner.id===s.id||r.targetId===s.id))expected.add(JSON.stringify([owner.id,r.targetId||'unresolved:'+r.target]));
    return ReaderConnections.count(s.id)===expected.size;
  }));
  check('all skills count the distinct evidenced incoming/outgoing arrows',originalCounts.every(Boolean));
  await open(page,shopping);
  const bounds=await page.evaluate(()=>{
    const r=id=>document.getElementById(id).getBoundingClientRect();
    const title=r('readerTitle'),overview=r('readerOverview'),tabs=document.querySelector('.reader-tabs').getBoundingClientRect();
    return overview.top>=title.bottom-1&&overview.bottom<=tabs.top+1;
  });
  check('overview sits below the title and above the tabs, with its original category and summary',bounds&&(await page.locator('#readerOverview').innerText()).includes(shopping.summary)&&(await page.locator('#readerOverview').innerText()).includes(shopping.category));
  check('no duplicate overview tab or summary body',await page.locator('[data-reader-tab="overview"]').count()===0&&!(await page.locator('#readerContent').innerText()).includes(shopping.summary));
  check('the isolated shopping skill renders one card, no invented arrows and a compact status',await page.locator('[data-connection-node]').count()===1&&await page.locator('.connection-edge').count()===0&&(await page.locator('.connection-caption').innerText()).includes('没有已核对'));
  await page.locator('#reader').screenshot({path:path.join(out,'1688-标题下概览.png')});
  await textFloor(page,'孤立连接图');
  for(const tab of ['tabSource','tabDetails','tabTags','tabEvidence']){
    await page.locator('#'+tab).click();check('overview stays present on '+tab,(await page.locator('#readerOverview').innerText()).includes(shopping.summary));
  }
  await page.locator('#closeReader').click();await open(page,wallet);
  const links=page.locator('.connection-edge');
  const outbound=page.locator('.connection-edge[data-from="'+wallet.id+'"][data-to="'+payment.id+'"]');
  const inbound=page.locator('.connection-edge[data-from="'+payment.id+'"][data-to="'+wallet.id+'"]');
  const outgoingRefs=wallet.references.filter(r=>isExplicit(r)&&r.targetId===payment.id);
  const incomingRefs=payment.references.filter(r=>isExplicit(r)&&r.targetId===wallet.id);
  check('the two Alipay skills render as two cards with one arrow in each direction',await links.count()===2&&await outbound.count()===1&&await inbound.count()===1&&await page.locator('.connection-card').count()===2);
  const a=await edgeMid(outbound),b=await edgeMid(inbound);
  check('reciprocal arrows occupy separate mouse targets',Math.hypot(a.x-b.x,a.y-b.y)>17);
  check('original quotes are absent before selection',await page.locator('#connectionEvidence').isHidden()&&!await page.locator('#readerContent blockquote').count());
  await page.locator('#reader').screenshot({path:path.join(out,'支付宝技能-双向连接.png')});
  const preview=await page.evaluate(()=>{
    const reader=document.getElementById('reader').getBoundingClientRect(),caption=document.querySelector('.connection-caption').getBoundingClientRect();
    return {x:reader.left,y:reader.top,width:reader.width,height:Math.min(reader.height,caption.bottom-reader.top+6)};
  });
  await page.screenshot({clip:preview,path:path.join(out,'阅读器-概览与双向连接.png')});
  await page.mouse.click(a.x,a.y);await page.locator('#connectionEvidence').waitFor();
  check('clicking the drawn outgoing curve opens only the original owner evidence',await outbound.getAttribute('aria-pressed')==='true'&&await page.locator('#connectionEvidence .connection-record').count()===outgoingRefs.length&&await page.locator('#connectionEvidence .connection-record[open]').count()===1);
  await page.mouse.click(b.x,b.y);await page.waitForFunction(id=>document.querySelector('.connection-edge[aria-pressed="true"]')?.dataset.from===id,payment.id);
  check('clicking the opposite curve reveals the other owner and separate records',await page.locator('#connectionEvidence .connection-record').count()===incomingRefs.length);
  const jump=page.locator('#connectionEvidence [data-evidence-line]:visible').first(),line=await jump.getAttribute('data-evidence-line');
  const expected=incomingRefs.find(r=>String(r.line)===line);
  check('the selected proof is an exact line in its owner skill',!!expected&&atlas.documents[payment.id].split(/\r?\n/).slice(expected.line-1,expected.line-1+expected.quote.split(/\r?\n/).length).join('\n')===expected.quote);
  await jump.click();
  check('incoming evidence navigates to the correct source file and line',await page.locator('#readerTitle').textContent()===payment.name&&await page.locator('.code-line.highlight').getAttribute('data-line')===line);
  await page.locator('#backReader').click();
  check('reader history restores the connection diagram',await page.locator('#readerTitle').textContent()===wallet.name&&await page.locator('#readerGraphStage').isVisible());
  await page.locator('.connection-name').click();
  check('a connected card opens that skill',await page.locator('#readerTitle').textContent()===payment.name);
  await page.locator('#closeReader').click();await open(page,busy);
  const expect=new Set();
  for(const owner of atlas.skills)for(const r of owner.references)if(isExplicit(r)&&(owner.id===busy.id||r.targetId===busy.id))
    expect.add(JSON.stringify([owner.id,r.targetId||'unresolved:'+r.target]));
  const seen=new Set();
  do{
    const rows=await links.evaluateAll(els=>els.map(e=>JSON.stringify([e.dataset.from,e.dataset.to])));
    rows.forEach(row=>seen.add(row));
    if(!await page.locator('[data-connection-page="1"]:enabled').count())break;
    await page.locator('[data-connection-page="1"]').click();
  }while(true);
  check('paging a large neighborhood exposes all and only its genuine edges',expect.size===seen.size&&[...expect].every(k=>seen.has(k)));
  await page.locator('[data-connection-page="-1"]').click();
  const current=page.locator('.connection-card.current');await current.locator('[data-open-tab="tags"]').click();
  check('graph cards use the existing tag editor',await page.locator('#newSkillTag').isVisible());
  await page.locator('#closeReader').click();

  for(const width of [1440,1024,780,520]){
   await page.setViewportSize({width,height:850});
   for(const view of ['skills','cli','api','plugins','mcp','relations','tags','knowledge','canvas']){
     await page.evaluate(view=>setView(view),view);await textFloor(page,width+' '+view);
   }
  }
  await page.setViewportSize({width:1440,height:920});
  for(const theme of ['blueprint','night','paper']){
    await page.evaluate(name=>{document.querySelector('#theme').value=name;document.querySelector('#theme').onchange();},theme);
    await open(page,wallet);await textFloor(page,theme+' 连接结构');
    for(const tab of ['tabSource','tabDetails','tabTags']){await page.locator('#'+tab).click();await textFloor(page,theme+' '+tab);}
    await page.locator('#closeReader').click();
  }
  await page.goto(url+'#canvas/research-figures');await page.waitForFunction(()=>document.getElementById('canvasStage').offsetWidth>0);
  await page.locator('#canvasFit').click();await textFloor(page,'画布适应窗口');
  for(let i=0;i<4;i++){await page.locator('#canvasZoomOut').click();await textFloor(page,'画布缩小 '+(i+1));}
  check('very small cards switch to a map with a readable screen-space caption',await page.locator('#canvasStage').getAttribute('data-zoom-detail')==='map'&&!await page.locator('.canvas-node-head').first().isVisible());
  await page.locator('.canvas-node').first().focus();await page.keyboard.press('Enter');
  check('focused map card can be restored to readable size',await page.locator('#canvasZoomValue').textContent()==='100%'&&await page.locator('.canvas-node-head').first().isVisible());
  await textFloor(page,'画布卡片恢复');
  await page.setViewportSize({width:1024,height:768});await open(page,busy);
  check('a narrower desktop keeps reader content within the window',await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await textFloor(page,'窄桌面关系视图');
  check('all measured visible text satisfies nine points',fontChecks.every(r=>r.min>=12));
  check('no page exceptions',errors.length===0);passed=true;
 }finally{
  await browser.close();
  fs.writeFileSync(path.join(out,'reader-connections-checks.json'),JSON.stringify({passed,checks,errors,fontChecks},null,2));
 }
 console.log(JSON.stringify({passed,checks:checks.length,fontScenes:fontChecks.length}));
})().catch(e=>{console.error(e);process.exitCode=1;});
