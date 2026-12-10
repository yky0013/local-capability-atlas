const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,showAll,expand,showManage}=require('./browser_support.cjs');
const root = path.resolve(__dirname,'..'), out = process.env.ATLAS_QA_OUT || __dirname;
const atlas = JSON.parse(fs.readFileSync(path.join(root,'data/atlas.json'),'utf8')), env = atlas.environment;
const url = pathToFileURL(path.join(root,'打开分类网页.html')).href;
const cli = env.cli.find(e=>e.name==='comsolbatch'), api = env.api.find(e=>e.identity==='python/matplotlib');
const skill = atlas.skills.find(s=>s.name==='comsol-model-engineering' && ['host','session'].includes(s.visibility));
const other = env.api.find(e=>e.identity==='service/zotero-local'), tagName = '流道仿真';
const checks=[], errors=[];
const count = (page,n)=>page.waitForFunction(n=>document.querySelectorAll('[data-canvas-node]').length===n,n);
const options = page=>page.locator('[data-canvas-skill]');
const stored = page=>page.evaluate(()=>JSON.parse(localStorage.getItem('capability-atlas-skill-canvas-v1')));
function check(name, ok){ assert.ok(ok,name); checks.push(name); }
async function openIndex(page,kind){ await page.locator(`#nav [data-view="${kind}"]`).click(); }
async function addTag(page, name){
  await page.locator('#tabTags').click(); await page.locator('#newSkillTag').fill(name); await page.locator('#addSkillTag').click();
  await page.waitForFunction(()=>document.querySelector('#tagFeedback')?.dataset.kind==='success');
}
async function wire(page,from,to){
  await page.locator(`[data-canvas-node="${from}"] [data-link-node]`).click();
  await page.locator(`[data-canvas-node="${to}"] .canvas-node-head`).click();
  await page.locator(`[data-edge-from="${from}"][data-edge-to="${to}"]`).waitFor({state:'attached'});
}
async function move(page,id,x,y){
  const stage=await page.locator('#canvasStage').boundingBox(), card=page.locator(`[data-canvas-node="${id}"]`);
  const header=await card.locator('.canvas-node-head').boundingBox(), rect=await card.boundingBox();
  const start={x:header.x+10,y:header.y+7};
  await page.mouse.move(start.x,start.y);await page.mouse.down();
  await page.mouse.move(start.x+stage.x+x-rect.x,start.y+stage.y+y-rect.y,{steps:9});await page.mouse.up();
  await page.waitForFunction(({id,x,y})=>{
    const n=JSON.parse(localStorage.getItem('capability-atlas-skill-canvas-v1')).nodes.find(n=>n.id===id);
    return Math.abs(n.x-x)<=2&&Math.abs(n.y-y)<=2;
  },{id,x,y});
}
(async()=>{
  fs.mkdirSync(out,{recursive:true}); const browser=await chromium.launch();
  let passed=false;
  try{
    const ctx=await browser.newContext({viewport:{width:1450,height:950},acceptDownloads:true});await ctx.route(/^https?:/,r=>r.abort());
    const page=await ctx.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto(url+'#cli');await page.waitForFunction(()=>window.__atlasReady);
    await showAll(page,'cli');check('CLI URL displays every discovered command',await page.locator('[data-environment-id]').count()===env.cli.length);
    await page.locator('#search').fill('comsolbatch');
    const cliRow=page.locator(`[data-environment-id="${cli.id}"]`);
    await cliRow.locator('.skill-name').click();
    await page.locator('#tabDetails').click();await expand(page.locator('#readerContent .reader-disclosure'));check('command reader shows installation path, evidence, status and no skill-only controls', (await page.locator('#readerContent').innerText()).includes('comsolbatch.exe')&&await page.locator('#tabSource').isHidden()&&await page.locator('#downloadSource').isHidden()&&await page.locator('#copyPath').textContent()==='复制入口');
    await addTag(page,tagName);await page.locator('#closeReader').click();await expand(cliRow.locator('.entry-options'));await cliRow.locator('[data-place-entry]').click();await count(page,1);
    check('a CLI can be placed from the index on an existing board', (await stored(page)).nodes[0].entryType==='cli');
    await openIndex(page,'api');
    await showAll(page,'api');check('API URL displays every registered interface',await page.locator('[data-environment-id]').count()===env.api.length);
    await expand(page.locator('#categoryBrowser'));await page.locator('[data-category="HTTP 服务"]').click();
    await showAll(page,'api');check('API category filter selects only HTTP services',await page.locator('[data-environment-id]').count()===env.api.filter(e=>e.category==='HTTP 服务').length);
    await showAll(page,'api');await page.locator(`[data-open="${other.id}"]`).first().click();
    await page.locator('#tabDetails').click();await expand(page.locator('#readerContent .reader-disclosure'));check('local service details show the recorded HTTP address and its verification level', (await page.locator('#readerContent').innerText()).includes('http://127.0.0.1:23119/api/')&&(await page.locator('#readerContent').innerText()).includes(other.status));
    await page.locator('#closeReader').click();await page.locator('#clearCategory').click();
    const method=env.api.find(e=>e.identity==='method/mcp__comsol_docs__get_source');
    await page.locator('#search').fill(method.identifier);await page.locator(`[data-environment-id="${method.id}"] .skill-name`).click();
    await page.locator('#tabDetails').click();await expand(page.locator('#readerContent .reader-disclosure'));check('session interfaces show the original observation time and full method identifier', (await page.locator('#readerContent').innerText()).includes(env.methodsObservedAt)&&(await page.locator('#readerContent').innerText()).includes(method.identifier));
    await page.locator('#closeReader').click();await page.locator('#search').fill('matplotlib');
    await page.locator(`[data-environment-id="${api.id}"] .skill-name`).click();
    await page.locator('#tabDetails').click();await expand(page.locator('#readerContent .reader-disclosure'));check('Python API is tied to installed module metadata', (await page.locator('#readerContent').innerText()).includes('import matplotlib')&&(await page.locator('#readerContent').innerText()).includes('site-packages'));
    await addTag(page,tagName);await page.locator('#placeOnCanvas').click();await count(page,2);
    await page.locator('#canvasSearch').fill(skill.name);
    await page.locator(`[data-add-skill="${skill.id}"]`).click();await count(page,3);
    await page.locator(`[data-open="${skill.id}"][data-open-tab="tags"]`).first().click();await addTag(page,tagName);await page.locator('#closeReader').click();
    const data=await stored(page), [c,a,s]=data.nodes.map(n=>n.id);
    await move(page,s,65,245);await move(page,c,410,245);await move(page,a,750,245);
    await wire(page,s,c);await wire(page,c,a);
    check('one editable layout holds Skill, CLI and API nodes with directed cross-type wires',await page.locator('#canvasCounts').textContent()==='1 个 Skill · 1 个 CLI · 1 个 API · 2 条连线');
    await page.locator('#canvasSearch').fill('');
    for(const [kind,items] of [['cli',env.cli],['api',env.api],['all',[...atlas.skills,...env.cli,...env.api]]]){
      await page.locator(`[data-entry-kind="${kind}"]`).click();
      await showAll(page,'palette');check('palette enumerates '+kind,await options(page).count()===items.length);
    }
    await page.locator('#canvasTagMenu summary').click();await page.locator(`[data-canvas-filter="tag:${tagName}"]`).click();
    check('a shared tag selects entries of all three kinds',await options(page).count()===3);
    await page.screenshot({path:path.join(out,'Skill-CLI-API组合画布.png')});
    const before=await stored(page);await page.reload();await page.waitForFunction(()=>window.__atlasReady);
    check('mixed types, identities, wires and positions survive a reload',JSON.stringify(before)===JSON.stringify(await stored(page)) && await page.locator('.canvas-node[data-kind="api"]').count()===1);
    await page.locator('[data-entry-kind="api"]').click();await page.locator('#canvasSearch').fill(other.name);
    await page.locator(`[data-canvas-skill="${other.id}"]`).dragTo(page.locator('#canvasStage'),{sourcePosition:{x:4,y:5},targetPosition:{x:135,y:55}});await count(page,4);
    check('API cards also support native drag from the palette',(await stored(page)).nodes.at(-1).skillId===other.id);
    await showManage(page); await page.locator('#canvasBoardDelete').click();
    check('delete confirmation counts mixed cards', (await page.locator('#canvasDeleteDetails').textContent()).includes('4 张卡片和 2 条连线'));
    await page.locator('#canvasDeleteCancel').click();
    await openIndex(page,'skills');await page.locator('#showTagged').click();
    check('personal tag index includes genuine CLI and API entries',await page.locator('[data-environment-id]').count()===2&&await page.locator('[data-skill-row]').count()===1&&await page.locator('#unmatchedTags').count()===0);
    const download=page.waitForEvent('download');await page.locator('#exportIndex').click();const file=await download;
    const index=JSON.parse(fs.readFileSync(await file.path(),'utf8'));
    check('export includes complete CLI and API inventories',index.environment.cli.length===env.cli.length&&index.environment.api.length===env.api.length);
    check('no browser exceptions',errors.length===0);passed=true;
  }finally{
    await browser.close();fs.writeFileSync(path.join(out,'environment-ui-checks.json'),JSON.stringify({passed,checks,errors},null,2));
  }
  console.log(JSON.stringify({passed,checks:checks.length}));
})().catch(e=>{console.error(e);process.exitCode=1;});
