const {chromium}=require('C:/Users/yky/.codex/skill-runtimes/huashu-design-node-20261101/node_modules/playwright');
const fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const root=path.resolve(__dirname,'..'),out=path.join(root,'updates/20261120-auto-update');
(async()=>{
 const browser=await chromium.launch({headless:true}),context=await browser.newContext({viewport:{width:1440,height:1000}}),page=await context.newPage();
 const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^http/.test(r.url()))requests.push({url:r.url(),method:r.method()})});
 await page.goto(pathToFileURL(path.join(root,'打开分类网页.html')).href+'#relations');
 let phase='';const deadline=Date.now()+180000;
 while(Date.now()<deadline){
  try{phase=await page.locator('#autoUpdateBar').getAttribute('data-phase');if(['current','offline','error'].includes(phase))break}catch{}
  await page.waitForTimeout(500);
 }
 const result={phase,message:await page.locator('#autoUpdateText').textContent(),url:page.url(),revision:await page.evaluate(()=>A.buildRevision||null),summary:await page.evaluate(()=>A.summary),errors,requests,browser:browser.version()};
 await page.screenshot({path:path.join(out,'auto-update-desktop.png')});
 fs.writeFileSync(path.join(out,'live-browser-check.json'),JSON.stringify(result,null,2));
 console.log(JSON.stringify({phase:result.phase,message:result.message,revision:result.revision,errors,checkRequests:requests.filter(r=>r.url.endsWith('/api/check')).length}));
 await browser.close();if(phase!=='current'||errors.length)process.exitCode=1;
})().catch(e=>{console.error(e);process.exitCode=1});
