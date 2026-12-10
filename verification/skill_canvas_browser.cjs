const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium,showAll}=require('./browser_support.cjs');
const root = path.resolve(__dirname, '..');
const out = process.env.ATLAS_QA_OUT || __dirname;
const url = pathToFileURL(path.join(root, '打开分类网页.html')).href;
const key = 'capability-atlas-skill-canvas-v1';
const atlas = JSON.parse(fs.readFileSync(path.join(root, 'data/atlas.json'), 'utf8'));
const pick = name => atlas.skills.find(s => s.name === name && ['session', 'host'].includes(s.visibility));
const model = pick('comsol-model-engineering'), hpc = pick('hpc-submit'), figure = pick('scientific-figure-making'), docs = pick('comsol-docs');
const checks = [], errors = [];
function check(name, ok) { assert.ok(ok, name); checks.push(name); }
function watch(page) { page.on('pageerror', e => errors.push(e.message)); }
const ready = async page => {await page.waitForFunction(() => window.__atlasReady === true);await showAll(page,'palette');};
const board = page => page.evaluate(key => JSON.parse(localStorage.getItem(key)), key);
const nodes = page => page.locator('[data-canvas-node]');
const edges = page => page.locator('[data-edge-from]');
const card = (page, id) => page.locator(`[data-canvas-node="${id}"]`);
const choice = (page, skill) => page.locator(`[data-canvas-skill="${skill.id}"]`);
const waitCount = (page, count) => page.waitForFunction(count => document.querySelectorAll('[data-canvas-node]').length === count, count);
async function add(page, skill) {
  const count = await nodes(page).count();
  await showAll(page,'palette'); await choice(page, skill).locator('[data-add-skill]').click();
  await waitCount(page, count + 1);
  return (await board(page)).nodes.at(-1).id;
}
async function tag(page, skill, name) {
  await showAll(page,'palette');await choice(page, skill).locator('[data-open-tab="tags"]').click();
  await page.locator('#newSkillTag').fill(name);
  await page.locator('#addSkillTag').click();
  await page.locator('#closeReader').click();
}
async function filter(page, key) {
  if (!await page.locator('#canvasTagMenu').evaluate(el => el.open)) await page.locator('#canvasTagMenu summary').click();
  await page.locator('[data-canvas-filter]').evaluateAll((buttons, key) => {
    if (!buttons.some(b => b.dataset.canvasFilter === key)) throw new Error('Missing tag filter ' + key);
  }, key);
  await page.locator(`[data-canvas-filter="${key}"]`).click(); await showAll(page,'palette');
}
async function link(page, a, b) {
  await card(page, a).locator('[data-link-node]').click();
  await card(page, b).locator('.canvas-node-head').click();
  await page.locator(`[data-edge-from="${a}"][data-edge-to="${b}"]`).waitFor({state: 'attached'});
}
async function dragCard(page, id, dx, dy) {
  const rect = await card(page, id).locator('.canvas-node-head').boundingBox();
  const start = {x: rect.x + 10, y: rect.y + 6};
  await page.mouse.move(start.x, start.y); await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, {steps: 10}); await page.mouse.up();
}
async function place(page, id, x, y) {
  const prior = (await board(page)).nodes.find(n => n.id === id);
  await dragCard(page, id, x - prior.x, y - prior.y);
  await page.waitForFunction(({key, id, x, y}) => {
    const n = JSON.parse(localStorage.getItem(key)).nodes.find(n => n.id === id);
    return Math.abs(n.x - x) <= 2 && Math.abs(n.y - y) <= 2;
  }, {key, id, x, y});
}

(async () => {
  const browser = await chromium.launch();
  let passed = false;
  fs.mkdirSync(out, {recursive: true});
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 960}});
    await context.route(/^https?:/, route => route.abort());
    const page = await context.newPage(); watch(page);
    await page.goto(url + '#relations'); await ready(page);
    await page.locator('#nav [data-view="canvas"]').click();
    check('fixed atlas navigation opens a separate empty canvas', page.url().endsWith('#canvas') && await page.locator('#canvasEmpty').isVisible());
    await showAll(page,'palette'); const ids = await page.locator('[data-canvas-skill]').evaluateAll(rows => rows.map(r => r.dataset.canvasSkill));
    check('every indexed source is available, including inactive and reference entries', ids.length === atlas.skills.length && atlas.skills.every(s => ids.includes(s.id)));
    await page.screenshot({path: path.join(out, 'canvas-empty.png')});
    await tag(page, model, '建模'); await tag(page, hpc, '计算');
    await tag(page, figure, '绘图'); await tag(page, docs, '建模');
    const originalTags = await page.evaluate(() => localStorage.getItem(AtlasTags.STORAGE_KEY));
    await filter(page, 'tag:建模');
    check('personal tag edits immediately update exact classification', await page.locator('[data-canvas-skill]').count() === 2 && await choice(page, docs).isVisible());
    await filter(page, 'tag:计算');
    check('multiple tags match the union', await page.locator('[data-canvas-skill]').count() === 3 && await choice(page, hpc).isVisible());
    await page.locator('#canvasSearch').fill('hpc-submit');
    check('search narrows selected tags', await page.locator('[data-canvas-skill]').count() === 1);
    await page.locator('#canvasSearch').fill('no-matching-skill-fixture');
    await page.locator('[data-canvas-reset]').click();
    await filter(page, 'untagged');
    check('untagged items remain selectable', await page.locator('[data-canvas-skill]').count() === atlas.skills.length - 4);
    await filter(page, 'all'); await page.locator('#canvasTagMenu summary').click();

    const a = await add(page, model), b = await add(page, hpc);
    const stage = page.locator('#canvasStage'), rect = await stage.boundingBox();
    const drop = {x: Math.round(rect.width * 0.72), y: Math.round(rect.height * 0.67)};
    await choice(page, figure).dragTo(stage, {sourcePosition: {x: 6, y: 5}, targetPosition: drop});
    await waitCount(page, 3);
    let data = await board(page);
    const c = data.nodes[2].id, cardBox = await card(page, c).boundingBox();
    check('native drag from library places the skill at the drop point',
      data.nodes[2].skillId === figure.id && Math.abs(cardBox.x + cardBox.width / 2 - rect.x - drop.x) <= 2 && Math.abs(cardBox.y + cardBox.height / 2 - rect.y - drop.y) <= 2);
    const d = await add(page, docs);
    await place(page, a, 350, 292); await place(page, b, 720, 138);
    await place(page, c, 720, 440); await place(page, d, 48, 170);
    check('dragging freely positions cards in both axes', (await board(page)).nodes.every(n => n.y > 100));
    await link(page, d, a); await link(page, a, b); await link(page, a, c); await link(page, b, c);
    await link(page, a, b);
    check('directed branches and joins are preserved without duplicate edges', await edges(page).count() === 4 && (await board(page)).edges.length === 4);
    const originalPath = await page.locator(`[data-edge-from="${d}"] .canvas-edge-line`).getAttribute('d');
    await place(page, d, 52, 180);
    check('wires track a moved card', (await page.locator(`[data-edge-from="${d}"] .canvas-edge-line`).getAttribute('d')) !== originalPath);
    await page.locator('#canvasSearch').fill('建模');
    check('library searches do not hide placed cards or wires', await page.locator('[data-canvas-skill]').count() > 0 && await nodes(page).count() === 4 && await edges(page).count() === 4);
    await page.locator('#canvasSearch').fill('');
    await filter(page, 'tag:建模'); await filter(page, 'tag:计算'); await filter(page, 'tag:绘图');
    await stage.focus(); await page.locator('#toast').waitFor({state: 'hidden'});
    await page.screenshot({path: path.join(out, 'canvas-composition.png')});
    await card(page, a).locator('[data-open]:not([data-open-tab])').click();
    check('card opens the indexed main file', await page.locator('#overlay').isVisible() && await page.locator('#readerTitle').textContent() === model.name);
    await page.locator('#closeReader').click();

    const before = await board(page);
    await page.locator('#canvasZoomIn').click();
    await dragCard(page, a, 50, 25);
    await page.waitForFunction(({key, a, x}) => JSON.parse(localStorage.getItem(key)).nodes.find(n => n.id === a).x === x, {key, a, x: before.nodes.find(n => n.id === a).x + 40});
    check('drag distances account for zoom', (await board(page)).nodes.find(n => n.id === a).y === before.nodes.find(n => n.id === a).y + 20);
    const cameraBefore = await page.locator('#canvasNodes').evaluate(el => el.style.transform);
    const stageRect = await stage.boundingBox(), center = {x: stageRect.x + 24, y: stageRect.y + stageRect.height - 24};
    await page.mouse.move(center.x, center.y); await page.mouse.down(); await page.mouse.move(center.x + 40, center.y - 32, {steps: 5}); await page.mouse.up();
    check('dragging background pans independently of node coordinates', cameraBefore !== await page.locator('#canvasNodes').evaluate(el => el.style.transform));
    const saved = await board(page), cameraSaved = await page.locator('#canvasNodes').evaluate(el => el.style.transform);
    await page.reload(); await ready(page);
    check('refresh restores all nodes, coordinates, arrows and the tab viewport',
      (await nodes(page).count()) === 4 && (await edges(page).count()) === 4 && JSON.stringify(saved) === JSON.stringify(await board(page)) && cameraSaved === await page.locator('#canvasNodes').evaluate(el => el.style.transform));
    await page.locator('#canvasFit').click();
    const frame = await stage.boundingBox();
    const boxes = await nodes(page).evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
    check('fit brings all nodes into the visible stage', boxes.every(box => box.left >= frame.x && box.right <= frame.x + frame.width && box.top >= frame.y && box.bottom <= frame.y + frame.height));
    await page.setViewportSize({width: 1024, height: 768});
    await page.locator('#canvasFit').click();
    check('narrower desktop fits the screen and keeps the tag picker available', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && await page.locator('#canvasTagMenu').isVisible());
    await page.setViewportSize({width: 1440, height: 960}); await page.locator('#canvasFit').click();

    // Hit-test the visible wire rather than dispatching an event to its SVG group.
    const wire = page.locator(`[data-edge-from="${d}"][data-edge-to="${a}"] .canvas-edge-hit`);
    const midpoint = await wire.evaluate(path => {
      const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM());
      return {x: p.x, y: p.y};
    });
    await page.mouse.click(midpoint.x, midpoint.y);
    await page.locator('#canvasContextAction').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-edge-from]').length === 3);
    check('a wire can be selected and removed independently', await nodes(page).count() === 4 && (await board(page)).edges.length === 3);
    const repeat = await add(page, model);
    check('the same skill can appear in separate workflow steps', repeat !== a && (await board(page)).nodes.filter(n => n.skillId === model.id).length === 2);
    await link(page, b, a);
    const forward = await page.locator(`[data-edge-from="${a}"][data-edge-to="${b}"] .canvas-edge-line`).getAttribute('d');
    const reverse = await page.locator(`[data-edge-from="${b}"][data-edge-to="${a}"] .canvas-edge-line`).getAttribute('d');
    check('both directions can be represented independently', !!forward && !!reverse && (await edges(page).count()) === 4);
    await card(page, a).locator('[data-remove-node]').click(); await waitCount(page, 4);
    check('removing a card also removes incident wires, keeping its other instance', await edges(page).count() === 1 && await card(page, repeat).count() === 1);
    await card(page, repeat).focus();
    const priorX = (await board(page)).nodes.find(n => n.id === repeat).x;
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(({key, repeat, priorX}) => JSON.parse(localStorage.getItem(key)).nodes.find(n => n.id === repeat).x === priorX + 12, {key, repeat, priorX});
    await page.keyboard.press('Delete'); await waitCount(page, 3);
    check('keyboard movement and removal work', !((await board(page)).nodes.some(n => n.id === repeat)));
    await page.locator('#nav [data-view="skills"]').click(); await showAll(page,'skills');
    await page.locator('#nav [data-view="canvas"]').click();
    check('returning from the catalogue preserves the combination', await nodes(page).count() === 3 && await edges(page).count() === 1);
    check('canvas edits leave existing personal tags intact', originalTags === await page.evaluate(() => localStorage.getItem(AtlasTags.STORAGE_KEY)));
    await page.locator('#nav [data-view="skills"]').click(); await showAll(page,'skills');
    await page.locator(`[data-skill-row="${hpc.id}"] .skill-name`).click();
    await page.locator('#placeOnCanvas').click(); await waitCount(page, 4);
    const fromReader = (await board(page)).nodes.at(-1);
    check('a source reader opened from the original index can place its skill on the board', page.url().endsWith('#canvas') && fromReader.skillId === hpc.id && !await page.locator('#overlay').isVisible());
    await card(page, fromReader.id).locator('[data-remove-node]').click(); await waitCount(page, 3);

    const other = await context.newPage(); watch(other); await other.goto(url + '#canvas'); await ready(other);
    await showAll(page,'palette'); await showAll(other,'palette');
    await Promise.all([choice(page, docs).locator('[data-add-skill]').click(), choice(other, hpc).locator('[data-add-skill]').click()]);
    await Promise.all([waitCount(page, 5), waitCount(other, 5)]);
    check('concurrent windows keep both additions', (await board(page)).nodes.length === 5);
    await tag(other, hpc, '多窗口');
    await filter(page, 'tag:多窗口');
    check('tag edits in another window update this palette', await choice(page, hpc).isVisible() && await page.locator('[data-canvas-skill]').count() === 1);
    await context.close();

    const migrated = await browser.newContext();
    await migrated.route(/^https?:/, route => route.abort());
    const extra = await migrated.newPage(); watch(extra); await extra.goto(url + '#canvas'); await ready(extra);
    await extra.evaluate(({key, id}) => {
      const s = byId.get(id), blank = {x: 32, y: 32};
      const first = {id: 'old-instance', skillKey: AtlasTags.keyFor(s), skillId: 'old-version-id', name: 'old name', ...blank};
      const absent = {id: 'absent', skillKey: 'source:old/missing/skill.md', skillId: 'missing', name: '<旧技能>', x: 31000, y: 32};
      localStorage.setItem(key, JSON.stringify({version: 1, nodes: [first, absent], edges: [{from: first.id, to: absent.id}]}));
    }, {key, id: atlas.skills.find(s => s.plugin && s.visibility === 'host').id});
    await extra.reload(); await ready(extra);
    check('a new indexed version resolves an older node by stable source, and missing skills retain their place', await card(extra, 'old-instance').locator('[data-open]:not([data-open-tab])').count() === 1 && (await card(extra, 'absent').textContent()).includes('当前索引未收录') && (await card(extra, 'absent').textContent()).includes('<旧技能>') && await edges(extra).count() === 1);
    await extra.locator('#canvasFit').click();
    check('fit can recover widely separated nodes', await extra.evaluate(() => {
      const bounds = document.querySelector('#canvasStage').getBoundingClientRect();
      return [...document.querySelectorAll('[data-canvas-node]')].every(el => {
        const rect = el.getBoundingClientRect();
        return rect.left >= bounds.left && rect.right <= bounds.right && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
      });
    }));
    await extra.evaluate(key => localStorage.setItem(key, '{broken'), key);
    await extra.reload(); await ready(extra);
    await choice(extra, model).locator('[data-add-skill]').click(); await waitCount(extra, 1);
    check('a damaged stored layout is preserved and the in-memory edit is flagged', await extra.evaluate(key => localStorage.getItem(key), key) === '{broken' && (await extra.locator('#canvasSaveStatus').textContent()).includes('未能保存'));
    await migrated.close();

    const blocked = await browser.newContext(); await blocked.route(/^https?:/, route => route.abort());
    await blocked.addInitScript(key => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function(k, value) {
        if (k === key && !window.allowCanvasSave) throw new DOMException('blocked', 'QuotaExceededError');
        return write.call(this, k, value);
      };
    }, key);
    const limited = await blocked.newPage(); watch(limited); await limited.goto(url + '#canvas'); await ready(limited);
    await choice(limited, docs).locator('[data-add-skill]').click(); await waitCount(limited, 1);
    check('a storage failure permits session edits and visibly reports the failure', await board(limited) === null && (await limited.locator('#canvasSaveStatus').textContent()).includes('未能保存'));
    await limited.evaluate(() => { window.allowCanvasSave = true; });
    await choice(limited, model).locator('[data-add-skill]').click(); await waitCount(limited, 2);
    check('a successful retry also saves the previous in-memory edit', (await board(limited)).nodes.length === 2 && (await limited.locator('#canvasSaveStatus').textContent()).startsWith('已保存'));
    await blocked.close();

    const allContext = await browser.newContext(); await allContext.route(/^https?:/, route => route.abort());
    const allPage = await allContext.newPage(); watch(allPage); await allPage.goto(url + '#canvas'); await ready(allPage);
    await allPage.evaluate(async () => {
      const layer = document.querySelector('#canvasNodes');
      for (const button of document.querySelectorAll('[data-add-skill]')) {
        const expected = layer.childElementCount + 1;
        const placed = new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (layer.childElementCount === expected) { observer.disconnect(); resolve(); }
          });
          observer.observe(layer, {childList: true});
        });
        button.click(); await placed;
      }
    });
    await allPage.reload(); await ready(allPage);
    const placedIds = new Set((await board(allPage)).nodes.map(n => n.skillId));
    check('all indexed skills can be placed together and survive reload', await nodes(allPage).count() === atlas.skills.length && atlas.skills.every(s => placedIds.has(s.id)));
    await allContext.close();
    check('no browser script errors', errors.length === 0);
    passed = true;
  } finally {
    await browser.close();
    fs.writeFileSync(path.join(out, 'canvas-checks.json'), JSON.stringify({passed, checks, errors}, null, 2));
  }
  console.log(JSON.stringify({passed, checks: checks.length}));
})().catch(error => { console.error(error); process.exitCode = 1; });
