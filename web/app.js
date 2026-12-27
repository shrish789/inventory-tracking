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
// The shopping list always uses one order: by category (your order), then A–Z.
const currentSort = () => (view.tab === 'shop' ? 'az' : view.sort);
const isFlat = () => FLAT_SORTS.includes(currentSort());
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const STORE = {
  cfg: 'inv.cfg', items: 'inv.items', synced: 'inv.synced',
  catOrder: 'inv.catorder', view: 'inv.view', outbox: 'inv.outbox',
};

let cfg = readJSON(STORE.cfg, {}) || {};
let categoryOrder = readJSON(STORE.catOrder, []) || [];
let items = [];   // loaded at startup (bottom of file), once all helpers exist
const savedView = readJSON(STORE.view, {}) || {};
const view = {
  q: '',
  // all | shop | hidden — remembered, so a reload stays on the same tab
  tab: ['all', 'shop', 'hidden'].includes(savedView.tab) ? savedView.tab : 'all',
  cats: new Set(savedView.cats || []),         // categories ticked in the filter (empty = all)
  // Within each category, quantity (lowest first) is the default sort. Older saved
  // choices (before v2) are reset so everyone gets the new default once.
  sort: (savedView.v === 2 && SORTS_LIST.includes(savedView.sort)) ? savedView.sort : 'qty-asc',
};
let editingId = null;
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
function saveView() { localStorage.setItem(STORE.view, JSON.stringify({ v: 2, cats: [...view.cats], sort: view.sort, tab: view.tab })); }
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
    to_buy: i.to_buy === true || /^(true|yes|y|1)$/i.test(str(i.to_buy).trim()),
    sort_order: order === '' || order === null || order === undefined || isNaN(Number(order)) ? '' : Number(order),
    updated_at: str(i.updated_at),
    updated_by: str(i.updated_by),
  };
}

const isLow = i => i.min_qty !== '' && Number(i.quantity) < Number(i.min_qty);
/** On the shopping list: marked "Need to buy", or running low. */
const onList = i => !i.hidden && (i.to_buy || isLow(i));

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
/** Short message at the bottom. action (optional): { label, run } adds a button such as Undo. */
function toast(msg, isError = false, action = null) {
  const el = $('#toast');
  (document.querySelector('dialog[open]') || document.body).appendChild(el); // stay above modals
  el.textContent = '';
  const text = document.createElement('span');
  text.textContent = msg;
  el.appendChild(text);
  if (action) {
    const btn = document.createElement('button');
    btn.className = 'toast-action';
    btn.textContent = action.label;
    btn.onclick = () => { el.classList.remove('show'); clearTimeout(toastTimer); action.run(); };
    el.appendChild(btn);
  }
  el.className = 'toast show' + (isError ? ' error' : '') + (action ? ' has-action' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), action ? 6000 : isError ? 4000 : 2000);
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
    const err = new Error(navigator.onLine ? 'Could not reach Google' : 'You are offline');
    err.offline = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error('Google is not responding (' + res.status + ')');
    err.offline = res.status >= 500;
    throw err;
  }
  let body;
  try { body = await res.json(); } catch { throw new Error('Unexpected response — check the API URL'); }
  if (!body.ok) {
    const msg = body.error || 'Request failed';
    if (msg === 'Unknown action') throw new Error('The Apps Script code is out of date. Paste the latest Code.gs and deploy a new version.');
    throw new Error(msg);
  }
  return body;
}

function upsert(item) {
  const idx = items.findIndex(i => i.id === item.id);
  if (idx >= 0) items[idx] = item; else items.push(item);
}

const newId = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function nowStamp() {
  const d = new Date();
  const p2 = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/* ---------- outbox: changes wait on this phone until the Sheet has them ----------
 * Every change (+/-, save, hide, delete, reorder) is shown right away and added to the
 * outbox, which is kept in localStorage. One sender sends the outbox to the Sheet in
 * order, a batch at a time. With no signal the changes simply wait, and go out when
 * the connection is back, even if the app was closed in between.
 */

const SEND_AFTER_MS = 700;      // +/- taps on an item are sent this long after the last tap
const RESORT_AFTER_MS = 3000;   // re-sort the list this long after the last tap
const BATCH_MAX = 25;
let outbox = (readJSON(STORE.outbox, []) || []).filter(o => o && o.type && o.opId);
let sending = false;            // a request is on its way
let offline = false;            // the last request couldn't reach Google
let syncError = '';             // the last request was refused (e.g. wrong key)
let wantList = false;           // fetch the latest list once the outbox is sent
let listWaiters = [];
let pumpTimer = null;
let retryTimer = null;
let retryDelay = 0;
let lastTapAt = 0;
let resortTimer = null;

function saveOutbox() {
  localStorage.setItem(STORE.outbox, JSON.stringify(outbox));
  renderSync();
}

/** Item ids a change touches. */
function opIds(op) {
  if (op.type === 'save') return [op.item.id || op.tempId];
  return op.ids || [op.id];
}

/** Applies one change to a list of items (on this phone only) and returns the list. */
function applyOp(op, list) {
  const at = id => list.findIndex(i => i.id === id);
  switch (op.type) {
    case 'adjust': {
      const k = at(op.id);
      if (k >= 0) {
        list[k].quantity = Math.max(0, round(list[k].quantity + op.delta));
        if (op.delta > 0) list[k].to_buy = false;   // bought it: off the shopping list
      }
      break;
    }
    case 'save': {
      const id = op.item.id || op.tempId;
      const k = at(id);
      const stamp = { updated_at: op.stamp, updated_by: cfg.who };
      if (k >= 0) list[k] = normalize({ ...list[k], ...op.item, ...stamp, id });
      else if (!op.item.id) list.push(normalize({ ...op.item, ...stamp, id, hidden: false, sort_order: op.sortOrder }));
      break;
    }
    case 'delete':
      return list.filter(i => i.id !== op.id);
    case 'undelete':
      if (at(op.id) < 0) list.push(normalize(op.snapshot));
      break;
    case 'hide':
      op.ids.forEach(id => { const k = at(id); if (k >= 0) list[k].hidden = op.hidden; });
      break;
    case 'tobuy':
      op.ids.forEach(id => { const k = at(id); if (k >= 0) list[k].to_buy = op.value; });
      break;
    case 'reorder':
      op.ids.forEach((id, n) => { const k = at(id); if (k >= 0) list[k].sort_order = n + 1; });
      break;
  }
  return list;
}

/** Shows a change right away and queues it for the Sheet. */
function enqueue(op) {
  op.opId = newId('op-');
  op.at = Date.now();
  if (op.type === 'adjust') {
    // Taps on the same item merge into one change until it is sent.
    const last = [...outbox].reverse().find(o => opIds(o).includes(op.id));
    if (last && last.type === 'adjust' && !last.batch) {
      items = applyOp(op, items);
      last.delta = round(last.delta + op.delta);
      last.at = op.at;
      persist();
      saveOutbox();
      schedulePump();
      return last;
    }
  }
  items = applyOp(op, items);
  outbox.push(op);
  persist();
  saveOutbox();
  schedulePump();
  return op;
}

/** Changes to send now: unsent ones in order, skipping +/- still being tapped. */
function pickBatch() {
  outbox = outbox.filter(o => !(o.type === 'adjust' && !o.batch && o.delta === 0));
  const resend = outbox.filter(o => o.batch);
  if (resend.length) return { ops: resend, wait: 0 };   // never got the answer: send the same batch again
  const blocked = new Set();
  const ops = [];
  let wait = Infinity;
  for (const o of outbox) {
    const ids = opIds(o);
    const ripeIn = o.type === 'adjust' ? o.at + SEND_AFTER_MS - Date.now() : 0;
    if (ripeIn > 0 || ops.length >= BATCH_MAX || ids.some(id => blocked.has(id))) {
      ids.forEach(id => blocked.add(id));   // keep later changes to the same item in order
      if (ripeIn > 0) wait = Math.min(wait, ripeIn);
      continue;
    }
    ops.push(o);
  }
  return { ops, wait };
}

function schedulePump(delay = 0) {
  if (retryTimer) return;   // waiting to retry after a failure
  clearTimeout(pumpTimer);
  pumpTimer = setTimeout(pump, delay);
}

/** Try again now (back online, app reopened, refresh tapped). */
function retryNow() {
  clearTimeout(retryTimer);
  retryTimer = null;
  retryDelay = 0;
  schedulePump();
}

async function pump() {
  clearTimeout(pumpTimer);
  if (sending || !cfg.apiUrl) return;
  const { ops, wait } = pickBatch();
  if (!ops.length && !wantList) {
    if (wait < Infinity) schedulePump(wait);
    return;
  }
  sending = true;
  renderSync();
  try {
    if (ops.length) await sendBatch(ops);
    else await loadList();
    offline = false;
    syncError = '';
    retryDelay = 0;
  } catch (err) {
    offline = !!err.offline;
    if (ops.length) {
      // Keep the changes and try again later.
      if (!offline && err.message !== syncError) toast('Changes not saved yet: ' + err.message, true);
      syncError = offline ? '' : err.message;
      retryDelay = Math.min(60000, retryDelay ? retryDelay * 2 : 3000);
      retryTimer = setTimeout(() => { retryTimer = null; schedulePump(); }, retryDelay);
    }
  } finally {
    sending = false;
    renderSync();
  }
  if (outbox.length || wantList) schedulePump();
}

async function sendBatch(ops) {
  let batchId = ops[0].batch;
  if (!batchId) {
    batchId = newId('b-');
    ops.forEach(o => { o.batch = batchId; });
    saveOutbox();
  }
  const wire = ops.map(({ type, id, delta, item, tempId, ids, hidden, value, categoryOrder }) =>
    ({ type, id, delta, item, tempId, ids, hidden, value, categoryOrder }));
  const body = await api('batch', { batchId, ops: wire });

  // The Sheet has these now (or refused them): take them out of the outbox.
  const done = new Set(ops.map(o => o.opId));
  outbox = outbox.filter(o => !done.has(o.opId));
  // New items: use the Sheet's id instead of the temporary one everywhere.
  Object.entries(body.ids || {}).forEach(([tmp, real]) => renameId(tmp, real));

  const touched = new Set();
  let failed = 0;
  (body.results || []).forEach((r, n) => {
    if (!r.ok) {
      if (!failed++) reportFailure(ops[n], r.error);
      return;
    }
    [r.item, ...(r.items || [])].filter(Boolean).forEach(it => { rebase(it); touched.add(String(it.id)); });
  });
  persist();
  saveOutbox();
  localStorage.setItem(STORE.synced, String(Date.now()));
  if (failed) wantList = true;   // fetch the Sheet's version of what didn't go through
  touched.forEach(id => updateQty(items.find(i => i.id === id)));
  scheduleResort();
}

/** Takes the Sheet's copy of an item, plus any of our changes still waiting to be sent. */
function rebase(raw) {
  const fresh = normalize(raw);
  let list = [fresh];
  outbox.forEach(o => { if (opIds(o).includes(fresh.id)) list = applyOp(o, list); });
  const k = items.findIndex(i => i.id === fresh.id);
  if (!list.length) { if (k >= 0) items.splice(k, 1); return; }
  if (k >= 0) items[k] = list[0]; else items.push(list[0]);
}

function renameId(tmp, real) {
  items.forEach(i => { if (i.id === tmp) i.id = real; });
  const swap = id => (id === tmp ? real : id);
  outbox.forEach(o => {
    if (o.id) o.id = swap(o.id);
    if (o.ids) o.ids = o.ids.map(swap);
    if (o.item && o.item.id) o.item.id = swap(o.item.id);
  });
  if (editingId === tmp) editingId = real;
  if (selected.delete(tmp)) selected.add(real);
  shownIds = shownIds.map(swap);
  const li = $(`#list .item[data-id="${CSS.escape(tmp)}"]`);
  if (li) li.dataset.id = real;
}

function reportFailure(op, error) {
  const name = op.type === 'save' ? op.item.name : op.label;
  toast(`Couldn't save the change to ${name ? '"' + name + '"' : 'your items'}: ${error}`, true);
  // A form that didn't save: open it again with what was typed.
  if (op.type === 'save' && !document.querySelector('dialog[open]')) {
    const id = op.item.id;
    openItem(id ? items.find(i => i.id === id) || null : null, op.item);
  }
}

/** The Sheet's list, with our unsent changes applied on top. */
function applyList(body) {
  if (Array.isArray(body.categoryOrder)) saveCategoryOrder(body.categoryOrder);
  let list = body.items.map(normalize);
  outbox.forEach(o => {
    list = applyOp(o, list);
    if (o.type === 'reorder' && o.categoryOrder) saveCategoryOrder(o.categoryOrder);
  });
  items = list;
  persist();
  localStorage.setItem(STORE.synced, String(Date.now()));
}

async function loadList() {
  wantList = false;
  const waiters = listWaiters;
  listWaiters = [];
  try {
    applyList(await api('list'));
    if (!arranging) render();
    waiters.forEach(w => w.resolve());
  } catch (err) {
    waiters.forEach(w => w.reject(err));
    throw err;
  }
}

/** Fetches the latest list (after sending any waiting changes). */
function requestList() {
  if (!cfg.apiUrl) return Promise.resolve();
  wantList = true;
  const p = new Promise((resolve, reject) => listWaiters.push({ resolve, reject }));
  retryNow();
  return p;
}

function refresh(silent = false) {
  if (!cfg.apiUrl || arranging) return;
  $('#btn-refresh').classList.add('spin');
  requestList()
    .catch(err => {
      if (silent) return;
      toast(err.offline ? 'You’re offline. Your changes are kept on this phone and will sync later.' : err.message, true);
    })
    .finally(() => { if (!listWaiters.length) $('#btn-refresh').classList.remove('spin'); });
}

/** Send +/- taps right away (the app is being closed or switched away). */
function flushAll() {
  outbox.forEach(o => { if (o.type === 'adjust' && !o.batch) o.at = 0; });
  saveOutbox();
  schedulePump();
}

/* ---------- quantity +/- ---------- */

function bump(id, delta) {
  const item = items.find(i => i.id === id);
  if (!item || round(Number(item.quantity) + delta) < 0) return;
  lastTapAt = Date.now();
  enqueue({ type: 'adjust', id, delta, label: item.name });
  updateQty(items.find(i => i.id === id));
  scheduleResort();
}

/** Updates one row's number and Low badge in place (no redraw, no re-sort). */
function updateQty(item) {
  if (!item) return;
  const li = $(`#list .item[data-id="${CSS.escape(item.id)}"]`);
  if (!li || arranging) return;
  const val = li.querySelector('.qty-val');
  if (val) {
    val.firstChild.nodeValue = String(item.quantity);
    val.classList.toggle('low', isLow(item));
  }
  const main = li.querySelector('.item-main');
  if (main) main.outerHTML = itemMainHTML(item, isFlat());
  $('#count-shop').textContent = items.filter(onList).length || '';
}

/** Re-sorts only once you've stopped tapping for a moment. */
function scheduleResort() {
  clearTimeout(resortTimer);
  resortTimer = setTimeout(() => {
    if (Date.now() - lastTapAt < RESORT_AFTER_MS - 50) { scheduleResort(); return; }
    if (!selecting && !arranging) render();
  }, RESORT_AFTER_MS);
}

/* ---------- hide / unhide / delete, with Undo ---------- */

function setHidden(ids, hidden) {
  ids = ids.filter(id => items.some(i => i.id === id && i.hidden !== hidden));
  if (!ids.length) return;
  const names = ids.map(id => items.find(i => i.id === id).name);
  const op = enqueue({ type: 'hide', ids, hidden, label: names.join(', ') });
  if (!arranging) render();
  const what = ids.length === 1 ? `"${names[0]}"` : `${ids.length} items`;
  toast(hidden ? `${what} hidden` : `${what} back on the home screen`, false, { label: 'Undo', run: () => undo(op) });
}

function setToBuy(ids, value) {
  ids = ids.filter(id => items.some(i => i.id === id && !!i.to_buy !== value));
  if (!ids.length) {
    toast(value ? 'Already on the shopping list' : 'Those are on the list because they’re running low');
    return;
  }
  const names = ids.map(id => items.find(i => i.id === id).name);
  const op = enqueue({ type: 'tobuy', ids, value, label: names.join(', ') });
  render();
  const what = ids.length === 1 ? `"${names[0]}"` : `${ids.length} items`;
  toast(value ? `${what} added to the shopping list` : `${what} removed from the shopping list`, false,
    { label: 'Undo', run: () => undo(op) });
}

function removeItem(item) {
  const op = enqueue({ type: 'delete', id: item.id, label: item.name, snapshot: { ...item } });
  render();
  toast(`"${item.name}" deleted`, false, { label: 'Undo', run: () => undo(op) });
}

function undo(op) {
  const k = outbox.indexOf(op);
  if (k >= 0 && !op.batch) {
    // Not sent yet: just forget it.
    outbox.splice(k, 1);
    if (op.type === 'delete') items = applyOp({ type: 'undelete', id: op.id, snapshot: op.snapshot }, items);
    else items = applyOp({ ...op, hidden: !op.hidden, value: !op.value }, items);
    persist();
    saveOutbox();
  } else if (op.type === 'delete') {
    enqueue({ type: 'undelete', id: op.id, snapshot: op.snapshot, label: op.label });
  } else if (op.type === 'tobuy') {
    enqueue({ type: 'tobuy', ids: op.ids, value: !op.value, label: op.label });
  } else {
    enqueue({ type: 'hide', ids: op.ids, hidden: !op.hidden, label: op.label });
  }
  if (!arranging) render(); else renderArrange();
  toast('Undone');
}

/* ---------- shopping list ---------- */

// "Add to shopping list" picker (the + button on the Shopping list tab).
const picked = new Set();

function openPicker() {
  picked.clear();
  $('#pick-search').value = '';
  renderPicker();
  $('#dlg-pick').showModal();
  $('#pick-list').scrollTop = 0;
}

function renderPicker() {
  const raw = $('#pick-search').value.trim();
  const q = raw.toLowerCase();
  const choices = items.filter(i => !i.hidden && !onList(i) && (!q || i.name.toLowerCase().includes(q)));
  const create = raw
    ? `<button type="button" class="btn ghost pick-create" data-act="pick-create">+ New item “${esc(raw)}”</button>` : '';
  $('#pick-list').innerHTML = choices.length
    ? groupByCategory(choices).map(([cat, rows]) => `<h3>${esc(cat || 'Uncategorized')}</h3>` +
        rows.sort(byName).map(i => {
          const on = picked.has(i.id);
          return `<button type="button" class="pick-row${on ? ' on' : ''}" data-id="${esc(i.id)}">
            <span class="pick-name">${esc(i.name)}</span>
            <span class="muted small">${esc(i.quantity)}${i.unit ? ' ' + esc(i.unit) : ''}</span>
            <span class="check${on ? ' on' : ''}" aria-hidden="true">${on ? '✓' : ''}</span>
          </button>`;
        }).join('')).join('') + create
    : `<p class="muted">${q ? 'No item matches “' + esc(raw) + '”.' : 'All your items are already on the list.'}</p>` + create;
  updatePickButton();
}

function updatePickButton() {
  const n = picked.size;
  $('#pick-done').textContent = n ? `Add ${n} item${n === 1 ? '' : 's'}` : 'Add';
  $('#pick-done').disabled = !n;
}

/** Opens the Add item form with "Need to buy" already on (and the searched name filled in). */
function newFromPicker() {
  const name = $('#pick-search').value.trim();
  $('#dlg-pick').close();
  openItem(null, { name, to_buy: true });
}

function shoppingText(list) {
  const date = new Date().toLocaleDateString([], { day: 'numeric', month: 'short' });
  const lines = [`Shopping list · ${date}`];
  groupByCategory(list).forEach(([cat, rows]) => {
    lines.push('', `*${cat || 'Other'}*`);
    rows.sort(byName).forEach(i => {
      const u = i.unit ? ' ' + i.unit : '';
      lines.push(isLow(i)
        ? `• ${i.name} — have ${i.quantity}${u}, keep at least ${i.min_qty}${u}`
        : `• ${i.name}` + (i.quantity ? ` — have ${i.quantity}${u}` : ''));
    });
  });
  return lines.join('\n');
}

async function shareList() {
  const list = items.filter(i => shownIds.includes(i.id));
  if (!list.length) return;
  const text = shoppingText(list);
  if (navigator.share) {
    try { await navigator.share({ text }); return; } catch (err) {
      if (err && err.name === 'AbortError') return;   // closed the share sheet
    }
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) { toast('Couldn’t copy the list on this phone', true); return; }
  }
  toast('Shopping list copied — paste it in WhatsApp or Notes');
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
  const n = outbox.length;
  const changes = `${n} change${n === 1 ? '' : 's'}`;
  const el = $('#sync');
  el.textContent = !cfg.apiUrl ? 'Not connected'
    : n && offline ? `Offline · ${changes} waiting to sync`
    : n && syncError ? `${changes} not saved yet · tap ↻ to retry`
    : n ? 'Saving…'
    : offline ? 'Offline · showing the copy on this phone'
    : t ? 'Synced ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
  el.classList.toggle('warn', !!(cfg.apiUrl && (offline || syncError)));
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
    i.to_buy && !i.hidden ? '<span class="badge buy">To buy</span>' : '',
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
  if (view.tab === 'hidden') return items.filter(i => i.hidden);
  if (view.tab === 'shop') return items.filter(onList);
  return items.filter(i => !i.hidden);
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
    $('#sel-buy').hidden = view.tab === 'hidden';
    $('#sel-buy').textContent = view.tab === 'shop' ? 'Remove' : 'Add to list';
  }

  const visible = items.filter(i => !i.hidden);
  $('#count-all').textContent = visible.length || '';
  $('#count-shop').textContent = items.filter(onList).length || '';
  $('#count-hidden').textContent = items.filter(i => i.hidden).length || '';
  $$('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === view.tab));
  $('#controls .toolbar').hidden = view.tab === 'shop';   // no sorting / arranging on the shopping list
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
      : view.tab === 'shop' && !base.length ? 'Your shopping list is empty.<br><br><button class="btn primary" data-act="pick">Add items</button><br><br>Items that run low show up here too.'
      : view.cats.size || view.q ? 'Nothing matches your search or category filter.<br><br><button class="btn" data-act="clear-filters">Clear filters</button>'
      : 'Nothing here.'}</p>`;
    return;
  }

  const sort = SORTS[currentSort()] || SORTS['qty-asc'];
  const shareBar = view.tab === 'shop' && !selecting
    ? `<div class="share-bar"><span>${list.length} item${list.length === 1 ? '' : 's'} to buy</span>
        <button class="btn primary small-btn" data-act="share">Share shopping list</button></div>` : '';
  if (!isFlat()) {   // grouped by category, sorted inside each group
    $('#list').innerHTML = shareBar + groupByCategory(list).map(([cat, rows]) =>
      `<section class="group"><h3>${esc(cat || 'Uncategorized')}</h3><ul>${rows.sort(sort).map(i => itemHTML(i, false)).join('')}</ul></section>`
    ).join('');
  } else {
    $('#list').innerHTML = shareBar + `<section class="group"><ul>${list.sort(sort).map(i => itemHTML(i, true)).join('')}</ul></section>`;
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

function finishArrange() {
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
    enqueue({ type: 'reorder', ids, categoryOrder: newCatOrder });
    view.sort = 'custom';
    saveView();
    render();
    toast('Order saved');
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
  $('#f-to-buy').checked = !!src.to_buy;

  $('#item-title').textContent = item ? 'Edit item' : 'Add item';
  $('#btn-delete').hidden = !item;
  $('#btn-hide').hidden = !item;
  $('#btn-hide').textContent = item && item.hidden ? 'Unhide' : 'Hide';
  $('#item-updated').textContent = item && item.updated_at
    ? `Last changed ${item.updated_at}${item.updated_by ? ' by ' + item.updated_by : ''}` : '';
  $('#dlg-item').showModal();
  // Don't focus a text field here: that pops up the phone keyboard before you tap anything.
}

function saveItem(e) {
  e.preventDefault();
  const form = e.target;
  const data = {
    name: form.elements.name.value.trim(),
    quantity: form.elements.quantity.value.trim(),
    unit: form.elements.unit.value,
    category: form.elements.category.value,
    min_qty: $('#f-alert-on').checked ? form.elements.min_qty.value : '',
    notes: form.elements.notes.value.trim(),
    to_buy: $('#f-to-buy').checked,
  };
  if (!data.name) { toast('Please enter a name', true); form.elements.name.focus(); return; }
  if (!data.category) { toast('Please choose a category', true); form.elements.category.focus(); return; }

  const id = editingId;
  if (id && !items.some(i => i.id === id)) { $('#dlg-item').close(); toast('This item was removed', true); return; }

  // Shown right away; the outbox sends it to the Sheet (now, or when back online).
  $('#dlg-item').close();
  if (id) {
    enqueue({ type: 'save', item: { ...data, id }, stamp: nowStamp() });
  } else {
    const maxOrder = Math.max(0, ...items.map(i => Number(i.sort_order) || 0));
    enqueue({ type: 'save', item: { ...data, id: '' }, tempId: newId('tmp-'), sortOrder: maxOrder + 1, stamp: nowStamp() });
  }
  render();
  toast(id ? 'Saved' : 'Added');
}

function deleteItem() {
  const item = items.find(i => i.id === editingId);
  if (!item) return;
  $('#dlg-item').close();
  removeItem(item);
}

function toggleHideFromForm() {
  const item = items.find(i => i.id === editingId);
  if (!item) return;
  $('#dlg-item').close();
  setHidden([item.id], !item.hidden);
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
    outbox = [];   // changes meant for the old Sheet
    saveOutbox();
    localStorage.removeItem(STORE.synced);
  }
  try {
    await requestList();
    $('#dlg-settings').close();
    toast(`Connected — ${items.length} item${items.length === 1 ? '' : 's'}`);
  } catch (err) {
    toast('Could not connect: ' + err.message, true);
  }
  render();
  renderSync();
}

/* ---------- events ---------- */

$('#list').addEventListener('click', e => {
  if (suppressClick) { suppressClick = false; e.preventDefault(); return; }  // click that ended a long-press
  if (selecting) {
    const li = e.target.closest('.item[data-id]');
    if (li) toggleSelect(li.dataset.id);
    return;
  }
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  if (btn.dataset.act === 'starter') { addStarterItems(); return; }
  if (btn.dataset.act === 'share') { shareList(); return; }
  if (btn.dataset.act === 'pick') { openPicker(); return; }
  if (btn.dataset.act === 'clear-filters') {
    view.cats.clear(); view.q = ''; $('#search').value = ''; saveView(); render(); return;
  }
  const li = btn.closest('.item');
  const id = li.dataset.id;
  const act = btn.dataset.act;
  if (act === 'inc') bump(id, 1);
  else if (act === 'dec') bump(id, -1);
  else if (act === 'edit') openItem(items.find(i => i.id === id));
  else if (act === 'unhide') setHidden([id], false);
  else if (act === 'hide') { li.remove(); setHidden([id], true); }   // arrange mode
});

$('#search').addEventListener('input', e => { view.q = e.target.value; render(); });
$('.tabs').addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) { view.tab = t.dataset.tab; exitSelect(); saveView(); render(); }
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
  if (selected.has(id)) selected.delete(id); else selected.add(id);
  if (!selected.size) selecting = false;
  render();
}
function exitSelect() {
  selecting = false;
  selected.clear();
}

function applySelection() {
  const hide = view.tab !== 'hidden';
  const ids = [...selected];
  exitSelect();
  setHidden(ids, hide);
  render();
}

$('#sel-cancel').addEventListener('click', () => { exitSelect(); render(); });
$('#sel-all').addEventListener('click', () => {
  const all = shownIds.every(id => selected.has(id));
  if (all) shownIds.forEach(id => selected.delete(id)); else shownIds.forEach(id => selected.add(id));
  if (!selected.size) selecting = false;
  render();
});
$('#sel-action').addEventListener('click', applySelection);
$('#sel-buy').addEventListener('click', () => {
  const ids = [...selected];
  exitSelect();
  setToBuy(ids, view.tab !== 'shop');
  render();
});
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

$('#btn-add').addEventListener('click', () => (view.tab === 'shop' ? openPicker() : openItem()));
$('#pick-search').addEventListener('input', renderPicker);
$('#pick-list').addEventListener('click', e => {
  const create = e.target.closest('[data-act="pick-create"]');
  if (create) { newFromPicker(); return; }
  const row = e.target.closest('.pick-row');
  if (!row) return;
  const id = row.dataset.id;
  if (picked.has(id)) picked.delete(id); else picked.add(id);
  row.classList.toggle('on', picked.has(id));
  row.querySelector('.check').textContent = picked.has(id) ? '✓' : '';
  row.querySelector('.check').classList.toggle('on', picked.has(id));
  updatePickButton();
});
$('#pick-new').addEventListener('click', newFromPicker);
$('#pick-done').addEventListener('click', () => {
  const ids = [...picked].filter(id => items.some(i => i.id === id));
  $('#dlg-pick').close();
  if (ids.length) setToBuy(ids, true);
});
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
window.addEventListener('online', () => { offline = false; refresh(true); });
window.addEventListener('offline', () => { offline = true; renderSync(); });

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
else refresh(true);   // also sends any changes left from last time
