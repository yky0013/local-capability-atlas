const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const {chromium}=require('./browser_support.cjs');
const root=path.resolve(__dirname,'..'),out=process.env.ATLAS_QA_OUT||__dirname;
const atlas=JSON.parse(fs.readFileSync(path.join(root,'data/atlas.json'),'utf8')),checks=[],errors=[];
function ok(name,c){assert.ok(c,name);checks.push(name);}
(async()=>{
 const b=await chromium.launch();let done=false;fs.mkdirSync(out,{recursive:true});
 try{
  const p=await b.newPage({viewport:{width:1440,height:930}});await p.route(/^https?:/,r=>r.abort());p.on('pageerror',e=>errors.push(e.message));
  const url=pathToFileURL(path.join(root,'打开分类网页.html')).href;
  await p.goto(url+'#skills');await p.waitForFunction(()=>window.__atlasReady);
  for(const [kind,selector,n] of [['skills','[data-skill-row]',atlas.summary.activeSkills],['cli','[data-environment-id]',atlas.environment.cli.length],['api','[data-environment-id]',atlas.environment.api.length],['plugins','.plugin-item',atlas.plugins.length],['mcp','.mcp-item',atlas.mcp.length]]){
   await p.locator(`#nav [data-view="${kind}"]`).click();
   ok(kind+' starts with its total and at most twelve items',await p.locator(selector).count()===Math.min(n,12)&&(await p.locator('.results-heading').innerText()).includes(String(n)));
   if(n>12){
    await p.locator(`[data-more-list="${kind}"]`).click();
    ok(kind+' reveals the next batch',await p.locator(selector).count()===Math.min(n,24));
   }
  }
  await p.locator('#nav [data-view="api"]').click();const api=atlas.environment.api.at(-1);
  await p.locator('#search').fill(api.identifier);
  await p.locator(`#view [data-environment-id="${api.id}"] .skill-name`).click();
  ok('search reaches an unloaded API and shows the overview above its folded evidence',await p.locator('#readerOverview').isVisible()&&(await p.locator('#readerOverview').innerText()).includes(api.summary)&&!await p.locator('.environment-evidence').isVisible());
  await p.locator('#tabDetails').click();ok('API evidence stays folded until requested',await p.locator('#readerContent .reader-disclosure').count()===1&&!await p.locator('#readerContent .environment-evidence').isVisible());
  await p.locator('#closeReader').click();await p.locator('#nav [data-view="relations"]').click();
  ok('relations initially displays no quotes or target panel',await p.locator('.rel-source,.edge blockquote').count()===0);
  await p.locator('.rel-owner').first().click();const detail=p.locator('.edge-evidence').first();
  ok('selecting a relation does not construct the evidence text',await detail.locator('blockquote').count()===0);
  await detail.locator(':scope > summary').click();await detail.locator('[data-evidence-line]').waitFor();
  ok('requesting evidence reveals exact text and a source link',await detail.locator('blockquote').count()>0);
  await p.locator('#nav [data-view="canvas"]').click();
  ok('canvas palette and management tools disclose on demand',await p.locator('[data-canvas-skill]').count()===12&&!await p.locator('#canvasBoardRename').isVisible());
  await p.locator('[data-entry-kind="api"]').click();await p.locator('#canvasSearch').fill(api.identifier);
  ok('canvas search includes items beyond the default batch',await p.locator(`[data-canvas-skill="${api.id}"]`).isVisible());
  await p.screenshot({path:path.join(out,'画布渐进浏览.png')});ok('no page errors',errors.length===0);done=true;
 }finally{await b.close();fs.writeFileSync(path.join(out,'disclosure-checks.json'),JSON.stringify({passed:done,checks,errors},null,2));}
 console.log(JSON.stringify({passed:done,checks:checks.length}));
})().catch(e=>{console.error(e);process.exitCode=1;});
