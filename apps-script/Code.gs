/**
 * Home Inventory — Google Apps Script backend (JSON API over a Google Sheet).
 *
 * Columns are found by their header name (row 1), not by position, so you can
 * reorder columns, delete ones you don't need, or add your own. Missing columns
 * the app needs are added automatically at the end.
 *
 * Setup (once):
 *   1. Run `setup` from the editor and approve permissions. Copy the API key it logs.
 *   2. (Optional) Run `installDailyTrigger` for a daily low-stock email.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 * After changing this code: Deploy > Manage deployments > Edit > Version: New version.
 */

const ITEMS_SHEET = 'Items';
const HISTORY_SHEET = 'History';
// Columns from early versions of the app that are no longer used. setup() removes them
// when they are empty.
const OLD_COLUMNS = ['location', 'expiry_date', 'barcode'];
// Columns the app reads and writes. Any other columns in the sheet are left untouched.
const FIELDS = [
  'id', 'name', 'category', 'quantity', 'unit', 'min_qty', 'notes', 'to_buy',
  'hidden', 'sort_order', 'is_deleted', 'updated_at', 'updated_by',
];

/* ---------- one-time setup ---------- */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const items = ss.getSheetByName(ITEMS_SHEET) || ss.insertSheet(ITEMS_SHEET);
  removeOldColumns(items);
  const { cols } = columns(items);
  items.getRange(1, 1, 1, items.getLastColumn()).setFontWeight('bold');
  items.setFrozenRows(1);
  items.getRange(1, cols.id, items.getMaxRows(), 1).setNumberFormat('@'); // ids stay text
  items.getRange(2, cols.updated_at, items.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm');

  const history = ss.getSheetByName(HISTORY_SHEET) || ss.insertSheet(HISTORY_SHEET);
  history.getRange(1, 1, 1, 5)
    .setValues([['timestamp', 'who', 'action', 'item', 'details']])
    .setFontWeight('bold');
  history.setFrozenRows(1);

  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('API_KEY')) {
    props.setProperty('API_KEY', Utilities.getUuid().replace(/-/g, ''));
  }
  Logger.log('Your API key (enter it in the app settings): ' + props.getProperty('API_KEY'));
}

/** Deletes unused columns from early versions, but only if nothing is in them. */
function removeOldColumns(sh) {
  const lastCol = sh.getLastColumn();
  if (lastCol < 1) return;
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h).trim().toLowerCase());
  // Go right to left so deleting a column doesn't shift the ones still to check.
  for (let c = headers.length; c >= 1; c--) {
    if (!OLD_COLUMNS.includes(headers[c - 1])) continue;
    const rows = sh.getLastRow() - 1;
    const hasData = rows > 0 && sh.getRange(2, c, rows, 1).getValues().some(r => String(r[0]).trim() !== '');
    if (hasData) {
      Logger.log('Kept column "' + headers[c - 1] + '" because it has data. Delete it by hand if you don\'t need it.');
    } else {
      sh.deleteColumn(c);
      Logger.log('Removed unused column "' + headers[c - 1] + '".');
    }
  }
}

/** Prints the API key again if you lose it. */
function showApiKey() {
  Logger.log(PropertiesService.getScriptProperties().getProperty('API_KEY'));
}

/** Generates a new API key. Every phone must re-enter it afterwards. */
function rotateApiKey() {
  PropertiesService.getScriptProperties().deleteProperty('API_KEY');
  setup();
}

/* ---------- HTTP entry points ---------- */

function doGet() {
  return ContentService.createTextOutput('Home Inventory API is running.');
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json({ ok: false, error: 'Invalid JSON' });
  }
  return handle(req);
}

function handle(req) {
  try {
    const key = PropertiesService.getScriptProperties().getProperty('API_KEY');
    if (!key || req.key !== key) return json({ ok: false, error: 'Wrong API key' });
    const who = String(req.who || '').slice(0, 40) || 'unknown';

    switch (req.action) {
      case 'list':
        return json({ ok: true, items: readItems(), categoryOrder: getCategoryOrder() });
      case 'save':
        return json({ ok: true, item: withLock(() => saveItem(req.item || {}, who)) });
      case 'adjust':
        return json({ ok: true, item: withLock(() => adjustItem(String(req.id), Number(req.delta), who)) });
      case 'delete':
        withLock(() => deleteItem(String(req.id), who));
        return json({ ok: true });
      case 'setHidden':
        return json({ ok: true, item: withLock(() => setHidden(String(req.id), !!req.hidden, who)) });
      case 'setHiddenMany':
        return json({ ok: true, items: withLock(() => setHiddenMany(req.ids || [], !!req.hidden, who)) });
      case 'reorder':
        withLock(() => reorder(req.ids || [], req.categoryOrder));
        return json({ ok: true });
      case 'addMany':
        return json({ ok: true, items: withLock(() => addMany(req.items || [], who)) });
      case 'undelete':
        return json({ ok: true, item: withLock(() => undeleteItem(String(req.id), who)) });
      case 'batch':
        return json(withLock(() => runBatch(req.ops || [], req.batchId, who)));
      default:
        return json({ ok: false, error: 'Unknown action' });
    }
  } catch (err) {
    return json({ ok: false, error: String((err && err.message) || err) });
  }
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

/* ---------- columns by header name ---------- */

function itemsSheet() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ITEMS_SHEET);
  if (!sh) throw new Error('Sheet "Items" not found. Run setup() first.');
  return sh;
}

/**
 * Reads the header row and returns { cols: {field: columnNumber}, width }.
 * Headers are matched case-insensitively; missing app columns are appended.
 */
function columns(sh) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0]
    .map(h => String(h).trim().toLowerCase());
  const cols = {};
  headers.forEach((h, i) => { if (h && !cols[h]) cols[h] = i + 1; });

  let next = headers.reduce((last, h, i) => (h ? i + 1 : last), 0) + 1;
  FIELDS.forEach(f => {
    if (!cols[f]) {
      sh.getRange(1, next).setValue(f).setFontWeight('bold');
      cols[f] = next++;
    }
  });
  return { cols, width: Math.max(lastCol, next - 1) };
}

function rowToItem(row, cols, tz) {
  tz = tz || Session.getScriptTimeZone();
  const get = f => row[cols[f] - 1];
  const updated = get('updated_at');
  const minQty = get('min_qty');
  return {
    id: String(get('id')),
    name: String(get('name')).trim(),
    category: String(get('category')).trim(),
    quantity: Number(get('quantity')) || 0,
    unit: String(get('unit')).trim(),
    min_qty: minQty === '' || isNaN(Number(minQty)) ? '' : Number(minQty),
    notes: String(get('notes')),
    to_buy: isTrue(get('to_buy')),
    hidden: isTrue(get('hidden')),
    sort_order: get('sort_order') === '' || isNaN(Number(get('sort_order'))) ? '' : Number(get('sort_order')),
    updated_at: updated instanceof Date ? Utilities.formatDate(updated, tz, 'yyyy-MM-dd HH:mm') : String(updated),
    updated_by: String(get('updated_by')),
  };
}

function readItems() {
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const tz = Session.getScriptTimeZone();
  const rows = sh.getRange(2, 1, last - 1, width).getValues();
  const idIdx = cols.id - 1;
  const nameIdx = cols.name - 1;

  // Rows typed directly into the sheet have no id yet: give them one.
  const missing = [];
  rows.forEach((r, i) => { if (r[idIdx] === '' && String(r[nameIdx]).trim() !== '') missing.push(i); });
  if (missing.length) {
    withLock(() => missing.forEach(i => {
      rows[i][idIdx] = Utilities.getUuid();
      sh.getRange(i + 2, cols.id).setValue(rows[i][idIdx]);
    }));
  }

  return rows
    .filter(r => r[idIdx] !== '' && String(r[nameIdx]).trim() !== '' && !isTrue(r[cols.is_deleted - 1]))
    .map(r => rowToItem(r, cols, tz));
}

/** Row number of a live (not deleted) item, or -1. */
function findRow(sh, cols, id) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const ids = sh.getRange(2, cols.id, last - 1, 1).getValues();
  const deleted = sh.getRange(2, cols.is_deleted, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id && !isTrue(deleted[i][0])) return i + 2;
  }
  return -1;
}

function isTrue(v) {
  return v === true || /^(true|yes|y|1)$/i.test(String(v).trim());
}

function num(v, fallback) {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return isNaN(n) ? fallback : n;
}

/* ---------- actions ---------- */

function saveItem(item, who) {
  const name = String(item.name || '').trim();
  if (!name) throw new Error('Name is required');
  if (!String(item.category || '').trim()) throw new Error('Category is required');

  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const isNew = !item.id;
  const id = isNew ? Utilities.getUuid() : String(item.id);

  const values = {
    id: id,
    name: name,
    category: String(item.category || '').trim(),
    quantity: Math.max(0, num(item.quantity, 0)),
    unit: String(item.unit || '').trim(),
    min_qty: num(item.min_qty, ''),
    notes: String(item.notes || '').trim(),
    updated_at: new Date(),
    updated_by: who,
  };
  if ('to_buy' in item) values.to_buy = item.to_buy ? true : '';

  let r = -1;
  let row;
  if (isNew) {
    row = new Array(width).fill('');
    values.sort_order = nextSortOrder(sh, cols);
  } else {
    r = findRow(sh, cols, id);
    if (r < 0) throw new Error('Item not found — it may have been deleted. Refresh and try again.');
    row = sh.getRange(r, 1, 1, width).getValues()[0]; // keeps columns the app doesn't use
  }
  Object.keys(values).forEach(f => { row[cols[f] - 1] = values[f]; });

  if (isNew) sh.appendRow(row);
  else sh.getRange(r, 1, 1, width).setValues([row]);

  logHistory(who, isNew ? 'add' : 'edit', name, 'qty ' + values.quantity + (values.unit ? ' ' + values.unit : ''));
  return rowToItem(row, cols);
}

function adjustItem(id, delta, who) {
  if (!isFinite(delta) || delta === 0) throw new Error('Invalid change amount');
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const r = findRow(sh, cols, id);
  if (r < 0) throw new Error('Item not found — it may have been deleted. Refresh and try again.');

  const row = sh.getRange(r, 1, 1, width).getValues()[0];
  const before = Number(row[cols.quantity - 1]) || 0;
  const after = Math.max(0, Math.round((before + delta) * 1000) / 1000);
  const now = new Date();
  sh.getRange(r, cols.quantity).setValue(after);
  if (delta > 0 && isTrue(row[cols.to_buy - 1])) {   // bought it: off the shopping list
    sh.getRange(r, cols.to_buy).setValue('');
    row[cols.to_buy - 1] = '';
  }
  sh.getRange(r, cols.updated_at).setValue(now);
  sh.getRange(r, cols.updated_by).setValue(who);
  row[cols.quantity - 1] = after;
  row[cols.updated_at - 1] = now;
  row[cols.updated_by - 1] = who;

  const item = rowToItem(row, cols);
  logHistory(who, delta > 0 ? 'increase' : 'decrease', item.name, before + ' → ' + after);
  return item;
}

/**
 * Soft delete: the row stays in the sheet with is_deleted = TRUE (and who/when in
 * updated_by / updated_at), so history is kept. The app ignores deleted rows.
 * To restore an item, clear its is_deleted cell in the sheet.
 */
function deleteItem(id, who) {
  const sh = itemsSheet();
  const { cols } = columns(sh);
  const r = findRow(sh, cols, id);
  if (r < 0) return; // already deleted
  const name = sh.getRange(r, cols.name).getValue();
  sh.getRange(r, cols.is_deleted).setValue(true);
  sh.getRange(r, cols.updated_at).setValue(new Date());
  sh.getRange(r, cols.updated_by).setValue(who);
  logHistory(who, 'delete', name, '');
}

/** Brings back a deleted item (used by "Undo" in the app). */
function undeleteItem(id, who) {
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const live = findRow(sh, cols, id);
  if (live > 0) return rowToItem(sh.getRange(live, 1, 1, width).getValues()[0], cols); // already back
  const last = sh.getLastRow();
  if (last < 2) throw new Error('Item not found');
  const ids = sh.getRange(2, cols.id, last - 1, 1).getValues();
  let r = -1;
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === id) { r = i + 2; break; }
  }
  if (r < 0) throw new Error('Item not found');
  const now = new Date();
  sh.getRange(r, cols.is_deleted).setValue('');
  sh.getRange(r, cols.updated_at).setValue(now);
  sh.getRange(r, cols.updated_by).setValue(who);
  const row = sh.getRange(r, 1, 1, width).getValues()[0];
  const item = rowToItem(row, cols);
  logHistory(who, 'restore', item.name, '');
  return item;
}

/**
 * Applies a list of changes from the app, in order, and returns one result per change.
 * The app keeps changes on the phone until it gets this answer, so it can work with a
 * weak signal. If the answer is lost and the app sends the same batch again, the saved
 * answer is returned instead of applying the changes twice.
 * New items arrive with a temporary id (tempId); later changes in the batch may use it.
 */
function runBatch(ops, batchId, who) {
  const cache = CacheService.getScriptCache();
  const key = batchId ? 'batch:' + String(batchId).slice(0, 200) : '';
  if (key) {
    const seen = cache.get(key);
    if (seen) return JSON.parse(seen);
  }
  const ids = {};   // temporary id from the app -> id in the sheet
  const real = id => ids[String(id)] || String(id);
  const results = ops.slice(0, 100).map(op => {
    try {
      switch (op.type) {
        case 'save': {
          const item = Object.assign({}, op.item, { id: op.item && op.item.id ? real(op.item.id) : '' });
          const saved = saveItem(item, who);
          if (op.tempId) ids[String(op.tempId)] = saved.id;
          return { ok: true, item: saved };
        }
        case 'adjust':
          return { ok: true, item: adjustItem(real(op.id), Number(op.delta), who) };
        case 'delete':
          deleteItem(real(op.id), who);
          return { ok: true };
        case 'undelete':
          return { ok: true, item: undeleteItem(real(op.id), who) };
        case 'hide':
          return { ok: true, items: setHiddenMany((op.ids || []).map(real), !!op.hidden, who) };
        case 'tobuy':
          return { ok: true, items: setFlagMany((op.ids || []).map(real), 'to_buy', !!op.value, who) };
        case 'reorder':
          reorder((op.ids || []).map(real), op.categoryOrder);
          return { ok: true };
        default:
          return { ok: false, error: 'Unknown change' };
      }
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
  const out = { ok: true, results: results, ids: ids };
  if (key) {
    try { cache.put(key, JSON.stringify(out), 21600); } catch (err) { /* too big to keep: fine */ }
  }
  return out;
}

function setHidden(id, hidden, who) {
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const r = findRow(sh, cols, id);
  if (r < 0) throw new Error('Item not found — it may have been deleted. Refresh and try again.');
  sh.getRange(r, cols.hidden).setValue(hidden ? true : '');
  const row = sh.getRange(r, 1, 1, width).getValues()[0];
  const item = rowToItem(row, cols);
  logHistory(who, hidden ? 'hide' : 'unhide', item.name, '');
  return item;
}

/** Hides or unhides several items in one go. */
function setHiddenMany(ids, hidden, who) {
  return setFlagMany(ids, 'hidden', hidden, who);
}

/** Sets a TRUE/blank column (hidden, to_buy) on several items in one go. */
function setFlagMany(ids, field, value, who) {
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const last = sh.getLastRow();
  if (last < 2 || !ids.length) return [];
  const want = new Set(ids.map(String));
  const rows = sh.getRange(2, 1, last - 1, width).getValues();
  const range = sh.getRange(2, cols[field], last - 1, 1);
  const vals = range.getValues();
  const changed = [];
  rows.forEach((r, i) => {
    if (!want.has(String(r[cols.id - 1])) || isTrue(r[cols.is_deleted - 1])) return;
    vals[i][0] = value ? true : '';
    r[cols[field] - 1] = vals[i][0];
    changed.push(rowToItem(r, cols));
  });
  range.setValues(vals);
  if (changed.length) {
    const action = field === 'hidden' ? (value ? 'hide' : 'unhide')
      : (value ? 'add to shopping list' : 'remove from shopping list');
    logHistory(who, action,
      changed.length === 1 ? changed[0].name : changed.length + ' items',
      changed.map(i => i.name).join(', ').slice(0, 500));
  }
  return changed;
}

/** Saves a custom order: ids in display order, plus (optionally) the order of categories. */
function reorder(ids, categoryOrder) {
  const sh = itemsSheet();
  const { cols } = columns(sh);
  const last = sh.getLastRow();
  if (last >= 2 && ids.length) {
    const pos = {};
    ids.forEach((id, i) => { pos[String(id)] = i + 1; });
    const idVals = sh.getRange(2, cols.id, last - 1, 1).getValues();
    const orderRange = sh.getRange(2, cols.sort_order, last - 1, 1);
    const orderVals = orderRange.getValues();
    idVals.forEach((r, i) => { if (pos[String(r[0])]) orderVals[i][0] = pos[String(r[0])]; });
    orderRange.setValues(orderVals);
  }
  if (Array.isArray(categoryOrder)) {
    PropertiesService.getScriptProperties()
      .setProperty('CATEGORY_ORDER', JSON.stringify(categoryOrder.map(String).slice(0, 200)));
  }
}

function getCategoryOrder() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty('CATEGORY_ORDER') || '[]');
  } catch (err) {
    return [];
  }
}

function nextSortOrder(sh, cols) {
  const last = sh.getLastRow();
  if (last < 2) return 1;
  const vals = sh.getRange(2, cols.sort_order, last - 1, 1).getValues()
    .map(r => Number(r[0])).filter(n => !isNaN(n));
  return (vals.length ? Math.max.apply(null, vals) : 0) + 1;
}

/** Adds several items at once (e.g. a starter list), skipping names that already exist. */
function addMany(list, who) {
  const sh = itemsSheet();
  const { cols, width } = columns(sh);
  const last = sh.getLastRow();
  const existing = new Set();
  if (last >= 2) {
    const names = sh.getRange(2, cols.name, last - 1, 1).getValues();
    const deleted = sh.getRange(2, cols.is_deleted, last - 1, 1).getValues();
    names.forEach((r, i) => { if (!isTrue(deleted[i][0])) existing.add(String(r[0]).trim().toLowerCase()); });
  }
  let order = nextSortOrder(sh, cols);
  const now = new Date();
  const rows = [];
  list.forEach(item => {
    const name = String(item.name || '').trim();
    const category = String(item.category || '').trim();
    if (!name || !category || existing.has(name.toLowerCase())) return;
    existing.add(name.toLowerCase());
    const values = {
      id: Utilities.getUuid(), name: name, category: category,
      quantity: Math.max(0, num(item.quantity, 0)), unit: String(item.unit || '').trim(),
      min_qty: num(item.min_qty, ''), notes: String(item.notes || '').trim(),
      to_buy: '', hidden: '', sort_order: order++, updated_at: now, updated_by: who,
    };
    const row = new Array(width).fill('');
    Object.keys(values).forEach(f => { row[cols[f] - 1] = values[f]; });
    rows.push(row);
  });
  if (rows.length) {
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, width).setValues(rows);
    logHistory(who, 'add many', rows.length + ' items', '');
  }
  return rows.map(r => rowToItem(r, cols));
}

function logHistory(who, action, itemName, details) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_SHEET);
  if (sh) sh.appendRow([new Date(), who, action, itemName, details]);
}

/* ---------- daily email alert ---------- */

function installDailyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'dailyAlerts')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyAlerts').timeBased().everyDays(1).atHour(8).create();
  Logger.log('Daily alert scheduled for ~8am (' + Session.getScriptTimeZone() + ').');
}

function dailyAlerts() {
  const low = readItems().filter(i => !i.hidden && i.min_qty !== '' && i.quantity < i.min_qty);
  if (!low.length) return;

  const lines = low.map(i =>
    '• ' + i.name + ': ' + i.quantity + (i.unit ? ' ' + i.unit : '') +
    ' (alert below ' + i.min_qty + ')' + (i.category ? ' — ' + i.category : ''));

  MailApp.sendEmail(
    Session.getEffectiveUser().getEmail(),
    'Home inventory: ' + low.length + ' item' + (low.length === 1 ? '' : 's') + ' running low',
    lines.join('\n')
  );
}
