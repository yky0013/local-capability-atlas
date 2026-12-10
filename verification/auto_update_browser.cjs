const {chromium,showAll,expand}=require('./browser_support.cjs');
const fs=require('fs'),path=require('path'),http=require('http'),os=require('os'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const root=path.resolve(__dirname,'..'),out=process.env.ATLAS_QA_OUTPUT_DIR||path.join(root,'updates/20261120-auto-update');
const template=fs.readFileSync(path.join(root,'打开分类网页.html'),'utf8'),dataset=JSON.parse(template.match(/<script id="atlas-data" type="application\/json">(.*?)<\/script>/s)[1]);
const skill=dataset.skills.find(s=>s.name==='comp-chem-workflow'&&['host','session'].includes(s.visibility));
const fixtureRoot=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-auto-browser-')),file=path.join(fixtureRoot,'打开分类网页.html');
const checks=[],errors=[];let posts=0,manualPosts=0,dailyScans=0,mode='hold',revision='fixture-old',completed=false,port;
function check(name,ok){checks.push({name,passed:!!ok});assert.ok(ok,name)}
function writePage(version){
 const data={...dataset,buildRevision:version};let html=template.replace(/(<script id="atlas-data" type="application\/json">).*?(<\/script>)/s,(_,a,b)=>a+JSON.stringify(data).replace(/</g,'\\u003c')+b);
 html=html.replace(/(<script id="atlas-auto-config" type="application\/json">).*?(<\/script>)/s,(_,a,b)=>a+JSON.stringify({url:`http://127.0.0.1:${port}`,token:'fixture-token',mode:'on-open'})+b);fs.writeFileSync(file,html);
}
const server=http.createServer((req,res)=>{
 res.setHeader('Access-Control-Allow-Origin','null');res.setHeader('Access-Control-Allow-Headers','X-Atlas-Token, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');res.setHeader('Access-Control-Allow-Private-Network','true');res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');
 if(req.method==='OPTIONS'){res.writeHead(204);return res.end()}
 if(req.headers['x-atlas-token']!=='fixture-token'){res.writeHead(403);return res.end('{}')}
 let dailyLimitReached=false;
 if(req.url==='/api/check'){
  posts++;
  if(mode==='daily'){dailyLimitReached=dailyScans>0;if(!dailyLimitReached)dailyScans++}
 }
 if(req.url==='/api/check/manual'){posts++;manualPosts++}
 const state=mode==='hold'?{phase:'checking'}:mode==='error'?{phase:'error',message:'测试构建未完成，当前页面已保留'}:{phase:'ready',revision,dailyLimitReached,changed:revision!=='fixture-old',checkedAt:new Date().toISOString()};res.end(JSON.stringify(state));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;
 const browser=await chromium.launch({headless:true});
 async function open(){const ctx=await browser.newContext({viewport:{width:1440,height:1000}}),page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(pathToFileURL(file).href+'#relations');await page.waitForFunction(()=>window.__atlasReady);return{ctx,page}}
 try{
  posts=0;mode='daily';revision='fixture-old';writePage(revision);
  let {ctx,page}=await open();await page.waitForFunction(()=>document.getElementById('autoUpdateBar').dataset.phase==='current');
  check('one check on open',posts===1);await page.waitForTimeout(900);check('no periodic check after completion',posts===1);
  await page.reload();await page.getByText('今日已自动检查，可随时手动检查。').waitFor();
  check('refresh reuses today’s result',dailyScans===1 && manualPosts===0);
  for(let i=0;i<2;i++){
   await Promise.all([page.waitForResponse(r=>r.url().endsWith('/api/check/manual')),page.getByRole('button',{name:'检查更新',exact:true}).click()]);
   await page.waitForFunction(()=>document.getElementById('autoUpdateBar').dataset.phase==='current');
  }
  check('manual checks bypass the automatic limit',manualPosts===2 && dailyScans===1);await ctx.close();
  posts=0;mode='hold';revision='fixture-old';writePage(revision);({ctx,page}=await open());
  await page.evaluate(id=>skillTags.add(byId.get(id),'更新后保留'),skill.id);
  writePage('fixture-new');revision='fixture-new';mode='ready';
  await page.waitForFunction(()=>typeof A!=='undefined'&&A.buildRevision==='fixture-new'&&document.getElementById('autoUpdateBar').dataset.phase==='current');
  check('new snapshot loads automatically',await page.evaluate(()=>A.buildRevision)==='fixture-new');
  check('automatic reload does not trigger another check',posts===1);
  check('route stays at relations',page.url().endsWith('#relations'));
  check('saved tags survive automatic reload',(await page.evaluate(id=>skillTags.get(byId.get(id)),skill.id)).includes('更新后保留'));await ctx.close();
  posts=0;mode='hold';revision='fixture-old';writePage(revision);({ctx,page}=await open());
  await showAll(page,'relation-owners');await page.locator(`[data-owner-select="${skill.id}"]`).click();await expand(page.locator('.rel-source .entry-options'));await page.locator('.rel-source [data-open-tab="tags"]').click();await page.locator('#newSkillTag').fill('未提交的标签草稿');
  writePage('fixture-edit-new');revision='fixture-edit-new';mode='ready';await page.locator('#applyAtlasUpdate').waitFor({state:'visible'});
  check('editing delays automatic reload',await page.evaluate(()=>A.buildRevision)==='fixture-old');
  check('unsaved tag input is preserved',await page.locator('#newSkillTag').inputValue()==='未提交的标签草稿');
  await page.locator('#closeReader').click();await page.locator('#applyAtlasUpdate').click();await page.waitForFunction(()=>typeof A!=='undefined'&&A.buildRevision==='fixture-edit-new');
  check('explicit load applies new data',await page.evaluate(()=>A.buildRevision)==='fixture-edit-new');
  check('explicit load also avoids another check',posts===1);await ctx.close();
  posts=0;mode='hold';revision='fixture-old';writePage(revision);({ctx,page}=await open());
  await page.locator('#nav [data-view="canvas"]').click();
  await showAll(page,'palette');const add=page.locator(`[data-add-skill="${skill.id}"]`);
  await add.click();await add.click();await page.waitForFunction(()=>document.querySelectorAll('[data-canvas-node]').length===2);
  await page.locator('[data-link-node]').first().click();await page.locator('.canvas-node-head').last().click();
  await page.waitForFunction(()=>document.querySelectorAll('[data-edge-from]').length===1);
  const layoutBefore=await page.evaluate(()=>localStorage.getItem('capability-atlas-skill-canvas-v1'));
  writePage('fixture-canvas-new');revision='fixture-canvas-new';mode='ready';
  await page.locator('#applyAtlasUpdate').waitFor({state:'visible'});await page.locator('#applyAtlasUpdate').click();
  await page.waitForFunction(()=>window.__atlasReady&&A.buildRevision==='fixture-canvas-new');
  check('loading an updated snapshot restores the canvas route, positions and wires',page.url().endsWith('#canvas')&&await page.locator('[data-canvas-node]').count()===2&&await page.locator('[data-edge-from]').count()===1&&layoutBefore===await page.evaluate(()=>localStorage.getItem('capability-atlas-skill-canvas-v1')));await ctx.close();
  posts=0;mode='error';revision='fixture-old';writePage(revision);({ctx,page}=await open());await page.waitForFunction(()=>document.getElementById('autoUpdateBar').dataset.phase==='error');
  check('failed check leaves snapshot usable',await page.evaluate(()=>A.buildRevision)==='fixture-old'&&await page.locator('.rel-owner').count()>0);
  check('failure is visible',(await page.locator('#autoUpdateText').textContent()).includes('保留'));await ctx.close();
  await new Promise(resolve=>server.close(resolve));writePage('fixture-old');({ctx,page}=await open());await page.waitForFunction(()=>document.getElementById('autoUpdateBar').dataset.phase==='offline');
  check('missing helper keeps offline page usable',await page.locator('.rel-owner').count()>0&&await page.locator('#checkAtlasUpdate').isEnabled());await ctx.close();
  check('no JavaScript exceptions',errors.length===0);completed=true;
 }finally{
  await browser.close();if(server.listening)await new Promise(resolve=>server.close(resolve));
  fs.writeFileSync(path.join(out,'browser-checks.json'),JSON.stringify({passed:completed,checks,errors},null,2));
  const resolved=path.resolve(fixtureRoot),expected=path.resolve(os.tmpdir())+path.sep;
  if(resolved.startsWith(expected)&&path.basename(resolved).startsWith('atlas-auto-browser-'))fs.rmSync(resolved,{recursive:true,force:true});
 }
 console.log(JSON.stringify({passed:completed,checks:checks.length}));
})().catch(e=>{console.error(e);process.exitCode=1});
