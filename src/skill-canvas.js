'use strict';

const researchFigurePaths = [
  {id: 'experiment', title: '实验数据图', input: '各流道的独立重复实验', output: 'FDCA 法拉第效率对比图', steps: [
    ['exploratory-data-analysis', '核对单位和重复编号'],
    ['statistical-analysis', '计算组均值与区间'],
    ['scientific-figure-making', '叠加原始点与误差线']
  ]},
  {id: 'simulation', title: '仿真场分布图', input: '相同工况的已求解模型', output: '同色标 HMF 浓度分布图', steps: [
    ['comsol-model-engineering', '提取同一截面的浓度'],
    ['matplotlib', '按流道几何绘制浓度场'],
    ['scientific-visualization', '统一色标并排对比']
  ]},
  {id: 'mechanism', title: '可编辑机理图', input: '电极反应与传质证据', output: '可编辑的电解槽示意图 SVG', steps: [
    ['research-writing-skill', '梳理有证据的反应和传质'],
    ['svg-scientific-figures', '分层绘制电极与流向']
  ]},
  {id: 'abstract', title: 'AI 图形摘要', input: '论文摘要和核心结论', output: '供作者核对的图形摘要 PNG', steps: [
    ['good-story', '选定要传达的核心结论'],
    ['happy-figure-skill', '编写构图与标注提示词'],
    ['imagegen', '生成图形摘要草图']
  ]}
];

function createCanvasStore(id, onChange, initialBoard) {
  const key = CanvasBoards.storageKey(id);
  const empty = () => ({version: 1, nodes: [], edges: []});
  const pending = [];
  let board = empty(), problem = false, saved = false;

  function read() {
    const raw = localStorage.getItem(key);
    saved = raw !== null;
    if (raw === null) return initialBoard ? initialBoard() : empty();
    const data = JSON.parse(raw);
    if (data?.version !== 1 || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new Error('Invalid canvas');
    const ids = new Set();
    for (const node of data.nodes) {
      if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id) ||
          typeof node.skillKey !== 'string' || typeof node.name !== 'string' ||
          (node.entryType !== undefined && !['skill','cli','api','kb'].includes(node.entryType)) ||
          !Number.isFinite(node.x) || !Number.isFinite(node.y)) throw new Error('Invalid canvas node');
      ids.add(node.id);
    }
    if (!data.edges.every(edge => edge && ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to)) throw new Error('Invalid canvas edge');
    return data;
  }

  function refresh(fallbackChange) {
    try {
      const fresh = read();
      pending.forEach(change => change(fresh));
      board = fresh;
      problem = pending.length > 0;
      return true;
    } catch {
      if (fallbackChange) fallbackChange(board);
      problem = true;
      return false;
    }
  }

  async function edit(change) {
    function write() {
      if (!CanvasBoards.exists(id)) { pending.length = 0; return; }
      pending.push(change);
      // Replay edits on the latest layout, including edits kept in memory after a failed write.
      if (refresh(change)) {
        try {
          localStorage.setItem(key, JSON.stringify(board));
          pending.length = 0;
          problem = false;
          saved = true;
        } catch { problem = true; }
      }
      onChange(key);
    }
    await CanvasBoards.withLock(id, write);
  }

  return {key, refresh, edit, get board() { return board; }, get problem() { return problem; }, get saved() { return saved; }};
}

function createSkillCanvas() {
  const width = 216, height = 120, minZoom = 0.1, maxZoom = 2;
  const dragType = 'application/x-atlas-skill';
  const stage = $('canvasStage'), choices = $('canvasChoices'), nodesLayer = $('canvasNodes'), edgesLayer = $('canvasEdges');
  const skills = [...A.skills].sort((a, b) => Number(active(b)) - Number(active(a)) || a.name.localeCompare(b.name, 'zh-CN') || a.path.localeCompare(b.path));
  const catalog = [...skills, ...(A.environment?.cli || []), ...(A.environment?.api || [])];
  let paletteKind = 'skill', paletteCount = skills.length;
  const sources = new Map(), nameCounts = new Map();
  for (const skill of catalog) {
    const key = AtlasTags.keyFor(skill);
    if (!sources.has(key)) sources.set(key, skill);
    nameCounts.set(skill.name, (nameCounts.get(skill.name) || 0) + 1);
  }
  const figureSteps = new Map();
  for (const [row, path] of researchFigurePaths.entries()) {
    path.steps.forEach(([name, caption], column) => {
      figureSteps.set(path.id + '-' + column, {row, column, path, caption, name, skill: catalog.find(s => s.name === name)});
    });
  }
  const featuredSkills = Array.from(figureSteps.values(), step => step.skill).filter(Boolean);
  const figureCatalog = [...new Set([...featuredSkills, ...catalog])];
  function seedFigures() {
    const nodes = [], edges = [];
    for (const [id, step] of figureSteps) {
      const skill = step.skill;
      nodes.push({id, name: step.name, skillId: skill?.id, skillKey: skill ? AtlasTags.keyFor(skill) : 'figure-example:' + step.name,
        x: 250 + step.column * 270, y: step.row * 162});
      if (step.column) edges.push({from: step.path.id + '-' + (step.column - 1), to: id});
    }
    return {version: 1, nodes, edges};
  }
  function redraw(changedKey) { if (state.view === 'canvas' && store?.key === changedKey) renderBoard(); }
  const stores = new Map();
  let boardId = null, store = null;
  const onFigures = () => boardId === CanvasBoards.figures;
  const cameraKey = () => CanvasBoards.storageKey(boardId, true);
  const picker = CanvasBoards.createPicker((id, replace = false) => {
    const route = CanvasBoards.routeFor(id);
    if (location.hash !== '#' + route) {
      if (replace) history.replaceState(null, '', '#' + route); else history.pushState(null, '', '#' + route);
    }
    setView(route);
  }, () => ({nodes: store?.board.nodes.length || 0, edges: store?.board.edges.length || 0,
    mixed: store?.board.nodes.some(n => (n.entryType || entryKind(lookup(n))) !== 'skill')}), id => stores.delete(id));
  window.addEventListener('storage', event => {
    if (state.view === 'canvas' && store && (event.key === store.key || event.key === null)) {
      store.refresh(); renderBoard();
    }
  });
  const filters = new Set();
  let labels = new Map(), tagOptions = new Map(), camera = null;
  let gesture = null, linkFrom = null, selectedEdge = null;
  stage.style.setProperty('--canvas-node-w', width + 'px');
  stage.style.setProperty('--canvas-node-h', height + 'px');

  function skillName(skill) { return skill.displayName || skill.name; }
  function lookup(node) {
    const exact = byId.get(node.skillId);
    if (onFigures() && node.skillKey === 'figure-example:' + node.name) return figureSteps.get(node.id)?.skill;
    return exact && AtlasTags.keyFor(exact) === node.skillKey ? exact : sources.get(node.skillKey);
  }
  function nodeName(node) { const skill = lookup(node); return skill ? skillName(skill) : node.name; }
  function nodeById(id) { return store.board.nodes.find(node => node.id === id); }
  function nodeElement(id) { return document.getElementById('canvas-node-' + id); }
  function edgeMatches(a, b) { return !!a && !!b && a.from === b.from && a.to === b.to; }
  function knowledgeItems() {
    const items=new Map(Knowledge.rows().map(e=>[e.id,e]));
    for(const entry of Knowledge.cached())if(skillTags.get(entry).length)items.set(entry.id,entry);
    return [...items.values()];
  }

  function collectTags() {
    labels = new Map();
    paletteCount = 0;
    tagOptions = new Map([['untagged', {name: '未标记', count: 0}]]);
    for (const skill of [...catalog,...knowledgeItems()]) {
      const names = skillTags.get(skill);
      labels.set(skill.id, names);
      if (paletteKind !== 'all' && entryKind(skill) !== paletteKind) continue;
      paletteCount++;
      if (!names.length) tagOptions.get('untagged').count++;
      for (const name of names) {
        const key = 'tag:' + AtlasTags.identity(name);
        if (!tagOptions.has(key)) tagOptions.set(key, {name, count: 0});
        tagOptions.get(key).count++;
      }
    }
    for (const key of filters) if (!tagOptions.has(key)) filters.delete(key);
  }

  function renderFilters() {
    const rows = [['all', {name: paletteKind === 'skill' ? '全部技能' : '全部条目', count: paletteCount}], ['untagged', tagOptions.get('untagged')],
      ...[...tagOptions].filter(([key]) => key !== 'untagged').sort((a, b) => a[1].name.localeCompare(b[1].name, 'zh-CN'))];
    const optionRow = ([key, option]) => {
      const pressed = key === 'all' ? !filters.size : filters.has(key);
      return `<button type="button" data-canvas-filter="${escapeHtml(key)}" aria-pressed="${pressed}">
        <span class="canvas-check" aria-hidden="true">${pressed ? '✓' : ''}</span><span>${escapeHtml(option.name)}</span><small>${option.count}</small></button>`;
    };
    $('canvasTagOptions').innerHTML = Disclosure.list('palette-tags',rows,optionRow,'',paletteKind) + (rows.length > 2 ? '<p>多选时匹配任一标签</p>' : '');
    const names = [...filters].map(key => tagOptions.get(key).name);
    $('canvasTagSelection').textContent = names.length > 1 ? `已选 ${names.length} 项` : names[0] || '全部';
    $('canvasTagSelection').title = names.join('、');
  }

  function renderChoices(resetScroll = false) {
    const query = AtlasTags.identity($('canvasSearch').value);
    const usesKnowledge=paletteKind==='kb'||paletteKind==='all';
    if(usesKnowledge)Knowledge.palette(query,()=>{if(state.view==='canvas'&&(paletteKind==='kb'||paletteKind==='all')){collectTags();renderFilters();renderChoices();}});
    const options=onFigures()?figureCatalog:catalog;
    const matches = (usesKnowledge?[...options,...knowledgeItems()]:options).filter(skill => {
      if (paletteKind !== 'all' && entryKind(skill) !== paletteKind) return false;
      const names = labels.get(skill.id)||skillTags.get(skill);
      if (filters.size && !(names.length ? names.some(name => filters.has('tag:' + AtlasTags.identity(name))) : filters.has('untagged'))) return false;
      return !query || (skill.entryType==='kb'&&Knowledge.rows().some(row=>row.id===skill.id)) || AtlasTags.identity([skill.name, skill.displayName, skill.summary, skill.path, skill.identifier, skill.category, skill.group, ...(skill.evidence || []), ...names].join(' ')).includes(query);
    });
    const scroll = resetScroll ? 0 : choices.scrollTop;
    $('canvasLibraryCount').textContent = `${matches.length} 项`;
    const row=skill => {
      const name = escapeHtml(skillName(skill)), tags = labels.get(skill.id)||skillTags.get(skill);
      const skillOrigin = active(skill) ? (nameCounts.get(skill.name) > 1 ? skill.origin : '') : visibility[skill.visibility];
      const source = skill.entryType ? entryTypeLabel(skill) + ' · ' + skill.group : [paletteKind === 'all' ? 'Skill' : '', skillOrigin].filter(Boolean).join(' · ');
      return `<div class="canvas-choice" draggable="true" data-canvas-skill="${escapeHtml(skill.id)}" data-kind="${entryKind(skill)}" title="${escapeHtml(skill.summary + '\n' + (skill.identifier || skill.path))}">
        <button type="button" class="canvas-choice-name" data-open="${skill.id}" aria-label="阅读 ${name}">${name}</button>
        <button type="button" class="canvas-add" data-add-skill="${skill.id}" aria-label="添加 ${name} 到画布" title="添加到画布">+</button>
        <div class="canvas-choice-meta">${source ? `<span>${escapeHtml(source)}</span>` : ''}<button type="button" data-open="${skill.id}" data-open-tab="tags" aria-label="编辑 ${name} 的标签" title="编辑标签">${tags.length ? escapeHtml(tags.join(' · ')) : '＋ 标签'}</button></div>
      </div>`;
    };
    const moreKnowledge=usesKnowledge&&(paletteKind==='kb'||Knowledge.total>12);
    choices.innerHTML=(matches.length?Disclosure.list('palette',matches,row,'canvas-paged-choices',[paletteKind,query,...filters].join('|')):'<div class="canvas-no-matches"><p>没有匹配的条目</p><button type="button" data-canvas-reset>清除筛选</button></div>')+
      (moreKnowledge?`<button type="button" class="text-button kb-palette-link" data-kb-search>在知识库中浏览${Knowledge.total>12?'全部 '+Knowledge.total+' 条匹配资料':''}</button>`:'')+
      (paletteKind==='kb'&&Knowledge.problem?`<p class="kb-palette-note">${escapeHtml(Knowledge.problem)}</p>`:'');
    choices.scrollTop = scroll;
  }

  $('canvasEntryTypes').addEventListener('click', event => {
    const button = event.target.closest('[data-entry-kind]');
    if (!button) return;
    paletteKind = button.dataset.entryKind; filters.clear();
    for (const option of $('canvasEntryTypes').querySelectorAll('button')) option.setAttribute('aria-pressed', String(option === button));
    collectTags(); renderFilters(); renderChoices(true);
  });
  $('canvasTagOptions').addEventListener('click', event => {
    const button = event.target.closest('[data-canvas-filter]');
    if (!button) return;
    const key = button.dataset.canvasFilter;
    if (key === 'all') filters.clear();
    else if (filters.has(key)) filters.delete(key);
    else filters.add(key);
    renderFilters(); renderChoices(true);
    [...$('canvasTagOptions').querySelectorAll('button')].find(item => item.dataset.canvasFilter === key)?.focus({preventScroll: true});
  });
  $('canvasSearch').addEventListener('input', () => renderChoices(true));
  choices.addEventListener('click', event => {
    if(event.target.closest('[data-kb-search]')){Knowledge.searchAll($('canvasSearch').value);return}
    const add = event.target.closest('[data-add-skill]');
    if (add) addSkill(add.dataset.addSkill);
    if (event.target.closest('[data-canvas-reset]')) {
      filters.clear(); $('canvasSearch').value = '';
      renderFilters(); renderChoices(true); $('canvasSearch').focus();
    }
  });
  choices.addEventListener('dragstart', event => {
    const row = event.target.closest('[data-canvas-skill]');
    if (!row) return;
    event.dataTransfer.setData(dragType, row.dataset.canvasSkill);
    event.dataTransfer.effectAllowed = 'copy';
  });
  stage.addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes(dragType)) return;
    event.preventDefault(); event.dataTransfer.dropEffect = 'copy';
    stage.classList.add('drop-ready');
  });
  stage.addEventListener('dragleave', event => { if (!stage.contains(event.relatedTarget)) stage.classList.remove('drop-ready'); });
  document.addEventListener('dragend', () => stage.classList.remove('drop-ready'));
  stage.addEventListener('drop', event => {
    stage.classList.remove('drop-ready');
    const id = event.dataTransfer.getData(dragType);
    if (!byId.has(id)) return;
    event.preventDefault();
    const point = toWorld(localPoint(event));
    addSkill(id, {x: point.x - width / 2, y: point.y - height / 2});
  });

  function readCamera() {
    try {
      const view = JSON.parse(sessionStorage.getItem(cameraKey()));
      if (view && [view.x, view.y, view.zoom].every(Number.isFinite) && view.zoom > 0 && view.zoom <= maxZoom) return view;
    } catch {}
    return null;
  }
  function saveCamera() { if (boardId && CanvasBoards.exists(boardId)) { try { sessionStorage.setItem(cameraKey(), JSON.stringify(camera)); } catch {} } }
  function paintCamera() {
    const {x, y, zoom} = camera;
    const detail=zoom<0.5?'map':zoom<0.8?'compact':'full';
    const detailChanged=stage.dataset.zoomDetail!==detail;
    stage.dataset.zoomDetail=detail;
    // CSS transforms also scale glyphs. Keep visible text at 9pt (12 CSS pixels).
    stage.style.setProperty('--canvas-type-floor',detail==='map'?'12px':Math.max(12,Math.ceil(12000/zoom)/1000)+'px');
    nodesLayer.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
    $('canvasPathNotes').style.transform = nodesLayer.style.transform;
    edgesLayer.setAttribute('transform', `translate(${x} ${y}) scale(${zoom})`);
    const grid = Math.max(10, 24 * zoom);
    stage.style.backgroundSize = `${grid}px ${grid}px`;
    stage.style.backgroundPosition = `${x}px ${y}px`;
    $('canvasZoomValue').textContent = zoom < 0.01 ? '<1%' : Math.round(zoom * 100) + '%';
    $('canvasZoomIn').disabled = zoom >= maxZoom;
    $('canvasZoomOut').disabled = zoom <= minZoom;
    if(detailChanged)renderContext();
  }
  function zoomToNode(id){
    const node=nodeById(id);if(!node)return;
    camera={zoom:1,x:stage.clientWidth/2-node.x-width/2,y:stage.clientHeight/2-node.y-height/2};
    paintCamera();saveCamera();nodeElement(id)?.focus({preventScroll:true});
  }
  function mapCaption(event){
    if(stage.dataset.zoomDetail!=='map'||linkFrom||selectedEdge)return;
    const el=event.target.closest('[data-canvas-node]'),node=el&&nodeById(el.dataset.canvasNode);
    if(node)$('canvasHint').textContent=nodeName(node)+' · 点选或按 Enter 放大查看。';
  }
  stage.addEventListener('pointerover',mapCaption);
  stage.addEventListener('focusin',mapCaption);
  stage.addEventListener('pointerleave',()=>{if(store&&stage.dataset.zoomDetail==='map')renderContext();});
  function localPoint(event) {
    const rect = stage.getBoundingClientRect();
    return {x: event.clientX - rect.left - stage.clientLeft, y: event.clientY - rect.top - stage.clientTop};
  }
  function toWorld(point) { return {x: (point.x - camera.x) / camera.zoom, y: (point.y - camera.y) / camera.zoom}; }
  function zoomAt(factor, point = {x: stage.clientWidth / 2, y: stage.clientHeight / 2}) {
    const world = toWorld(point), zoom = Math.max(Math.min(camera.zoom, minZoom), Math.min(maxZoom, camera.zoom * factor));
    camera = {zoom, x: point.x - world.x * zoom, y: point.y - world.y * zoom};
    paintCamera(); saveCamera();
  }
  function fit() {
    const nodes = [...store.board.nodes, ...pathNotes(store.board.nodes)];
    camera = {x: 0, y: 0, zoom: 1};
    if (nodes.length) {
      const left = Math.min(...nodes.map(n => n.x)), top = Math.min(...nodes.map(n => n.y));
      const right = Math.max(...nodes.map(n => n.x + width)), bottom = Math.max(...nodes.map(n => n.y + height));
      const zoom = Math.min(1, Math.max(1, stage.clientWidth - 60) / (right - left), Math.max(1, stage.clientHeight - 60) / (bottom - top));
      camera = {zoom, x: (stage.clientWidth - (left + right) * zoom) / 2, y: (stage.clientHeight - (top + bottom) * zoom) / 2};
    }
    paintCamera(); saveCamera();
  }
  $('canvasZoomIn').onclick = () => zoomAt(1.25);
  $('canvasZoomOut').onclick = () => zoomAt(0.8);
  $('canvasFit').onclick = fit;
  stage.addEventListener('wheel', event => {
    event.preventDefault();
    if (gesture || !event.deltaY) return;
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientHeight : 1);
    zoomAt(Math.exp(-Math.max(-250, Math.min(250, delta)) * 0.002), localPoint(event));
  }, {passive: false});

  function freeSpot(nodes, bounds) {
    const gap = 26, firstX = bounds.left + gap, firstY = bounds.top + gap;
    const maxX = Math.max(firstX, bounds.right - width - gap), maxY = Math.max(firstY, bounds.bottom - height - gap);
    for (let y = firstY; y <= maxY; y += height + gap) {
      for (let x = firstX; x <= maxX; x += width + gap) {
        if (!nodes.some(n => x < n.x + width + 8 && x + width + 8 > n.x && y < n.y + height + 8 && y + height + 8 > n.y)) return {x, y};
      }
    }
    return {x: firstX, y: Math.max(firstY, ...nodes.map(n => n.y + height + gap))};
  }
  async function addSkill(id, drop) {
    const skill = byId.get(id);
    if (!skill) return;
    if (!store) { picker.newForSkill(() => addSkill(id)); return; }
    const uid = crypto.randomUUID(), top = toWorld({x: 0, y: 0}), bottom = toWorld({x: stage.clientWidth, y: stage.clientHeight});
    const bounds = {left: top.x, top: top.y, right: bottom.x, bottom: bottom.y};
    const targetStore = store, includeFigureNotes = onFigures();
    let pos = drop;
    linkFrom = null; selectedEdge = null;
    await targetStore.edit(board => {
      if (board.nodes.some(n => n.id === uid)) return;
      pos ??= freeSpot([...board.nodes, ...pathNotes(board.nodes, includeFigureNotes)], bounds);
      board.nodes.push({id: uid, skillId: id, skillKey: AtlasTags.keyFor(skill), name: skillName(skill),
        ...(skill.entryType ? {entryType: skill.entryType} : {}), x: Math.round(pos.x), y: Math.round(pos.y)});
    });
    if (state.view !== 'canvas' || store !== targetStore || !nodeElement(uid)) return;
    if (!drop) {
      const x = pos.x * camera.zoom + camera.x, y = pos.y * camera.zoom + camera.y;
      if (x < 0 || x + width * camera.zoom > stage.clientWidth || y < 0 || y + height * camera.zoom > stage.clientHeight) {
        camera.x = stage.clientWidth / 2 - (pos.x + width / 2) * camera.zoom;
        camera.y = stage.clientHeight / 2 - (pos.y + height / 2) * camera.zoom;
        paintCamera(); saveCamera();
      }
    }
    nodeElement(uid).focus({preventScroll: true});
  }

  function pathNotes(nodes, showFigures = onFigures()) {
    if (!showFigures) return [];
    const positions = new Map(nodes.map(n => [n.id, n]));
    const notes = [];
    for (const path of researchFigurePaths) {
      const anchor = path.steps.map((_, i) => positions.get(path.id + '-' + i)).find(Boolean);
      if (anchor) notes.push({path, x: anchor.x - 250, y: anchor.y});
    }
    return notes;
  }
  function renderEdges() {
    const {nodes, edges} = store.board, positions = new Map(nodes.map(n => [n.id, n]));
    if (gesture?.nodeId && positions.has(gesture.nodeId)) positions.set(gesture.nodeId, {...positions.get(gesture.nodeId), ...gesture.position});
    $('canvasPathNotes').innerHTML = pathNotes([...positions.values()]).map(({path, x, y}) =>
      `<section class="canvas-path-note" data-figure-lane="${path.id}" style="left:${x}px;top:${y}px">
        <h2>${escapeHtml(path.title)}</h2><dl><dt>输入</dt><dd>${escapeHtml(path.input)}</dd>
        <dt>成图</dt><dd>${escapeHtml(path.output)}</dd></dl></section>`).join('');
    const destinations = new Map();
    for (const {from, to} of edges) {
      if (!destinations.has(from)) destinations.set(from, new Set());
      destinations.get(from).add(to);
    }
    edgesLayer.innerHTML = edges.map(edge => {
      const a = positions.get(edge.from), b = positions.get(edge.to);
      const d = atlasConnectorPath(a, b, destinations.get(edge.to)?.has(edge.from), {width,height});
      return `<g class="canvas-edge" data-edge-from="${escapeHtml(edge.from)}" data-edge-to="${escapeHtml(edge.to)}" role="button" tabindex="0" aria-pressed="${edgeMatches(selectedEdge, edge)}" aria-label="${escapeHtml(nodeName(a) + ' → ' + nodeName(b))}">
        <path class="canvas-edge-hit" d="${d}"></path><path class="canvas-edge-line" d="${d}" marker-end="url(#canvasArrow)"></path></g>`;
    }).join('');
  }

  function nodeHtml(node, showTypes) {
    const skill = lookup(node), id = escapeHtml(node.id), name = escapeHtml(nodeName(node));
    const names = skill ? labels.get(skill.id) || [] : [];
    const linkText = !linkFrom ? '连线' : linkFrom === node.id ? '取消' : '连到这里';
    const kind = node.entryType || entryKind(skill);
    const availability = !skill ? (kind==='kb'?'资料暂不可用':'当前索引未收录') : !skill.entryType && !active(skill) ? visibility[skill.visibility] : '';
    const typeLabel = kind === 'skill' ? (showTypes ? 'Skill' : '') : kind==='kb'?(skill?entryTypeLabel(skill):'知识资料'):kind.toUpperCase();
    const status = [typeLabel, availability].filter(Boolean).join(' · ');
    const position = gesture?.nodeId === node.id ? gesture.position : node;
    const step = onFigures() && figureSteps.get(node.id);
    const heading = step ? `<div class="canvas-figure-step"><b>${escapeHtml(step.caption)}</b><strong>${name}</strong></div>` : `<strong>${name}</strong>`;
    return `<article class="canvas-node${linkFrom === node.id ? ' link-source' : ''}" id="canvas-node-${id}" data-canvas-node="${id}" data-kind="${kind}" ${step ? `data-figure-lane="${step.path.id}"` : ''} tabindex="0" aria-label="${name}" style="left:${position.x}px;top:${position.y}px">
      <div class="canvas-node-head" title="${name}"><span class="canvas-grip" aria-hidden="true"></span>${heading}</div>
      <div class="canvas-node-tags">${status ? `<span>${escapeHtml(status)}</span>` : ''}${skill ? `<button type="button" data-open="${skill.id}" data-open-tab="tags" aria-label="编辑 ${name} 的标签" title="${escapeHtml(names.join(' · ') || '编辑标签')}">${escapeHtml(names.join(' · ') || '＋ 标签')}</button>` : ''}</div>
      <div class="canvas-node-actions"><button type="button" data-link-node="${id}" aria-pressed="${linkFrom === node.id}">${linkText}</button>${skill ? `<button type="button" data-open="${skill.id}" aria-label="查看 ${name} 的${skill.entryType ? '入口与来源' : '主文件'}">详情</button>` : ''}
      <button type="button" class="canvas-node-remove" data-remove-node="${id}" aria-label="从画布移除 ${name}" title="从画布移除">×</button></div></article>`;
  }
  function renderContext() {
    const action = $('canvasContextAction');
    action.hidden = !linkFrom && !selectedEdge;
    stage.classList.toggle('link-mode', !!linkFrom);
    if (linkFrom) {
      $('canvasHint').textContent = `从 ${nodeName(nodeById(linkFrom))} 连向哪个条目？请点选目标卡片。`;
      action.textContent = '取消连线';
    } else if (selectedEdge) {
      $('canvasHint').textContent = nodeName(nodeById(selectedEdge.from)) + ' → ' + nodeName(nodeById(selectedEdge.to));
      action.textContent = '移除连线';
    } else {
      $('canvasHint').textContent = stage.dataset.zoomDetail==='map'?'全图视图 · 点选卡片或按 Enter 放大查看。':onFigures() ? '箭头表示建议的绘图顺序。点选卡片，再点「详情」查看对应条目。' : '点选卡片可连线或查看详情，拖动空白处平移，滚轮缩放。';
    }
  }
  function renderBoard() {
    const {nodes, edges} = store.board;
    if (!nodeById(linkFrom)) linkFrom = null;
    if (selectedEdge && !edges.some(edge => edgeMatches(selectedEdge, edge))) selectedEdge = null;
    const focusedNode = document.activeElement?.closest('[data-canvas-node]');
    const focusedButton = focusedNode && document.activeElement.closest('button');
    const buttonIndex = focusedButton ? [...focusedNode.querySelectorAll('button')].indexOf(focusedButton) : -1;
    const focusedEdge = document.activeElement?.closest('[data-edge-from]')?.dataset;
    const kinds = {skill: 0, cli: 0, api: 0, kb: 0};
    for (const node of nodes) kinds[node.entryType || entryKind(lookup(node))]++;
    nodesLayer.innerHTML = nodes.map(node => nodeHtml(node, !!(kinds.cli || kinds.api || kinds.kb))).join('');
    renderEdges(); renderContext();
    const parts = kinds.cli || kinds.api || kinds.kb ? [[kinds.skill,'Skill'],[kinds.cli,'CLI'],[kinds.api,'API'],[kinds.kb,'知识资料']].filter(([n]) => n).map(([n,label]) => n+' 个 '+label) : [nodes.length+' 个技能'];
    $('canvasCounts').textContent = [...parts, edges.length+' 条连线'].join(' · ');
    picker.describeDeletion();
    $('canvasEmpty').hidden = nodes.length > 0;
    const status = $('canvasSaveStatus');
    status.dataset.problem = String(store.problem);
    status.textContent = store.problem ? '画布未能保存，更改仅在本页保留' : store.saved ? '已保存到此浏览器' : '更改自动保存到此浏览器';
    if (focusedNode) {
      const replacement = nodeElement(focusedNode.dataset.canvasNode);
      (replacement?.querySelectorAll('button')[buttonIndex] || replacement || stage).focus({preventScroll: true});
    } else if (focusedEdge) {
      ([...edgesLayer.children].find(g => g.dataset.edgeFrom === focusedEdge.edgeFrom && g.dataset.edgeTo === focusedEdge.edgeTo) || stage).focus({preventScroll: true});
    }
  }

  function chooseLink(id) {
    selectedEdge = null;
    if (!linkFrom || linkFrom === id) {
      linkFrom = linkFrom === id ? null : id;
      renderBoard(); return;
    }
    const edge = {from: linkFrom, to: id};
    linkFrom = null;
    if (store.board.edges.some(e => edgeMatches(e, edge))) { renderBoard(); toast('这两个条目之间已有同向连线'); return; }
    store.edit(board => {
      if ([edge.from, edge.to].every(key => board.nodes.some(n => n.id === key)) && !board.edges.some(e => edgeMatches(e, edge))) board.edges.push(edge);
    });
  }
  function removeNode(id) {
    store.edit(board => {
      board.nodes = board.nodes.filter(node => node.id !== id);
      board.edges = board.edges.filter(edge => edge.from !== id && edge.to !== id);
    });
  }
  function removeEdge() {
    const edge = selectedEdge;
    selectedEdge = null;
    store.edit(board => { board.edges = board.edges.filter(e => !edgeMatches(e, edge)); });
    stage.focus({preventScroll: true});
  }
  function selectEdge(element) {
    linkFrom = null; selectedEdge = {from: element.dataset.edgeFrom, to: element.dataset.edgeTo};
    for (const group of edgesLayer.children) group.setAttribute('aria-pressed', String(group === element));
    element.focus({preventScroll: true}); renderContext();
  }
  $('canvasContextAction').onclick = () => {
    if (selectedEdge) removeEdge();
    else { const source = linkFrom; linkFrom = null; renderBoard(); nodeElement(source)?.focus({preventScroll: true}); }
  };
  stage.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button) {
      if (button.dataset.linkNode) chooseLink(button.dataset.linkNode);
      else if (button.dataset.removeNode) removeNode(button.dataset.removeNode);
      return;
    }
    const edge = event.target.closest('[data-edge-from]'), node = event.target.closest('[data-canvas-node]');
    if (edge) selectEdge(edge);
    else if (node && linkFrom) chooseLink(node.dataset.canvasNode);
  });

  function finishGesture(event, commit) {
    if (!gesture || (event && event.pointerId !== gesture.pointerId)) return;
    const ended = gesture; gesture = null;
    if (stage.hasPointerCapture(ended.pointerId)) stage.releasePointerCapture(ended.pointerId);
    stage.classList.remove('is-dragging');
    if (!ended.nodeId) { saveCamera(); return; }
    nodeElement(ended.nodeId)?.classList.remove('is-dragging');
    if(commit&&!ended.moved&&event?.type==='pointerup'&&stage.dataset.zoomDetail==='map'){zoomToNode(ended.nodeId);return;}
    if (commit && ended.moved) {
      const {x, y} = ended.position;
      store.edit(board => {
        const node = board.nodes.find(n => n.id === ended.nodeId);
        if (node) { node.x = Math.round(x); node.y = Math.round(y); }
      });
    } else if (ended.moved) renderBoard();
  }
  stage.addEventListener('pointerdown', event => {
    if (gesture || event.button !== 0 || event.target.closest('button,[data-edge-from]')) return;
    const element = event.target.closest('[data-canvas-node]');
    if (linkFrom && element) return;
    if (linkFrom || selectedEdge) { linkFrom = null; selectedEdge = null; renderBoard(); }
    const node = element && nodeById(element.dataset.canvasNode);
    const origin = node ? {x: node.x, y: node.y} : {x: camera.x, y: camera.y};
    gesture = {pointerId: event.pointerId, nodeId: node?.id, origin, position: origin, start: localPoint(event), moved: false};
    const target = node ? nodeElement(node.id) : stage;
    target.focus({preventScroll: true});
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  stage.addEventListener('pointermove', event => {
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const point = localPoint(event), dx = point.x - gesture.start.x, dy = point.y - gesture.start.y;
    if (!gesture.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    gesture.moved = true; stage.classList.add('is-dragging');
    if (gesture.nodeId) {
      const element = nodeElement(gesture.nodeId);
      if (!element) { finishGesture(event, false); return; }
      gesture.position = {x: gesture.origin.x + dx / camera.zoom, y: gesture.origin.y + dy / camera.zoom};
      element.style.left = gesture.position.x + 'px'; element.style.top = gesture.position.y + 'px';
      element.classList.add('is-dragging'); renderEdges();
    } else {
      camera.x = gesture.origin.x + dx; camera.y = gesture.origin.y + dy; paintCamera();
    }
  });
  stage.addEventListener('pointerup', event => finishGesture(event, true));
  stage.addEventListener('pointercancel', event => finishGesture(event, false));
  stage.addEventListener('lostpointercapture', event => finishGesture(event, false));
  stage.addEventListener('keydown', event => {
    const node = event.target.closest('[data-canvas-node]'), edge = event.target.closest('[data-edge-from]');
    if (event.target.closest('button') || event.altKey || event.ctrlKey || event.metaKey) return;
    if (edge && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectEdge(edge); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (edge) { selectEdge(edge); removeEdge(); }
      else if (node) removeNode(node.dataset.canvasNode);
      else if (selectedEdge) removeEdge();
      return;
    }
    if (!node) return;
    const id = node.dataset.canvasNode;
    if (event.key === 'Enter' && linkFrom) { event.preventDefault(); chooseLink(id); return; }
    if (event.key === 'Enter' && stage.dataset.zoomDetail==='map') { event.preventDefault(); zoomToNode(id); return; }
    const delta = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[event.key];
    if (!delta) return;
    event.preventDefault();
    const step = event.shiftKey ? 48 : 12;
    store.edit(board => {
      const item = board.nodes.find(n => n.id === id);
      if (item) { item.x += delta[0] * step; item.y += delta[1] * step; }
    });
  });
  document.addEventListener('keydown', event => {
    if (state.view !== 'canvas' || state.reader || $('canvasDeleteDialog').open || $('overlay').contains(event.target) || event.key !== 'Escape') return;
    if ($('canvasTagMenu').open) { $('canvasTagMenu').open = false; $('canvasTagMenu').querySelector('summary').focus(); }
    else if (linkFrom || selectedEdge) { linkFrom = null; selectedEdge = null; renderBoard(); }
  });

  return {
    addSkill,
    show(id) {
      const hasBoard = !!id;
      $('canvasNoBoards').hidden = hasBoard;
      stage.hidden = $('canvasViewTools').hidden = $('canvasFooter').hidden = $('canvasLibrary').hidden = !hasBoard;
      if (boardId !== id) {
        boardId = id; camera = null;
        if (id && !stores.has(id)) stores.set(id, createCanvasStore(id, redraw, onFigures() ? seedFigures : null));
        store = id ? stores.get(id) : null;
      }
      picker.show(id);
      if (boardId !== id) return;
      if (!hasBoard) {
        nodesLayer.replaceChildren(); edgesLayer.replaceChildren(); $('canvasPathNotes').replaceChildren();
        return;
      }
      store.refresh(); collectTags(); renderFilters(); renderChoices(); renderBoard();
      Knowledge.hydrate([...store.board.nodes.filter(n=>n.entryType==='kb').map(n=>n.skillId),...skillTags.entries().map(([k])=>k.startsWith('kb:')?k.slice(3):null)],()=>{
        if(state.view==='canvas'&&store){collectTags();renderFilters();renderChoices();renderBoard();}
      });
      camera ??= readCamera();
      if (!camera) fit(); else paintCamera();
    },
    leave() {
      finishGesture(null, true);
      picker.leave();
      linkFrom = null; selectedEdge = null;
      $('canvasTagMenu').open = false;
      stage.classList.remove('drop-ready');
    }
  };
}
