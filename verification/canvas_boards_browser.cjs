const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,showAll,showManage}=require('./browser_support.cjs');
const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, '打开分类网页.html')).href;
const out = process.env.ATLAS_QA_OUT || __dirname;
const base = 'capability-atlas-skill-canvas', tagKey = 'capability-atlas-skill-tags-v1';
const namePrefix = base + '-name-v1:';
const keyFor = id => base + (id === 'personal' ? '' : '-' + id) + '-v1';
const ready = page => page.waitForFunction(() => window.__atlasReady);
const stored = (page, key) => page.evaluate(key => localStorage.getItem(key), key);
const selected = page => page.locator('#canvasBoardSelect').inputValue();
const heading = page => page.locator('#pageTitle').textContent();
const count = page => page.locator('[data-canvas-node]').count();
const checks = [], errors = [];
function check(name, condition) { assert.ok(condition, name); checks.push(name); }
async function choose(page, id) {
  await page.locator('#canvasBoardSelect').selectOption(id);
  await page.waitForFunction(id => state.view === 'canvas' && state.canvasId === id, id);
}
async function create(page, name) {
  await page.locator('#canvasBoardNew').click();
  await page.locator('#canvasBoardName').fill(name);
  await page.locator('#canvasBoardSubmit').click();
  await page.waitForFunction(name => document.getElementById('canvasBoardForm').hidden && document.getElementById('pageTitle').textContent === name.trim(), name);
  return selected(page);
}
async function rename(page, name) {
  await showManage(page); await page.locator('#canvasBoardRename').click();
  await page.locator('#canvasBoardName').fill(name);
  await page.locator('#canvasBoardName').press('Enter');
  await page.waitForFunction(() => document.getElementById('canvasBoardForm').hidden || !!document.getElementById('canvasBoardFeedback').textContent);
}
async function add(page, skillId) {
  await showAll(page,'palette');
  const expected = (await count(page)) + 1;
  await page.locator(`[data-add-skill="${skillId}"]`).click();
  await page.waitForFunction(n => document.querySelectorAll('[data-canvas-node]').length === n, expected);
}
(async () => {
  const browser = await chromium.launch();
  let passed = false;
  try {
    fs.mkdirSync(out, {recursive: true});
    const context = await browser.newContext({viewport: {width: 1440, height: 930}});
    await context.route(/^https?:/, route => route.abort());
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(url + '#skills'); await ready(page);
    const legacy = await page.evaluate(({base, tagKey}) => {
      const first = A.skills.find(s => active(s) && s.name === 'comsol-model-engineering');
      const second = A.skills.find(s => active(s) && s.name === 'matplotlib');
      const makeNode = (s, id, x, y) => ({id, skillKey: AtlasTags.keyFor(s), skillId: s.id, name: s.name, x, y});
      const personal = JSON.stringify({version: 1, nodes: [makeNode(first, 'p1', 62, 84), makeNode(second, 'p2', 420, 210)], edges: [{from: 'p1', to: 'p2'}]});
      const figure = JSON.stringify({version: 1, nodes: [makeNode(first, 'simulation-0', 521, 252)], edges: []});
      localStorage.setItem(base + '-v1', personal);
      localStorage.setItem(base + '-research-figures-v1', figure);
      skillTags.add(first, '仿真');
      return {personal, figure, tags: localStorage.getItem(tagKey), ids: [first.id, second.id]};
    }, {base, tagKey});
    await page.locator('#nav [data-view="canvas"]').click();
    check('the original personal board is discovered with its existing coordinates and wire', await selected(page) === 'personal' && await count(page) === 2 && await page.locator('[data-edge-from="p1"][data-edge-to="p2"]').count() === 1 && await stored(page, keyFor('personal')) === legacy.personal);
    const oldUrl = page.url();
    await rename(page, '  我的反应器组合  ');
    check('renaming the original changes the title but not the address or stored layout', await heading(page) === '我的反应器组合' && (await page.title()).startsWith('我的反应器组合') && page.url() === oldUrl && await stored(page, keyFor('personal')) === legacy.personal);
    await choose(page, 'research-figures');
    check('edited legacy example is used in place of the default seed', await count(page) === 1 && await page.locator('.canvas-path-note').count() === 1 && await stored(page, keyFor('research-figures')) === legacy.figure);
    await rename(page, '科研绘图方案');
    await page.reload(); await ready(page);
    check('the renamed example still resolves through its original deep link', page.url().endsWith('#canvas/research-figures') && await heading(page) === '科研绘图方案' && await stored(page, keyFor('research-figures')) === legacy.figure);

    await page.locator('#canvasBoardNew').click();
    await page.locator('#canvasBoardName').fill('   ');
    await page.locator('#canvasBoardSubmit').click();
    check('empty names keep the form open and do not create a board', await page.locator('#canvasBoardName').getAttribute('aria-invalid') === 'true' && await page.locator('#canvasBoardSelect option').count() === 2);
    await page.locator('#canvasBoardName').press('Escape');
    check('cancelling returns focus without changing selection', await selected(page) === 'research-figures' && await page.locator('#canvasBoardNew').evaluate(el => el === document.activeElement));
    const a = await create(page, '流道方案对比');
    const deepLink = page.url();
    check('a new named board has a distinct fixed URL and begins empty', a !== 'research-figures' && deepLink.endsWith('#canvas/' + a) && await page.locator('#canvasEmpty').isVisible() && await page.locator('.canvas-path-note').count() === 0);
    await add(page, legacy.ids[0]); await add(page, legacy.ids[1]);
    await page.locator('[data-link-node]').first().click(); await page.locator('.canvas-node-head').last().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-edge-from]').length === 1);
    await page.locator('#canvasZoomIn').click();
    const dataA = await stored(page, keyFor(a));
    const viewA = await page.locator('#canvasNodes').evaluate(el => el.style.transform);
    const b = await create(page, '图形摘要草稿');
    check('the next board starts with its own layout and viewport', await count(page) === 0 && await page.locator('#canvasZoomValue').textContent() === '100%');
    await add(page, legacy.ids[1]);
    const dataB = await stored(page, keyFor(b));
    await choose(page, a);
    check('switching restores nodes, edges, and viewport', await count(page) === 2 && await page.locator('[data-edge-from]').count() === 1 && await page.locator('#canvasNodes').evaluate(el => el.style.transform) === viewA && await stored(page, keyFor(a)) === dataA);
    const special = 'HMF <流道> / FDCA #1';
    await rename(page, special);
    check('punctuation is literal and renaming preserves every board’s data', await heading(page) === special && page.url() === deepLink && await stored(page, keyFor(b)) === dataB && await stored(page, keyFor(a)) === dataA);
    await page.reload(); await ready(page);
    check('reloading restores the same renamed board', await heading(page) === special && await count(page) === 2 && await selected(page) === a);
    await choose(page, b); await page.goBack();
    await page.waitForFunction(id => state.canvasId === id, a);
    await page.goForward(); await page.waitForFunction(id => state.canvasId === id, b);
    check('browser back and forward recover the requested board', await count(page) === 1 && await heading(page) === '图形摘要草稿');
    await page.locator('#nav [data-view="skills"]').click(); await showAll(page,'skills');
    await page.locator(`[data-skill-row="${legacy.ids[0]}"] .skill-name`).click();
    await page.locator('#placeOnCanvas').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-canvas-node]').length === 2);
    check('the source reader adds only to the recently selected board', await selected(page) === b && await stored(page, keyFor(a)) === dataA);
    await page.locator('#nav [data-view="plugins"]').click();
    await page.locator('#nav [data-view="canvas"]').click();
    check('the navigation button reopens the last active board', await selected(page) === b);

    const other = await context.newPage(); other.on('pageerror', e => errors.push(e.message));
    await other.goto(deepLink); await ready(other);
    await showManage(other); await other.locator('#canvasBoardRename').click(); await other.locator('#canvasBoardName').fill('还在编辑');
    await choose(page, a); await rename(page, '实验与仿真');
    await other.waitForFunction(() => document.getElementById('pageTitle').textContent === '实验与仿真');
    check('a rename synchronizes between windows without discarding a draft', await other.locator('#canvasBoardName').inputValue() === '还在编辑' && await count(other) === 2);
    await other.locator('#canvasBoardCancel').click();
    await Promise.all([create(page, '并行甲'), create(other, '并行乙')]);
    await page.waitForFunction(() => document.querySelectorAll('#canvasBoardSelect option').length === 6);
    await other.waitForFunction(() => document.querySelectorAll('#canvasBoardSelect option').length === 6);
    check('independent simultaneous creations are both discoverable', (await page.locator('#canvasBoardSelect option').allTextContents()).includes('并行乙') && await heading(page) === '并行甲' && await heading(other) === '并行乙');
    await rename(page, '同名画布'); await rename(other, '同名画布');
    await page.waitForFunction(() => [...document.querySelectorAll('#canvasBoardSelect option')].filter(o => o.textContent.startsWith('同名画布（')).length === 2);
    check('duplicate names remain individually selectable', await selected(page) !== await selected(other));
    await choose(page, a); await page.locator('#canvasFit').click();
    await showManage(page); await page.locator('#canvasBoardRename').click();
    await page.screenshot({path: path.join(out, '多画布与重命名.png')});
    await page.locator('#canvasBoardCancel').click();

    const reopen = await context.newPage(); reopen.on('pageerror', e => errors.push(e.message));
    await reopen.goto(url + '#skills'); await ready(reopen); await reopen.locator('#nav [data-view="canvas"]').click();
    check('a newly opened atlas can resume the last board by navigation', await selected(reopen) === a);
    await reopen.goto(url + '#canvas'); await reopen.waitForFunction(() => state.canvasId === 'personal');
    check('the legacy personal bookmark still opens the original board', await heading(reopen) === '我的反应器组合' && await stored(reopen, keyFor('personal')) === legacy.personal);
    await reopen.goto(url + '#canvas/00000000-0000-4000-8000-000000000000'); await reopen.waitForURL(/#canvas$/);
    check('an unknown local board cannot overwrite or register an existing layout', await count(reopen) === 2 && await reopen.locator('#canvasBoardSelect option').count() === 6 && await stored(reopen, tagKey) === legacy.tags);
    await reopen.setViewportSize({width: 1024, height: 768});
    check('the board toolbar fits narrower desktop windows', await reopen.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && await reopen.locator('#canvasBoardNew').isVisible());

    const limited = await browser.newContext();
    await limited.route(/^https?:/, route => route.abort());
    await limited.addInitScript(prefix => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key.startsWith(prefix) && !window.allowBoardNames) throw new DOMException('fixture', 'QuotaExceededError');
        return write.call(this, key, value);
      };
    }, namePrefix);
    const failed = await limited.newPage(); failed.on('pageerror', e => errors.push(e.message));
    await failed.goto(url + '#canvas'); await ready(failed); await rename(failed, '等待保存');
    check('failed rename reports the error without replacing the existing name', await heading(failed) === '我的组合' && await failed.locator('#canvasBoardName').inputValue() === '等待保存' && (await failed.locator('#canvasBoardFeedback').textContent()).includes('未能保存'));
    await failed.locator('#canvasBoardCancel').click(); await failed.locator('#canvasBoardNew').click();
    await failed.locator('#canvasBoardName').fill('之后再试'); await failed.locator('#canvasBoardSubmit').click();
    check('failed creation leaves no phantom board', await failed.locator('#canvasBoardSelect option').count() === 2 && await selected(failed) === 'personal');
    await failed.evaluate(() => { window.allowBoardNames = true; });
    await failed.locator('#canvasBoardSubmit').click();
    check('a retried creation succeeds with the original typed name', await heading(failed) === '之后再试' && await failed.locator('#canvasBoardSelect option').count() === 3);
    check('no browser script errors', errors.length === 0);
    passed = true;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'multi-canvas-checks.json'), JSON.stringify({passed, checks, errors}, null, 2));
  }
  console.log(JSON.stringify({passed, checks: checks.length}));
})().catch(error => { console.error(error); process.exitCode = 1; });
