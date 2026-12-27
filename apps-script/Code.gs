/**
 * Home Inventory — Google Apps Script backend (JSON API over a Google Sheet).
 *
 * Setup (once):
 *   1. Run `setup` from the editor and approve permissions. Copy the API key it logs.
 *   2. (Optional) Run `installDailyTrigger` for daily low-stock / expiry emails.
 *   3. Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone.
 */

const ITEMS_SHEET = 'Items';
const HISTORY_SHEET = 'History';
const HEADERS = [
  'id', 'name', 'category', 'location', 'quantity', 'unit',
  'min_qty', 'expiry_date', 'barcode', 'notes', 'updated_at', 'updated_by',
];
const COL = HEADERS.reduce((m, h, i) => ((m[h] = i + 1), m), {});
const EXPIRY_WARN_DAYS = 7;

/* ---------- one-time setup ---------- */

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const items = ss.getSheetByName(ITEMS_SHEET) || ss.insertSheet(ITEMS_SHEET);
  items.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  items.setFrozenRows(1);
  // Keep ids and barcodes as text (barcodes lose leading zeros otherwise).
  items.getRange(1, COL.id, items.getMaxRows(), 1).setNumberFormat('@');
  items.getRange(1, COL.barcode, items.getMaxRows(), 1).setNumberFormat('@');
  items.getRange(2, COL.expiry_date, items.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
  items.getRange(2, COL.updated_at, items.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd hh:mm');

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
        return json({ ok: true, items: readItems() });
      case 'save':
        return json({ ok: true, item: withLock(() => saveItem(req.item || {}, who)) });
      case 'adjust':
        return json({ ok: true, item: withLock(() => adjustItem(String(req.id), Number(req.delta), who)) });
      case 'delete':
        withLock(() => deleteItem(String(req.id), who));
        return json({ ok: true });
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

/* ---------- data access ---------- */

function itemsSheet() {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ITEMS_SHEET);
  if (!sh) throw new Error('Sheet "Items" not found. Run setup() first.');
  return sh;
}

function readItems() {
  const sh = itemsSheet();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const tz = Session.getScriptTimeZone();
  const rows = sh.getRange(2, 1, last - 1, HEADERS.length).getValues();

  // Rows typed directly into the sheet have no id yet: give them one.
  const missing = rows.map((r, i) => i).filter(i => rows[i][0] === '' && String(rows[i][1]).trim() !== '');
  if (missing.length) {
    withLock(() => missing.forEach(i => {
      rows[i][0] = Utilities.getUuid();
      sh.getRange(i + 2, COL.id).setValue(rows[i][0]);
    }));
  }

  return rows.filter(r => r[0] !== '').map(r => rowToItem(r, tz));
}

function rowToItem(row, tz) {
  tz = tz || Session.getScriptTimeZone();
  const o = {};
  HEADERS.forEach((h, i) => {
    let v = row[i];
    if (v instanceof Date) {
      v = Utilities.formatDate(v, tz, h === 'updated_at' ? 'yyyy-MM-dd HH:mm' : 'yyyy-MM-dd');
    }
    o[h] = v;
  });
  o.id = String(o.id);
  o.barcode = String(o.barcode);
  o.quantity = Number(o.quantity) || 0;
  o.min_qty = o.min_qty === '' ? '' : Number(o.min_qty);
  return o;
}

function findRow(sh, id) {
  const last = sh.getLastRow();
  if (last < 2) return -1;
  const ids = sh.getRange(2, COL.id, last - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === id) return i + 2;
  }
  return -1;
}

function num(v, fallback) {
  if (v === '' || v === null || v === undefined) return fallback;
  const n = Number(v);
  return isNaN(n) ? fallback : n;
}

function saveItem(item, who) {
  const name = String(item.name || '').trim();
  if (!name) throw new Error('Name is required');

  const sh = itemsSheet();
  const isNew = !item.id;
  const id = isNew ? Utilities.getUuid() : String(item.id);
  const expiry = String(item.expiry_date || '').trim();
  if (expiry && !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) throw new Error('Expiry must be YYYY-MM-DD');

  const row = [
    id,
    name,
    String(item.category || '').trim(),
    String(item.location || '').trim(),
    Math.max(0, num(item.quantity, 0)),
    String(item.unit || '').trim(),
    num(item.min_qty, ''),
    expiry,
    String(item.barcode || '').trim(),
    String(item.notes || '').trim(),
    new Date(),
    who,
  ];

  if (isNew) {
    sh.appendRow(row);
  } else {
    const r = findRow(sh, id);
    if (r < 0) throw new Error('Item not found — it may have been deleted. Refresh and try again.');
    sh.getRange(r, 1, 1, HEADERS.length).setValues([row]);
  }
  logHistory(who, isNew ? 'add' : 'edit', name, 'qty ' + row[COL.quantity - 1] + (row[COL.unit - 1] ? ' ' + row[COL.unit - 1] : ''));
  return rowToItem(row);
}

function adjustItem(id, delta, who) {
  if (!isFinite(delta) || delta === 0) throw new Error('Invalid change amount');
  const sh = itemsSheet();
  const r = findRow(sh, id);
  if (r < 0) throw new Error('Item not found — it may have been deleted. Refresh and try again.');

  const qtyCell = sh.getRange(r, COL.quantity);
  const before = Number(qtyCell.getValue()) || 0;
  const after = Math.max(0, Math.round((before + delta) * 1000) / 1000);
  qtyCell.setValue(after);
  sh.getRange(r, COL.updated_at, 1, 2).setValues([[new Date(), who]]);

  const item = rowToItem(sh.getRange(r, 1, 1, HEADERS.length).getValues()[0]);
  logHistory(who, delta > 0 ? 'increase' : 'decrease', item.name, before + ' → ' + after);
  return item;
}

function deleteItem(id, who) {
  const sh = itemsSheet();
  const r = findRow(sh, id);
  if (r < 0) return; // already gone
  const name = sh.getRange(r, COL.name).getValue();
  sh.deleteRow(r);
  logHistory(who, 'delete', name, '');
}

function logHistory(who, action, itemName, details) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(HISTORY_SHEET);
  if (sh) sh.appendRow([new Date(), who, action, itemName, details]);
}

/* ---------- daily email alerts ---------- */

function installDailyTrigger() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'dailyAlerts')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('dailyAlerts').timeBased().everyDays(1).atHour(8).create();
  Logger.log('Daily alert scheduled for ~8am (' + Session.getScriptTimeZone() + ').');
}

function dailyAlerts() {
  const items = readItems();
  const tz = Session.getScriptTimeZone();
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const dayMs = 86400000;
  const daysUntil = s => Math.round((new Date(s + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / dayMs);

  const low = items.filter(i => i.min_qty !== '' && i.quantity < i.min_qty);
  const expiring = items
    .filter(i => /^\d{4}-\d{2}-\d{2}$/.test(i.expiry_date) && daysUntil(i.expiry_date) <= EXPIRY_WARN_DAYS)
    .sort((a, b) => a.expiry_date.localeCompare(b.expiry_date));
  if (!low.length && !expiring.length) return;

  const lines = [];
  if (low.length) {
    lines.push('LOW STOCK');
    low.forEach(i => lines.push('• ' + i.name + ': ' + i.quantity + ' ' + i.unit + ' (alert below ' + i.min_qty + ')' + (i.location ? ' — ' + i.location : '')));
    lines.push('');
  }
  if (expiring.length) {
    lines.push('EXPIRING / EXPIRED');
    expiring.forEach(i => {
      const d = daysUntil(i.expiry_date);
      const when = d < 0 ? 'expired ' + -d + 'd ago' : d === 0 ? 'expires today' : 'expires in ' + d + 'd';
      lines.push('• ' + i.name + ': ' + when + ' (' + i.expiry_date + ')' + (i.location ? ' — ' + i.location : ''));
    });
  }

  MailApp.sendEmail(
    Session.getEffectiveUser().getEmail(),
    'Home inventory: ' + low.length + ' low, ' + expiring.length + ' expiring',
    lines.join('\n')
  );
}
