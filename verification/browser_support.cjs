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
module.exports={chromium:playwright.chromium,showAll,expand,showManage};
