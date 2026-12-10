const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,showAll,showManage}=require('./browser_support.cjs');
const root = path.resolve(__dirname, '..'), url = pathToFileURL(path.join(root, '打开分类网页.html')).href;
const out = process.env.ATLAS_QA_OUT || __dirname, base = 'capability-atlas-skill-canvas';
const keyFor = id => base + (id === 'personal' ? '' : '-' + id) + '-v1';
const nameKey = id => base + '-name-v1:' + id;
const raw = (p, k) => p.evaluate(k => localStorage.getItem(k), k);
const ready = p => p.waitForFunction(() => window.__atlasReady);
const checks = [], errors = [];
function check(name, result) { assert.ok(result, name); checks.push(name); }
async function openDelete(p) {
  await showManage(p); await p.locator('#canvasBoardDelete').click();
  await p.locator('#canvasDeleteDialog[open]').waitFor();
}
async function confirmDelete(p) {
  await openDelete(p); await p.locator('#canvasDeleteConfirm').click();
  await p.locator('#canvasDeleteDialog').waitFor({state: 'hidden'});
}
async function add(p, skill, total) {
  await showAll(p,'palette');
  await p.locator(`[data-add-skill="${skill}"]`).click();
  await p.waitForFunction(n => document.querySelectorAll('[data-canvas-node]').length === n, total);
}
async function holdLock(p, key) {
  await p.evaluate(async key => {
    let acquired;
    const ready = new Promise(resolve => { acquired = resolve; });
    window.heldCanvasLock = navigator.locks.request(key, () => {
      acquired(); return new Promise(resolve => { window.releaseCanvasLock = resolve; });
    });
    await ready;
  }, key);
}
async function release(p, key) {
  await p.evaluate(async key => { window.releaseCanvasLock(); await window.heldCanvasLock; await navigator.locks.request(key, () => {}); }, key);
}
(async () => {
  fs.mkdirSync(out, {recursive: true});
  const browser = await chromium.launch();
  let passed = false;
  try {
    const ctx = await browser.newContext({viewport: {width: 1440, height: 930}});
    await ctx.route(/^https?:/, route => route.abort());
    const page = await ctx.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(url + '#canvas'); await ready(page);
    const ids = await page.evaluate(() => ['plotly','matplotlib'].map(name => A.skills.find(s => active(s) && s.name === name).id));
    const tags = await page.evaluate(id => { skillTags.add(byId.get(id), '绘图'); return localStorage.getItem(AtlasTags.STORAGE_KEY); }, ids[0]);
    await add(page, ids[0], 1);
    const personal = await raw(page, keyFor('personal'));
    await page.locator('#canvasBoardNew').click(); await page.locator('#canvasBoardName').fill('流道草稿'); await page.locator('#canvasBoardSubmit').click();
    const id = await page.locator('#canvasBoardSelect').inputValue(), link = page.url(), key = keyFor(id);
    await add(page, ids[0], 1); await add(page, ids[1], 2);
    await page.locator('[data-link-node]').first().click(); await page.locator('.canvas-node-head').last().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-edge-from]').length === 1);
    const graph = await raw(page, key);
    await openDelete(page);
    check('the confirmation identifies the exact board and impact', (await page.locator('#canvasDeleteDetails').textContent()).includes('「流道草稿」包含 2 张技能卡和 1 条连线') && await page.locator('#canvasDeleteCancel').evaluate(el => el === document.activeElement));
    await page.screenshot({path: path.join(out, '删除画布确认.png')});
    await page.keyboard.press('Escape');
    check('Esc dismisses deletion without touching the board', !await page.locator('#canvasDeleteDialog').isVisible() && await raw(page, key) === graph);
    await holdLock(page, key);
    await openDelete(page); await page.locator('#canvasDeleteConfirm').click(); await page.locator('#canvasDeleteCancel').click();
    await release(page, key);
    check('cancelling while another edit holds the lock cancels the pending deletion', await raw(page, key) === graph && await page.locator('#canvasBoardSelect').inputValue() === id);

    const other = await ctx.newPage(); other.on('pageerror', e => errors.push(e.message)); await other.goto(link); await ready(other);
    await holdLock(page, key);
    await openDelete(page); await page.locator('#canvasDeleteConfirm').click();
    await other.locator('[data-canvas-node]').first().focus(); await other.keyboard.press('ArrowRight');
    await showManage(other); await other.locator('#canvasBoardRename').click(); await other.locator('#canvasBoardName').fill('过期编辑'); await other.locator('#canvasBoardSubmit').click();
    await release(page, key);
    await Promise.all([page, other].map(p => p.waitForFunction(() => state.canvasId === 'personal' && !document.getElementById('canvasDeleteDialog').open)));
    check('confirmed deletion removes only the target layout, leaving other cards and tags intact', await raw(page, key) === null && await raw(page, nameKey(id)) === '' && await raw(page, keyFor('personal')) === personal && await raw(page, 'capability-atlas-skill-tags-v1') === tags);
    check('stale moves and renames cannot resurrect the deleted board in another window', await other.locator('#canvasBoardSelect option').count() === 2 && await raw(other, key) === null && await other.locator('#canvasBoardForm').isHidden());
    check('both windows discard the deleted viewport', await Promise.all([page, other].map(p => p.evaluate(k => sessionStorage.getItem(k), base + '-' + id + '-camera-v1'))).then(values => values.every(v => v === null)));
    await page.goto(link); await page.waitForURL(/#canvas$/);
    check('a deleted bookmark resolves to a surviving board', await page.locator('#canvasBoardSelect').inputValue() === 'personal' && await page.locator('[data-canvas-node]').count() === 1);
    await confirmDelete(page);
    await page.waitForURL(/#canvas\/research-figures$/);
    check('the original personal board can be removed', await raw(page, keyFor('personal')) === null && await page.locator('#canvasBoardSelect option').count() === 1 && await page.locator('[data-canvas-node]').count() === 11);
    await openDelete(page);
    check('the untouched built-in example reports its seeded card and wire counts', (await page.locator('#canvasDeleteDetails').textContent()).includes('11 张技能卡和 7 条连线'));
    await page.locator('#canvasDeleteConfirm').click(); await page.locator('#canvasNoBoards').waitFor();
    await other.locator('#canvasNoBoards').waitFor();
    check('deleting the last board produces a usable empty state in all windows', await page.locator('#canvasBoardSelect').isDisabled() && await page.locator('#canvasBoardRename').isDisabled() && await page.locator('#canvasBoardDelete').isDisabled() && await page.locator('#canvasBoardNew').isEnabled() && await page.locator('#canvasStage').isHidden());
    await page.reload(); await ready(page); await page.goto(url + '#canvas/research-figures'); await page.waitForURL(/#canvas$/);
    check('a reload and the old example link do not regenerate either built-in board', await page.locator('#canvasNoBoards').isVisible() && await page.locator('[data-canvas-node]').count() === 0 && await raw(page, nameKey('research-figures')) === '');
    await page.locator('#nav [data-view="skills"]').click(); await showAll(page,'skills'); await page.locator(`[data-skill-row="${ids[0]}"] .skill-name`).click();
    await page.locator('#placeOnCanvas').click(); await page.locator('#canvasBoardForm').waitFor();
    await page.locator('#canvasBoardName').fill('新的研究画布'); await page.locator('#canvasBoardSubmit').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-canvas-node]').length === 1);
    await other.waitForFunction(() => document.getElementById('pageTitle').textContent === '新的研究画布');
    check('the reader can create a replacement board and place exactly the chosen skill', await page.locator('#canvasBoardSelect option').count() === 1 && await page.locator('.canvas-node-head strong').textContent() === 'plotly');
    await confirmDelete(page); await page.locator('#canvasNoBoards').waitFor();
    await page.locator('#canvasBoardNew').click(); await page.locator('#canvasBoardName').fill('空白画布'); await page.locator('#canvasBoardSubmit').click();
    check('creating directly after the last deletion starts with an empty board', await page.locator('#pageTitle').textContent() === '空白画布' && await page.locator('#canvasEmpty').isVisible() && await page.locator('#canvasBoardSelect option').count() === 1);

    const limited = await browser.newContext(); await limited.route(/^https?:/, route => route.abort());
    await limited.addInitScript(({key, marker}) => {
      const write = Storage.prototype.setItem, drop = Storage.prototype.removeItem;
      Storage.prototype.setItem = function(k,v) {
        if (window.failDelete === 'marker' && k === marker && v === '') throw new DOMException('fixture', 'QuotaExceededError');
        return write.call(this,k,v);
      };
      Storage.prototype.removeItem = function(k) {
        if (window.failDelete === 'layout' && k === key) throw new DOMException('fixture', 'SecurityError');
        return drop.call(this,k);
      };
    }, {key: keyFor('personal'), marker: nameKey('personal')});
    const bad = await limited.newPage(); bad.on('pageerror', e => errors.push(e.message)); await bad.goto(url + '#canvas'); await ready(bad);
    await add(bad, ids[0], 1); const kept = await raw(bad, keyFor('personal'));
    for (const fail of ['marker', 'layout']) {
      await bad.evaluate(value => { window.failDelete = value; }, fail);
      await openDelete(bad); await bad.locator('#canvasDeleteConfirm').click();
      await bad.waitForFunction(() => document.getElementById('canvasDeleteFeedback').textContent.includes('删除未完成'));
      check('a failed ' + fail + ' write leaves the existing board discoverable and unchanged', await raw(bad, keyFor('personal')) === kept && await raw(bad, nameKey('personal')) === null && await bad.locator('#canvasBoardSelect option').count() === 2);
      await bad.locator('#canvasDeleteCancel').click();
    }
    await bad.evaluate(() => { window.failDelete = null; });
    await confirmDelete(bad);
    check('retrying a failed deletion removes the intended board', await raw(bad, keyFor('personal')) === null && await bad.locator('#canvasBoardSelect').inputValue() === 'research-figures');
    check('no browser script exceptions', errors.length === 0);
    passed = true;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'canvas-delete-checks.json'), JSON.stringify({passed, checks, errors}, null, 2));
  }
  console.log(JSON.stringify({passed, checks: checks.length}));
})().catch(error => { console.error(error); process.exitCode = 1; });
