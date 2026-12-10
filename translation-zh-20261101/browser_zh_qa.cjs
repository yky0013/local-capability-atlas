const {chromium}=require('../verification/browser_support.cjs');
const fs=require('fs'),path=require('path'),{pathToFileURL}=require('url');
const R=__dirname,P=path.dirname(R),A=JSON.parse(fs.readFileSync(path.join(P,'data/atlas.json'),'utf8')),T=JSON.parse(fs.readFileSync(path.join(P,'data/translations-zh.json'),'utf8'));
const OUT=process.env.ATLAS_QA_OUT||R;
const results=[],errors=[],external=[];function check(name,passed,detail){results.push({name,passed:!!passed,detail});if(!passed)console.log('FAIL',name,detail||'')}
(async()=>{
 const browser=await chromium.launch();const ctx=await browser.newContext({viewport:{width:1440,height:1000},acceptDownloads:true});const page=await ctx.newPage();
 await ctx.route(/^https?:/,route=>route.abort());
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(/^https?:/.test(r.url())&&new URL(r.url()).hostname!=='127.0.0.1')external.push(r.url())});
 await page.goto(pathToFileURL(path.join(P,'dist/index.html')).href);await page.waitForFunction(()=>window.__atlasReady);
 const s=A.skills.find(s=>s.name==='comp-chem-workflow'&&['host','session'].includes(s.visibility)),source=A.documents[s.id],zh=T[s.id].text;
 await page.locator('#search').fill(s.name);await page.waitForTimeout(180);await page.locator(`[data-open="${s.id}"]`).first().click();
 await page.locator('#tabSource').click();check('Chinese is default',await page.locator('#readerMode').inputValue()==='zh');
 check('native-agent translation label',await page.locator('#readerContent').getByText('智能体翻译',{exact:false}).count()>0);
 const zhLines=zh.split('\n');if(zhLines.at(-1)==='')zhLines.pop();
 const visible=await page.locator('#codeLines .line-text').allTextContents();check('full Chinese source rendered',JSON.stringify(visible)===JSON.stringify(zhLines.map(x=>x||' ')));
 let query='';const meta=A.skills.map(x=>`${x.name} ${x.summary} ${x.description} ${x.category} ${x.path}`).join('\n');
 for(const m of zh.matchAll(/[\u4e00-\u9fff]{8,16}/g)){if(!source.includes(m[0])&&!meta.includes(m[0])){query=m[0];break}}
 check('Chinese-only prose found for search',!!query);
 await page.locator('#sourceFind').fill(query);check('Chinese in-file search',await page.locator('.code-line.match').count()>0);
 await page.screenshot({path:path.join(OUT,'reader-chinese.png')});
 const downloadPromise=page.waitForEvent('download');await page.locator('#downloadSource').click();const d=await downloadPromise;
 check('Chinese download filename',d.suggestedFilename()==='SKILL.zh-CN.md');check('download matches complete translation',fs.readFileSync(await d.path(),'utf8')===zh);
 await page.locator('#readerMode').selectOption('original');const originalLines=source.split('\n');if(originalLines.at(-1)==='')originalLines.pop();check('original still available',JSON.stringify(await page.locator('#codeLines .line-text').allTextContents())===JSON.stringify(originalLines.map(x=>x||' ')));
 await page.locator('#readerMode').selectOption('bilingual');check('bilingual columns align',await page.locator('#codeLines .line-zh').count()===s.lineCount&&await page.locator('#codeLines .line-original').count()===s.lineCount);
 await page.screenshot({path:path.join(OUT,'reader-bilingual.png')});
 await page.locator('#readerMode').selectOption('zh');await page.locator('#tabEvidence').click();await page.locator('#readerContent .edge-evidence>summary').first().click();check('Chinese reference evidence available',await page.locator('#readerContent blockquote[lang="zh-CN"]').count()>0);
 const ref=s.references.find(r=>['call','handoff','reference'].includes(r.kind));await page.locator(`#readerContent [data-evidence-line="${ref.line}"]`).first().click();check('evidence jumps to original line',await page.locator('#readerMode').inputValue()==='original'&&await page.locator('.code-line.highlight').getAttribute('data-line')===String(ref.line));
 await page.locator('#closeReader').click();await page.locator(`[data-open="${s.id}"]`).first().click();check('evidence jump does not replace Chinese preference',await page.locator('#readerMode').inputValue()==='zh');await page.locator('#closeReader').click();
 await page.locator('#search').fill(query);await page.waitForTimeout(180);check('Chinese-only text not mistaken for metadata search',await page.locator('[data-skill-row]').count()===0);
 await page.locator('#advancedFilters summary').click();await page.locator('#fulltext').check();check('Chinese full-text search finds source',await page.locator(`[data-skill-row="${s.id}"]`).count()===1);
 await page.locator('#search').fill('');await page.waitForTimeout(180);await page.locator('#fulltext').uncheck();
 const readerFailures=await page.evaluate(()=>{const fails=[];for(const s of A.skills){openReader(s.id,'source',null,false);const translated=translationFor(s).state==='valid';if(document.querySelectorAll('#codeLines .code-line').length!==s.lineCount||document.querySelector('#readerMode').value!=='zh'||translated!==!!document.querySelector('#codeLines .line-text[lang="zh-CN"]'))fails.push(s.id)}closeReader();return fails});check('all indexed documents use translations or their original fallback',readerFailures.length===0,readerFailures);
 await page.evaluate(id=>{const saved=A.translations[id].sourceSha256;A.translations[id].sourceSha256='stale';openReader(id,'source');window.__savedTranslationHash=saved},s.id);check('changed-source translation falls back safely',await page.locator('#readerContent').textContent().then(t=>t.includes('哈希')||t.includes('更新')));check('stale copy displays original lines',await page.locator('#codeLines .line-text').first().textContent()===originalLines[0]);await page.evaluate(id=>{A.translations[id].sourceSha256=window.__savedTranslationHash;closeReader()},s.id);
 check('no page errors',errors.length===0,errors);check('no external web requests',external.length===0,external);
 const report={passed:results.every(x=>x.passed),checks:results.length,failed:results.filter(x=>!x.passed),errors,externalRequests:external,details:results};fs.writeFileSync(path.join(OUT,'browser-zh-checks.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:report.passed,checks:report.checks,failed:report.failed}));await browser.close();process.exit(report.passed?0:1);
})().catch(e=>{console.error(e);process.exit(1)});
