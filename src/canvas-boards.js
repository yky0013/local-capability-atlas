'use strict';

const CanvasBoards = (function() {
  const personal = 'personal', figures = 'research-figures';
  const base = 'capability-atlas-skill-canvas';
  const namePrefix = base + '-name-v1:', recentKey = base + '-recent-v1';
  const defaultNames = new Map([[personal, '我的组合'], [figures, '科研绘图的四条路径']]);
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  let knownNames = new Map(defaultNames);

  // A separate name for each ID lets independent windows create and rename different boards atomically.
  function names() {
    try {
      const found = new Map(defaultNames);
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(namePrefix)) continue;
        const id = key.slice(namePrefix.length);
        if (!defaultNames.has(id) && !uuid.test(id)) continue;
        const value = localStorage.getItem(key);
        if (value === '') found.delete(id);
        else if (value?.trim()) found.set(id, value);
      }
      knownNames = found;
    } catch { /* Retain known boards if storage is temporarily unavailable. */ }
    return knownNames;
  }

  function idFromRoute(route) {
    if (route === 'canvas') return personal;
    return route.startsWith('canvas/') ? route.slice('canvas/'.length) : null;
  }
  function routeFor(id) { return !id || id === personal ? 'canvas' : 'canvas/' + id; }
  function storageKey(id, camera = false) {
    return base + (id === personal ? '' : '-' + id) + (camera ? '-camera' : '') + '-v1';
  }
  function preferred() {
    let id;
    try { id = sessionStorage.getItem(recentKey); } catch {}
    if (!id) { try { id = localStorage.getItem(recentKey); } catch {} }
    return id || personal;
  }
  function remember(id) {
    try { if (id) sessionStorage.setItem(recentKey, id); else sessionStorage.removeItem(recentKey); } catch {}
    try { if (id) localStorage.setItem(recentKey, id); else localStorage.removeItem(recentKey); } catch {}
  }

  function exists(id) {
    try {
      const value = localStorage.getItem(namePrefix + id);
      return value === null ? defaultNames.has(id) : !!value.trim();
    } catch { return knownNames.has(id); }
  }
  async function withLock(id, action) {
    if (navigator.locks) {
      let started = false;
      try {
        return await navigator.locks.request(storageKey(id), () => { started = true; return action(); });
      } catch (error) { if (started) throw error; }
    }
    return action();
  }
  function erase(id) {
    const key = namePrefix + id, oldName = localStorage.getItem(key);
    // The empty name records deletion, including for the two boards supplied by older versions.
    localStorage.setItem(key, '');
    try { localStorage.removeItem(storageKey(id)); }
    catch (error) {
      if (oldName === null) localStorage.removeItem(key); else localStorage.setItem(key, oldName);
      throw error;
    }
    knownNames.delete(id);
    try { sessionStorage.removeItem(storageKey(id, true)); } catch {}
  }
  function first(all = names()) { return all.keys().next().value ?? null; }

  function createPicker(openBoard, getCounts, forgetBoard) {
    const select = $('canvasBoardSelect'), form = $('canvasBoardForm'), input = $('canvasBoardName');
    const feedback = $('canvasBoardFeedback');
    const dialog = $('canvasDeleteDialog'), confirmButton = $('canvasDeleteConfirm');
    let visible = false, activeId = null, mode = null, composing = false, afterCreate = null, intent = null, editVersion = 0;

    function describeDeletion() {
      if (!intent) return;
      const name = select.value === intent.id ? select.selectedOptions[0]?.textContent : names().get(intent.id);
      if (!name) return;
      const counts = getCounts();
      $('canvasDeleteDetails').textContent = `「${name}」包含 ${counts.nodes} 张${counts.mixed ? '卡片' : '技能卡'}和 ${counts.edges} 条连线。确认后会一并删除。`;
    }

    function update() {
      if (!visible) return;
      const all = names();
      if ((activeId && !all.has(activeId)) || (!activeId && all.size && mode !== 'create')) {
        openBoard(first(all), true); return;
      }
      const custom = [...all].filter(([id]) => !defaultNames.has(id));
      custom.sort(([idA, a], [idB, b]) => a.localeCompare(b, 'zh-CN') || idA.localeCompare(idB));
      const ordered = [...defaultNames.keys()].filter(id => all.has(id)).map(id => [id, all.get(id)]).concat(custom);
      const totals = new Map(), seen = new Map();
      for (const [, name] of ordered) totals.set(name, (totals.get(name) || 0) + 1);
      const options = ordered.map(([id, name]) => {
        const index = (seen.get(name) || 0) + 1;
        seen.set(name, index);
        return new Option(totals.get(name) > 1 ? `${name}（${index}）` : name, id);
      });
      if (!activeId) options.unshift(new Option(all.size ? '选择画布' : '暂无画布', ''));
      select.replaceChildren(...options); select.value = activeId || ''; select.disabled = !all.size;
      $('canvasBoardRename').disabled = $('canvasBoardDelete').disabled = !activeId;
      $('canvasBoardManage').hidden = !activeId;
      const name = all.get(activeId) || '组合画布';
      select.title = name;
      $('pageTitle').textContent = name;
      $('pageTitle').title = name;
      document.title = name + ' · ' + atlasDocumentTitle;
      describeDeletion();
    }

    function closeForm(restoreFocus = false) {
      const trigger = mode === 'create' ? $('canvasBoardNew') : $('canvasBoardManage').querySelector('summary');
      editVersion++;
      mode = null; composing = false; afterCreate = null; form.hidden = true;
      input.removeAttribute('aria-invalid'); feedback.textContent = '';
      if (restoreFocus) trigger.focus();
    }

    function editName(action, onCreated = null) {
      $('canvasBoardManage').open=false;
      editVersion++;
      mode = action; composing = false;
      afterCreate = onCreated;
      const all = names(), creating = action === 'create';
      let name = all.get(activeId);
      if (creating) {
        const used = new Set(all.values());
        let number = 1;
        while (used.has('画布 ' + number)) number++;
        name = '画布 ' + number;
      }
      $('canvasBoardNameLabel').textContent = creating ? '新画布名称' : '画布新名称';
      $('canvasBoardSubmit').textContent = creating ? '创建' : '保存名称';
      feedback.textContent = ''; input.removeAttribute('aria-invalid');
      input.value = name; form.hidden = false; input.focus(); input.select();
    }

    select.onchange = () => openBoard(select.value);
    $('canvasBoardNew').onclick = () => editName('create');
    $('canvasBoardRename').onclick = () => editName('rename');
    $('canvasBoardCancel').onclick = () => { closeForm(true); update(); };
    $('canvasBoardDelete').onclick = () => {
      if (!activeId) return;
      $('canvasBoardManage').open=false;
      closeForm(); intent = {id: activeId};
      $('canvasDeleteFeedback').textContent = ''; confirmButton.disabled = false;
      describeDeletion(); dialog.showModal(); $('canvasDeleteCancel').focus();
    };
    function closeDialog() {
      intent = null;
      if (dialog.open) dialog.close();
    }
    $('canvasDeleteCancel').onclick = closeDialog;
    dialog.addEventListener('cancel', closeDialog);
    confirmButton.onclick = async () => {
      const target = intent;
      if (!target || confirmButton.disabled) return;
      confirmButton.disabled = true;
      try {
        const removed = await withLock(target.id, () => {
          if (intent !== target || !dialog.open) return false;
          if (exists(target.id)) erase(target.id);
          return true;
        });
        if (!removed || intent !== target) return;
        closeDialog(); forgetBoard(target.id); openBoard(first(), true);
        (select.disabled ? $('canvasBoardNew') : select).focus({preventScroll: true});
      } catch {
        if (intent === target) {
          $('canvasDeleteFeedback').textContent = '删除未完成，请检查浏览器的本地存储后重试。';
          confirmButton.disabled = false;
        }
      }
    };
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; });
    input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); feedback.textContent = ''; });
    form.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing && !composing) {
        event.preventDefault(); event.stopPropagation(); closeForm(true); update();
      }
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!mode || composing) return;
      const name = input.value.trim();
      if (!name) {
        feedback.textContent = '请输入画布名称。';
        input.setAttribute('aria-invalid', 'true'); input.focus(); return;
      }
      const creating = mode === 'create', id = creating ? crypto.randomUUID() : activeId, addAfter = afterCreate;
      const version = ++editVersion;
      try {
        if (creating) {
          localStorage.setItem(namePrefix + id, name);
        } else {
          const renamed = await withLock(id, () => {
            if (version !== editVersion || activeId !== id || !exists(id)) return false;
            localStorage.setItem(namePrefix + id, name); return true;
          });
          if (version !== editVersion) return;
          if (!renamed) { update(); return; }
        }
        knownNames.set(id, name);
      } catch {
        if (version !== editVersion) return;
        feedback.textContent = '画布名称未能保存，请检查浏览器的本地存储后重试。';
        input.focus(); return;
      }
      closeForm();
      if (creating) { openBoard(id); if (addAfter) addAfter(); } else update();
      select.focus({preventScroll: true});
    });
    window.addEventListener('storage', event => {
      if (event.key !== null && !event.key.startsWith(namePrefix)) return;
      if (event.newValue === '' && event.key) {
        const id = event.key.slice(namePrefix.length);
        if (!exists(id)) {
          forgetBoard(id);
          try { sessionStorage.removeItem(storageKey(id, true)); } catch {}
        }
      }
      update();
    });
    return {
      show(id) { visible = true; activeId = id; update(); },
      newForSkill(onCreated) { editName('create', onCreated); },
      describeDeletion,
      leave() { visible = false; activeId = null; closeForm(); closeDialog(); }
    };
  }
  return {personal, figures, names, first, exists, withLock, idFromRoute, routeFor, storageKey, preferred, remember, createPicker};
})();
