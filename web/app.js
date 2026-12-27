'use strict';

/* ---------- state ---------- */

const $ = (sel, el = document) => el.querySelector(sel);
const STORE = { cfg: 'inv.cfg', items: 'inv.items', synced: 'inv.synced' };
// Category choices shown in the item form. Edit this list to change them.
const CATEGORIES = [
  'Groceries', 'Fruits & Vegetables', 'Dairy', 'Snacks', 'Beverages', 'Spices & Masala',
  'Cleaning', 'Toiletries', 'Medicines', 'Household', 'Stationery', 'Electronics', 'Other',
];

// Unit choices shown in the item form. Edit this list to change them.
const UNITS = ['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'packet', 'box', 'bottle', 'dozen'];

// "Alert below" choices: warn when quantity drops below this number. Edit to change them.
const ALERT_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 50];

let cfg = readJSON(STORE.cfg, {});
let items = (readJSON(STORE.items, []) || []).map(normalize);
const view = { q: '', tab: 'all', category: '' };
const pending = {};   // id -> { delta, timer } : quantity taps not yet sent
let editingId = null;
let loading = false;

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
/** Coerce whatever comes from the Sheet into the shapes the UI expects. */
function normalize(i) {
  const str = v => (v === null || v === undefined ? '' : String(v));
  const min = i && i.min_qty;
  return {
    ...i,
    id: str(i && i.id),
    name: str(i && i.name).trim() || '(no name)',
    category: str(i && i.category).trim(),
    unit: str(i && i.unit).trim(),
    notes: str(i && i.notes),
    quantity: Number(i && i.quantity) || 0,
    min_qty: min === '' || min === null || min === undefined || isNaN(Number(min)) ? '' : Number(min),
  };
}

// If anything breaks, say so on screen instead of showing a blank page.
function showFatal(msg) {
  const el = document.getElementById('list');
  if (el) el.innerHTML = `<p class="empty error-box">Something went wrong: ${esc(msg)}<br><br>Close and reopen the app. If it keeps happening, send this message to whoever maintains the app.</p>`;
}
window.addEventListener('error', e => showFatal(e.message || 'unknown error'));
window.addEventListener('unhandledrejection', e => showFatal((e.reason && e.reason.message) || String(e.reason)));

function persist() { localStorage.setItem(STORE.items, JSON.stringify(items)); }

/* ---------- helpers ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const round = n => Math.round(n * 1000) / 1000;

const isLow = i => i.min_qty !== '' && i.min_qty != null && Number(i.quantity) < Number(i.min_qty);


let toastTimer;
function toast(msg, isError = false) {
  const el = $('#toast');
  (document.querySelector('dialog[open]') || document.body).appendChild(el); // stay above modals
  el.textContent = msg;
  el.className = 'toast show' + (isError ? ' error' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), isError ? 4000 : 2000);
}

function uniq(field) {
  return [...new Set(items.map(i => String(i[field] || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));
}

/** The fixed list first, then any other categories already used in the Sheet. */
function allCategories() {
  return [...CATEGORIES, ...uniq('category').filter(c => !CATEGORIES.includes(c))];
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
  if (!body.ok) throw new Error(body.error || 'Request failed');
  return body;
}

function upsert(item) {
  const idx = items.findIndex(i => i.id === item.id);
  if (idx >= 0) items[idx] = item; else items.push(item);
}

async function refresh(silent = false) {
  if (!cfg.apiUrl || loading) return;
  loading = true;
  $('#btn-refresh').classList.add('spin');
  try {
    const { items: fresh } = await api('list');
    // Keep any taps that haven't been sent yet.
    items = fresh.map(normalize).map(i => (pending[i.id] ? { ...i, quantity: round(i.quantity + pending[i.id].delta) } : i));
    persist();
    localStorage.setItem(STORE.synced, String(Date.now()));
    render();
  } catch (err) {
    if (!silent) toast(err.message, true);
  } finally {
    loading = false;
    $('#btn-refresh').classList.remove('spin');
    renderSync();
  }
}

/* ---------- quantity +/- (batched, optimistic) ---------- */

function bump(id, delta) {
  const item = items.find(i => i.id === id);
  if (!item) return;
  const next = round(Number(item.quantity) + delta);
  if (next < 0) return;
  item.quantity = next;
  persist();
  render();

  const p = pending[id] || (pending[id] = { delta: 0 });
  p.delta = round(p.delta + delta);
  clearTimeout(p.timer);
  p.timer = setTimeout(() => flush(id), 700);
}

async function flush(id) {
  const p = pending[id];
  if (!p) return;
  clearTimeout(p.timer);
  delete pending[id];
  if (p.delta === 0) return;
  try {
    const { item } = await api('adjust', { id, delta: p.delta });
    const stillPending = pending[id]?.delta || 0;
    upsert(normalize({ ...item, quantity: round(item.quantity + stillPending) }));
  } catch (err) {
    const item = items.find(i => i.id === id);
    if (item) item.quantity = Math.max(0, round(item.quantity - p.delta));
    toast('Not saved: ' + err.message, true);
  }
  persist();
  render();
}
const flushAll = () => Object.keys(pending).forEach(flush);

/* ---------- rendering ---------- */

function fillSelect(sel, values, allLabel, current) {
  sel.innerHTML = `<option value="">${esc(allLabel)}</option>` +
    values.map(v => `<option${v === current ? ' selected' : ''}>${esc(v)}</option>`).join('');
}

function renderSync() {
  const t = Number(localStorage.getItem(STORE.synced));
  $('#sync').textContent = !cfg.apiUrl ? 'Not connected'
    : t ? 'Synced ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
}

function itemHTML(i) {
  const meta = [
    isLow(i) ? '<span class="badge bad">Low</span>' : '',
  ].filter(Boolean).join('');
  return `<li class="item" data-id="${esc(i.id)}">
    <button class="item-main" data-act="edit">
      <span class="item-name">${esc(i.name)}</span>
      ${meta ? `<span class="item-meta">${meta}</span>` : ''}
    </button>
    <div class="qty">
      <button data-act="dec" aria-label="Decrease ${esc(i.name)}">−</button>
      <span class="qty-val${isLow(i) ? ' low' : ''}">${esc(i.quantity)}${i.unit ? `<small>${esc(i.unit)}</small>` : ''}</span>
      <button data-act="inc" aria-label="Increase ${esc(i.name)}">+</button>
    </div>
  </li>`;
}

function render() {
  const used = new Set(uniq('category'));
  const categories = allCategories().filter(c => used.has(c));
  if (view.category && !categories.includes(view.category)) view.category = '';
  fillSelect($('#f-category'), categories, 'All categories', view.category);

  $('#count-all').textContent = items.length || '';
  $('#count-low').textContent = items.filter(isLow).length || '';
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === view.tab));

  const q = view.q.trim().toLowerCase();
  const list = items.filter(i =>
    (!q || [i.name, i.category, i.notes].join(' ').toLowerCase().includes(q)) &&
    (!view.category || i.category === view.category) &&
    (view.tab === 'all' || isLow(i)));

  if (!list.length) {
    $('#list').innerHTML = `<p class="empty">${
      !cfg.apiUrl ? 'Open Settings (⚙) to connect your Google Sheet.'
      : !items.length ? 'No items yet. Tap + to add your first one.'
      : 'Nothing matches.'}</p>`;
    return;
  }


  const groups = new Map();
  list.forEach(i => {
    const key = i.category || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const order = allCategories();
  const rank = k => (k ? (order.includes(k) ? order.indexOf(k) : order.length) : order.length + 1);
  const keys = [...groups.keys()].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  $('#list').innerHTML = keys.map(k => {
    const rows = groups.get(k).sort((a, b) => a.name.localeCompare(b.name)).map(itemHTML).join('');
    return `<section class="group"><h3>${esc(k || 'Uncategorized')}</h3><ul>${rows}</ul></section>`;
  }).join('');
}

/* ---------- item form ---------- */

const FIELDS = ['name', 'quantity', 'unit', 'category', 'min_qty', 'notes'];

function openItem(item = null, preset = {}) {
  const form = $('#form-item');
  form.reset();
  editingId = item ? item.id : null;
  const src = item || { quantity: 1, unit: 'pcs', category: view.category, ...preset };
  fillSelect($('#f-item-category'), allCategories(), 'Choose a category', src.category || '');
  fillSelect($('#f-item-unit'), [...UNITS, ...uniq('unit').filter(u => !UNITS.includes(u))], 'No unit', src.unit || '');
  const alert = src.min_qty === '' || src.min_qty == null ? '' : String(src.min_qty);
  const levels = ALERT_LEVELS.map(String);
  if (alert && !levels.includes(alert)) levels.push(alert); // keep a value typed into the Sheet
  levels.sort((a, b) => Number(a) - Number(b));
  fillSelect($('#f-item-alert'), levels, 'Off', alert);
  FIELDS.forEach(f => { form.elements[f].value = src[f] ?? ''; });
  $('#item-title').textContent = item ? 'Edit item' : 'Add item';
  $('#btn-delete').hidden = !item;
  $('#item-updated').textContent = item && item.updated_at
    ? `Last changed ${item.updated_at}${item.updated_by ? ' by ' + item.updated_by : ''}` : '';
  $('#dlg-item').showModal();
  if (!item) form.elements.name.focus();
}

async function saveItem(e) {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(FIELDS.map(f => [f, form.elements[f].value.trim()]));
  if (editingId && pending[editingId]) await flush(editingId);
  const btn = $('#btn-save');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    const { item } = await api('save', { item: { ...data, id: editingId || '' } });
    upsert(normalize(item));
    persist();
    render();
    $('#dlg-item').close();
    toast(editingId ? 'Saved' : 'Added');
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Save';
  }
}

async function deleteItem() {
  const item = items.find(i => i.id === editingId);
  if (!item || !confirm(`Delete "${item.name}"?`)) return;
  const btn = $('#btn-delete');
  btn.disabled = true;
  try {
    clearTimeout(pending[item.id]?.timer);
    delete pending[item.id];
    await api('delete', { id: item.id });
    items = items.filter(i => i.id !== item.id);
    persist();
    render();
    $('#dlg-item').close();
    toast('Deleted');
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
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
    const { items: fresh } = await api('list');
    items = fresh.map(normalize);
    persist();
    localStorage.setItem(STORE.synced, String(Date.now()));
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
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  const id = btn.closest('.item').dataset.id;
  const act = btn.dataset.act;
  if (act === 'inc') bump(id, 1);
  else if (act === 'dec') bump(id, -1);
  else if (act === 'edit') openItem(items.find(i => i.id === id));
});

$('#search').addEventListener('input', e => { view.q = e.target.value; render(); });
$('.tabs').addEventListener('click', e => {
  const t = e.target.closest('.tab');
  if (t) { view.tab = t.dataset.tab; render(); }
});
$('#f-category').addEventListener('change', e => { view.category = e.target.value; render(); });

$('#btn-add').addEventListener('click', () => openItem());
$('#btn-refresh').addEventListener('click', () => { flushAll(); refresh(); });
$('#btn-settings').addEventListener('click', openSettings);

$('#form-item').addEventListener('submit', saveItem);
$('#btn-delete').addEventListener('click', deleteItem);
$('#form-settings').addEventListener('submit', saveSettings);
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
render();
renderSync();
if (!cfg.apiUrl) openSettings();
else refresh(true);
