const {chromium,showAll,expand}=require('./browser_support.cjs');
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{pathToFileURL}=require('url');
const R=path.resolve(__dirname,'..'),OUT=process.env.ATLAS_QA_OUT||path.join(R,'updates/20261110-tags');
const A=JSON.parse(fs.readFileSync(path.join(R,'data/atlas.json'),'utf8'));
const skill=A.skills.find(s=>s.name==='comp-chem-workflow'&&['session','host'].includes(s.visibility));
const url=pathToFileURL(path.join(R,'打开分类网页.html')).href+'#relations';
const checks=[],errors=[];let completed=false;
function check(name,ok){checks.push({name,passed:!!ok});assert.ok(ok,name)}
(async()=>{
 const browser=await chromium.launch(),context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.route(/^https?:/,route=>route.abort());
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 try{
  await page.goto(url);await page.waitForFunction(()=>window.__atlasReady);
  await showAll(page,'relation-owners');await page.locator(`[data-owner-select="${skill.id}"]`).click();
  check('relations offers tag editing',await page.locator('.rel-source [data-open-tab="tags"]').count()===1);
  await expand(page.locator('.rel-source .entry-options'));await page.locator('.rel-source [data-open-tab="tags"]').click();
  check('empty editor and zero count',await page.locator('#tagCount').textContent()==='0 / 5');
  await page.locator('#newSkillTag').fill('   ');await page.locator('#addSkillTag').click();
  check('blank tag is rejected',(await page.locator('#tagFeedback').textContent()).includes('输入'));
  await page.locator('#newSkillTag').fill('  常用  ');
  await page.locator('#newSkillTag').dispatchEvent('compositionstart');await page.locator('#newSkillTag').press('Enter');
  check('Chinese composition Enter does not submit',await page.locator('#tagCount').textContent()==='0 / 5');
  await page.locator('#newSkillTag').dispatchEvent('compositionend');await page.locator('#newSkillTag').press('Enter');
  check('Enter adds a trimmed tag',await page.locator('.tag-editor .personal-tag-text').first().textContent()==='常用');
  await page.locator('#newSkillTag').fill('常用');await page.locator('#addSkillTag').click();
  check('duplicate tag is rejected',(await page.locator('#tagFeedback').textContent()).includes('已有'));
  for(const name of ['科研','常用工具','COMSOL','随手记']){await page.locator('#newSkillTag').fill(name);await page.locator('#addSkillTag').click()}
  check('five tags disable further entry',await page.locator('#tagCount').textContent()==='5 / 5'&&await page.locator('#newSkillTag').isDisabled()&&await page.locator('#addSkillTag').isDisabled());
  check('sixth tag rejected below the UI',await page.evaluate(id=>skillTags.add(byId.get(id),'第六个').reason,skill.id)==='limit');
  await page.screenshot({path:path.join(OUT,'tags-desktop.png')});
  await page.reload();await page.waitForFunction(()=>window.__atlasReady);
  await showAll(page,'relation-owners');await page.locator(`[data-owner-select="${skill.id}"]`).click();await expand(page.locator('.rel-source .entry-options'));await page.locator('.rel-source [data-open-tab="tags"]').click();
  check('reload preserves five tags',await page.locator('.tag-editor .personal-tag-text').count()===5);
  await page.getByRole('button',{name:'删除标签 常用工具',exact:true}).click();
  check('delete immediately frees one slot',await page.locator('#tagCount').textContent()==='4 / 5'&&await page.locator('#newSkillTag').isEnabled());
  const literal='<img src=x onerror="window.__tagInjected=true">';
  await page.locator('#newSkillTag').fill(literal);await page.locator('#addSkillTag').click();
  check('HTML-like tags render as literal text',await page.locator('.tag-editor img').count()===0&&!(await page.evaluate(()=>window.__tagInjected))&&(await page.locator('.tag-editor .personal-tag-text').allTextContents()).includes(literal));
  await page.locator('#closeReader').click();
  check('closing after an edit restores keyboard focus',await page.evaluate(()=>document.activeElement?.dataset.openTab==='tags'||document.activeElement?.id==='search'));
  await page.locator('#nav [data-view="skills"]').click();
  await showAll(page,'skills');check('every visible skill has its own editor',await page.locator('.skill-row [data-open-tab="tags"]').count()===A.summary.activeSkills);
  await page.locator('#search').fill('随手记');await page.waitForTimeout(150);
  check('existing search includes personal tags',await page.locator('[data-skill-row]').count()===1&&await page.locator(`[data-skill-row="${skill.id}"]`).count()===1);
  await page.screenshot({path:path.join(OUT,'tags-search.png')});
  await page.locator('#nav [data-view="relations"]').click();await page.locator('#search').fill('随手记');await page.waitForTimeout(150);
  check('relations also searches personal tags',await page.locator('.rel-owner').count()===1);
  await page.locator('#showTagged').click();
  check('tag view opens directly from relations',page.url().endsWith('#tags')&&await page.locator('[data-skill-row]').count()===1);
  await page.evaluate(()=>{
   const key=AtlasTags.STORAGE_KEY,data=JSON.parse(localStorage.getItem(key));
   data.entries['source:c:/removed/retired-skill/skill.md']=['已归档标签'];
   localStorage.setItem(key,JSON.stringify(data));
  });
  await page.reload();await page.waitForFunction(()=>window.__atlasReady);
  check('tag view and count survive reload',page.url().endsWith('#tags')&&await page.locator('#taggedCount').textContent()==='2');
  const orphan=page.locator('#unmatchedTags').getByText('已归档标签',{exact:true});
  check('unmatched tags are collapsed initially',!await orphan.isVisible());
  await page.locator('#unmatchedTags summary').click();
  check('tags whose source is absent can be recovered',await orphan.isVisible());
  await page.locator('#search').fill('已归档标签');await page.waitForTimeout(150);
  check('unmatched tags are searchable',await page.locator('#unmatchedTags summary').isVisible()&&await page.locator('[data-skill-row]').count()===0);
  const blocked=await browser.newContext();await blocked.addInitScript(()=>{Storage.prototype.setItem=function(){throw new DOMException('blocked','QuotaExceededError')}});
  await blocked.route(/^https?:/,route=>route.abort());
  const failure=await blocked.newPage();await failure.goto(url);await failure.waitForFunction(()=>window.__atlasReady);await failure.locator('.rel-owner').first().click();await expand(failure.locator('.rel-source .entry-options'));await failure.locator('.rel-source [data-open-tab="tags"]').click();
  await failure.locator('#newSkillTag').fill('无法保存');await failure.locator('#addSkillTag').click();
  check('storage failure is visible and not reported as saved',(await failure.locator('#tagFeedback').textContent()).includes('未能保存')&&await failure.locator('#tagCount').textContent()==='0 / 5');
  await blocked.close();
  check('no browser script errors',errors.length===0);
  completed=true;
 }finally{
  fs.writeFileSync(path.join(OUT,'browser-checks.json'),JSON.stringify({passed:completed&&checks.every(c=>c.passed),checks,errors},null,2));
  await browser.close();
 }
 console.log(JSON.stringify({passed:true,checks:checks.length}));
})().catch(e=>{console.error(e);process.exitCode=1});
