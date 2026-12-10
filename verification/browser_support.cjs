'use strict';
const path=require('node:path'),os=require('node:os');
let playwright;
try { playwright=require('playwright'); }
catch { playwright=require(path.join(os.homedir(),'.codex/skill-runtimes/huashu-design-node-20261101/node_modules/playwright')); }

async function showAll(page,scope){
  await page.evaluate(scope=>{
    let button;
    while((button=document.querySelector('[data-more-list="'+CSS.escape(scope)+'"]')))button.click();
  },scope);
}
async function expand(details){
  if(!await details.evaluate(e=>e.open))await details.locator(':scope > summary').click();
}
async function showManage(page){ await expand(page.locator('#canvasBoardManage')); }
async function selectConnection(page,from,to){
  for(;;){
    const links=page.locator('#readerGraphStage [data-connection-edge]');
    const index=await links.evaluateAll((items,pair)=>items.findIndex(el=>el.dataset.from===pair[0]&&el.dataset.to===pair[1]),[from,to]);
    if(index>=0){const edge=links.nth(index);await edge.focus();if(await edge.getAttribute('aria-pressed')!=='true')await edge.press('Enter');await page.locator('#connectionEvidence').waitFor();return;}
    const next=page.locator('[data-connection-page="1"]:enabled');
    if(!await next.count())throw Error('Expected connection was not found');
    await next.click();
  }
}
module.exports={chromium:playwright.chromium,showAll,expand,showManage,selectConnection};
