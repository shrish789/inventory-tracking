'use strict';

/* ---------- configuration (edit these lists to change the choices) ---------- */

const CATEGORIES = [
  'Vegetables', 'Fruits', 'Dairy', 'Staples', 'Dals & Pulses', 'Spices & Masala', 'Oils & Ghee',
  'Snacks & Breakfast', 'Beverages', 'Cleaning', 'Toiletries', 'Medicines', 'Household', 'Other',
];
const UNITS = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'packet', 'box', 'bottle', 'dozen', 'bunch'];

// Starter items (Settings > Add starter items). Added with quantity 0 and alerts off;
// names you already have are skipped. Format: category -> [[name, unit], ...]
const STARTER_ITEMS = {
  'Vegetables': [['Onion', 'kg'], ['Potato', 'kg'], ['Tomato', 'kg'], ['Ginger', 'g'], ['Garlic', 'g'],
    ['Green chillies', 'g'], ['Coriander leaves', 'bunch'], ['Curry leaves', 'bunch'], ['Lemon', 'pcs'],
    ['Spinach', 'bunch'], ['Cauliflower', 'pcs'], ['Cabbage', 'pcs'], ['Capsicum', 'pcs'], ['Carrot', 'kg'],
    ['Lady finger', 'kg'], ['Brinjal', 'kg'], ['Bottle gourd', 'pcs'], ['Green peas', 'kg'],
    ['Cucumber', 'pcs'], ['Beans', 'kg']],
  'Fruits': [['Banana', 'dozen'], ['Apple', 'kg'], ['Orange', 'kg'], ['Papaya', 'pcs'],
    ['Pomegranate', 'pcs'], ['Grapes', 'kg']],
  'Dairy': [['Milk', 'L'], ['Curd', 'g'], ['Paneer', 'g'], ['High protein paneer', 'g'], ['Butter', 'g'],
    ['Cheese slices', 'pack'], ['Fresh cream', 'ml']],
  'Staples': [['Atta', 'kg'], ['Rice', 'kg'], ['Basmati rice', 'kg'], ['Besan', 'kg'], ['Sooji', 'kg'],
    ['Poha', 'kg'], ['Maida', 'kg'], ['Sugar', 'kg'], ['Monkfruit sweetener', 'g'], ['Jaggery', 'kg'],
    ['Salt', 'kg']],
  'Dals & Pulses': [['Toor dal', 'kg'], ['Moong dal', 'kg'], ['Masoor dal', 'kg'], ['Chana dal', 'kg'],
    ['Urad dal', 'kg'], ['Rajma', 'kg'], ['Kabuli chana', 'kg'], ['Kala chana', 'kg']],
  'Spices & Masala': [['Turmeric', 'g'], ['Red chilli powder', 'g'], ['Coriander powder', 'g'],
    ['Cumin seeds', 'g'], ['Mustard seeds', 'g'], ['Garam masala', 'g'], ['Hing', 'g'],
    ['Kasuri methi', 'g'], ['Black pepper', 'g']],
  'Oils & Ghee': [['Cooking oil', 'L'], ['Mustard oil', 'L'], ['Ghee', 'L']],
  'Snacks & Breakfast': [['Bread', 'pack'], ['Biscuits', 'pack'], ['Namkeen', 'pack'], ['Cornflakes', 'box'],
    ['Oats', 'kg'], ['Jam', 'bottle'], ['Tomato ketchup', 'bottle'], ['Pickle', 'bottle']],
  'Beverages': [['Tea', 'g'], ['Coffee', 'g']],
  'Cleaning': [['Dishwash liquid', 'bottle'], ['Detergent', 'kg'], ['Floor cleaner', 'bottle'],
    ['Toilet cleaner', 'bottle'], ['Garbage bags', 'pack'], ['Scrub pads', 'pcs']],
  'Toiletries': [['Bath soap', 'pcs'], ['Shampoo', 'bottle'], ['Toothpaste', 'pcs'], ['Toothbrush', 'pcs'],
    ['Handwash', 'bottle'], ['Toilet roll', 'pcs']],
  'Medicines': [['Paracetamol', 'pack'], ['ORS', 'packet'], ['Band-aid', 'box'], ['Antiseptic liquid', 'bottle']],
  'Household': [['Aluminium foil', 'pcs'], ['Cling wrap', 'pcs'], ['Batteries', 'pcs'], ['Matchbox', 'box']],
};
// "Minimum quantity" choices for the low-stock alert.
const MIN_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 50];

/* ---------- state ---------- */

const $ = (sel, el = document) => el.querySelector(sel);
const SORTS_LIST = ['qty-asc', 'qty-desc', 'custom', 'az', 'low', 'recent'];
const FLAT_SORTS = ['low', 'recent'];   // these show one list across categories
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const STORE = {
  cfg: 'inv.cfg', items: 'inv.items', synced: 'inv.synced',
  catOrder: 'inv.catorder', view: 'inv.view',
};

let cfg = readJSON(STORE.cfg, {}) || {};
let categoryOrder = readJSON(STORE.catOrder, []) || [];
let items = [];   // loaded at startup (bottom of file), once all helpers exist
const savedView = readJSON(STORE.view, {}) || {};
const view = {
  q: '',
  tab: 'all',                                  // all | low | hidden
  cats: new Set(savedView.cats || []),         // categories ticked in the filter (empty = all)
  // Within each category, quantity (lowest first) is the default sort. Older saved
  // choices (before v2) are reset so everyone gets the new default once.
  sort: (savedView.v === 2 && SORTS_LIST.includes(savedView.sort)) ? savedView.sort : 'qty-asc',
};
const pending = {};   // id -> { delta, timer } : quantity taps not yet sent
const inflight = {};  // id -> true while an adjust request for it is on its way
const savingIds = new Set();  // items with a save / hide / delete still on its way
let savingCount = 0;          // how many background saves are running (shows "Saving…")
let editingId = null;
let loading = false;
let arranging = false;
let selecting = false;          // press-and-hold selection mode
const selected = new Set();     // ids picked in selection mode
let shownIds = [];              // ids currently listed (for "Select all")
let arrangeChanged = false;
let sortables = [];

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function persist() { localStorage.setItem(STORE.items, JSON.stringify(items)); }
function saveView() { localStorage.setItem(STORE.view, JSON.stringify({ v: 2, cats: [...view.cats], sort: view.sort })); }
function saveCategoryOrder(order) {
  categoryOrder = Array.isArray(order) ? order.map(String) : [];
  localStorage.setItem(STORE.catOrder, JSON.stringify(categoryOrder));
}

/* ---------- helpers ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const round = n => Math.round(n * 1000) / 1000;
const str = v => (v === null || v === undefined ? '' : String(v));

/** Unique values, ignoring upper/lower case (the first spelling wins). */
function uniqCI(values) {
  const seen = new Set();
  return values.filter(v => {
    const k = String(v).trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
/** Returns the list's spelling of value if it matches ignoring case ("Pcs" -> "pcs"). */
function canonical(value, list) {
  const v = str(value).trim();
  return list.find(x => x.toLowerCase() === v.toLowerCase()) || v;
}

/** Coerce whatever comes from the Sheet into the shapes the UI expects. */
function normalize(i) {
  i = i || {};
  const min = i.min_qty;
  const order = i.sort_order;
  return {
    ...i,
    id: str(i.id),
    name: str(i.name).trim() || '(no name)',
    category: canonical(i.category, [...categoryOrder, ...CATEGORIES]),
    unit: canonical(i.unit, UNITS),
    notes: str(i.notes),
    quantity: Number(i.quantity) || 0,
    min_qty: min === '' || min === null || min === undefined || isNaN(Number(min)) ? '' : Number(min),
    hidden: i.hidden === true || /^(true|yes|y|1)$/i.test(str(i.hidden).trim()),
    sort_order: order === '' || order === null || order === undefined || isNaN(Number(order)) ? '' : Number(order),
    updated_at: str(i.updated_at),
    updated_by: str(i.updated_by),
  };
}

const isLow = i => i.min_qty !== '' && Number(i.quantity) < Number(i.min_qty);

/** Categories in display order: your arranged order, then the default list, then any others. */
function allCategories() {
  return uniqCI([...categoryOrder, ...CATEGORIES, ...items.map(i => i.category)]);
}
function allUnits() {
  return uniqCI([...UNITS, ...items.map(i => i.unit)]);
}

const byName = (a, b) => a.name.localeCompare(b.name);
const orderVal = i => (i.sort_order === '' ? Number.MAX_SAFE_INTEGER : i.sort_order);
const SORTS = {
  custom: (a, b) => orderVal(a) - orderVal(b) || byName(a, b),
  az: byName,
  low: (a, b) => isLow(b) - isLow(a) || a.quantity - b.quantity || byName(a, b),
  'qty-asc': (a, b) => a.quantity - b.quantity || byName(a, b),
  'qty-desc': (a, b) => b.quantity - a.quantity || byName(a, b),
  recent: (a, b) => b.updated_at.localeCompare(a.updated_at) || byName(a, b),
};

let toastTimer;
function toast(msg, isError = false) {
  const el = $('#toast');
  (document.querySelector('dialog[open]') || document.body).appendChild(el); // stay above modals
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), isError ? 4000 : 2000);
}


/* ---------- API ---------- */

async function api(action, data = {}) {
  if (!cfg.apiUrl) throw new Error('Set up the API URL in Settings first');
  let res;
  try {
    res = await fetch(cfg.apiUrl, {
      method: 'POST',
      // text/plain avoids a CORS preflight, which Apps Script doesn't support.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ key: cfg.apiKey, who: cfg.who, action, ...data }),
    });
  } catch {
    throw new Error(navigator.onLine ? 'Could not reach the server' : 'You are offline');
  }
  if (!res.ok) throw new Error('Server error (' + res.status + ')');
  let body;
  try { body = await res.json(); } catch { throw new Error('Unexpected response — check the API URL'); }
  if (!body.ok) {
    const msg = body.error || 'Request failed';
    if (msg === 'Unknown action') throw new Error('The Apps Script code is out of date. Paste the latest Code.gs and deploy a new version.');
    throw new Error(msg);
  }
  return body;
}

const isTemp = id => String(id).startsWith('tmp-');   // new item not yet confirmed by the Sheet
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitForTaps(id) { while (inflight[id]) await sleep(100); }
function startSaving() { savingCount++; renderSync(); }
function doneSaving() { savingCount = Math.max(0, savingCount - 1); renderSync(); }
function nowStamp() {
  const d = new Date();
  const p2 = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

function upsert(item) {
  const idx = items.findIndex(i => i.id === item.id);
  if (idx >= 0) items[idx] = item; else items.push(item);
}

function applyList(body) {
  if (Array.isArray(body.categoryOrder)) saveCategoryOrder(body.categoryOrder);
  const local = new Map(items.map(i => [i.id, i]));
  items = body.items.map(normalize)
    // Deleted here but the Sheet doesn't know yet: keep it gone.
    .filter(i => !(savingIds.has(i.id) && !local.has(i.id)))
    .map(i => {
      if (savingIds.has(i.id) && local.has(i.id)) return local.get(i.id);   // edit still being saved
      // While taps for an item are waiting or being sent, the number on screen is the truth.
      if ((pending[i.id] || inflight[i.id]) && local.has(i.id)) return { ...i, quantity: local.get(i.id).quantity };
      return i;
    })
    // New items still being saved.
    .concat([...local.values()].filter(i => isTemp(i.id)));
  persist();
  localStorage.setItem(STORE.synced, String(Date.now()));
}

async function refresh(silent = false) {
  if (!cfg.apiUrl || loading || arranging) return;
  loading = true;
  $('#btn-refresh').classList.add('spin');
  try {
    applyList(await api('list'));
    render();
  } catch (err) {
    if (!silent) toast(err.message, true);
  } finally {
    loading = false;
    $('#btn-refresh').classList.remove('spin');
    renderSync();
  }
}

/* ---------- quantity +/- (batched, optimistic) ----------
 * Taps change the number on screen immediately. They are sent to the Sheet in batches,
 * and only ONE request per item is ever on its way at a time: taps made meanwhile wait
 * and go in the next request. That keeps the number from jumping back and forth.
 */

const SEND_AFTER_MS = 700;     // send a batch this long after the last tap
const RESORT_AFTER_MS = 3000;  // re-sort the list this long after everything settles
let lastTapAt = 0;
let resortTimer = null;

function bump(id, delta) {
  const item = items.find(i => i.id === id);
  if (!item) return;
  if (isTemp(id)) { toast('Still saving this item — one moment'); return; }
  const next = round(Number(item.quantity) + delta);
  if (next < 0) return;
  item.quantity = next;
  persist();
  updateQty(item);
  lastTapAt = Date.now();

  const p = pending[id] || (pending[id] = { delta: 0, timer: null });
  p.delta = round(p.delta + delta);
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { p.timer = null; flush(id); }, SEND_AFTER_MS);
  scheduleResort();
}

async function flush(id) {
  const p = pending[id];
  if (!p) return;
  if (inflight[id] || savingIds.has(id)) {   // something for this item is still on its way: send right after it
    clearTimeout(p.timer);
    p.timer = null;
    return;
  }
  clearTimeout(p.timer);
  delete pending[id];
  if (p.delta === 0) { scheduleResort(); return; }

  inflight[id] = true;
  try {
    const { item } = await api('adjust', { id, delta: p.delta });
    // The reply has every tap up to this request; add taps made since then.
    const waiting = pending[id]?.delta || 0;
    upsert(normalize({ ...item, quantity: round(item.quantity + waiting) }));
  } catch (err) {
    const item = items.find(i => i.id === id);
    if (item) item.quantity = Math.max(0, round(item.quantity - p.delta));
    toast('Not saved: ' + err.message, true);
  } finally {
    delete inflight[id];
  }
  persist();
  const item = items.find(i => i.id === id);
  if (item) updateQty(item);
  // Taps that arrived while we were waiting and whose timer already ran: send them now.
  if (pending[id] && !pending[id].timer) flush(id);
  scheduleResort();
}

/** Updates one row's number and Low badge in place (no redraw, no re-sort). */
function updateQty(item) {
  const li = $(`#list .item[data-id="${CSS.escape(item.id)}"]`);
  if (!li || arranging) return;
  const val = li.querySelector('.qty-val');
  if (val) {
    val.firstChild.nodeValue = String(item.quantity);
    val.classList.toggle('low', isLow(item));
  }
  const main = li.querySelector('.item-main');
  if (main) main.outerHTML = itemMainHTML(item, FLAT_SORTS.includes(view.sort));
  const visible = items.filter(i => !i.hidden);
  $('#count-low').textContent = visible.filter(isLow).length || '';
}

/** Re-sorts only once nothing is being tapped or sent. */
function scheduleResort() {
  clearTimeout(resortTimer);
  resortTimer = setTimeout(() => {
    const busy = Object.keys(pending).length || Object.keys(inflight).length ||
      Date.now() - lastTapAt < RESORT_AFTER_MS - 50;
    if (busy) { scheduleResort(); return; }
    if (!selecting && !arranging) render();
  }, RESORT_AFTER_MS);
}
const flushAll = () => Object.keys(pending).forEach(flush);

/* ---------- hide / unhide ---------- */

/** Hides/unhides right away on screen; saves in the background and undoes it if that fails. */
async function setHidden(id, hidden) {
  const item = items.find(i => i.id === id);
  if (!item) return false;
  if (isTemp(id)) { toast('Still saving this item — one moment'); return false; }
  item.hidden = hidden;
  persist();
  if (!arranging) render();
  toast(hidden ? `"${item.name}" hidden` : `"${item.name}" is back on the home screen`);
  savingIds.add(id);
  startSaving();
  try {
    await api('setHidden', { id, hidden });
    return true;
  } catch (err) {
    const cur = items.find(i => i.id === id);
    if (cur) cur.hidden = !hidden;
    persist();
    if (!arranging) render();
    toast(`Couldn't ${hidden ? 'hide' : 'unhide'} "${item.name}": ${err.message}`, true);
    return false;
  } finally {
    savingIds.delete(id);
    doneSaving();
  }
}

/* ---------- rendering ---------- */

/** Fills a <select>. placeholder (optional) adds a first option with value "". */
function fillSelect(sel, values, current, placeholder) {
  const cur = str(current);
  sel.innerHTML = (placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '') +
    values.map(v => `<option value="${esc(v)}"${String(v) === cur ? ' selected' : ''}>${esc(v)}</option>`).join('');
  sel.value = cur;
}

function renderSync() {
  const t = Number(localStorage.getItem(STORE.synced));
  $('#sync').textContent = !cfg.apiUrl ? 'Not connected'
    : savingCount ? 'Saving…'
    : t ? 'Synced ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
}

function itemHTML(i, showCategory) {
  const sel = selecting && selected.has(i.id);
  const right = selecting
    ? `<span class="check${sel ? ' on' : ''}" aria-hidden="true">${sel ? '✓' : ''}</span>`
    : i.hidden
    ? `<button class="btn small-btn" data-act="unhide">Unhide</button>`
    : `<div class="qty">
        <button data-act="dec" aria-label="Decrease ${esc(i.name)}">−</button>
        <span class="qty-val${isLow(i) ? ' low' : ''}">${esc(i.quantity)}${i.unit ? `<small>${esc(i.unit)}</small>` : ''}</span>
        <button data-act="inc" aria-label="Increase ${esc(i.name)}">+</button>
      </div>`;
  return `<li class="item${sel ? ' selected' : ''}" data-id="${esc(i.id)}">
    ${itemMainHTML(i, showCategory)}
    ${right}
  </li>`;
}

function itemMainHTML(i, showCategory) {
  const meta = [
    showCategory && i.category ? `<span>${esc(i.category)}</span>` : '',
    isLow(i) ? '<span class="badge bad">Low</span>' : '',
  ].filter(Boolean).join('');
  return `<button class="item-main" data-act="edit">
      <span class="item-name">${esc(i.name)}</span>
      ${meta ? `<span class="item-meta">${meta}</span>` : ''}
    </button>`;
}

/** Groups items by category, in category display order ("Uncategorized" last). */
function groupByCategory(list) {
  const groups = new Map();
  list.forEach(i => {
    if (!groups.has(i.category)) groups.set(i.category, []);
    groups.get(i.category).push(i);
  });
  const order = allCategories().map(c => c.toLowerCase());
  const rank = k => (k ? (order.includes(k.toLowerCase()) ? order.indexOf(k.toLowerCase()) : order.length) : order.length + 1);
  return [...groups.keys()].sort((a, b) => rank(a) - rank(b)).map(k => [k, groups.get(k)]);
}

function tabItems() {
  return items.filter(i => (view.tab === 'hidden' ? i.hidden : !i.hidden && (view.tab === 'all' || isLow(i))));
}

function render() {
  if (arranging) return renderArrange();
  $('#controls').hidden = false;
  $('#arrange-bar').hidden = true;
  $('#btn-add').hidden = selecting;
  $('#select-bar').hidden = !selecting;
  if (selecting) {
    $('#sel-count').textContent = `${selected.size} selected`;
    $('#sel-action').textContent = view.tab === 'hidden' ? 'Unhide' : 'Hide';
  }

  const visible = items.filter(i => !i.hidden);
  $('#count-all').textContent = visible.length || '';
  $('#count-low').textContent = visible.filter(isLow).length || '';
  $('#count-hidden').textContent = items.filter(i => i.hidden).length || '';
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === view.tab));
  $('#sort').value = view.sort;

  // Forget ticked categories that no item uses any more (e.g. after renaming categories).
  const known = new Set(items.map(i => i.category));
  [...view.cats].forEach(c => { if (!known.has(c)) view.cats.delete(c); });
  saveView();

  // Category filter: categories present in this tab (with counts), plus any still ticked.
  const base = tabItems();
  const counts = {};
  base.forEach(i => { if (i.category) counts[i.category] = (counts[i.category] || 0) + 1; });
  const filterCats = allCategories().filter(c => counts[c] || view.cats.has(c));
  $('#cats-options').innerHTML = filterCats.length
    ? filterCats.map(c => `<label class="cat-option">
        <input type="checkbox" value="${esc(c)}"${view.cats.has(c) ? ' checked' : ''}>
        <span>${esc(c)}</span><span class="muted">${counts[c] || 0}</span>
      </label>`).join('')
    : '<p class="muted small">No categories yet.</p>';
  const picked = [...view.cats];
  $('#cats-label').textContent = !picked.length ? 'All categories'
    : picked.length <= 2 ? picked.join(', ') : `${picked.length} categories`;
  $('#btn-cats').classList.toggle('active', picked.length > 0);

  const q = view.q.trim().toLowerCase();
  const list = base.filter(i =>
    (!q || [i.name, i.category, i.notes].join(' ').toLowerCase().includes(q)) &&
    (!view.cats.size || view.cats.has(i.category)));
  shownIds = list.map(i => i.id);

  if (!list.length) {
    $('#list').innerHTML = `<p class="empty">${
      !cfg.apiUrl ? 'Open Settings (⚙) to connect your Google Sheet.'
      : view.tab === 'hidden' && !base.length ? 'No hidden items. Use “Arrange &amp; hide” to hide items you don’t need.'
      : !items.length ? 'No items yet. Tap + to add your first one, or<br><br><button class="btn primary" data-act="starter">Add starter items</button>'
      : view.cats.size || view.q ? 'Nothing matches your search or category filter.<br><br><button class="btn" data-act="clear-filters">Clear filters</button>'
      : 'Nothing here.'}</p>`;
    return;
  }

  const sort = SORTS[view.sort] || SORTS['qty-asc'];
  if (!FLAT_SORTS.includes(view.sort)) {   // grouped by category, sorted inside each group
    $('#list').innerHTML = groupByCategory(list).map(([cat, rows]) =>
      `<section class="group"><h3>${esc(cat || 'Uncategorized')}</h3><ul>${rows.sort(sort).map(i => itemHTML(i, false)).join('')}</ul></section>`
    ).join('');
  } else {
    $('#list').innerHTML = `<section class="group"><ul>${list.sort(sort).map(i => itemHTML(i, true)).join('')}</ul></section>`;
  }
}

/* ---------- arrange & hide mode ---------- */

function renderArrange() {
  $('#controls').hidden = true;
  $('#arrange-bar').hidden = false;
  $('#btn-add').hidden = true;
  sortables.forEach(s => s.destroy());
  sortables = [];

  const groups = groupByCategory(items.filter(i => !i.hidden));
  if (!groups.length) {
    $('#list').innerHTML = '<p class="empty">Nothing to arrange yet.</p>';
    return;
  }
  $('#list').innerHTML = groups.map(([cat, rows]) => `
    <section class="group" data-cat="${esc(cat)}">
      <h3><span class="handle cat-handle" aria-label="Drag category">≡</span>${esc(cat || 'Uncategorized')}</h3>
      <ul>${rows.sort(SORTS.custom).map(i => `
        <li class="item arrange" data-id="${esc(i.id)}">
          <span class="handle item-handle" aria-label="Drag item">≡</span>
          <span class="item-name">${esc(i.name)}</span>
          <button class="btn small-btn" data-act="hide">Hide</button>
        </li>`).join('')}
      </ul>
    </section>`).join('');

  if (!window.Sortable) {
    toast('Could not load drag-and-drop. Reload the app and try again.', true);
    return;
  }
  const onEnd = () => { arrangeChanged = true; };
  sortables.push(new window.Sortable($('#list'), {
    draggable: '.group', handle: '.cat-handle', animation: 150, onEnd,
  }));
  $$('#list .group ul').forEach(ul => sortables.push(new window.Sortable(ul, {
    handle: '.item-handle', animation: 150, onEnd,
  })));
}

function startArrange() {
  flushAll();
  exitSelect();
  setCatsPanel(false);
  arranging = true;
  arrangeChanged = false;
  window.scrollTo(0, 0);
  render();
}

async function finishArrange() {
  const shownCats = $$('#list .group').map(s => s.dataset.cat).filter(Boolean);
  const ids = $$('#list .item[data-id]').map(li => li.dataset.id);
  sortables.forEach(s => s.destroy());
  sortables = [];
  arranging = false;

  if (arrangeChanged) {
    const newCatOrder = uniqCI([...shownCats, ...allCategories()]);
    ids.forEach((id, idx) => {
      const it = items.find(i => i.id === id);
      if (it) it.sort_order = idx + 1;
    });
    saveCategoryOrder(newCatOrder);
    persist();
    view.sort = 'custom';
    saveView();
    render();
    try {
      await api('reorder', { ids, categoryOrder: newCatOrder });
      toast('Order saved');
    } catch (err) {
      toast('Order not saved: ' + err.message, true);
    }
  } else {
    render();
  }
}

/* ---------- item form ---------- */

function setAlertUI(on) {
  $('#f-alert-on').checked = on;
  $('#min-qty-field').hidden = !on;
  if (on && !$('#f-item-min').value) $('#f-item-min').value = '1';
}

function openItem(item = null, draft = null) {
  if (item && isTemp(item.id)) { toast('Still saving this item — one moment'); return; }
  const form = $('#form-item');
  form.reset();
  editingId = item ? item.id : null;
  const src = {
    ...(item || {
      name: '', quantity: 1, unit: '', notes: '', min_qty: '',
      category: view.cats.size === 1 ? [...view.cats][0] : '',
    }),
    ...(draft || {}),
  };

  form.elements.name.value = src.name;
  form.elements.quantity.value = src.quantity;
  form.elements.notes.value = src.notes || '';
  fillSelect($('#f-item-unit'), allUnits(), src.unit, 'No unit');
  fillSelect($('#f-item-category'), allCategories(), src.category, 'Choose a category');

  const levels = MIN_LEVELS.map(String);
  const min = src.min_qty === '' ? '' : String(src.min_qty);
  if (min && !levels.includes(min)) levels.push(min); // keep a value typed into the Sheet
  levels.sort((a, b) => Number(a) - Number(b));
  fillSelect($('#f-item-min'), levels, min || '1');
  setAlertUI(min !== '');

  $('#item-title').textContent = item ? 'Edit item' : 'Add item';
  $('#btn-delete').hidden = !item;
  $('#btn-hide').hidden = !item;
  $('#btn-hide').textContent = item && item.hidden ? 'Unhide' : 'Hide';
  $('#item-updated').textContent = item && item.updated_at
    ? `Last changed ${item.updated_at}${item.updated_by ? ' by ' + item.updated_by : ''}` : '';
  $('#dlg-item').showModal();
  // Don't focus a text field here: that pops up the phone keyboard before you tap anything.
}

async function saveItem(e) {
  e.preventDefault();
  const form = e.target;
  const data = {
    name: form.elements.name.value.trim(),
    quantity: form.elements.quantity.value.trim(),
    unit: form.elements.unit.value,
    category: form.elements.category.value,
    min_qty: $('#f-alert-on').checked ? form.elements.min_qty.value : '',
    notes: form.elements.notes.value.trim(),
  };
  if (!data.name) { toast('Please enter a name', true); form.elements.name.focus(); return; }
  if (!data.category) { toast('Please choose a category', true); form.elements.category.focus(); return; }

  const id = editingId;
  const old = id ? items.find(i => i.id === id) : null;
  if (id && !old) { $('#dlg-item').close(); toast('This item was removed', true); return; }

  // Unsent +/- taps are replaced by the quantity in the form.
  const droppedDelta = (id && pending[id]?.delta) || 0;
  if (id && pending[id]) { clearTimeout(pending[id].timer); delete pending[id]; }

  // 1. Show the change right away.
  const maxOrder = Math.max(0, ...items.map(i => Number(i.sort_order) || 0));
  const localItem = normalize({
    ...(old || { hidden: false, sort_order: maxOrder + 1 }),
    ...data,
    id: id || 'tmp-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    updated_at: nowStamp(),
    updated_by: cfg.who,
  });
  upsert(localItem);
  persist();
  render();
  $('#dlg-item').close();
  toast(id ? 'Saved' : 'Added');

  // 2. Save in the background.
  const key = id || localItem.id;
  savingIds.add(key);
  startSaving();
  try {
    if (id) await waitForTaps(id);   // let a +/- update already on its way land first
    const { item } = await api('save', { item: { ...data, id: id || '' } });
    const saved = normalize(item);
    if (id) {
      const waiting = pending[id]?.delta || 0;
      upsert({ ...saved, hidden: items.find(i => i.id === id)?.hidden ?? saved.hidden, quantity: round(saved.quantity + waiting) });
      updateQty(items.find(i => i.id === id));
    } else {
      // Swap the temporary item for the real one, keeping its place on screen.
      const idx = items.findIndex(i => i.id === localItem.id);
      if (idx >= 0) items[idx] = saved; else items.push(saved);
      const li = $(`#list .item[data-id="${CSS.escape(localItem.id)}"]`);
      if (li) li.dataset.id = saved.id;
    }
    persist();
  } catch (err) {
    // 3. It failed: undo, and reopen the form with what was typed.
    if (id) {
      upsert(old);
      if (droppedDelta) pending[id] = { delta: droppedDelta, timer: null };
    } else {
      items = items.filter(i => i.id !== localItem.id);
    }
    persist();
    render();
    toast(`Couldn't save "${data.name}": ${err.message}`, true);
    if (!document.querySelector('dialog[open]')) openItem(id ? items.find(i => i.id === id) : null, data);
  } finally {
    savingIds.delete(key);
    doneSaving();
    if (id && pending[id] && !pending[id].timer) flush(id);
  }
}

async function deleteItem() {
  const item = items.find(i => i.id === editingId);
  if (!item) return;
  const ok = await askConfirm({
    title: `Delete "${item.name}"?`,
    message: 'It will be removed from your list. If you might need it again later, use Hide instead.',
    okLabel: 'Delete',
    danger: true,
  });
  if (!ok) return;

  // Remove it right away; delete in the background and put it back if that fails.
  $('#dlg-item').close();
  const id = item.id;
  const idx = items.findIndex(i => i.id === id);
  if (pending[id]) { clearTimeout(pending[id].timer); delete pending[id]; }
  items = items.filter(i => i.id !== id);
  persist();
  render();
  toast('Deleted');
  savingIds.add(id);
  startSaving();
  try {
    await waitForTaps(id);
    await api('delete', { id });
  } catch (err) {
    items.splice(Math.min(idx, items.length), 0, item);
    persist();
    render();
    toast(`Couldn't delete "${item.name}": ${err.message}`, true);
  } finally {
    savingIds.delete(id);
    doneSaving();
  }
}

async function toggleHideFromForm() {
  const item = items.find(i => i.id === editingId);
  if (!item) return;
  $('#dlg-item').close();
  setHidden(item.id, !item.hidden);
}

/* ---------- confirmation dialog (instead of the browser's pop-up) ---------- */

function askConfirm({ title, message, okLabel = 'OK', danger = false }) {
  return new Promise(resolve => {
    const dlg = $('#dlg-confirm');
    $('#confirm-title').textContent = title;
    $('#confirm-message').textContent = message;
    const ok = $('#confirm-ok');
    ok.textContent = okLabel;
    ok.className = 'btn ' + (danger ? 'danger-solid' : 'primary');
    const finish = result => {
      ok.onclick = null;
      $('#confirm-cancel').onclick = null;
      dlg.onclose = null;
      if (dlg.open) dlg.close();
      resolve(result);
    };
    ok.onclick = () => finish(true);
    $('#confirm-cancel').onclick = () => finish(false);
    dlg.onclose = () => finish(false);   // back button / Esc
    dlg.showModal();
  });
}

/* ---------- starter items ---------- */

function missingStarterItems() {
  const have = new Set(items.map(i => i.name.trim().toLowerCase()));
  return Object.entries(STARTER_ITEMS).flatMap(([category, list]) =>
    list.filter(([name]) => !have.has(name.toLowerCase()))
      .map(([name, unit]) => ({ name, unit, category, quantity: 0, min_qty: '' })));
}

async function addStarterItems() {
  const toAdd = missingStarterItems();
  if (!toAdd.length) { toast('You already have all the starter items'); return; }
  const ok = await askConfirm({
    title: `Add ${toAdd.length} starter items?`,
    message: 'They start at 0 with alerts off. Items you already have won’t be added again, and you can hide any you don’t need.',
    okLabel: 'Add items',
  });
  if (!ok) return;
  const btns = $$('[data-act="starter"], #btn-starter');
  btns.forEach(b => { b.disabled = true; });
  try {
    const { items: added } = await api('addMany', { items: toAdd });
    added.map(normalize).forEach(upsert);
    persist();
    if ($('#dlg-settings').open) $('#dlg-settings').close();
    view.tab = 'all';
    view.cats.clear();
    saveView();
    render();
    toast(`Added ${added.length} items`);
  } catch (err) {
    toast(err.message, true);
  } finally {
    btns.forEach(b => { b.disabled = false; });
  }
}

/* ---------- settings ---------- */

function openSettings() {
  const form = $('#form-settings');
  ['apiUrl', 'apiKey', 'who'].forEach(f => { form.elements[f].value = cfg[f] || ''; });
  $('#dlg-settings').showModal();
}

async function saveSettings(e) {
  e.preventDefault();
  const form = e.target;
  const next = {
    apiUrl: form.elements.apiUrl.value.trim(),
    apiKey: form.elements.apiKey.value.trim(),
    who: form.elements.who.value.trim(),
  };
  if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(next.apiUrl)) {
    toast('The URL should end in /exec (copy it from Deploy > Manage deployments)', true);
    return;
  }
  const changedBackend = next.apiUrl !== cfg.apiUrl || next.apiKey !== cfg.apiKey;
  cfg = next;
  localStorage.setItem(STORE.cfg, JSON.stringify(cfg));
  if (changedBackend) {
    items = [];
    persist();
    localStorage.removeItem(STORE.synced);
  }
  try {
    applyList(await api('list'));
    $('#dlg-settings').close();
    toast(`Connected — ${items.length} item${items.length === 1 ? '' : 's'}`);
  } catch (err) {
    toast('Could not connect: ' + err.message, true);
  }
  render();
  renderSync();
}

/* ---------- events ---------- */

$('#list').addEventListener('click', async e => {
  if (suppressClick) { suppressClick = false; e.preventDefault(); return; }  // click that ended a long-press
  if (selecting) {
    const li = e.target.closest('.item[data-id]');
    if (li) toggleSelect(li.dataset.id);
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'starter') { addStarterItems(); return; }
  if (btn.dataset.act === 'clear-filters') {
    view.cats.clear(); view.q = ''; $('#search').value = ''; saveView(); render(); return;
  }
  const li = btn.closest('.item');
  const id = li.dataset.id;
  const act = btn.dataset.act;
  if (act === 'inc') bump(id, 1);
  else if (act === 'dec') bump(id, -1);
  else if (act === 'edit') openItem(items.find(i => i.id === id));
  else if (act === 'unhide') setHidden(id, false);
  else if (act === 'hide') {
    // In arrange mode: remove the row right away, put it back if saving fails.
    const parent = li.parentNode;
    const next = li.nextSibling;
    li.remove();
    if (!(await setHidden(id, true))) parent.insertBefore(li, next);
  }
});

$('#search').addEventListener('input', e => { view.q = e.target.value; render(); });
$('.tabs').addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) { view.tab = t.dataset.tab; exitSelect(); render(); }
});

/* ---------- press and hold to select ---------- */

const HOLD_MS = 500;
let holdTimer = null;
let holdStart = null;
let suppressClick = false;

function cancelHold() { clearTimeout(holdTimer); holdTimer = null; }

$('#list').addEventListener('pointerdown', e => {
  suppressClick = false;
  if (arranging) return;
  const li = e.target.closest('.item[data-id]');
  if (!li || (!selecting && e.target.closest('.qty button, [data-act="unhide"]'))) return;
  holdStart = { x: e.clientX, y: e.clientY };
  cancelHold();
  holdTimer = setTimeout(() => {
    holdTimer = null;
    suppressClick = true;
    if (navigator.vibrate) navigator.vibrate(30);
    if (!selecting) { flushAll(); selecting = true; selected.clear(); }
    toggleSelect(li.dataset.id);
  }, HOLD_MS);
});
$('#list').addEventListener('pointermove', e => {
  if (holdTimer && holdStart && Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > 10) cancelHold();
});
['pointerup', 'pointercancel'].forEach(t => $('#list').addEventListener(t, cancelHold));
window.addEventListener('scroll', cancelHold, { passive: true });
// Stop the phone's own long-press menu (copy text, etc.) on items.
$('#list').addEventListener('contextmenu', e => { if (e.target.closest('.item')) e.preventDefault(); });

function toggleSelect(id) {
  if (isTemp(id)) { toast('Still saving this item — one moment'); return; }
  if (selected.has(id)) selected.delete(id); else selected.add(id);
  if (!selected.size) selecting = false;
  render();
}
function exitSelect() {
  selecting = false;
  selected.clear();
}

async function applySelection() {
  const hide = view.tab !== 'hidden';
  const ids = [...selected].filter(id => !isTemp(id));
  exitSelect();
  if (!ids.length) { render(); return; }
  const before = new Map(ids.map(id => [id, items.find(i => i.id === id)?.hidden]));

  // Show it right away; save in the background and undo if that fails.
  ids.forEach(id => { const it = items.find(i => i.id === id); if (it) it.hidden = hide; });
  persist();
  render();
  toast(`${ids.length} item${ids.length === 1 ? '' : 's'} ${hide ? 'hidden' : 'back on the home screen'}`);
  ids.forEach(id => savingIds.add(id));
  startSaving();
  try {
    try {
      await api('setHiddenMany', { ids, hidden: hide });
    } catch (err) {
      if (!/out of date/.test(err.message)) throw err;
      // Older Apps Script without bulk support: one request per item.
      for (const id of ids) await api('setHidden', { id, hidden: hide });
    }
  } catch (err) {
    ids.forEach(id => { const it = items.find(i => i.id === id); if (it) it.hidden = before.get(id); });
    persist();
    render();
    toast(`Couldn't ${hide ? 'hide' : 'unhide'} ${ids.length === 1 ? 'the item' : 'the items'}: ${err.message}`, true);
  } finally {
    ids.forEach(id => savingIds.delete(id));
    doneSaving();
  }
}

$('#sel-cancel').addEventListener('click', () => { exitSelect(); render(); });
$('#sel-all').addEventListener('click', () => {
  const all = shownIds.every(id => selected.has(id));
  if (all) shownIds.forEach(id => selected.delete(id)); else shownIds.forEach(id => selected.add(id));
  if (!selected.size) selecting = false;
  render();
});
$('#sel-action').addEventListener('click', applySelection);
function setCatsPanel(open) {
  $('#cats-panel').hidden = !open;
  $('#btn-cats').setAttribute('aria-expanded', String(open));
}
$('#btn-cats').addEventListener('click', e => {
  e.stopPropagation();
  setCatsPanel($('#cats-panel').hidden);
});
$('#cats-options').addEventListener('change', e => {
  const box = e.target;
  if (box.checked) view.cats.add(box.value); else view.cats.delete(box.value);
  saveView();
  render();
});
$('#cats-clear').addEventListener('click', () => { view.cats.clear(); saveView(); render(); setCatsPanel(false); });
$('#cats-done').addEventListener('click', () => setCatsPanel(false));
// Close the dropdown when tapping anywhere else.
document.addEventListener('click', e => {
  if (!$('#cats-panel').hidden && !e.target.closest('.cat-filter')) setCatsPanel(false);
});
$('#sort').addEventListener('change', e => { view.sort = e.target.value; saveView(); render(); });
$('#btn-arrange').addEventListener('click', startArrange);
$('#btn-arrange-done').addEventListener('click', finishArrange);

$('#btn-add').addEventListener('click', () => openItem());
$('#btn-refresh').addEventListener('click', () => { flushAll(); refresh(); });
$('#btn-settings').addEventListener('click', openSettings);

$('#form-item').addEventListener('submit', saveItem);
$('#f-alert-on').addEventListener('change', e => setAlertUI(e.target.checked));
$('#btn-delete').addEventListener('click', deleteItem);
$('#btn-hide').addEventListener('click', toggleHideFromForm);
$('#form-settings').addEventListener('submit', saveSettings);
$('#btn-starter').addEventListener('click', addStarterItems);
document.addEventListener('click', e => {
  if (e.target.matches('[data-close]')) e.target.closest('dialog').close();
});

// Sync when the app comes back to the foreground; send pending taps when it goes away.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushAll();
  else refresh(true);
});
window.addEventListener('online', () => refresh(true));

/* ---------- start ---------- */

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
try {
  items = (readJSON(STORE.items, []) || []).map(normalize);
} catch {
  items = [];   // unreadable saved copy: start empty, the Sheet will refill it
}
render();
renderSync();
if (!cfg.apiUrl) openSettings();
else refresh(true);
