const {chromium}=require('C:/Users/yky/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const path=require('path');const {pathToFileURL}=require('url');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'C:/Users/yky/AppData/Local/ms-playwright/chromium-1217/chrome-win64/chrome.exe'});
 const page=await browser.newPage({viewport:{width:1440,height:1000},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/index.html')).href);
 await page.waitForFunction(()=>window.__atlasReady);
 await page.screenshot({path:path.resolve(__dirname,'desktop-initial.png')});
 console.log(JSON.stringify({errors,rows:await page.locator('[data-skill-row]').count(),title:await page.title()}));
 await browser.close();
})();
