'use strict';

/* ---------- state ---------- */

const $ = (sel, el = document) => el.querySelector(sel);
const STORE = { cfg: 'inv.cfg', items: 'inv.items', synced: 'inv.synced' };
const EXPIRY_WARN_DAYS = 7;
const SCANNER_SRC = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';

let cfg = readJSON(STORE.cfg, {});
let items = readJSON(STORE.items, []);
const view = { q: '', tab: 'all', location: '', category: '' };
const pending = {};   // id -> { delta, timer } : quantity taps not yet sent
let editingId = null;
let loading = false;

function readJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function persist() { localStorage.setItem(STORE.items, JSON.stringify(items)); }

/* ---------- helpers ---------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const round = n => Math.round(n * 1000) / 1000;

function daysUntil(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr || '')) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const now = new Date();
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
}
const isLow = i => i.min_qty !== '' && i.min_qty != null && Number(i.quantity) < Number(i.min_qty);
const isExpiring = i => { const d = daysUntil(i.expiry_date); return d !== null && d <= EXPIRY_WARN_DAYS; };

function expiryBadge(i) {
  const d = daysUntil(i.expiry_date);
  if (d === null) return '';
  if (d < 0) return `<span class="badge bad">Expired ${-d}d ago</span>`;
  if (d === 0) return '<span class="badge bad">Expires today</span>';
  if (d <= EXPIRY_WARN_DAYS) return `<span class="badge warn">Expires in ${d}d</span>`;
  const [y, m, day] = i.expiry_date.split('-').map(Number);
  return `<span>Exp ${new Date(y, m - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: '2-digit' })}</span>`;
}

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
    items = fresh.map(i => (pending[i.id] ? { ...i, quantity: round(i.quantity + pending[i.id].delta) } : i));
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
    upsert({ ...item, quantity: round(item.quantity + stillPending) });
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
function fillDatalist(dl, values) {
  dl.innerHTML = values.map(v => `<option value="${esc(v)}">`).join('');
}

function renderSync() {
  const t = Number(localStorage.getItem(STORE.synced));
  $('#sync').textContent = !cfg.apiUrl ? 'Not connected'
    : t ? 'Synced ' + new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : '';
}

function itemHTML(i) {
  const meta = [
    i.category ? `<span>${esc(i.category)}</span>` : '',
    isLow(i) ? '<span class="badge bad">Low</span>' : '',
    expiryBadge(i),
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
  const locations = uniq('location');
  const categories = uniq('category');
  if (view.location && !locations.includes(view.location)) view.location = '';
  if (view.category && !categories.includes(view.category)) view.category = '';
  fillSelect($('#f-location'), locations, 'All locations', view.location);
  fillSelect($('#f-category'), categories, 'All categories', view.category);
  fillDatalist($('#dl-location'), locations);
  fillDatalist($('#dl-category'), categories);
  fillDatalist($('#dl-unit'), [...new Set(['pcs', 'kg', 'g', 'L', 'ml', 'pack', 'box', ...uniq('unit')])]);

  $('#count-all').textContent = items.length || '';
  $('#count-low').textContent = items.filter(isLow).length || '';
  $('#count-exp').textContent = items.filter(isExpiring).length || '';
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === view.tab));

  const q = view.q.trim().toLowerCase();
  const list = items.filter(i =>
    (!q || [i.name, i.category, i.location, i.notes, i.barcode].join(' ').toLowerCase().includes(q)) &&
    (!view.location || i.location === view.location) &&
    (!view.category || i.category === view.category) &&
    (view.tab === 'all' || (view.tab === 'low' ? isLow(i) : isExpiring(i))));

  if (!list.length) {
    $('#list').innerHTML = `<p class="empty">${
      !cfg.apiUrl ? 'Open Settings (⚙) to connect your Google Sheet.'
      : !items.length ? 'No items yet. Tap + to add your first one.'
      : 'Nothing matches.'}</p>`;
    return;
  }

  if (view.tab === 'expiring') {
    list.sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
    $('#list').innerHTML = `<section class="group"><ul>${list.map(itemHTML).join('')}</ul></section>`;
    return;
  }

  const groups = new Map();
  list.forEach(i => {
    const key = i.location || '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  });
  const keys = [...groups.keys()].sort((a, b) => (!a) - (!b) || a.localeCompare(b));
  $('#list').innerHTML = keys.map(k => {
    const rows = groups.get(k).sort((a, b) => a.name.localeCompare(b.name)).map(itemHTML).join('');
    return `<section class="group"><h3>${esc(k || 'No location')}</h3><ul>${rows}</ul></section>`;
  }).join('');
}

/* ---------- item form ---------- */

const FIELDS = ['name', 'quantity', 'unit', 'location', 'category', 'min_qty', 'expiry_date', 'barcode', 'notes'];

function openItem(item = null, preset = {}) {
  const form = $('#form-item');
  form.reset();
  editingId = item ? item.id : null;
  const src = item || { quantity: 1, location: view.location, category: view.category, ...preset };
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
    upsert(item);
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
    items = fresh;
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

/* ---------- barcode scanning ---------- */

let scanner = null;
let scanResolve = null;

function loadScanner() {
  if (window.Html5Qrcode) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = SCANNER_SRC;
    s.onload = resolve;
    s.onerror = () => { s.remove(); reject(new Error('Could not load the scanner (are you online?)')); };
    document.head.appendChild(s);
  });
}

async function stopScan(result) {
  const done = scanResolve;
  scanResolve = null;
  if (scanner) {
    try { await scanner.stop(); } catch { /* not started */ }
    try { scanner.clear(); } catch { /* ignore */ }
    scanner = null;
  }
  if ($('#dlg-scan').open) $('#dlg-scan').close();
  if (done) done(result);
}

function scanBarcode() {
  return new Promise(async resolve => {
    scanResolve = resolve;
    $('#dlg-scan').showModal();
    try {
      await loadScanner();
      scanner = new window.Html5Qrcode('reader');
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: (w, h) => ({ width: Math.max(50, Math.floor(w * 0.85)), height: Math.max(50, Math.floor(Math.min(w, h) * 0.5)) }) },
        text => { if (navigator.vibrate) navigator.vibrate(60); stopScan(text); },
        () => {},
      );
    } catch (err) {
      const msg = String(err?.message || err);
      await stopScan(null);
      toast(/permission|notallowed/i.test(msg + (err?.name || ''))
        ? 'Camera access was blocked. Allow it in your browser settings.'
        : msg, true);
    }
  });
}

async function scanAndFind() {
  const code = await scanBarcode();
  if (!code) return;
  const found = items.find(i => i.barcode && i.barcode === code);
  if (found) openItem(found);
  else { openItem(null, { barcode: code }); toast('New barcode — add the item'); }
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
$('#f-location').addEventListener('change', e => { view.location = e.target.value; render(); });
$('#f-category').addEventListener('change', e => { view.category = e.target.value; render(); });

$('#btn-add').addEventListener('click', () => openItem());
$('#btn-refresh').addEventListener('click', () => { flushAll(); refresh(); });
$('#btn-settings').addEventListener('click', openSettings);
$('#btn-scan').addEventListener('click', scanAndFind);
$('#btn-scan-field').addEventListener('click', async () => {
  const code = await scanBarcode();
  if (code) $('#form-item').elements.barcode.value = code;
});
$('#btn-scan-cancel').addEventListener('click', () => stopScan(null));
$('#dlg-scan').addEventListener('cancel', e => { e.preventDefault(); stopScan(null); });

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
