const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('C:/Users/yky/.codex/skill-runtimes/huashu-design-node-20261101/node_modules/playwright');
const root = path.resolve(__dirname, '..'), url = pathToFileURL(path.join(root, '打开分类网页.html')).href;
const out = process.env.ATLAS_QA_OUT || __dirname;
const groups = [
  ['experiment', '实验数据图', ['exploratory-data-analysis', 'statistical-analysis', 'scientific-figure-making']],
  ['simulation', '仿真场分布图', ['comsol-model-engineering', 'matplotlib', 'scientific-visualization']],
  ['mechanism', '可编辑机理图', ['research-writing-skill', 'svg-scientific-figures']],
  ['abstract', 'AI 图形摘要', ['good-story', 'happy-figure-skill', 'imagegen']]
];
const ready = page => page.waitForFunction(() => window.__atlasReady);
const count = page => page.locator('[data-canvas-node]').count();
const personalKey = 'capability-atlas-skill-canvas-v1', exampleKey = 'capability-atlas-skill-canvas-research-figures-v1';
const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key);
const checks = [], errors = [];
function check(name, condition) { assert.ok(condition, name); checks.push(name); }
async function fits(page) {
  return page.locator('#canvasStage').evaluate(stage => {
    const border = stage.getBoundingClientRect();
    return [...stage.querySelectorAll('.canvas-node,.canvas-path-note')].every(element => {
      const box = element.getBoundingClientRect();
      return box.left >= border.left && box.right <= border.right && box.top >= border.top && box.bottom <= border.bottom;
    });
  });
}
(async () => {
  const browser = await chromium.launch();
  let passed = false;
  try {
    const context = await browser.newContext({viewport: {width: 1500, height: 950}, deviceScaleFactor: 1.3});
    await context.route(/^https?:/, route => route.abort());
    const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
    await page.goto(url + '#canvas'); await ready(page);
    const id = await page.evaluate(() => A.skills.find(s => s.name === 'plotly' && active(s)).id);
    await page.locator(`[data-add-skill="${id}"]`).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-canvas-node]').length === 1);
    const personal = await stored(page, personalKey);
    await page.locator('#canvasBoardSelect').selectOption('research-figures');
    await page.waitForFunction(() => document.querySelectorAll('.canvas-path-note').length === 4);
    check('same canvas opens the named composition and its four lanes', page.url().endsWith('#canvas/research-figures') && await count(page) === 11);
    check('four lane titles and all inputs and outputs exist', JSON.stringify(await page.locator('.canvas-path-note h2').allTextContents()) === JSON.stringify(groups.map(g => g[1])) && await page.locator('.canvas-path-note dd').count() === 8);
    const expectedEdges = [];
    for (const [lane, , skills] of groups) {
      for (const [i, name] of skills.entries()) {
        const card = page.locator(`[data-canvas-node="${lane}-${i}"]`);
        assert.equal(await card.locator('.canvas-figure-step strong').textContent(), name);
        const source = await card.locator('.canvas-node-actions [data-open]').getAttribute('data-open');
        assert.ok(await page.evaluate(({source, name}) => byId.get(source)?.name === name && active(byId.get(source)), {source, name}));
        if (i) expectedEdges.push(`${lane}-${i - 1}/${lane}-${i}`);
      }
    }
    check('eleven cards point to the intended live index entries', await page.locator('[data-canvas-node] .canvas-figure-step b').count() === 11);
    const actualEdges = await page.locator('[data-edge-from]').evaluateAll(els => els.map(el => `${el.dataset.edgeFrom}/${el.dataset.edgeTo}`).sort());
    check('all seven displayed arrows connect the requested steps in order', JSON.stringify(actualEdges) === JSON.stringify(expectedEdges.sort()));
    check('all cards and route labels fit on the initial desktop', await fits(page));
    check('opening the example leaves personal and tag storage intact', await stored(page, personalKey) === personal && await stored(page, 'capability-atlas-skill-tags-v1') === null);
    fs.mkdirSync(out, {recursive: true});
    await page.locator('#canvasWorkspace').screenshot({path: path.join(out, '科研绘图四条路径.png')});
    await page.screenshot({path: path.join(out, '桌面全图.png')});
    await page.locator('[data-canvas-node="simulation-0"] .canvas-node-actions [data-open]').click();
    check('source reader opens the actual solver skill', (await page.locator('#readerTitle').textContent()) === 'comsol-model-engineering' && await page.locator('#overlay').isVisible());
    await page.locator('#closeReader').click();
    const model = page.locator('[data-canvas-node="simulation-0"]');
    const box = await model.locator('.canvas-node-head').boundingBox(), x = box.x + 15, y = box.y + 5;
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 40, y + 20, {steps: 8}); await page.mouse.up();
    await page.waitForFunction(k => localStorage.getItem(k) !== null, exampleKey);
    const edited = await stored(page, exampleKey);
    check('dragging stores example edits separately', JSON.parse(edited).nodes.find(n => n.id === 'simulation-0').x > 250 && await stored(page, personalKey) === personal);
    await page.reload(); await ready(page);
    check('reload restores edited example and its notes', await count(page) === 11 && await page.locator('.canvas-path-note').count() === 4 && await stored(page, exampleKey) === edited);
    await page.locator('#canvasBoardSelect').selectOption('personal'); await page.waitForURL(/#canvas$/);
    await page.waitForFunction(() => document.querySelectorAll('.canvas-path-note').length === 0);
    check('return restores the personal composition', page.url().endsWith('#canvas') && await count(page) === 1 && await page.locator('.canvas-path-note').count() === 0 && await stored(page, personalKey) === personal);
    const small = await context.newPage(); small.on('pageerror', e => errors.push(e.message));
    await small.setViewportSize({width: 1024, height: 768});
    await small.goto(url + '#canvas/research-figures'); await ready(small);
    check('the direct link opens with every route visible on a smaller desktop', await count(small) === 11 && await fits(small));
    await small.locator('[data-canvas-node="abstract-2"] [data-remove-node]').click();
    await small.waitForFunction(() => document.querySelectorAll('[data-canvas-node]').length === 10);
    await page.locator('#canvasBoardSelect').selectOption('research-figures');
    await page.waitForFunction(() => document.querySelectorAll('[data-canvas-node]').length === 10);
    check('another window’s example edit survives switching without changing the personal composition', await stored(page, personalKey) === personal && await page.locator('[data-edge-from]').count() === 6);
    check('no browser exceptions', !errors.length);
    passed = true;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'figure-paths-checks.json'), JSON.stringify({passed, checks, errors}, null, 2));
  }
  console.log(JSON.stringify({passed, checks: checks.length}));
})().catch(error => { console.error(error); process.exitCode = 1; });
