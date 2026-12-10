'use strict';

const Disclosure = (function makeDisclosure() {
  const states = new Map();
  const initial = 12;
  function button(item) {
    const remaining = item.items.length - item.count;
    return remaining > 0 ? `<button type="button" class="more-results" data-more-list="${item.id}">再显示 ${Math.min(initial,remaining)} 项 <small>${item.count} / ${item.items.length}</small></button>` : '';
  }
  function list(id, items, row, className = '', signature = '') {
    const old = states.get(id);
    const count = Math.min(items.length, old?.signature === signature ? Math.max(initial, old.count) : initial);
    const item = {id, items, row, signature, count};
    states.set(id, item);
    return `<div class="${className}" data-list-body="${id}">${items.slice(0,count).map(row).join('')}</div>${button(item)}`;
  }
  document.addEventListener('click', event => {
    const more = event.target.closest('[data-more-list]');
    if (!more) return;
    const item = states.get(more.dataset.moreList), body = more.previousElementSibling;
    if (!item || body?.dataset.listBody !== item.id) return;
    const start = item.count;
    item.count = Math.min(item.items.length,start + initial);
    body.insertAdjacentHTML('beforeend',item.items.slice(start,item.count).map(item.row).join(''));
    const next = body.children[start];
    if (item.count === item.items.length) more.remove(); else more.outerHTML = button(item);
    (next?.matches('button') ? next : next?.querySelector('summary,button'))?.focus({preventScroll:true});
  });
  return {list, initial};
})();
