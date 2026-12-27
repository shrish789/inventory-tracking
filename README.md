# Home Inventory

A phone-friendly inventory app for the two of us. Data lives in a Google Sheet; the app is a
PWA (installable website) that works on iPhone and Android.

```
apps-script/Code.gs   → paste into the Sheet's Apps Script (the API)
web/                  → the website; host it anywhere static (GitHub Pages etc.)
```

## 1. Create the Sheet and API (≈5 min, once)

Do this while signed in to the **shared Google account**.

1. Create a new Google Sheet, e.g. "Home Inventory".
2. **Extensions → Apps Script**. Delete the sample code, paste all of `apps-script/Code.gs`, save.
3. Select `setup` in the function dropdown → **Run** → approve permissions
   ("Google hasn't verified this app" → Advanced → Go to … — it's your own script).
   Open the **Execution log** and copy the **API key**.
   `setup` creates only the columns the app uses. On a sheet from an older version it also removes
   the unused `location`, `expiry_date` and `barcode` columns — but only if they are empty.
4. (Optional, recommended) Run `installDailyTrigger` → a daily 8am email to the shared account
   when anything is low on stock.
5. **Deploy → New deployment** → type **Web app**
   - Execute as: **Me**
   - Who has access: **Anyone** (the API key is what protects it)
   - Deploy, then copy the **Web app URL** (ends with `/exec`).

> Changed `Code.gs` later? Use **Deploy → Manage deployments → ✏️ → Version: New version**.
> That keeps the same URL. ("New deployment" would create a new URL.)

## 2. Host the website (free)

Easiest: **GitHub Pages**
1. Create a GitHub repo and push this folder.
2. Repo **Settings → Pages** → Source: *Deploy from a branch* → branch `master`, folder `/ (root)`.
3. Your app is at `https://<user>.github.io/<repo>/` (redirects to `/web/`).

The code contains no secrets (the URL and key are typed in on each phone), so a public repo is fine.
Alternatives: Netlify Drop / Cloudflare Pages — drag the `web` folder in.

## 3. Install on each phone

1. Open the site: **Safari** on iPhone, **Chrome** on Android.
2. Settings opens automatically → paste the API URL, API key, and your own first name
   (different on each phone — this is what shows in the **History** tab of the Sheet).
3. Add to home screen:
   - iPhone: Share button → **Add to Home Screen**
   - Android: ⋮ menu → **Add to Home screen / Install app**

## Using it

- **+ / −** on an item changes quantity instantly; quick taps are batched and synced.
  Both phones see changes when the app is reopened or ↻ is tapped.
- **Works with a weak signal.** Every change shows at once and waits on the phone until Google has
  it (the top line says e.g. "Offline · 3 changes waiting to sync"). Waiting changes are kept even
  if you close the app, and are sent in order when the connection is back. A change is never
  applied twice, even if the reply from Google got lost.
- **Shopping list** tab: items marked **Need to buy** plus anything running low, always grouped
  by category (your order) and A–Z. Add items with the **+** button on this tab (search and tick
  existing items, or **+ New item**), by pressing and holding items → **Add to list**, or with the
  **Need to buy** switch when editing.
  Tapping **+** on an item takes it off the list (you bought it). **Share shopping list** sends the
  list (grouped by category, respecting the category filter) to WhatsApp, Notes, etc.; where sharing
  isn't available, it copies it. Stored in the `to_buy` column.
- Tap an item to edit its name, quantity, unit, **category (required)** and notes. Turn on
  **Low-stock alert** to choose a **Minimum quantity** — the item is flagged (and emailed, if the
  daily trigger is on) when the quantity goes below it.
- Tabs: **All**, **Shopping list**, **Hidden**. The **Categories** dropdown filters the list — tick several to
  combine them, **Show all** to clear.
- **Delete** and **Hide** have no "Are you sure?" step: tap **Undo** in the message that appears.
- **Delete** keeps the row in the Sheet with `is_deleted` = TRUE (who/when in `updated_by` /
  `updated_at`), so history is preserved; the app ignores those rows. To restore an item, clear its
  `is_deleted` cell. **Hide** is for items you may need again — they stay visible in the Hidden tab.
- **Press and hold** an item to select it, then tap (or hold) more items; the bar at the bottom
  hides them all at once (**Unhide** in the Hidden tab). **Select all** picks everything listed.
- **Sort**: inside each category, items are sorted by **quantity (low to high)** by default.
  Also: Quantity high to low, My order, A–Z, Low stock first, Recently updated. While you tap +/−,
  rows stay put and re-sort about 3 seconds after you stop.
- **Arrange & hide**: drag ≡ to reorder items within a category, or whole categories; tap **Hide**
  to take an item off the home screen. Hidden items stay in the Sheet (`hidden` = TRUE) and can be
  brought back from the **Hidden** tab. Your order is shared by both phones.
- **Settings → Add starter items** adds a ready-made vegetarian household list (quantity 0, alerts
  off), skipping names you already have. Edit `STARTER_ITEMS` in `web/app.js` to change it.
- Unit is optional ("No unit").
- Choices for Category, Unit and Minimum quantity are the `CATEGORIES`, `UNITS` and `MIN_LEVELS`
  lists at the top of `web/app.js`. Spellings are matched ignoring case ("Pcs" = "pcs").
- You can edit the **Items** sheet directly too (e.g. bulk-add rows from a laptop). Keep the header
  row; leave `id` blank for new rows — the backend fills it in on the next refresh.
- The backend finds columns by their **header name** (row 1), not position. You can reorder columns,
  delete ones the app doesn't use and add your own — the app leaves unknown columns alone. Don't
  rename these headers: `id`, `name`, `category`, `quantity`, `unit`, `min_qty`, `notes`, `to_buy`, `hidden`,
  `sort_order`, `is_deleted`, `updated_at`, `updated_by` (missing ones are re-added automatically).

## Notes

- Changes made at the same moment on both phones are safe for +/− (the server adds the change to
  the current value). For full edits, the last save wins.
- Lost the key? Run `showApiKey`. Want a new key? Run `rotateApiKey` and re-enter it on both phones.
- Local test: `cd web && python3 -m http.server 8000` → http://localhost:8000
