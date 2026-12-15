'use strict';
/* Shop Invoice Manager — front end (no build step). Same page serves the desktop window and phones. */

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const view = $('#view');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => (Number(n) || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
const todayStr = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const STATUS_LABEL = { estimate: 'Estimate', approved: 'Approved', in_progress: 'In progress', completed: 'Invoiced' };
const PAY_LABEL = { paid: 'Paid', partial: 'Partial', unpaid: 'Unpaid' };
const photoSrc = file => (window.SIM_LOCAL ? window.SIM_LOCAL.photoURL(file) : '/api/photos/' + encodeURIComponent(file));
const DU = () => (SETTINGS.distance_unit === 'km' ? 'km' : 'mi');
const ODO = () => (SETTINGS.distance_unit === 'km' ? 'Odometer' : 'Mileage');
const LAB = () => (SETTINGS.country === 'CA' ? 'Labour' : 'Labor');
const vehLabel = v => v ? [v.year, v.make, v.model, v.trim].filter(Boolean).join(' ') : '';

let ME = { local: true, canEdit: true, authed: true };
let SETTINGS = {};
let dirty = false;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2400);
}

// On the phone the app core runs inside the page (window.SIM_LOCAL); on Windows it's a local web server.
// In the phone builds the page is a single file, so the icon comes from the page's own <link rel=icon>.
const APP_ICON = (document.querySelector('link[rel~="icon"]') || {}).href || 'icon.png';
const PHONE = () => !!window.SIM_LOCAL || ME.platform === 'phone';
// The Android app: everything stays on the phone (no syncing, no test mode).
const STANDALONE = () => window.APP_EDITION === 'android' || !!ME.standalone;
// On a phone the only safe copy is the one you send somewhere: nudge after 14 days (once there's something to lose).
function backupDue() { try { const l = localStorage.getItem('sim_last_backup'); return !l || (Date.now() - new Date(l + 'T12:00:00')) / 864e5 > 14; } catch { return false; } }
async function api(path, opts = {}) {
  if (window.SIM_READY) {
    await window.SIM_READY;
    const r = await window.SIM_LOCAL.handle(opts.method || 'GET', '/api' + path, opts.body);
    const data = r.json !== undefined ? r.json : r.body;
    if (r.status >= 400) throw new Error((data && data.error) || 'Request failed');
    return data;
  }
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin'
  });
  if (res.status === 401 && path !== '/login') { location.hash = '#/login'; throw new Error('Sign in required'); }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function payPill(i) { return i.status === 'completed' ? `<span class="pill ${i.pay_status}">${PAY_LABEL[i.pay_status]}</span>` : `<span class="pill ${i.status}">${STATUS_LABEL[i.status]}</span>`; }

function modal(html, onMount) {
  const bg = document.createElement('div');
  bg.className = 'modal-bg';
  bg.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener('mousedown', e => { if (e.target === bg) close(); });
  bg._close = close;
  onMount?.(bg.firstElementChild, close);
  setTimeout(() => ($('input:not([type=hidden]):not(.sr),select,textarea,button,a[href]', bg))?.focus(), 30);
  return close;
}

/* ---------------- theme (per device) ---------------- */
const THEME_KEY = 'sim_theme';
const darkMQ = window.matchMedia('(prefers-color-scheme: dark)');
function getThemePref() { try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; } }
function applyTheme() {
  const pref = getThemePref();
  const dark = pref === 'dark' || (pref === 'system' && darkMQ.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#0A0B0E' : '#16181D');
  if (window.AndroidApp) { try { const c = getComputedStyle(document.body || document.documentElement).backgroundColor.match(/\d+/g) || []; window.AndroidApp.setBars(dark, c.length >= 3 ? '#' + c.slice(0, 3).map(n => (+n).toString(16).padStart(2, '0')).join('') : (dark ? '#0A0B0E' : '#F4F5F7')); } catch {} }
  $$('[data-theme-pick]').forEach(b => b.classList.toggle('on', b.dataset.themePick === pref));
}
function setTheme(pref) { try { localStorage.setItem(THEME_KEY, pref); } catch {} applyTheme(); }
function themePicker(cls) {
  return `<div class="${cls}" role="group" aria-label="Theme">${[['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]
    .map(([v, l]) => `<button type="button" data-theme-pick="${v}">${l}</button>`).join('')}</div>`;
}
document.addEventListener('click', e => { const b = e.target.closest('[data-theme-pick]'); if (b) setTheme(b.dataset.themePick); });
darkMQ.addEventListener?.('change', applyTheme);
applyTheme();

// Escape closes the top pop-up wherever the keyboard focus is.
// Android back button: close the top pop-up first.
window.__androidBack = () => { const all = $$('.modal-bg'); if (all.length) { all[all.length - 1]?._close?.(); return true; } return false; };
document.addEventListener('keydown', e => { if (e.key === 'Escape') { const all = $$('.modal-bg'); all[all.length - 1]?._close?.(); } });

// On the phone, links to /api/… (like the CSV export) are produced in the page and saved as a download.
document.addEventListener('click', async e => {
  const a = e.target.closest('a[href^="/api/"]');
  if (!a || !window.SIM_LOCAL) return;
  e.preventDefault();
  const r = await window.SIM_LOCAL.handle('GET', a.getAttribute('href'));
  if (r.status >= 400) return toast((r.json && r.json.error) || 'Not available on the phone');
  const name = /filename="([^"]+)"/.exec(r.headers?.['content-disposition'] || '')?.[1] || 'export.csv';
  downloadBlob(new Blob([r.body], { type: r.headers?.['content-type'] || 'text/plain' }), name);
});
const ANDROID = () => !!window.AndroidApp;
function blobToBase64(blob) {
  return new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = bad; r.readAsDataURL(blob); });
}
// Hands a file to the Android app in 1.5 MB pieces. action: 'save' (Downloads) or 'share' (share sheet).
async function androidSendBlob(blob, name, action, subject = '', text = '') {
  const A = window.AndroidApp, id = A.fileBegin(name);
  if (!id) return 'error:Couldn’t start the file';
  const step = 1536 * 1024; // multiple of 3, so each piece is whole base64
  for (let i = 0; i < blob.size; i += step) {
    if (!A.fileAppend(id, await blobToBase64(blob.slice(i, i + step)))) return 'error:Ran out of space';
  }
  return String(A.fileFinish(id, action, blob.type || 'application/octet-stream', subject, text) || '');
}
function downloadBlob(blob, name) {
  if (ANDROID()) {
    androidSendBlob(blob, name, 'save').then(r => toast(r.startsWith('ok:') ? `Saved to ${r.slice(3)}` : 'Couldn’t save the file' + (r.startsWith('error:') ? ` (${r.slice(6)})` : '')))
      .catch(() => toast('Couldn’t save the file'));
    return;
  }
  const u = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 5000);
}
function fillTpl(tpl, vars) { return String(tpl || '').replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)); }
// Opens the phone's own Messages or Mail app with the text filled in.
function openComposer(channel, to, text, subject) {
  const url = channel === 'sms'
    ? `sms:${encodeURIComponent(String(to || '').replace(/[^\d+]/g, ''))}?body=${encodeURIComponent(text)}`
    : `mailto:${encodeURIComponent(to || '')}?subject=${encodeURIComponent(subject || '')}&body=${encodeURIComponent(text)}`;
  location.href = url;
}

/* ---------------- router ---------------- */
const routes = [
  [/^#?\/?$/, renderDashboard, 'dash'],
  [/^#\/orders$/, () => renderInvoiceList('orders'), 'orders'],
  [/^#\/invoices(?:\?.*)?$/, () => renderInvoiceList('invoices'), 'invoices'],
  [/^#\/invoice\/(\d+)$/, id => renderInvoice(id), 'orders'],
  [/^#\/invoice\/(\d+)\/print(?:\?.*)?$/, id => renderPrint(id), 'invoices'],
  [/^#\/customers$/, renderCustomers, 'customers'],
  [/^#\/customer\/(\d+)$/, id => renderCustomer(id), 'customers'],
  [/^#\/vehicle\/(\d+)$/, id => renderVehicle(id), 'customers'],
  [/^#\/settings$/, () => renderSettings(), 'settings'],
  [/^#\/settings\/(\w+)$/, p => renderSettings(p), 'settings'],
  [/^#\/reminders$/, renderReminders, 'reminders'],
  [/^#\/login$/, renderLogin, ''],
  [/^#\/welcome$/, renderWelcome, '']
];
let lastHash = location.hash;
// Pages load one at a time, and only the newest request is drawn: a slow page can't cover a newer one.
let routeBusy = Promise.resolve(), routeGen = 0;
async function router() {
  const gen = ++routeGen, prev = routeBusy;
  let done; routeBusy = new Promise(r => { done = r; });
  try { await prev; if (gen === routeGen) await routeOnce(); } finally { done(); }
}
async function routeOnce() {
  if (dirty && !confirm('You have unsaved changes on this repair order. Leave without saving?')) {
    history.replaceState(null, '', lastHash); return;
  }
  dirty = false; lastHash = location.hash;
  $$('.modal-bg').forEach(m => m.remove()); // leaving a page closes its pop-ups
  const h = location.hash || '#/';
  for (const [re, fn, nav] of routes) {
    const m = h.match(re);
    if (m) {
      $$('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
      view.innerHTML = '<div class="empty">Loading…</div>';
      try { await fn(...m.slice(1)); applyTheme(); } catch (e) { if (e.message !== 'Sign in required') view.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
      view.focus({ preventScroll: true }); window.scrollTo(0, 0);
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', router);
// When the phone app goes to the background: save an open order's edits, then write everything to storage.
let openOrderSave = null;
// When the phone app comes back to the screen: catch up with the online account straight away.
window.__appResume = async () => {
  try {
    if (!ME.cloud?.signedIn) return;
    const r = await api('/cloud/sync', { method: 'POST' });
    if (r && (r.applied || r.deleted || r.renumbered || r.shop) && !dirty && !/\/invoice\/\d+$/.test(location.hash)) { await loadSettings(); router(); }
  } catch {}
};
window.__appPause = async () => { try { if (dirty && openOrderSave) await openOrderSave(); } catch {} try { window.__flushNow?.(); } catch {} };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && window.SIM_LOCAL) window.__appPause(); });
window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

/* ---------------- dashboard ---------------- */
async function renderDashboard() {
  const s = await api('/stats');
  view.innerHTML = `
  <div class="page-head">
    <h1>${greeting()}</h1>
    <form class="search" id="gsearch" role="search"><span class="sr">Search</span>
      <input type="search" name="q" placeholder="Search name, phone, VIN, plate or invoice #" aria-label="Search" autocomplete="off"></form>
    ${ME.canEdit ? '<button class="btn primary" id="newRO">+ New Repair Order</button>' : ''}
  </div>
  <div id="searchResults"></div>
  ${gettingStarted(s)}
  ${STANDALONE() && s.counts.invoices >= 5 && backupDue() && !ME.cloud?.signedIn ? `<a class="card pad backup-nudge" href="#/settings/backups"><strong>Time for a backup</strong><span>Your records are only on this phone. Send a copy to your email or Google Drive, or turn on online sync so your shop account keeps a copy.</span><b aria-hidden="true">›</b></a>` : ''}
  <div class="grid" style="margin-bottom:20px">
    <a class="card pad stat list-item" href="#/orders"><div class="small muted">Open repair orders</div><div class="n">${s.open}</div><div class="s">${s.awaiting_approval} estimates · ${s.in_progress} in progress</div></a>
    <a class="card pad stat list-item" href="#/invoices?pay=unpaid"><div class="small muted">Unpaid balances</div><div class="n" style="color:${s.unpaid_total > 0 ? 'var(--bad)' : 'inherit'}">${money(s.unpaid_total)}</div><div class="s">${s.unpaid_count} invoice${s.unpaid_count === 1 ? '' : 's'}</div></a>
    <div class="card pad stat"><div class="small muted">Collected today</div><div class="n">${money(s.collected_today)}</div><div class="s">Payments recorded today</div></div>
    <div class="card pad stat"><div class="small muted">Invoiced this month</div><div class="n">${money(s.month_revenue)}</div><div class="s">${LAB()} ${money(s.month_labor)} · Parts ${money(s.month_parts)}${s.month_services ? ` · Services ${money(s.month_services)}` : ''}</div></div>
    ${ME.canEdit ? `<div class="card pad stat"><div class="small muted">Profit this month</div><div class="n" style="color:var(--ok)">${money(s.month_profit)}</div><div class="s">${s.month_margin}% of sales · more accurate when you enter part costs</div></div>` : ''}
    <a class="card pad stat list-item" href="#/reminders"><div class="small muted">Service reminders due</div><div class="n">${s.reminders_due}</div><div class="s">Customers to contact</div></a>
  </div>
  <div class="row">
    <section class="card" style="flex:999 1 520px;min-width:0">
      <div class="card-head"><h2>Recent invoices</h2><a href="#/invoices" class="small" style="font-weight:600">View all</a></div>
      ${invoiceTable(s.recent, 'No invoices yet. Finished repair orders show up here.')}
    </section>
    <section class="card" style="flex:1 1 300px">
      <div class="card-head"><h2>Open repair orders</h2><a href="#/orders" class="small" style="font-weight:600">View all</a></div>
      <div style="padding:12px 16px;display:flex;flex-direction:column;gap:10px">
      ${s.open_orders.length ? s.open_orders.map(o => `
        <a class="list-item" href="#/invoice/${o.id}">
          <div class="li-top small"><strong>#${o.number} · ${esc(o.customer_name)}</strong><span class="pill ${o.status}">${STATUS_LABEL[o.status]}</span></div>
          <div class="small muted" style="margin-top:4px">${esc(o.vehicle_label || 'No vehicle')} · ${money(o.total)}</div>
        </a>`).join('') : '<div class="empty">Nothing in the shop right now.</div>'}
      </div>
    </section>
  </div>`;
  $('#newRO')?.addEventListener('click', newRepairOrder);
  wireGlobalSearch();
}
function greeting() { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

function wireGlobalSearch() {
  const form = $('#gsearch'); const out = $('#searchResults'); let t;
  const run = async () => {
    const q = form.q.value.trim();
    if (!q) { out.innerHTML = ''; return; }
    const r = await api('/search?q=' + encodeURIComponent(q));
    const parts = [];
    r.invoices.forEach(i => parts.push(`<a class="list-item" href="#/invoice/${i.id}"><div class="li-top"><strong>Invoice #${i.number}</strong>${payPill(i)}</div><div class="small muted">${esc(i.customer_name)} · ${esc(i.vehicle_label)} · ${money(i.total)}</div></a>`));
    r.customers.forEach(c => parts.push(`<a class="list-item" href="#/customer/${c.id}"><strong>${esc(c.name)}</strong><div class="small muted">Customer · ${esc(c.phone || c.email || '')}</div></a>`));
    r.vehicles.forEach(v => parts.push(`<a class="list-item" href="#/vehicle/${v.id}"><strong>${esc(vehLabel(v) || 'Vehicle')}</strong><div class="small muted">${esc([v.customer_name, v.customer_phone, v.plate, v.vin && 'VIN ' + v.vin].filter(Boolean).join(' · '))}</div></a>`));
    out.innerHTML = `<div class="card pad" style="margin-bottom:20px"><div class="label" style="margin-bottom:10px">Results</div><div class="stack" style="gap:8px">${parts.join('') || '<div class="muted">No customers or vehicles match.</div>'}</div>
      <div class="small" style="margin-top:10px"><a href="#/invoices?q=${encodeURIComponent(q)}" style="font-weight:600">Search all invoices for “${esc(q)}” →</a></div></div>`;
  };
  form.addEventListener('input', () => { clearTimeout(t); t = setTimeout(run, 200); });
  form.addEventListener('submit', e => { e.preventDefault(); run(); });
}

function invoiceTable(rows, emptyMsg) {
  if (!rows.length) return `<div class="empty">${esc(emptyMsg)}</div>`;
  return `<div class="table-wrap"><table>
    <thead><tr><th>No.</th><th class="hide-sm">Date</th><th>Customer</th><th class="hide-sm">Vehicle</th><th class="r">Total</th><th>Status</th></tr></thead>
    <tbody>${rows.map(i => `<tr class="click" data-href="#/invoice/${i.id}">
      <td><a href="#/invoice/${i.id}" style="font-weight:600;color:inherit;text-decoration:none">#${i.number}</a></td>
      <td class="muted hide-sm">${fmtDate(i.date)}</td><td>${esc(i.customer_name)}<div class="small muted show-sm">${fmtDate(i.date)}${i.vehicle_label ? ' · ' + esc(i.vehicle_label) : ''}</div></td>
      <td class="muted hide-sm">${esc(i.vehicle_label)}</td><td class="r">${money(i.total)}</td><td>${payPill(i)}</td></tr>`).join('')}
    </tbody></table></div>`;
}
view.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-href]');
  if (tr && !e.target.closest('a,button,input,select')) location.hash = tr.dataset.href;
});

/* ---------------- invoice & repair order lists ---------------- */
async function renderInvoiceList(kind) {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const isOrders = kind === 'orders';
  const state = { q: params.get('q') || '', status: isOrders ? 'open' : 'completed', pay: params.get('pay') || '', from: '', to: '', offset: 0 };
  view.innerHTML = `
  <div class="page-head">
    <h1>${isOrders ? 'Repair orders' : 'Invoices'}</h1>
    <form class="search" id="lsearch" role="search"><span class="sr">Search</span>
      <input type="search" name="q" value="${esc(state.q)}" placeholder="Name, phone, plate, VIN, make/model or invoice #" aria-label="Search" autocomplete="off"></form>
    ${ME.canEdit && isOrders ? '<button class="btn primary" id="newRO">+ New repair order</button>' : ''}
    ${!isOrders && ME.local ? '<a class="btn" href="/api/export/invoices.csv">Export CSV</a>' : ''}
  </div>
  <div class="row" style="margin-bottom:12px;align-items:center">
    <div class="chips" id="chips">${(isOrders
      ? [['open', 'All open'], ['estimate', 'Estimates'], ['approved', 'Approved'], ['in_progress', 'In progress']]
      : [['', 'All'], ['owing', 'Owing'], ['unpaid', 'Unpaid'], ['partial', 'Partly paid'], ['paid', 'Paid']]
    ).map(([v, l]) => `<button class="chip" data-v="${v}">${l}</button>`).join('')}</div>
    ${!isOrders ? `<div class="row" style="gap:8px;align-items:center"><label class="small muted" for="from">From</label><input class="input" type="date" id="from" style="width:auto"><label class="small muted" for="to">to</label><input class="input" type="date" id="to" style="width:auto"></div>` : ''}
  </div>
  <div class="small muted" id="listSummary" style="margin-bottom:8px"></div>
  <section class="card" id="listBox"></section>
  <div style="text-align:center;margin-top:12px"><button class="btn" id="more" hidden>Show more</button></div>`;
  let rows = [];
  const load = async (append = false) => {
    if (!append) state.offset = 0;
    const qs = new URLSearchParams({ q: state.q, status: state.status, pay: state.pay, from: state.from, to: state.to, offset: state.offset, limit: 100 });
    const d = await api('/invoices?' + qs);
    rows = append ? rows.concat(d.rows) : d.rows;
    $('#listBox').innerHTML = invoiceTable(rows, state.q ? `Nothing matches “${state.q}”.` : isOrders ? 'No open repair orders. Click “New repair order” to start one.' : 'No invoices match.');
    $('#listSummary').textContent = d.total ? `${d.total.toLocaleString()} ${isOrders ? 'repair order' : 'invoice'}${d.total === 1 ? '' : 's'} · ${money(d.sum)} total${!isOrders && d.owing ? ` · ${money(d.owing)} owing` : ''}${d.total > rows.length ? ` · showing ${rows.length}` : ''}` : '';
    $('#more').hidden = rows.length >= d.total;
    $$('#chips .chip').forEach(c => c.classList.toggle('on', c.dataset.v === (isOrders ? state.status : state.pay)));
  };
  $$('#chips .chip').forEach(c => c.addEventListener('click', () => { if (isOrders) state.status = c.dataset.v; else state.pay = c.dataset.v; load(); }));
  let t; $('#lsearch').addEventListener('input', e => { state.q = e.target.value; clearTimeout(t); t = setTimeout(load, 200); });
  $('#lsearch').addEventListener('submit', e => e.preventDefault());
  $('#from')?.addEventListener('change', e => { state.from = e.target.value; load(); });
  $('#to')?.addEventListener('change', e => { state.to = e.target.value; load(); });
  $('#more').addEventListener('click', () => { state.offset = rows.length; load(true); });
  $('#newRO')?.addEventListener('click', newRepairOrder);
  await load();
}

/* ---------------- new repair order flow ----------------
   One search box finds the customer by name or phone, or the vehicle by plate, VIN or make/model.
   Picking a vehicle starts the repair order straight away. */
function newRepairOrder() {
  modal(`
    <h2>New repair order</h2>
    <div class="field"><label for="roQ">Find the customer or vehicle</label>
      <input class="input" id="roQ" placeholder="Name, phone, plate or VIN…" autocomplete="off"></div>
    <div id="roList" class="stack" style="gap:6px;max-height:340px;overflow:auto"></div>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn dark" id="addCust">+ New customer</button></div>`,
    (m, close) => {
      $('[data-close]', m).onclick = close;
      const list = $('#roList', m);
      const recent = async () => {
        const d = await api('/customers?limit=8');
        return { customers: d.rows, vehicles: [] };
      };
      const search = async () => {
        const q = $('#roQ', m).value.trim();
        const r = q ? await api('/search?q=' + encodeURIComponent(q)) : await recent();
        const items = [];
        r.vehicles.forEach(v => items.push(`<button class="list-item" style="text-align:left;cursor:pointer" data-veh="${v.id}" data-cust="${v.customer_id}">
          <div class="li-top"><strong>${esc(vehLabel(v) || 'Vehicle')}</strong><span class="tag labor">Vehicle</span></div>
          <div class="small muted">${esc([v.customer_name, v.plate, v.vin].filter(Boolean).join(' · '))}</div></button>`));
        r.customers.forEach(c => items.push(`<button class="list-item" style="text-align:left;cursor:pointer" data-cust="${c.id}">
          <div class="li-top"><strong>${esc(c.name)}</strong><span class="tag fee">Customer</span></div>
          <div class="small muted">${esc([c.phone, c.email].filter(Boolean).join(' · ') || 'No contact info')}</div></button>`));
        list.innerHTML = (q ? '' : '<div class="label">Recent customers</div>') + (items.join('') || `<div class="muted small">No match for “${esc(q)}”. Add them as a new customer.</div>`);
        $$('[data-cust]', list).forEach(b => b.onclick = () => { close(); b.dataset.veh ? createRO(Number(b.dataset.cust), Number(b.dataset.veh)) : pickVehicle(Number(b.dataset.cust)); });
      };
      let t; $('#roQ', m).addEventListener('input', () => { clearTimeout(t); t = setTimeout(search, 150); });
      $('#roQ', m).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('[data-cust]', list)?.click(); } });
      $('#addCust', m).onclick = () => { const q = $('#roQ', m).value.trim(); close(); customerForm(/\d{3}/.test(q) ? { phone: q } : { name: q }, c => pickVehicle(c.id)); };
      search();
    });
}
async function pickVehicle(customerId) {
  const c = await api('/customers/' + customerId);
  if (!c.vehicles.length) return vehicleForm(null, customerId, v => createRO(customerId, v.id), `Add ${c.name}’s vehicle`);
  modal(`
    <h2>Which vehicle?</h2>
    <div class="small muted" style="margin-top:-8px">${esc(c.name)}</div>
    <div class="stack" style="gap:6px">${c.vehicles.map(v => `<button class="list-item" style="text-align:left;cursor:pointer" data-id="${v.id}"><strong>${esc(vehLabel(v) || 'Vehicle')}</strong><div class="small muted">${esc([v.plate, v.vin, v.mileage ? Number(v.mileage).toLocaleString() + ' ' + DU() : ''].filter(Boolean).join(' · '))}</div></button>`).join('')}</div>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn dark" id="addVeh">+ Different vehicle</button></div>`,
    (m, close) => {
      $('[data-close]', m).onclick = close;
      $$('[data-id]', m).forEach(b => b.onclick = () => { close(); createRO(customerId, Number(b.dataset.id)); });
      $('#addVeh', m).onclick = () => { close(); vehicleForm(null, customerId, v => createRO(customerId, v.id)); };
    });
}
async function createRO(customer_id, vehicle_id) {
  const inv = await api('/invoices', { method: 'POST', body: { customer_id, vehicle_id } });
  location.hash = '#/invoice/' + inv.id;
  toast(`Repair order #${inv.number} started`);
}

function customerForm(c, onSaved) {
  c = c || {};
  modal(`
    <h2>${c.id ? 'Edit customer' : 'New customer'}</h2>
    <form id="cf" class="stack" style="gap:12px">
      <div class="field"><label for="cn">Name</label><input class="input" id="cn" name="name" required value="${esc(c.name)}" autocomplete="off"></div>
      <div class="grid2" style="gap:12px">
        <div class="field"><label for="cp">Phone</label><input class="input" id="cp" name="phone" type="tel" value="${esc(c.phone)}" autocomplete="off"></div>
        <div class="field"><label for="ce">Email</label><input class="input" id="ce" name="email" type="email" value="${esc(c.email)}" autocomplete="off"></div>
      </div>
      <div id="dupBox"></div>
      <div class="field"><label for="ca">Address</label><input class="input" id="ca" name="address" value="${esc(c.address)}"></div>
      <div class="field"><label for="cno">Notes</label><textarea class="input" id="cno" name="notes" placeholder="e.g. prefers texts, fleet account, tax exempt">${esc(c.notes)}</textarea></div>
      <div class="actions">${c.id ? '<button type="button" class="btn danger" id="cdel" style="margin-right:auto">Delete</button>' : ''}<button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save customer</button></div>
    </form>`,
    (m, close) => {
      $('[data-close]', m).onclick = close;
      // Warn about likely duplicates while typing the phone or email.
      const check = async () => {
        const phone = $('#cp', m).value, email = $('#ce', m).value;
        if (phone.replace(/\D/g, '').length < 7 && !email.includes('@')) { $('#dupBox', m).innerHTML = ''; return; }
        const dups = await api(`/customers/check?phone=${encodeURIComponent(phone)}&email=${encodeURIComponent(email)}&exclude=${c.id || 0}`);
        $('#dupBox', m).innerHTML = dups.length ? `<div class="note small">Already a customer: ${dups.map(d => `<strong>${esc(d.name)}</strong> (${esc(d.phone || d.email || '')}) <button type="button" class="btn sm" data-use="${d.id}">Use this one</button>`).join(' ')}</div>` : '';
        $$('[data-use]', m).forEach(b => b.onclick = async () => { close(); onSaved?.(await api('/customers/' + b.dataset.use)); });
      };
      $('#cp', m).addEventListener('change', check); $('#ce', m).addEventListener('change', check);
      $('#cdel', m)?.addEventListener('click', async () => {
        if (!confirm(`Delete ${c.name}? This removes the customer and their vehicles.`)) return;
        try { await api('/customers/' + c.id, { method: 'DELETE' }); close(); toast('Customer deleted'); location.hash = '#/customers'; } catch (err) { toast(err.message); }
      });
      $('#cf', m).onsubmit = async e => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target));
        try {
          const saved = await api(c.id ? '/customers/' + c.id : '/customers', { method: c.id ? 'PUT' : 'POST', body });
          close(); toast('Customer saved'); onSaved?.(saved);
        } catch (err) { toast(err.message); }
      };
      if (c.phone && !c.id) check();
    });
}
function vehicleForm(v, customerId, onSaved, title) {
  v = v || {};
  modal(`
    <h2>${title ? esc(title) : v.id ? 'Edit vehicle' : 'Add vehicle'}</h2>
    <form id="vf" class="stack" style="gap:12px">
      <div class="field"><label for="vv">VIN <span class="muted" style="font-weight:400">— paste it to fill in the rest</span></label><div style="display:flex;gap:6px"><input class="input" id="vv" name="vin" maxlength="17" value="${esc(v.vin)}" style="text-transform:uppercase;font-family:ui-monospace,Consolas,monospace" autocomplete="off"><button type="button" class="btn sm" id="vinGo" style="min-height:42px">Decode</button></div><span class="small muted" id="vinMsg"></span></div>
      <div class="grid" style="gap:12px;grid-template-columns:repeat(auto-fit,minmax(110px,1fr))">
        <div class="field"><label for="vy">Year</label><input class="input" id="vy" name="year" inputmode="numeric" maxlength="4" value="${esc(v.year)}"></div>
        <div class="field"><label for="vm">Make</label><input class="input" id="vm" name="make" value="${esc(v.make)}" list="makes"></div>
        <div class="field"><label for="vmo">Model</label><input class="input" id="vmo" name="model" value="${esc(v.model)}"></div>
        <div class="field"><label for="vt">Trim</label><input class="input" id="vt" name="trim" value="${esc(v.trim)}"></div>
      </div>
      <datalist id="makes">${['Acura', 'Audi', 'BMW', 'Buick', 'Cadillac', 'Chevrolet', 'Chrysler', 'Dodge', 'Ford', 'GMC', 'Honda', 'Hyundai', 'Infiniti', 'Jeep', 'Kia', 'Lexus', 'Lincoln', 'Mazda', 'Mercedes-Benz', 'Mitsubishi', 'Nissan', 'Ram', 'Subaru', 'Tesla', 'Toyota', 'Volkswagen', 'Volvo'].map(x => `<option value="${x}">`).join('')}</datalist>
      <div class="grid" style="gap:12px;grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
        <div class="field"><label for="vp">Plate</label><input class="input" id="vp" name="plate" value="${esc(v.plate)}" style="text-transform:uppercase" autocomplete="off"></div>
        <div class="field"><label for="ven">Engine</label><input class="input" id="ven" name="engine" value="${esc(v.engine)}"></div>
        <div class="field"><label for="vmi">${ODO()} (${DU()})</label><input class="input" id="vmi" name="mileage" inputmode="numeric" value="${esc(v.mileage)}"></div>
      </div>
      <div id="vdup"></div>
      <div class="actions">${v.id ? '<button type="button" class="btn danger" id="vdel" style="margin-right:auto">Delete</button>' : ''}<button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save vehicle</button></div>
    </form>`,
    (m, close) => {
      $('[data-close]', m).onclick = close;
      $('#vinGo', m).onclick = async () => {
        const vin = $('#vv', m).value.trim(); const msg = $('#vinMsg', m);
        msg.textContent = 'Looking up…'; msg.style.color = '';
        try {
          const d = await api('/vin/' + encodeURIComponent(vin));
          for (const [id, k] of [['vy', 'year'], ['vm', 'make'], ['vmo', 'model'], ['vt', 'trim'], ['ven', 'engine']]) if (d[k]) $('#' + id, m).value = d[k];
          msg.textContent = d.warning ? 'Filled in. Double-check: ' + d.warning : 'Filled in from the VIN.';
          msg.style.color = d.warning ? 'var(--warn)' : 'var(--ok)';
        } catch (err) { msg.textContent = err.message; msg.style.color = 'var(--bad)'; }
      };
      const dupCheck = async () => {
        const d = await api(`/vehicles/check?vin=${encodeURIComponent($('#vv', m).value)}&plate=${encodeURIComponent($('#vp', m).value)}&exclude=${v.id || 0}`);
        $('#vdup', m).innerHTML = d.length ? `<div class="note small">Already on file: ${d.map(x => `<strong>${esc(vehLabel(x))}</strong> (${esc(x.plate || x.vin || '')}) owned by <a href="#/vehicle/${x.id}" data-go>${esc(x.customer_name)}</a>`).join('; ')}. Save anyway only if this is a different car.</div>` : '';
        $$('[data-go]', m).forEach(a => a.addEventListener('click', close));
      };
      $('#vv', m).addEventListener('input', e => { const val = e.target.value.trim(); $('#vinMsg', m).textContent = val && val.length !== 17 ? `${val.length}/17 characters` : ''; if (val.length === 17) { dupCheck(); if (!$('#vm', m).value) $('#vinGo', m).click(); } });
      $('#vp', m).addEventListener('change', dupCheck);
      $('#vdel', m)?.addEventListener('click', async () => {
        if (!confirm('Delete this vehicle?')) return;
        try { await api('/vehicles/' + v.id, { method: 'DELETE' }); close(); toast('Vehicle deleted'); location.hash = '#/customer/' + customerId; } catch (err) { toast(err.message); }
      });
      $('#vf', m).onsubmit = async e => {
        e.preventDefault();
        const body = { ...Object.fromEntries(new FormData(e.target)), customer_id: customerId };
        try {
          const saved = await api(v.id ? '/vehicles/' + v.id : '/vehicles', { method: v.id ? 'PUT' : 'POST', body });
          close(); toast('Vehicle saved'); onSaved?.(saved);
        } catch (err) { toast(err.message); }
      };
    });
}

/* Tax lines for any invoice: one line per tax that applies (e.g. "GST (5%)" and "PST (7%)"). */
function taxLines(inv, t, cls = 'muted') {
  const out = [`<div><span class="${cls}">${esc(inv.tax1_label || 'Sales tax')} (${esc(Number(inv.tax_rate) || 0)}%)</span><span>${money(t.tax1 ?? t.tax)}</span></div>`];
  if (inv.tax2_label || Number(inv.tax2_rate)) out.push(`<div><span class="${cls}">${esc(inv.tax2_label || 'Tax 2')} (${esc(Number(inv.tax2_rate) || 0)}%)</span><span>${money(t.tax2 || 0)}</span></div>`);
  return out.join('');
}

/* ---------------- repair order / invoice editor ---------------- */
function flatServices() { try { const l = JSON.parse(SETTINGS.flat_rate_services || '[]'); return Array.isArray(l) ? l.filter(x => x && x.name) : []; } catch { return []; } }
function calcTotals(inv) {
  let labor = 0, parts = 0, fees = 0, services = 0, taxable = 0, taxable2 = 0;
  const tax2Labor = inv.tax2_labor == null ? true : !!Number(inv.tax2_labor);
  for (const it of inv.items) {
    const a = r2((Number(it.qty) || 0) * (Number(it.rate) || 0));
    if (it.taxable && (it.type !== 'labor' || tax2Labor)) taxable2 += a;
    if (it.type === 'labor') labor += a; else if (it.type === 'fee') fees += a; else if (it.type === 'service') services += a; else parts += a;
    if (it.taxable) taxable += a;
  }
  const cost = r2(inv.items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.cost) || 0), 0));
  const tax1 = r2(taxable * (Number(inv.tax_rate) || 0) / 100), tax2 = r2(taxable2 * (Number(inv.tax2_rate) || 0) / 100);
  const subtotal = r2(labor + parts + fees + services), tax = r2(tax1 + tax2), total = r2(subtotal + tax);
  const paid = r2(inv.payments.reduce((s, p) => s + Number(p.amount), 0));
  const profit = r2(subtotal - cost);
  return { labor: r2(labor), parts: r2(parts), fees: r2(fees), services: r2(services), subtotal, tax1, tax2, tax, total, paid, balance: r2(total - paid), cost, profit, margin: subtotal > 0 ? Math.round(profit / subtotal * 1000) / 10 : 0 };
}

async function renderInvoice(id) {
  const inv = await api('/invoices/' + id);
  if (!ME.canEdit) return renderInvoiceReadOnly(inv);
  const veh = inv.vehicle, cust = inv.customer;
  const statuses = ['estimate', 'approved', 'in_progress', 'completed'];
  const draw = () => {
    const idx = statuses.indexOf(inv.status);
    view.innerHTML = `
    <div class="page-head">
      <a href="#/orders" class="small" style="font-weight:600;text-decoration:none">← Repair orders</a>
      <h1>${inv.status === 'completed' ? 'Invoice' : 'Repair order'} #${inv.number} <span class="pill ${inv.status}" style="vertical-align:middle;font-size:13px">${STATUS_LABEL[inv.status]}</span></h1>
      <span id="dirtyMark" class="small muted"></span>
      <a class="btn" href="#/invoice/${inv.id}/print">Print or PDF</a>
      <button class="btn" id="sendBtn">Email or text</button>
      <button class="btn primary" id="save">Save</button>
    </div>
    <div class="hint" style="margin:-6px 0 8px">Tap a step to move this job along. “Invoiced” turns it into a final invoice.</div>
    <ol class="steps" aria-label="Status">${statuses.map((s, i) => `<li><button data-status="${s}" class="${i < idx ? 'done' : i === idx ? 'cur' : ''}">${i + 1} ${STATUS_LABEL[s]}</button></li>`).join('')}</ol>
    <div class="stack">
      <div class="grid2">
        <section class="card pad">
          <div class="li-top"><span class="label">Customer</span><a class="small" href="#/customer/${cust.id}" style="font-weight:600">Open</a></div>
          <div style="font-weight:600;font-size:16px;margin-top:6px">${esc(cust.name)}</div>
          <div class="small muted" style="line-height:1.6">${esc([cust.phone, cust.email].filter(Boolean).join(' · ') || 'No contact info')}</div>
        </section>
        <section class="card pad">
          <div class="li-top"><span class="label">Vehicle</span>${veh ? `<a class="small" href="#/vehicle/${veh.id}" style="font-weight:600">History</a>` : ''}</div>
          <div style="font-weight:600;font-size:16px;margin-top:6px">${esc(vehLabel(veh) || 'No vehicle')}</div>
          <div class="small muted" style="line-height:1.6">${veh ? esc([veh.vin && 'VIN ' + veh.vin, veh.plate && 'Plate ' + veh.plate].filter(Boolean).join(' · ')) : ''}</div>
        </section>
      </div>
      <section class="card pad">
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px">
          <div class="field"><label for="f_date">Date</label><input class="input" type="date" id="f_date" data-f="date" value="${esc(inv.date)}"></div>
          <div class="field"><label for="f_min">${ODO()} in</label><input class="input" id="f_min" data-f="mileage_in" inputmode="numeric" value="${esc(inv.mileage_in)}"></div>
          <div class="field"><label for="f_mout">${ODO()} out</label><input class="input" id="f_mout" data-f="mileage_out" inputmode="numeric" value="${esc(inv.mileage_out)}"></div>
          <div class="field"><label for="f_tech">Technician</label><input class="input" id="f_tech" data-f="tech" value="${esc(inv.tech)}"></div>
        </div>
        <details class="more" style="margin-top:10px"><summary>Tax for this order (${esc([inv.tax1_label || 'Tax', inv.tax2_label].filter(Boolean).join(' + '))})</summary>
        <div class="grid" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-top:10px">
          <div class="field"><label for="f_tax">${esc(inv.tax1_label || 'Tax')} %</label><input class="input" id="f_tax" data-f="tax_rate" inputmode="decimal" value="${esc(inv.tax_rate)}"></div>
          ${inv.tax2_label || Number(inv.tax2_rate) ? `<div class="field"><label for="f_tax2">${esc(inv.tax2_label || 'Tax 2')} %</label><input class="input" id="f_tax2" data-f="tax2_rate" inputmode="decimal" value="${esc(inv.tax2_rate)}"></div>` : ''}
        </div><div class="hint" style="margin-top:6px">Only change this if this customer is taxed differently.</div></details>
        <div class="field" style="margin-top:12px"><label for="f_concern">Customer concern</label><textarea class="input" id="f_concern" data-f="concern" rows="2">${esc(inv.concern)}</textarea></div>
      </section>
      <section class="card">
        <div class="card-head"><h2>Work and parts</h2>
          <div class="row" style="gap:8px">
            <button class="btn sm primary-soft" data-add="service">+ Service</button><button class="btn sm" data-add="labor">+ ${LAB()}</button><button class="btn sm" data-add="part">+ Part</button><button class="btn sm" data-add="fee">+ Fee</button>
          </div></div>
        <div class="table-wrap"><table class="items" style="min-width:920px">
          <thead><tr><th style="width:118px">Type</th><th>Description</th><th style="width:150px">Part # / includes</th><th class="r" style="width:96px">Qty / Hrs</th><th class="r" style="width:110px">Rate</th><th class="r" style="width:100px" title="Your cost per unit or per hour (not printed)">Cost</th><th class="c" style="width:56px">Tax</th><th class="r" style="width:110px">Amount</th><th style="width:44px"><span class="sr">Remove</span></th></tr></thead>
          <tbody id="itemRows"></tbody></table></div>
      </section>
      <div class="row">
        <section class="card pad stack" style="flex:2 1 360px;gap:12px">
          <div class="field"><label for="f_nc">Notes to customer (printed)</label><textarea class="input" id="f_nc" data-f="notes_customer" rows="3">${esc(inv.notes_customer)}</textarea></div>
          <div class="field"><label for="f_ni">Internal notes (not printed)</label><textarea class="input" id="f_ni" data-f="notes_internal" rows="2">${esc(inv.notes_internal)}</textarea></div>
        </section>
        <section class="card pad" style="flex:1 1 320px">
          <div class="totals" id="totals"></div>
          <div style="margin-top:16px"><div class="label" style="margin-bottom:8px">Payments</div><div id="payList" class="stack small" style="gap:6px"></div>
            <button class="btn dark" id="addPay" style="width:100%;margin-top:10px">Record payment</button></div>
        </section>
      </div>
      <section class="card" id="photoBox"></section>
      <section class="card" id="inspBox"></section>
      ${inv.status !== 'completed' ? '<div style="text-align:right"><button class="btn sm danger" id="del">Delete this repair order</button></div>' : ''}
    </div>`;
    drawItems(); drawTotals(); drawPayments();
    drawInspection($('#inspBox'), inv, true, line => { inv.items.push(line); markDirty(); drawItems(); drawTotals(); toast('Added to work and parts'); });
    drawPhotos($('#photoBox'), inv, true);
    $('#sendBtn').addEventListener('click', () => { if (dirty) return toast('Save your changes first'); sendDialog(inv); });
    $$('[data-f]').forEach(el => el.addEventListener('input', () => { inv[el.dataset.f] = el.value; markDirty(); if (el.dataset.f === 'tax_rate' || el.dataset.f === 'tax2_rate') drawTotals(); }));
    // Moving a job along is a deliberate step, so it's saved right away (with any other edits on the page).
    $$('[data-status]').forEach(b => b.addEventListener('click', async () => {
      if (inv.status === b.dataset.status) return;
      inv.status = b.dataset.status; markDirty(); draw(); markDirty();
      try { await save(true); toast(inv.status === 'completed' ? `Invoice #${inv.number} is ready` : `Moved to ${b.textContent.replace(/^\d+\s*/, '')}`); draw(); }
      catch (err) { toast(err.message); }
    }));
    $$('[data-add]').forEach(b => b.addEventListener('click', () => b.dataset.add === 'service' ? pickService() : addItem(b.dataset.add)));
    $('#save').addEventListener('click', save);
    $('#del')?.addEventListener('click', async () => {
      if (!confirm(`Delete repair order #${inv.number}? This can’t be undone.`)) return;
      await api('/invoices/' + inv.id, { method: 'DELETE' }); dirty = false; toast('Deleted'); location.hash = '#/orders';
    });
    $('#addPay').addEventListener('click', paymentForm);
  };
  const markDirty = () => { dirty = true; const d = $('#dirtyMark'); if (d) d.textContent = 'Unsaved changes'; };
  const drawItems = () => {
    $('#itemRows').innerHTML = inv.items.length ? inv.items.map((it, i) => `
      <tr data-i="${i}">
        <td data-label="Type"><select class="input" data-k="type" aria-label="Type">${['service', 'labor', 'part', 'fee'].map(t => `<option value="${t}" ${it.type === t ? 'selected' : ''}>${t === 'labor' ? LAB() : t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></td>
        <td data-label="Description"><input class="input" data-k="description" aria-label="Description" value="${esc(it.description)}"></td>
        <td data-label="${it.type === 'service' ? 'Includes' : 'Part #'}"><input class="input" data-k="part_no" aria-label="${it.type === 'service' ? 'What the service includes' : 'Part number'}" placeholder="${it.type === 'service' ? 'What’s included' : ''}" value="${esc(it.part_no)}"></td>
        <td data-label="Qty / hrs"><input class="input num" data-k="qty" aria-label="Quantity or hours" inputmode="decimal" value="${esc(it.qty)}"></td>
        <td data-label="Rate"><input class="input num" data-k="rate" aria-label="Rate" inputmode="decimal" value="${esc(it.rate)}"></td>
        <td data-label="Cost"><input class="input num" data-k="cost" aria-label="Your cost" inputmode="decimal" value="${esc(it.cost || '')}" placeholder="0" style="color:var(--muted)"></td>
        <td class="c" data-label="Tax"><input type="checkbox" data-k="taxable" aria-label="Taxable" ${it.taxable ? 'checked' : ''} style="width:20px;height:20px"></td>
        <td class="r" data-amt data-label="Amount" style="font-weight:600">${money(it.qty * it.rate)}</td>
        <td><button class="btn sm" data-rm aria-label="Remove line" title="Remove">✕</button></td>
      </tr>`).join('') : '<tr><td colspan="9" class="empty">Nothing added yet. Use the buttons above to add a flat-rate service, ' + LAB().toLowerCase() + ', parts or fees.</td></tr>';
    $$('#itemRows tr[data-i]').forEach(tr => {
      const it = inv.items[tr.dataset.i];
      $$('[data-k]', tr).forEach(el => el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
        const k = el.dataset.k;
        it[k] = el.type === 'checkbox' ? el.checked : el.value;
        if (k === 'type' && it.type === 'labor') { it.taxable = SETTINGS.labor_taxable === '1'; $('[data-k=taxable]', tr).checked = it.taxable; }
        if (k === 'type') { markDirty(); drawItems(); drawTotals(); return; }
        // Typing a part's cost fills in the price using your default markup, until you type a price yourself.
        if (k === 'cost' && it.type === 'part' && (it.autoRate || !Number(it.rate))) {
          it.autoRate = true; it.rate = r2((Number(it.cost) || 0) * (1 + (Number(SETTINGS.parts_markup) || 0) / 100));
          $('[data-k=rate]', tr).value = it.rate || '';
        }
        if (k === 'rate') it.autoRate = false;
        $('[data-amt]', tr).textContent = money((Number(it.qty) || 0) * (Number(it.rate) || 0));
        markDirty(); drawTotals();
      }));
      $('[data-rm]', tr).addEventListener('click', () => { inv.items.splice(tr.dataset.i, 1); markDirty(); drawItems(); drawTotals(); });
    });
  };
  const addItem = type => {
    const it = { type, description: '', part_no: '', qty: 1, rate: 0, taxable: true };
    if (type === 'labor') { it.rate = Number(SETTINGS.labor_rate) || 0; it.taxable = SETTINGS.labor_taxable === '1'; it.cost = Number(SETTINGS.labor_cost_rate) || 0; }
    if (type === 'fee') it.description = SETTINGS.shop_fee_label || 'Shop fee';
    inv.items.push(it); markDirty(); drawItems(); drawTotals();
    const rows = $$('#itemRows tr[data-i]'); $('[data-k=description]', rows[rows.length - 1])?.focus();
  };
  const pickService = () => {
    const list = flatServices();
    modal(`<h2 style="margin:0 0 4px">Add a service</h2>
      <p class="small muted" style="margin:0 0 12px">Flat-rate jobs at one set price. ${list.length ? 'Tap one to add it.' : 'You haven’t saved any yet.'}</p>
      ${list.length > 6 ? '<input class="input" id="svcFind" placeholder="Search your services" style="margin-bottom:10px">' : ''}
      <div class="svc-list" id="svcList">${list.map((x, i) => `<button type="button" class="svc-pick" data-i="${i}"><span><strong>${esc(x.name)}</strong>${x.details ? `<span>${esc(x.details)}</span>` : ''}</span><b>${money(x.price)}</b></button>`).join('')}</div>
      <div class="row" style="gap:8px;margin-top:14px;justify-content:space-between">
        <button type="button" class="btn" id="svcCustom">+ One-off service</button>
        ${ME.local ? '<a class="btn" href="#/settings/services" id="svcManage">Edit saved services</a>' : ''}
      </div>`, (m, close) => {
      $('#svcList', m).addEventListener('click', e => {
        const b = e.target.closest('[data-i]'); if (!b) return;
        const x = list[b.dataset.i];
        inv.items.push({ type: 'service', description: x.name, part_no: x.details || '', qty: 1, rate: Number(x.price) || 0, cost: Number(x.cost) || 0, taxable: x.taxable !== false });
        close(); markDirty(); drawItems(); drawTotals(); toast(`Added ${x.name}`);
      });
      $('#svcFind', m)?.addEventListener('input', e => { const q = e.target.value.toLowerCase(); $$('.svc-pick', m).forEach((b, i) => { b.hidden = !(list[i].name + ' ' + (list[i].details || '')).toLowerCase().includes(q); }); });
      $('#svcCustom', m).onclick = () => { close(); addItem('service'); };
      $('#svcManage', m)?.addEventListener('click', e => { if (dirty && !confirm('Leave this order without saving your changes?')) { e.preventDefault(); return; } close(); });
    });
  };
  const drawTotals = () => {
    const t = calcTotals(inv);
    $('#totals').innerHTML = `
      ${t.services ? `<div><span class="muted">Services</span><span>${money(t.services)}</span></div>` : ''}
      <div><span class="muted">${LAB()}</span><span>${money(t.labor)}</span></div>
      <div><span class="muted">Parts</span><span>${money(t.parts)}</span></div>
      <div><span class="muted">Fees</span><span>${money(t.fees)}</span></div>
      ${taxLines(inv, t)}
      <div class="grand"><span>Total</span><span>${money(t.total)}</span></div>
      <div><span class="muted">Paid</span><span>${money(t.paid)}</span></div>
      <div style="font-weight:700;color:${t.balance > 0 ? 'var(--bad)' : 'var(--ok)'}"><span>Balance due</span><span>${money(t.balance)}</span></div>
      <div style="border-top:1px dashed var(--line);padding-top:8px;margin-top:2px" title="Not shown to customers"><span class="muted">Your cost</span><span>${money(t.cost)}</span></div>
      <div style="font-weight:700"><span>Gross profit</span><span style="color:${t.profit < 0 ? 'var(--bad)' : 'var(--ok)'}">${money(t.profit)} · ${t.margin}%</span></div>`;
  };
  const drawPayments = () => {
    $('#payList').innerHTML = inv.payments.length ? inv.payments.map(p => `
      <div class="li-top" style="border:1px solid var(--line);border-radius:8px;padding:6px 10px">
        <span>${fmtDate(p.date)} · ${esc(p.method)}${p.note ? ' · ' + esc(p.note) : ''}</span>
        <span style="display:flex;gap:8px;align-items:center"><strong>${money(p.amount)}</strong><button class="btn sm" data-pdel="${p.id}" aria-label="Remove payment">✕</button></span>
      </div>`).join('') : '<div class="muted">No payments yet.</div>';
    $$('[data-pdel]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Remove this payment?')) return;
      const r = await api('/payments/' + b.dataset.pdel, { method: 'DELETE' }); inv.payments = r.payments; drawPayments(); drawTotals();
    }));
  };
  const paymentForm = () => {
    const bal = calcTotals(inv).balance;
    modal(`
      <h2>Record payment</h2>
      ${dirty ? '<div class="banner">Your unsaved changes will be saved first.</div>' : ''}
      <form id="pf" class="stack" style="gap:12px">
        <div class="grid2" style="gap:12px">
          <div class="field"><label for="pa">Amount</label><input class="input" id="pa" name="amount" inputmode="decimal" value="${bal > 0 ? bal.toFixed(2) : ''}" required></div>
          <div class="field"><label for="pm">Method</label><select class="input" id="pm" name="method">${(SETTINGS.country === 'CA' ? ['Cash', 'Debit', 'Credit card', 'e-Transfer', 'Cheque', 'Other'] : ['Cash', 'Credit card', 'Debit card', 'Check', 'Zelle', 'Other']).map(x => `<option>${x}</option>`).join('')}</select></div>
          <div class="field"><label for="pd">Date</label><input class="input" type="date" id="pd" name="date" value="${todayStr()}"></div>
          <div class="field"><label for="pn">Note (e.g. last 4 digits or ${SETTINGS.country === 'CA' ? 'cheque' : 'check'} #)</label><input class="input" id="pn" name="note"></div>
        </div>
        <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save payment</button></div>
      </form>`, (m, close) => {
      $('[data-close]', m).onclick = close;
      $('#pf', m).onsubmit = async e => {
        e.preventDefault();
        try {
          if (dirty) await save(true);
          const r = await api(`/invoices/${inv.id}/payments`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
          inv.payments = r.payments; close(); drawPayments(); drawTotals(); toast('Payment recorded');
        } catch (err) { toast(err.message); }
      };
    });
  };
  async function save(quiet) {
    const body = {
      status: inv.status, date: inv.date, mileage_in: inv.mileage_in, mileage_out: inv.mileage_out, tech: inv.tech,
      tax_rate: inv.tax_rate, tax2_rate: inv.tax2_rate, concern: inv.concern, notes_customer: inv.notes_customer, notes_internal: inv.notes_internal,
      items: inv.items.map(it => ({ ...it, taxable: !!it.taxable }))
    };
    const r = await api('/invoices/' + inv.id, { method: 'PUT', body });
    Object.assign(inv, r); dirty = false;
    const d = $('#dirtyMark'); if (d) d.textContent = 'Saved';
    if (!quiet) toast('Saved');
  }
  inv.items = inv.items.map(it => ({ ...it, taxable: !!it.taxable }));
  openOrderSave = () => (dirty ? save(true) : null);
  draw();
  document.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && $('#save')) { e.preventDefault(); save(); } };
}

/* View-only invoice (phones / remote devices without edit rights) */
function renderInvoiceReadOnly(inv) {
  const t = inv.totals, v = inv.vehicle;
  view.innerHTML = `
  <div class="page-head"><a href="#/invoices" class="small" style="font-weight:600;text-decoration:none">← Invoices</a>
    <h1>${inv.status === 'completed' ? 'Invoice' : 'Repair order'} #${inv.number}</h1>
    <a class="btn" href="#/invoice/${inv.id}/print">Print view</a>${ME.canEdit ? '<button class="btn primary" id="sendBtn">Send</button>' : ''}</div>
  <div class="stack" style="max-width:720px">
    <section class="card pad hero">
      <div class="li-top"><span class="small hm">${fmtDate(inv.date)}</span>${payPill({ ...inv, ...t, pay_status: t.pay_status })}</div>
      <div style="font-size:34px;font-weight:700;margin-top:6px">${money(t.total)}</div>
      <div class="small hm">${t.balance > 0 ? 'Balance due ' + money(t.balance) : 'Paid in full'}</div>
    </section>
    <section class="card pad stack" style="gap:10px">
      <div><div class="small muted">Customer</div><a href="#/customer/${inv.customer.id}" style="color:inherit;font-weight:600">${esc(inv.customer.name)}</a> <span class="muted">${esc(inv.customer.phone || '')}</span></div>
      ${v ? `<div><div class="small muted">Vehicle</div><a href="#/vehicle/${v.id}" style="color:inherit;font-weight:600">${esc(vehLabel(v))}</a><div class="small muted">${esc([inv.mileage_in && Number(inv.mileage_in).toLocaleString() + ' ' + DU(), v.plate].filter(Boolean).join(' · '))}</div></div>` : ''}
      ${inv.concern ? `<div><div class="small muted">Concern</div>${esc(inv.concern)}</div>` : ''}
    </section>
    <section class="card pad">
      <div class="label" style="margin-bottom:8px">Work performed</div>
      ${inv.items.map(it => `<div class="li-top" style="padding:8px 0;border-top:1px solid var(--line2);align-items:flex-start"><div>${esc(it.description || '(no description)')}<div class="small muted">${it.type === 'labor' ? `${LAB()} · ${it.qty} hrs @ ${money(it.rate)}` : `${it.type === 'fee' ? 'Fee' : 'Part'}${it.part_no ? ' · ' + esc(it.part_no) : ''}${it.qty != 1 ? ' · ×' + it.qty : ''}`}</div></div><span>${money(it.qty * it.rate)}</span></div>`).join('') || '<div class="muted">No line items.</div>'}
      <div class="totals" style="border-top:1px solid var(--line);margin-top:6px;padding-top:10px">
        <div><span class="muted">Subtotal</span><span>${money(t.subtotal)}</span></div>
        ${taxLines(inv, t)}
        <div style="font-weight:700"><span>Total</span><span>${money(t.total)}</span></div>
      </div>
    </section>
    ${inv.notes_customer ? `<div class="note">${esc(inv.notes_customer)}</div>` : ''}
    ${inv.inspections.length ? '<section class="card" id="inspBox"></section>' : ''}
    ${inv.photos.length ? '<section class="card" id="photoBox"></section>' : ''}
  </div>`;
  if (inv.inspections.length) drawInspection($('#inspBox'), inv, false);
  if (inv.photos.length) drawPhotos($('#photoBox'), inv, false);
  $('#sendBtn')?.addEventListener('click', () => sendDialog(inv));
}

/* ---------------- inspection checklist ---------------- */
const INSP = { good: ['Good', 'var(--ok)', 'var(--ok-bg)'], soon: ['Soon', 'var(--warn)', 'var(--warn-bg)'], now: ['Needs attention', 'var(--bad)', 'var(--bad-bg)'], na: ['N/A', 'var(--muted)', 'var(--gray-bg)'] };
function inspCounts(list) { const c = { good: 0, soon: 0, now: 0, na: 0, open: 0 }; list.forEach(x => { if (c[x.status] != null) c[x.status]++; else c.open++; }); return c; }
function drawInspection(box, inv, editable, onQuote) {
  const list = inv.inspections;
  if (!list.length) {
    box.innerHTML = `<div class="card-head"><h2>Vehicle inspection</h2>${editable ? '<button class="btn sm dark" id="inspStart">Start inspection</button>' : ''}</div><div class="empty small">No inspection on this repair order.</div>`;
    $('#inspStart', box)?.addEventListener('click', async () => { inv.inspections = await api(`/invoices/${inv.id}/inspection/start`, { method: 'POST' }); drawInspection(box, inv, editable, onQuote); });
    return;
  }
  const c = inspCounts(list);
  const sections = [...new Set(list.map(x => x.section || 'General'))];
  box.innerHTML = `
    <div class="card-head"><h2>Vehicle inspection</h2>
      <div class="small" style="display:flex;gap:10px;flex-wrap:wrap">
        <span style="color:var(--ok);font-weight:600">● ${c.good} good</span><span style="color:var(--warn);font-weight:600">● ${c.soon} soon</span><span style="color:var(--bad);font-weight:600">● ${c.now} needs attention</span>${c.open ? `<span class="muted">${c.open} not checked</span>` : ''}
      </div></div>
    <div style="padding:8px 20px 16px">${sections.map(sec => `
      <div class="label" style="margin:12px 0 6px">${esc(sec)}</div>
      ${list.filter(x => (x.section || 'General') === sec).map(x => `
        <div class="insp-row" data-id="${x.id}" style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:6px 0;border-top:1px solid var(--line2)">
          <div style="flex:1 1 200px;font-size:14px">${esc(x.name)}</div>
          ${editable ? `<div style="display:flex;gap:4px">${['good', 'soon', 'now', 'na'].map(st => `<button class="btn sm" data-st="${st}" aria-pressed="${x.status === st}" style="${x.status === st ? `background:${INSP[st][2]};color:${INSP[st][1]};border-color:${INSP[st][1]}` : ''}">${st === 'now' ? 'Now' : INSP[st][0]}</button>`).join('')}</div>
            <input class="input" data-note placeholder="Note" value="${esc(x.note)}" style="flex:1 1 180px;min-height:36px">
            ${x.status === 'now' || x.status === 'soon' ? `<button class="btn sm" data-quote title="Add a line item for this">+ Quote</button>` : ''}`
          : `<span class="pill" style="background:${(INSP[x.status] || INSP.na)[2]};color:${(INSP[x.status] || INSP.na)[1]}">${x.status ? INSP[x.status][0] : 'Not checked'}</span>${x.note ? `<span class="small muted" style="flex-basis:100%">${esc(x.note)}</span>` : ''}`}
        </div>`).join('')}`).join('')}
      ${editable ? `<div class="row" style="gap:8px;margin-top:12px"><button class="btn sm" id="inspAdd">+ Add item</button><button class="btn sm danger" id="inspClear">Remove inspection</button></div>` : ''}
    </div>`;
  if (!editable) return;
  $$('.insp-row', box).forEach(row => {
    const item = list.find(x => String(x.id) === row.dataset.id);
    $$('[data-st]', row).forEach(b => b.addEventListener('click', async () => {
      const st = item.status === b.dataset.st ? '' : b.dataset.st;
      Object.assign(item, await api('/inspections/' + item.id, { method: 'PUT', body: { status: st } }));
      drawInspection(box, inv, editable, onQuote);
    }));
    $('[data-note]', row)?.addEventListener('change', async e => { Object.assign(item, await api('/inspections/' + item.id, { method: 'PUT', body: { note: e.target.value } })); toast('Note saved'); });
    $('[data-quote]', row)?.addEventListener('click', () => onQuote?.({ type: 'labor', description: item.name + (item.note ? ' — ' + item.note : ''), part_no: '', qty: 1, rate: Number(SETTINGS.labor_rate) || 0, cost: Number(SETTINGS.labor_cost_rate) || 0, taxable: SETTINGS.labor_taxable === '1' }));
  });
  $('#inspAdd', box).addEventListener('click', () => modal(`<h2>Add inspection item</h2>
    <form id="iaf" class="stack" style="gap:12px"><div class="grid2" style="gap:12px">
      <div class="field"><label for="ias">Section</label><input class="input" id="ias" name="section" value="Other"></div>
      <div class="field"><label for="ian">Item</label><input class="input" id="ian" name="name" required></div></div>
      <div class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Add</button></div></form>`, (m, close) => {
    $('[data-close]', m).onclick = close;
    $('#iaf', m).onsubmit = async e => { e.preventDefault(); inv.inspections = await api(`/invoices/${inv.id}/inspection/item`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); close(); drawInspection(box, inv, editable, onQuote); };
  }));
  $('#inspClear', box).addEventListener('click', async () => {
    if (!confirm('Remove the whole inspection from this repair order?')) return;
    await api(`/invoices/${inv.id}/inspection`, { method: 'DELETE' }); inv.inspections = []; drawInspection(box, inv, editable, onQuote);
  });
}

/* ---------------- photos ---------------- */
function resizeImage(file, max = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL('image/jpeg', quality));
    };
    img.onerror = () => reject(new Error('Couldn’t read that image'));
    img.src = URL.createObjectURL(file);
  });
}
function drawPhotos(box, inv, editable) {
  box.innerHTML = `
    <div class="card-head"><h2>Photos</h2>${editable ? `<label class="btn sm dark" style="cursor:pointer">+ Add photos<input type="file" id="photoIn" accept="image/*" capture="environment" multiple class="sr"></label>` : ''}</div>
    <div style="padding:14px 20px;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:12px">
      ${inv.photos.map(ph => `
        <figure style="margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--bg)" data-pid="${ph.id}">
          <a href="${esc(photoSrc(ph.file))}" target="_blank" rel="noopener"><img src="${esc(photoSrc(ph.file))}" alt="${esc(ph.caption || 'Repair photo')}" loading="lazy" style="width:100%;height:130px;object-fit:cover;display:block"></a>
          <figcaption style="padding:8px;display:flex;flex-direction:column;gap:6px">
            ${editable ? `<input class="input" data-cap placeholder="Caption" value="${esc(ph.caption)}" style="min-height:34px;padding:4px 8px;font-size:13px">
              <div class="li-top small"><label style="display:flex;gap:6px;align-items:center"><input type="checkbox" data-on ${ph.on_invoice ? 'checked' : ''}> On invoice</label><button class="btn sm danger" data-del aria-label="Delete photo">✕</button></div>`
            : `<span class="small">${esc(ph.caption || '')}</span>`}
          </figcaption>
        </figure>`).join('') || '<div class="muted small">No photos yet. Add before/after shots or worn parts; on a phone this opens the camera.</div>'}
    </div>`;
  if (!editable) return;
  $('#photoIn', box).addEventListener('change', async e => {
    const files = [...e.target.files]; if (!files.length) return;
    toast(`Uploading ${files.length} photo${files.length > 1 ? 's' : ''}…`);
    for (const f of files) {
      try { inv.photos = await api(`/invoices/${inv.id}/photos`, { method: 'POST', body: { data: await resizeImage(f) } }); }
      catch (err) { toast(err.message); }
    }
    drawPhotos(box, inv, editable); toast('Photos added');
  });
  $$('[data-pid]', box).forEach(fig => {
    const id = fig.dataset.pid;
    $('[data-cap]', fig).addEventListener('change', async e => { inv.photos = await api('/photos/' + id, { method: 'PUT', body: { caption: e.target.value } }); toast('Caption saved'); });
    $('[data-on]', fig).addEventListener('change', async e => { inv.photos = await api('/photos/' + id, { method: 'PUT', body: { on_invoice: e.target.checked } }); });
    $('[data-del]', fig).addEventListener('click', async () => { if (!confirm('Delete this photo?')) return; inv.photos = await api('/photos/' + id, { method: 'DELETE' }); drawPhotos(box, inv, editable); });
  });
}

/* ---------------- send by email / text ---------------- */
async function sendDialog(inv) {
  const [pv, log] = await Promise.all([api('/messaging/preview/' + inv.id), api(`/invoices/${inv.id}/messages`)]);
  modal(`
    <h2>Send ${inv.status === 'completed' ? 'invoice' : 'estimate'} #${inv.number}</h2>
    <div class="seg" role="tablist"><button type="button" class="on" data-ch="email">Email</button><button type="button" data-ch="sms">Text message</button></div>
    <form id="sendF" class="stack" style="gap:12px">
      <div class="field"><label for="sto" id="stoL">Email address</label><input class="input" id="sto" name="to" required></div>
      <div class="field" id="subjF"><label for="ssub">Subject</label><input class="input" id="ssub" name="subject" value="${esc(pv.subject)}"></div>
      <div class="field"><label for="sbody">Message</label><textarea class="input" id="sbody" name="body" rows="6"></textarea></div>
      ${ANDROID() ? `<label class="check" id="attEmail"><input type="checkbox" id="sattach" checked> Attach the invoice PDF</label>
        <div class="field" id="attSms" hidden><label for="sfmt">Attach the ${inv.status === 'completed' ? 'invoice' : 'estimate'}</label><select class="input" id="sfmt">
          <option value="image" selected>As a picture (any phone)</option><option value="pdf">As a PDF</option><option value="none">Text only</option></select></div>` : ''}
      <div class="small muted" id="sendNote"></div>
      <div class="actions">
        ${pv.pdf ? `<a class="btn" href="/api/invoices/${inv.id}/pdf?download=1">Download PDF</a>` : ''}
        <button type="button" class="btn" data-close>Cancel</button><button class="btn primary" id="sendGo">Send</button></div>
    </form>
    ${log.length ? `<div class="small"><div class="label" style="margin-bottom:6px">History</div>${log.slice(0, 5).map(l => `<div>${esc(new Date(l.sent_at.replace(' ', 'T') + 'Z').toLocaleString())} · ${l.channel === 'sms' ? 'Text' : 'Email'} to ${esc(l.recipient)} · ${l.ok ? '<span style="color:var(--ok)">sent</span>' : `<span style="color:var(--bad)">failed</span>`}</div>`).join('')}</div>` : ''}`,
    (m, close) => {
      let ch = 'email';
      const set = () => {
        $$('[data-ch]', m).forEach(b => b.classList.toggle('on', b.dataset.ch === ch));
        $('#stoL', m).textContent = ch === 'email' ? 'Email address' : 'Mobile number';
        $('#sto', m).type = ch === 'email' ? 'email' : 'tel';
        $('#sto', m).value = ch === 'email' ? pv.to_email : pv.to_phone;
        $('#subjF', m).style.display = ch === 'email' ? '' : 'none';
        $('#sbody', m).value = ch === 'email' ? pv.email : pv.sms;
        const ready = PHONE() || (ch === 'email' ? pv.emailReady : pv.smsReady);
        if (ANDROID()) { $('#attEmail', m).hidden = ch !== 'email'; $('#attSms', m).hidden = ch !== 'sms'; }
        const fmt = ch === 'sms' ? ($('#sfmt', m)?.value || 'image') : ($('#sattach', m)?.checked ? 'pdf' : 'none');
        const pdf = ANDROID() && fmt !== 'none';
        const what = fmt === 'image' ? 'a picture of the invoice attached' : 'the invoice PDF attached';
        $('#sendGo', m).disabled = !ready; $('#sendGo', m).textContent = PHONE() ? (ch === 'email' ? (ANDROID() ? 'Open email app' : 'Open Mail') : 'Open Messages') : 'Send';
        $('#sendNote', m).innerHTML = !ready ? `${ch === 'email' ? 'Email' : 'Texting'} isn’t set up yet. ${ME.local ? 'Add it in <a href="#/settings">Settings → Email &amp; text</a>.' : 'Set it up on the shop computer.'}${ch === 'email' && pv.pdf ? ' You can still download the PDF and attach it yourself.' : ''}`
          : PHONE() && ANDROID() ? (ch === 'email'
              ? `Opens your email app with ${pdf ? what + ' and ' : ''}this message filled in — check it and tap Send there.`
              : `Opens Messages on this phone (your business number) with ${pdf ? what + ' and ' : ''}this text filled in — check it and tap Send there.${fmt === 'pdf' ? ' Some phones and carriers can’t receive PDFs by text — a picture always gets through.' : ''}`)
          : PHONE() ? `Opens your phone’s ${ch === 'email' ? 'Mail' : 'Messages'} app with this message.${ch === 'email' ? ' To attach a PDF, use Print → Save as PDF and share it.' : ''}`
          : ch === 'email' ? (pv.pdf ? 'The PDF is attached automatically.' : 'PDFs can only be attached when sending from the Windows app.') : 'Texts include the summary only (no PDF).';
      };
      $$('[data-ch]', m).forEach(b => b.addEventListener('click', () => { ch = b.dataset.ch; set(); }));
      $('#sattach', m)?.addEventListener('change', set);
      $('#sfmt', m)?.addEventListener('change', set);
      $('[data-close]', m).onclick = close;
      $('#sendF', m).onsubmit = async e => {
        e.preventDefault();
        const btn = $('#sendGo', m);
        if (PHONE()) { const f = Object.fromEntries(new FormData(e.target)); close(); if (ME.testMode) return toast(`Test mode: ${ch === 'email' ? 'email' : 'text'} to ${f.to} not sent`);
          const fmt = !ANDROID() ? 'none' : ch === 'sms' ? ($('#sfmt', m)?.value || 'image') : ($('#sattach', m)?.checked ? 'pdf' : 'none');
          api(`/invoices/${inv.id}/messages/phone`, { method: 'POST', body: { channel: ch, to: f.to, pdf: fmt !== 'none', format: fmt } }).catch(() => {});
          if (fmt !== 'none') { try { sessionStorage.setItem('pendingShare', JSON.stringify({ id: inv.id, channel: ch, format: fmt, to: f.to, subject: f.subject || '', text: f.body })); } catch {} location.hash = `#/invoice/${inv.id}/print`; return; }
          openComposer(ch, f.to, f.body, f.subject); return; }
        btn.disabled = true; btn.textContent = 'Sending…';
        try { await api(`/invoices/${inv.id}/send`, { method: 'POST', body: { channel: ch, ...Object.fromEntries(new FormData(e.target)) } }); close(); toast('Sent'); }
        catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Send'; }
      };
      set();
    });
}

/* ---------------- printable invoice ---------------- */
async function renderPrint(id) {
  const [inv, s] = await Promise.all([api('/invoices/' + id), api('/settings')]);
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  let style = q.get('style') || s.invoice_style || 'classic';
  const data = invoiceData(inv, s);
  const draw = () => {
    view.innerHTML = `
    <div class="page-head no-print">
      <a href="#/invoice/${inv.id}" class="small" style="font-weight:600;text-decoration:none">← Back</a>
      <h1>${data.doc.isEstimate ? 'Estimate' : 'Invoice'} #${inv.number}</h1>
      <label class="small muted" for="styleSel">Style</label>
      <select class="input" id="styleSel" style="width:auto;min-width:180px">${InvoiceStyles.list.map(x => `<option value="${x.id}" ${x.id === style ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
      ${style !== (s.invoice_style || 'classic') && ME.local ? '<button class="btn" id="styleDefault">Use as default</button>' : ''}
      ${!PHONE() && !window.SIM_LOCAL ? `<a class="btn" href="/api/invoices/${inv.id}/pdf?download=1&style=${style}">Download PDF</a>` : ''}
      ${ANDROID() ? '<button class="btn" id="sharePdf">Share PDF</button>' : ''}
      <button class="btn primary" id="doPrint">${ANDROID() ? 'Print' : 'Print or save as PDF'}</button>
    </div>
    <div class="print-wrap" style="--z:${Math.min(1, (Math.min(window.innerWidth, 860) - 28) / 816).toFixed(3)}">${InvoiceStyles.render(style, data)}</div>`;
    const pdfName = `${data.doc.isEstimate ? 'Estimate' : 'Invoice'} ${inv.number}`;
    $('#doPrint').addEventListener('click', () => ANDROID() ? window.AndroidApp.print(pdfName) : window.print());
    $('#sharePdf')?.addEventListener('click', () => window.AndroidApp.sendPdf ? window.AndroidApp.sendPdf(pdfName + '.pdf', 'share', '', `${pdfName} from ${s.shop_name || ''}`.trim(), '')
      : window.AndroidApp.sharePdf(pdfName + '.pdf', '', `${pdfName} from ${s.shop_name || ''}`.trim(), ''));
    $('#styleSel').addEventListener('change', e => { style = e.target.value; history.replaceState(null, '', `#/invoice/${inv.id}/print?style=${style}`); draw(); });
    $('#styleDefault')?.addEventListener('click', async () => { await api('/settings', { method: 'PUT', body: { invoice_style: style } }); s.invoice_style = style; await loadSettings(); toast('Default invoice style saved'); draw(); });
  };
  draw();
  // Coming from "Email" on Android: make the PDF and open the email app with it attached.
  let pending = null; try { pending = JSON.parse(sessionStorage.getItem('pendingShare') || 'null'); } catch {}
  if (ANDROID() && pending && String(pending.id) === String(inv.id)) {
    sessionStorage.removeItem('pendingShare');
    await (document.fonts?.ready || Promise.resolve());
    const file = `${data.doc.isEstimate ? 'Estimate' : 'Invoice'} ${inv.number}.pdf`;
    const channel = pending.channel === 'sms' && pending.format === 'image' ? 'sms-image' : (pending.channel || 'email');
    toast(pending.channel === 'sms' ? `Making the ${channel === 'sms-image' ? 'picture' : 'PDF'} and opening Messages…` : 'Making the PDF and opening your email app…');
    setTimeout(() => window.AndroidApp.sendPdf ? window.AndroidApp.sendPdf(file, channel, pending.to || '', pending.subject || '', pending.text || '')
      : window.AndroidApp.sharePdf(file, pending.to || '', pending.subject || '', pending.text || ''), 500);
  }
}

// Turns an invoice from the database into what every print style needs.
function invoiceData(inv, s) {
  const t = inv.totals, v = inv.vehicle, c = inv.customer || {};
  const isEstimate = inv.status !== 'completed';
  const unit = s.distance_unit === 'km' ? 'km' : 'mi';
  const labour = s.country === 'CA' ? 'Labour' : 'Labor';
  const flagged = (inv.inspections || []).filter(x => x.status === 'now' || x.status === 'soon').sort((a, b) => (a.status === 'now' ? 0 : 1) - (b.status === 'now' ? 0 : 1));
  const counts = { good: 0, soon: 0, now: 0 }; (inv.inspections || []).forEach(x => { if (counts[x.status] != null) counts[x.status]++; });
  const status = isEstimate ? { text: 'Estimate', color: '#8A4B00', bg: '#FFF1DB' }
    : t.pay_status === 'paid' ? { text: 'Paid', color: '#15803D', bg: '#DCFCE7' }
    : t.pay_status === 'partial' ? { text: 'Partly paid', color: '#B45309', bg: '#FEF3C7' }
    : { text: 'Balance due', color: '#B91C1C', bg: '#FEE2E2' };
  const odo = [inv.mileage_in && Number(inv.mileage_in).toLocaleString(), inv.mileage_out && Number(inv.mileage_out).toLocaleString()];
  return {
    shop: { name: s.shop_name || 'Your Shop', address: s.shop_address, phone: s.shop_phone, email: s.shop_email, website: s.shop_website, logo: s.shop_logo || '',
      tax_number: s.tax_number, tax_number_label: s.tax_number_label, footer: s.invoice_footer || '', warranty: s.warranty_text || '' },
    doc: { type: isEstimate ? 'ESTIMATE' : 'INVOICE', isEstimate, number: inv.number, date: fmtDate(inv.date), status: isEstimate ? 'estimate' : t.pay_status,
      paid: !isEstimate && t.pay_status === 'paid', statusText: status.text, statusColor: status.color, statusBg: status.bg },
    customer: { name: c.name || '', company: '', email: c.email, phone: c.phone, address: c.address },
    vehicle: v ? { label: vehLabel(v) || 'Vehicle', year: v.year, make: v.make, model: v.model, vin: v.vin, plate: v.plate,
      mi_in: odo[0] ? `${odo[0]}` : '', mi_out: odo[1] ? `${odo[1]}` : '',
      odo: odo[0] ? `${s.distance_unit === 'km' ? 'Odometer' : 'Mileage'} ${odo[0]}${odo[1] && odo[1] !== odo[0] ? ' → ' + odo[1] : ''} ${unit}` : '' } : null,
    tech: inv.tech, concern: inv.concern, notes: inv.notes_customer,
    items: inv.items.map(it => ({ type: it.type, typeLabel: it.type === 'labor' ? labour : it.type === 'fee' ? 'Fee' : it.type === 'service' ? 'Service' : 'Part', description: it.description, part_no: it.part_no || '',
      sub: [it.part_no, it.type === 'labor' && Number(it.qty) !== 1 ? `${it.qty} hrs` : ''].filter(Boolean).join(' · '), qty: it.qty, rate: it.rate, amount: r2((Number(it.qty) || 0) * (Number(it.rate) || 0)) })),
    totals: { labor: t.labor, parts: t.parts, fees: t.fees, services: t.services, subtotal: t.subtotal, total: t.total, paid: t.paid, balance: t.balance,
      taxLines: [{ label: `${inv.tax1_label || 'Sales tax'} (${Number(inv.tax_rate) || 0}%)`, amount: t.tax1 ?? t.tax },
        ...(inv.tax2_label || Number(inv.tax2_rate) ? [{ label: `${inv.tax2_label || 'Tax 2'} (${Number(inv.tax2_rate) || 0}%)`, amount: t.tax2 || 0 }] : [])] },
    payments: (inv.payments || []).map(p => ({ date: fmtDate(p.date), method: p.method, note: p.note, amount: p.amount })),
    inspection: (inv.inspections || []).some(x => x.status) ? { counts, flagged } : null,
    photos: (inv.photos || []).filter(p => p.on_invoice).map(p => ({ src: photoSrc(p.file), caption: p.caption })),
    words: { item: 'Item', labour, odo: s.distance_unit === 'km' ? 'Odometer' : 'Mileage' },
    layout: s.invoice_layout === 'list' ? 'list' : 'grouped',
    showBreakdown: false
  };
}

// A sample invoice for the style picker previews.
function sampleInvoiceData(s) {
  const fake = {
    number: 1042, status: 'completed', date: todayStr(), mileage_in: 118402, mileage_out: 118409, tech: 'Luis R.', concern: 'Grinding noise from the front when braking.',
    notes_customer: 'Rear pads at 4 mm — recommend replacing within 6 months.', tax_rate: Number(s.tax_rate) || 0, tax1_label: s.tax1_label || 'Sales tax', tax2_rate: Number(s.tax2_rate) || 0, tax2_label: s.tax2_label || '',
    customer: { name: 'Jordan Ellis', phone: '(555) 201-4477', email: 'jordan@example.com' }, vehicle: { year: '2018', make: 'Honda', model: 'Civic', vin: '2HGFC2F59JH512345', plate: 'ABC-123' },
    items: [{ type: 'labor', description: 'Front brake pads & rotors', qty: 1.8, rate: Number(s.labor_rate) || 120 }, { type: 'part', description: 'Ceramic brake pads (front)', part_no: 'D1089', qty: 1, rate: 89.99 }, { type: 'part', description: 'Brake rotor', part_no: '31508', qty: 2, rate: 74.5 }],
    payments: [{ date: todayStr(), method: 'Debit card', amount: 0 }], inspections: [], photos: []
  };
  const sub = r2(fake.items.reduce((a, i) => a + r2(i.qty * i.rate), 0));
  const tax1 = r2(sub * fake.tax_rate / 100), tax2 = r2(sub * fake.tax2_rate / 100), total = r2(sub + tax1 + tax2);
  fake.payments[0].amount = total;
  fake.totals = { labor: r2(fake.items[0].qty * fake.items[0].rate), parts: r2(sub - fake.items[0].qty * fake.items[0].rate), fees: 0, subtotal: sub, tax1, tax2, tax: r2(tax1 + tax2), total, paid: total, balance: 0, pay_status: 'paid' };
  return invoiceData(fake, s);
}

// Logo upload: trims the empty border around the picture and shrinks it, so it sits neatly on every style.
function trimLogo(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      const { data } = g.getImageData(0, 0, c.width, c.height);
      let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        const i = (y * c.width + x) * 4; const a = data[i + 3];
        if (a > 20 && !(data[i] > 238 && data[i + 1] > 238 && data[i + 2] > 238)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = c.width - 1; y1 = c.height - 1; }
      const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.02);
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(c.width - 1, x1 + pad); y1 = Math.min(c.height - 1, y1 + pad);
      const w = x1 - x0 + 1, h = y1 - y0 + 1, scale = Math.min(1, 900 / w, 400 / h);
      const o = document.createElement('canvas'); o.width = Math.round(w * scale); o.height = Math.round(h * scale);
      o.getContext('2d').drawImage(c, x0, y0, w, h, 0, 0, o.width, o.height);
      URL.revokeObjectURL(img.src);
      resolve(o.toDataURL('image/png'));
    };
    img.onerror = () => reject(new Error('Couldn’t read that image'));
    img.src = URL.createObjectURL(file);
  });
}

function styleCard(s) {
  const cur = s.invoice_style || 'classic';
  const sample = sampleInvoiceData(s);
  return `<section class="card pad stack" style="gap:12px" id="styleCard">
    
    <div class="style-grid">${InvoiceStyles.list.map(x => `
      <button type="button" class="style-pick ${x.id === cur ? 'on' : ''}" data-style="${x.id}" aria-pressed="${x.id === cur}">
        <span class="style-thumb"><span class="style-scale">${InvoiceStyles.render(x.id, sample)}</span></span>
        <span class="style-name">${esc(x.name)}${x.id === cur ? ' ✓' : ''}</span><span class="small muted">${esc(x.desc)}</span>
      </button>`).join('')}</div>
  </section>`;
}
function wireStyleCard() {
  $$('[data-style]').forEach(b => b.addEventListener('click', async () => { await api('/settings', { method: 'PUT', body: { invoice_style: b.dataset.style } }); await loadSettings(); toast('Invoice style saved'); router(); }));
  $('#logoIn')?.addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const url = await trimLogo(f); await api('/settings', { method: 'PUT', body: { shop_logo: url } }); await loadSettings(); toast('Logo saved'); router(); } catch (err) { toast(err.message); }
  });
  $('#logoDel')?.addEventListener('click', async () => { await api('/settings', { method: 'PUT', body: { shop_logo: '' } }); toast('Logo removed'); router(); });
}

/* ---------------- customers & vehicles ---------------- */
async function renderCustomers() {
  view.innerHTML = `
  <div class="page-head"><h1>Customers</h1>
    <form class="search" id="cs" role="search"><span class="sr">Search</span><input type="search" name="q" placeholder="Search name, phone or email" aria-label="Search customers" autocomplete="off"></form>
    ${ME.canEdit ? '<button class="btn primary" id="addC">+ New customer</button>' : ''}</div>
  <div class="small muted" id="cSummary" style="margin-bottom:8px"></div>
  <section class="card" id="cbox"></section>
  <div style="text-align:center;margin-top:12px"><button class="btn" id="cmore" hidden>Show more</button></div>`;
  let rows = [], q = '';
  const load = async (append = false) => {
    const d = await api(`/customers?q=${encodeURIComponent(q)}&limit=100&offset=${append ? rows.length : 0}`);
    rows = append ? rows.concat(d.rows) : d.rows;
    $('#cbox').innerHTML = rows.length ? `<div class="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th class="hide-sm">Email</th><th class="r hide-sm">Vehicles</th><th class="r">Visits</th><th class="hide-sm">Last visit</th></tr></thead><tbody>
      ${rows.map(c => `<tr class="click" data-href="#/customer/${c.id}"><td><a href="#/customer/${c.id}" style="color:inherit;font-weight:600;text-decoration:none">${esc(c.name)}</a></td><td>${esc(c.phone)}</td><td class="muted hide-sm">${esc(c.email)}</td><td class="r hide-sm">${c.vehicle_count}</td><td class="r">${c.invoice_count}</td><td class="muted hide-sm">${c.last_visit ? fmtDate(c.last_visit) : '—'}</td></tr>`).join('')}
      </tbody></table></div>` : `<div class="empty">${q ? `No customers match “${esc(q)}”.` : 'No customers yet. Click “New customer” to add one.'}</div>`;
    $('#cSummary').textContent = d.total ? `${d.total.toLocaleString()} customer${d.total === 1 ? '' : 's'}${d.total > rows.length ? ` · showing ${rows.length}` : ''}` : '';
    $('#cmore').hidden = rows.length >= d.total;
  };
  let t; $('#cs').addEventListener('input', e => { q = e.target.value; clearTimeout(t); t = setTimeout(() => load(), 200); });
  $('#cs').addEventListener('submit', e => e.preventDefault());
  $('#cmore').addEventListener('click', () => load(true));
  $('#addC')?.addEventListener('click', () => customerForm(null, c => location.hash = '#/customer/' + c.id));
  await load();
}

async function renderCustomer(id) {
  const c = await api('/customers/' + id);
  view.innerHTML = `
  <div class="page-head"><a href="#/customers" class="small" style="font-weight:600;text-decoration:none">← Customers</a><h1>${esc(c.name)}</h1>
    ${ME.canEdit ? '<button class="btn" id="editC">Edit</button><button class="btn primary" id="roC">+ Repair order</button>' : ''}</div>
  <div class="stack">
    <div class="kv">
      <div><span>Phone</span>${c.phone ? `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ''))}" style="color:inherit">${esc(c.phone)}</a>` : '—'}</div>
      <div><span>Email</span>${c.email ? `<a href="mailto:${esc(c.email)}" style="color:inherit">${esc(c.email)}</a>` : '—'}</div>
      <div><span>Visits</span>${c.invoices.length}</div>
      <div><span>Lifetime spend</span>${money(c.lifetime)}</div>
      <div><span>Balance owing</span><span style="display:inline;color:${c.balance > 0 ? 'var(--bad)' : 'inherit'};font-size:14px">${money(c.balance)}</span></div>
    </div>
    ${c.address || c.notes ? `<section class="card pad small" style="line-height:1.7">${c.address ? esc(c.address) : ''}${c.notes ? `${c.address ? '<br>' : ''}<span class="muted">${esc(c.notes)}</span>` : ''}</section>` : ''}
    <section class="card"><div class="card-head"><h2>Vehicles</h2>${ME.canEdit ? '<button class="btn sm" id="addV">+ Add vehicle</button>' : ''}</div>
      <div style="padding:12px 16px" class="grid">${c.vehicles.map(v => `<a class="list-item" href="#/vehicle/${v.id}"><strong>${esc(vehLabel(v) || 'Vehicle')}</strong><div class="small muted">${esc([v.plate, v.mileage && Number(v.mileage).toLocaleString() + ' ' + DU()].filter(Boolean).join(' · '))}</div></a>`).join('') || '<div class="muted small">No vehicles yet.</div>'}</div></section>
    <section class="card"><div class="card-head"><h2>Invoices &amp; repair orders</h2></div>${invoiceTable(c.invoices, 'No history yet.')}</section>
  </div>`;
  $('#editC')?.addEventListener('click', () => customerForm(c, () => router()));
  $('#roC')?.addEventListener('click', () => pickVehicle(c.id));
  $('#addV')?.addEventListener('click', () => vehicleForm(null, c.id, () => router()));
}

async function renderVehicle(id) {
  const v = await api('/vehicles/' + id);
  view.innerHTML = `
  <div class="page-head"><a href="#/customer/${v.customer.id}" class="small" style="font-weight:600;text-decoration:none">← ${esc(v.customer.name)}</a><h1>${esc(vehLabel(v) || 'Vehicle')}</h1>
    ${ME.canEdit ? '<button class="btn" id="editV">Edit</button><button class="btn primary" id="roV">+ Repair order</button>' : ''}</div>
  <div class="stack">
    <div class="kv">
      <div><span>VIN</span>${esc(v.vin || '—')}</div><div><span>Plate</span>${esc(v.plate || '—')}</div><div><span>Engine</span>${esc(v.engine || '—')}</div>
      <div><span>Last ${ODO().toLowerCase()} (${DU()})</span>${v.mileage ? Number(v.mileage).toLocaleString() : '—'}</div><div><span>Visits</span>${v.invoices.length}</div><div><span>Lifetime spend</span>${money(v.lifetime)}</div>
    </div>
    ${v.reminders?.services?.length ? `<section class="card"><div class="card-head"><h2>Upcoming services</h2><span class="small muted">Est. ${Number(v.reminders.est_mileage || 0).toLocaleString()} ${DU()} now · about ${v.reminders.miles_per_day} ${DU()}/day</span></div>
      <div style="padding:8px 20px 14px">${v.reminders.services.map(sv => `<div class="li-top" style="padding:8px 0;border-top:1px solid var(--line2)"><span><strong>${esc(sv.name)}</strong> <span class="small muted">· last ${fmtDate(sv.last_date)}${sv.last_mileage ? ' at ' + Number(sv.last_mileage).toLocaleString() + ' ' + DU() : ''}</span></span>${dueBadge(sv)}</div>`).join('')}</div></section>` : ''}
    <section class="card"><div class="card-head"><h2>Service history</h2></div>
      <div style="padding:12px 16px" class="stack">${v.invoices.map(i => `
        <a class="list-item" href="#/invoice/${i.id}"><div class="li-top"><strong>${fmtDate(i.date)} · #${i.number}</strong><span style="display:flex;gap:8px;align-items:center">${payPill(i)}<strong>${money(i.total)}</strong></span></div>
        <div class="small muted" style="margin-top:4px">${esc(i.concern || '')}${i.mileage_in ? ' · ' + Number(i.mileage_in).toLocaleString() + ' ' + DU() : ''}</div></a>`).join('') || '<div class="muted small">No service history yet.</div>'}</div></section>
  </div>`;
  $('#editV')?.addEventListener('click', () => vehicleForm(v, v.customer_id, () => router()));
  $('#roV')?.addEventListener('click', () => createRO(v.customer_id, v.id));
}

/* ---------------- settings ---------------- */
/* ---------------- settings: a simple menu, one plain page per topic ---------------- */
let DRIVE_ST = null;
const ICONS = {
  drive: '<path d="M8.5 3h7l6 10.5-3.5 6H5.5L2 13.5z"/><path d="M8.5 3 15 13.5H2M15.5 3 9 13.5M12 13.5l3.5 6"/>',
  cloud: '<path d="M7 18h10a4 4 0 0 0 .6-7.96A6 6 0 0 0 6.1 9.2 4.5 4.5 0 0 0 7 18z"/>',
  shop: '<path d="M3 10l1.5-5h15L21 10M4 10v10h16V10M3 10h18M9 20v-6h6v6"/>',
  look: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h6M9 16h6"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6v2M12 16v2"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  bell: '<path d="M6 17V11a6 6 0 1112 0v6l2 2H4zM10 21h4"/>',
  check: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 9l2 2 4-4M8 15h8"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  save: '<path d="M5 3h11l3 3v15H5zM8 3v6h8V3M8 21v-7h8v7"/>',
  moon: '<path d="M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z"/>',
  flask: '<path d="M9 3h6M10 3v6L4.5 19a1.5 1.5 0 001.3 2h12.4a1.5 1.5 0 001.3-2L14 9V3M7 15h10"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'
};
const ico = n => `<svg class="set-ico" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;
const SHOP_PAGES = ['services', 'shop', 'look', 'prices', 'reminders', 'inspection'];

function setPage(title, intro, body) {
  return `<div class="set-page">
    <a class="set-back" href="#/settings">← All settings</a>
    <h1>${title}</h1>${intro ? `<p class="set-intro">${intro}</p>` : ''}
    <div class="stack" style="gap:16px">${body}</div></div>`;
}
const fld = (s, k, label, attrs = '', hint = '') => `<div class="field"><label for="s_${k}">${label}</label><input class="input" id="s_${k}" name="${k}" value="${esc(s[k] ?? '')}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
const sel = (s, k, label, opts, hint = '') => `<div class="field"><label for="s_${k}">${label}</label><select class="input" id="s_${k}" name="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(s[k]) === v ? 'selected' : ''}>${t}</option>`).join('')}</select>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
const saveBar = (label = 'Save changes') => `<div class="set-save"><button class="btn primary">${label}</button></div>`;
const formData = form => Object.fromEntries(new FormData(form));

function convertDistances(s, to) {
  const k = to === 'km' ? 1.609344 : 1 / 1.609344;
  const iv = String(s.service_intervals || '').split(/\r?\n/).map(line => {
    const p = line.split('|'); if (p.length < 3 || !Number(p[2])) return line;
    p[2] = ' ' + (Math.round(Number(p[2]) * k / 500) * 500 || Math.round(Number(p[2]) * k)) + ' ';
    return p.join('|');
  }).join('\n');
  return { distance_unit: to, service_intervals: iv, avg_miles_per_day: String(Math.round(Number(s.avg_miles_per_day || 0) * k) || s.avg_miles_per_day || '') };
}
async function saveSettings(body, msg = 'Saved') {
  await api('/settings', { method: 'PUT', body }); await loadSettings(); toast(msg);
}

async function renderSettings(page) {
  if (!ME.local) return renderRemoteMore();
  const [s, sy] = await Promise.all([api('/settings'), api('/sync/status')]);
  const client = sy.role === 'client';
  const pages = { account: setAccount, drive: setDrive, services: setServices, shop: setShop, look: setLook, prices: setPrices, messages: setMessages, reminders: setReminders, inspection: setInspection, devices: setDevices, backups: setBackups, screen: setScreen, test: setTest };
  if (STANDALONE()) delete pages.test;
  if (PHONE()) delete pages.devices;
  if (!page || !pages[page]) { DRIVE_ST = await api('/drive/status').catch(() => null); return setHome(s, sy); }
  await pages[page](s, sy);
  if (client && SHOP_PAGES.includes(page)) {
    $$('.set-page input, .set-page select, .set-page textarea, .set-page button:not(.keep), .set-page label.btn').forEach(el => { el.disabled = true; el.classList.add('is-off'); });
    $('.set-page h1').insertAdjacentHTML('afterend', '<div class="banner">These settings come from your main shop computer. Change them there and they’ll update here automatically.</div>');
  }
}

function renderRemoteMore() {
  view.innerHTML = setPage('More', `You’re signed in to <strong>${esc(SETTINGS.shop_name)}</strong> from this device${ME.canEdit ? '' : ' (view only)'}.`, `
    <a class="set-row card" href="#/reminders">${ico('bell')}<span><strong>Service reminders</strong><span>Customers due for an oil change or other service</span></span><b>›</b></a>
    <section class="card pad stack" style="gap:10px"><h2 class="set-h">Light or dark screen</h2>${themePicker('seg')}</section>
    <div class="small muted">Shop settings can only be changed on the shop computer. Tip: use your browser’s “Add to Home Screen” to keep this handy.</div>
    <div><button class="btn" id="logout">Sign out of this device</button></div>`).replace('← All settings', '');
  $('.set-back')?.remove();
  $('#logout').onclick = async () => { await api('/logout', { method: 'POST' }); location.hash = '#/login'; location.reload(); };
}

async function setHome(s, sy) {
  const lines = String(s.service_intervals || '').split(/\r?\n/).filter(l => l.trim()).length;
  const checks = String(s.inspection_template || '').split(/\r?\n/).filter(l => l.trim()).length;
  const tax = [s.tax1_label && `${s.tax1_label} ${Number(s.tax_rate)}%`, s.tax2_label && `${s.tax2_label} ${Number(s.tax2_rate)}%`].filter(Boolean).join(' + ') || 'No tax';
  const email = !!s.smtp_host, sms = !!s.twilio_sid;
  const style = (InvoiceStyles.list.find(x => x.id === (s.invoice_style || 'classic')) || {}).name || 'Classic';
  const theme = { system: 'Automatic', light: 'Light', dark: 'Dark' }[getThemePref()] || 'Automatic';
  const row = (id, icon, title, sub, flag = '') => `<a class="set-row" href="#/settings/${id}">${ico(icon)}<span><strong>${title}</strong><span>${sub}</span></span>${flag}<b aria-hidden="true">›</b></a>`;
  const todo = t => `<em class="set-flag">${t}</em>`;
  const msgSub = PHONE() ? 'Wording for invoice and reminder messages' : email || sms ? [email ? 'Email is set up' : 'Email not set up', sms ? 'texting is set up' : 'texting not set up'].join(' · ') : 'Send invoices and reminders by email or text';
  const cl = ME.cloud || {};
  const acctSub = ME.testMode ? 'Off while test mode is on' : cl.signedIn ? `Signed in as ${esc(cl.login)} · ${cl.last_error ? 'not synced right now' : 'synced ' + ago(cl.last_ok)}` : 'Sign in so every computer and phone has every invoice';
  const acctFlag = ME.testMode ? '' : cl.signedIn ? (cl.last_error && cl.state !== 'offline' ? todo('Check') : '') : todo('Set up');
  const devSub = s.remote_enabled ? 'On · phones on the shop Wi-Fi can look at invoices' : 'Off';
  view.innerHTML = `<div class="set-page">
    <h1>Settings</h1>
    <p class="set-intro">Pick what you want to change. Everything saves on its own page.</p>
    <div class="set-group show-sm-block"><div class="set-list card">${`<a class="set-row" href="#/reminders">${ico('cal')}<span><strong>Service reminders list</strong><span>Customers due for an oil change or other service</span></span><b aria-hidden="true">›</b></a>`}</div></div>
    <div class="set-group"><h2>Your shop</h2><div class="set-list card">
      ${row('shop', 'shop', 'Shop details &amp; logo', esc([s.shop_name, s.shop_phone].filter(Boolean).join(' · ') || 'Name, phone, address and logo'), s.shop_name && s.shop_name !== 'My Auto Repair' ? '' : todo('Start here'))}
      ${row('prices', 'money', 'Prices &amp; taxes', `${money(s.labor_rate)}/hr ${LAB().toLowerCase()} · ${esc(tax)}`)}
      ${row('services', 'tag', 'Flat-rate services', flatServices().length ? `${flatServices().length} saved · ${esc(flatServices().slice(0, 2).map(x => x.name).join(', '))}${flatServices().length > 2 ? '…' : ''}` : 'Set prices for jobs like oil changes and tire swaps', flatServices().length ? '' : todo('New'))}
      ${row('look', 'look', 'How invoices look', `${esc(style)} style${s.shop_logo ? ' · with your logo' : ''}`)}
    </div></div>
    <div class="set-group"><h2>Customers</h2><div class="set-list card">
      ${row('messages', 'chat', 'Email &amp; text messages', msgSub, PHONE() || email || sms ? '' : todo('Not set up'))}
      ${row('reminders', 'bell', 'Service reminder rules', `${lines} service${lines === 1 ? '' : 's'} · remind ${Number(s.reminder_lead_days) || 0} days ahead`)}
      ${row('inspection', 'check', 'Inspection checklist', `${checks} thing${checks === 1 ? '' : 's'} to check`)}
    </div></div>
    <div class="set-group"><h2>Account</h2><div class="set-list card">
      ${row('account', 'cloud', 'Account &amp; online sync', acctSub, acctFlag)}
      ${DRIVE_ST && DRIVE_ST.available ? row('drive', 'drive', 'Google Drive', DRIVE_ST.connected ? `${esc(DRIVE_ST.email || 'Connected')} · ${DRIVE_ST.backup.last ? 'backed up ' + ago(DRIVE_ST.backup.last) : 'no backup yet'}` : 'Daily backups and invoice PDFs in your Google Drive',
        DRIVE_ST.connected ? (DRIVE_ST.backup.error || DRIVE_ST.pdf.error ? todo('Check') : '') : todo('New')) : ''}
    </div></div>
    <div class="set-group"><h2>This ${PHONE() ? 'phone' : 'computer'}</h2><div class="set-list card">
      ${PHONE() ? '' : row('devices', 'phone', 'Look at invoices from a phone’s browser', devSub)}
      ${row('backups', 'save', 'Backups', cl.signedIn ? 'Your online account keeps a copy too · you can also save one' : PHONE() ? 'Save a copy of everything on this phone' : 'A copy is saved automatically every day', PHONE() && !cl.signedIn && backupDue() ? todo('Back up') : '')}
      ${row('screen', 'moon', 'Light or dark screen', theme)}
      ${STANDALONE() ? '' : row('test', 'flask', 'Test mode', ME.testMode ? 'On now — you’re using practice data' : 'Practice with made-up customers and invoices', ME.testMode ? todo('On') : '')}
    </div></div></div>`;
}

/* ----- Shop details & logo ----- */
function logoBox(s) {
  return `<section class="card pad stack" style="gap:12px">
    <h2 class="set-h">Logo</h2>
    <div class="row" style="gap:16px;align-items:center">
      <div class="logo-prev">${s.shop_logo ? `<img src="${esc(s.shop_logo)}" alt="Shop logo">` : '<span class="small" style="color:#6B7280">No logo yet</span>'}</div>
      <div class="stack" style="gap:6px">
        <label class="btn dark" style="cursor:pointer">${s.shop_logo ? 'Choose a different logo' : 'Choose a logo picture'}<input type="file" id="logoIn" accept="image/png,image/jpeg,image/webp" class="sr"></label>
        ${s.shop_logo ? '<button class="btn sm danger" id="logoDel" type="button">Remove logo</button>' : ''}
        <span class="hint">A PNG or JPG picture. Extra white space around it is trimmed for you.</span>
      </div>
    </div></section>`;
}
async function setShop(s) {
  view.innerHTML = setPage('Shop details &amp; logo', 'This is printed at the top of every invoice and estimate.', `
    <form class="card pad stack" id="shopF" style="gap:14px">
      <div class="grid2" style="gap:12px">${fld(s, 'shop_name', 'Shop name')}${fld(s, 'shop_phone', 'Phone number', 'inputmode="tel"')}${fld(s, 'shop_email', 'Email address', 'inputmode="email"')}${fld(s, 'shop_website', 'Website', '', 'Leave blank if you don’t have one.')}</div>
      ${fld(s, 'shop_address', 'Address')}
      ${sel(s, 'distance_unit', 'Odometer readings in', [['km', 'Kilometres'], ['mi', 'Miles']])}
      ${saveBar()}
    </form>
    ${logoBox(s)}`);
  $('#shopF').onsubmit = async e => {
    e.preventDefault(); const b = formData(e.target);
    if (b.distance_unit !== (s.distance_unit || 'mi')) Object.assign(b, convertDistances(s, b.distance_unit));
    await saveSettings(b, 'Shop details saved'); router();
  };
  wireStyleCard();
}

/* ----- Flat-rate services ----- */
async function setServices(s) {
  let list = []; try { list = JSON.parse(s.flat_rate_services || '[]'); } catch {}
  const rowHtml = (x = { taxable: true }) => `<div class="ed-row svc">
      <div class="field"><label>Service name</label><input class="input" data-k="name" value="${esc(x.name || '')}" placeholder="e.g. Oil change package"></div>
      <div class="field"><label>Price ($)</label><input class="input" data-k="price" value="${x.price != null && x.price !== '' ? esc(Number(x.price).toFixed(2)) : ''}" inputmode="decimal" placeholder="0.00"></div>
      <div class="field wide"><label>What’s included (printed on the invoice)</label><input class="input" data-k="details" value="${esc(x.details || '')}" placeholder="e.g. Up to 5 L synthetic oil, filter, top-ups"></div>
      <div class="field"><label>Your cost ($)</label><input class="input" data-k="cost" value="${Number(x.cost) ? esc(Number(x.cost).toFixed(2)) : ''}" inputmode="decimal" placeholder="Optional"></div>
      <label class="check svc-tax"><input type="checkbox" data-k="taxable" ${x.taxable !== false ? 'checked' : ''}> Charge tax</label>
      <div class="svc-tools"><button type="button" class="btn sm" data-mv="-1" aria-label="Move up">↑</button><button type="button" class="btn sm" data-mv="1" aria-label="Move down">↓</button><button type="button" class="btn sm danger ed-del">Remove</button></div>
    </div>`;
  view.innerHTML = setPage('Flat-rate services', 'Jobs you always charge one set price for, like an oil change package or a tire swap. Tap <strong>+ Service</strong> on any repair order to add one in a single tap — no need to split it into parts and labour.', `
    <form class="stack" id="svcF" style="gap:16px">
      <div id="svcRows" class="stack" style="gap:12px">${list.length ? list.map(rowHtml).join('') : ''}</div>
      <div class="card pad empty-svc" id="svcEmpty" ${list.length ? 'hidden' : ''}>No services saved yet. Add your first one below — you can change prices any time.</div>
      <div class="row" style="gap:8px"><button type="button" class="btn" id="svcAdd">+ Add a service</button></div>
      <div class="hint">“Your cost” is never shown to customers. It’s only used to work out your profit. Changing a price here doesn’t change orders you’ve already written.</div>
      ${saveBar()}
    </form>`);
  const box = $('#svcRows');
  const sync = () => { $('#svcEmpty').hidden = !!box.children.length; };
  $('#svcAdd').onclick = () => { box.insertAdjacentHTML('beforeend', rowHtml()); sync(); box.lastElementChild.querySelector('input').focus(); };
  box.addEventListener('click', e => {
    const r = e.target.closest('.ed-row'); if (!r) return;
    if (e.target.closest('.ed-del')) { r.remove(); sync(); }
    const mv = e.target.closest('[data-mv]');
    if (mv) { if (mv.dataset.mv === '-1' && r.previousElementSibling) box.insertBefore(r, r.previousElementSibling); else if (mv.dataset.mv === '1' && r.nextElementSibling) box.insertBefore(r.nextElementSibling, r); }
  });
  $('#svcF').onsubmit = async e => {
    e.preventDefault();
    const out = [];
    for (const r of $$('.ed-row', box)) {
      const g = k => r.querySelector(`[data-k="${k}"]`);
      const name = g('name').value.trim(); if (!name) continue;
      const price = Number(String(g('price').value).replace(/[$,\s]/g, ''));
      if (!Number.isFinite(price) || price < 0) { g('price').focus(); return toast(`Check the price for “${name}”`); }
      out.push({ name, price: r2(price), details: g('details').value.trim(), cost: r2(Number(String(g('cost').value).replace(/[$,\s]/g, '')) || 0), taxable: g('taxable').checked });
    }
    await saveSettings({ flat_rate_services: JSON.stringify(out) }, out.length ? `${out.length} service${out.length === 1 ? '' : 's'} saved` : 'Saved'); router();
  };
}

/* ----- How invoices look ----- */
async function setLook(s) {
  view.innerHTML = setPage('How invoices look', 'Tap a style to use it for every printed and emailed invoice. You can still switch styles on any single invoice when you print it.', `
    ${styleCard(s)}
    <form class="card pad stack" id="lookF" style="gap:14px">
      <h2 class="set-h">Lines on the invoice</h2>
      <div class="stack" style="gap:8px">
        <label class="check"><input type="radio" name="invoice_layout" value="grouped" ${s.invoice_layout !== 'list' ? 'checked' : ''}> <span><strong>Grouped into ${LAB()} and Parts</strong> (clearest for customers) — separate sections for services, ${LAB().toLowerCase()}, parts and shop supplies, each with its own subtotal</span></label>
        <label class="check"><input type="radio" name="invoice_layout" value="list" ${s.invoice_layout === 'list' ? 'checked' : ''}> <span><strong>In the order you entered them</strong> — one list, with a ${LAB()} / Part / Fee label on every line</span></label>
      </div>
      <h2 class="set-h" style="margin-top:8px">Words printed on every invoice</h2>
      <div class="field"><label for="s_warranty_text">Warranty</label><textarea class="input" id="s_warranty_text" name="warranty_text" rows="3">${esc(s.warranty_text)}</textarea><span class="hint">For example: 12 months / 20,000 km on parts and labour.</span></div>
      ${fld(s, 'invoice_footer', 'Thank-you line at the bottom', '', 'For example: Thanks for your business!')}
      ${saveBar()}
    </form>
    ${s.shop_logo ? '' : '<div class="small muted">Want your logo on invoices? Add it in <a href="#/settings/shop">Shop details &amp; logo</a>.</div>'}`);
  wireStyleCard();
  $('#lookF').onsubmit = async e => { e.preventDefault(); await saveSettings(formData(e.target), 'Saved'); };
}

/* ----- Prices & taxes ----- */
const CA_PROV = {
  AB: ['Alberta', 'GST', 5, '', 0], BC: ['British Columbia', 'GST', 5, 'PST', 7], MB: ['Manitoba', 'GST', 5, 'RST', 7],
  NB: ['New Brunswick', 'HST', 15, '', 0], NL: ['Newfoundland and Labrador', 'HST', 15, '', 0], NT: ['Northwest Territories', 'GST', 5, '', 0],
  NS: ['Nova Scotia', 'HST', 14, '', 0], NU: ['Nunavut', 'GST', 5, '', 0], ON: ['Ontario', 'HST', 13, '', 0],
  PE: ['Prince Edward Island', 'HST', 15, '', 0], QC: ['Quebec', 'GST', 5, 'QST', 9.975], SK: ['Saskatchewan', 'GST', 5, 'PST', 6],
  YT: ['Yukon', 'GST', 5, '', 0]
};
async function setPrices(s) {
  const L = LAB().toLowerCase();
  view.innerHTML = setPage('Prices &amp; taxes', 'These are filled in for you on new repair orders. You can still change them on any order.', `
    <form class="stack" id="priceF" style="gap:16px">
      <section class="card pad stack" style="gap:14px">
        <h2 class="set-h">Your prices</h2>
        <div class="grid2" style="gap:12px">
          ${fld(s, 'labor_rate', `${LAB()} rate (dollars per hour)`, 'inputmode="decimal"')}
          ${fld(s, 'parts_markup', 'Parts markup (%)', 'inputmode="decimal"', 'Added to your cost when you enter a part. 0 means sell at cost.')}
        </div>
      </section>
      <section class="card pad stack" style="gap:14px">
        <h2 class="set-h">Taxes</h2>
        <div class="grid2" style="gap:12px">
          ${sel(s, 'country', 'Country', [['CA', 'Canada'], ['US', 'United States']])}
          <div class="field" id="provField" ${s.country === 'CA' ? '' : 'hidden'}><label for="s_province">Province or territory</label><select class="input" id="s_province" name="province"><option value="">Choose…</option>${Object.entries(CA_PROV).map(([k, v]) => `<option value="${k}" ${s.province === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
        </div>
        <div class="tax-sum" id="taxSum"></div>
        ${fld(s, 'tax_number', 'Your tax number (printed on invoices)', 'placeholder="e.g. 123456789 RT0001"', 'Your GST/HST registration number. Leave blank if you don’t have one.')}
        ${sel(s, 'labor_taxable', `Charge tax on ${L}?`, [['1', 'Yes'], ['0', 'No — only on parts and fees']])}
        <details class="more"><summary>Change tax names or rates by hand</summary>
          <div class="stack" style="gap:12px;margin-top:12px">
            <div class="grid2" style="gap:12px">${fld(s, 'tax1_label', 'Tax name')}${fld(s, 'tax_rate', 'Tax rate (%)', 'inputmode="decimal"')}
              ${fld(s, 'tax2_label', 'Second tax name', '', 'Leave blank if there’s only one tax.')}${fld(s, 'tax2_rate', 'Second tax rate (%)', 'inputmode="decimal"')}</div>
            ${sel(s, 'tax2_labor', `Charge the second tax on ${L}?`, [['1', 'Yes'], ['0', 'No — only on parts and fees']])}
            ${fld(s, 'tax_number_label', 'Words printed before your tax number', 'placeholder="e.g. GST #"')}
          </div></details>
        <div class="hint">Picking a province fills in its current rates (from the CRA, 2026). Check with your accountant if you’re unsure. Orders you’ve already made keep the rates they had.</div>
      </section>
      <section class="card pad stack" style="gap:14px">
        <details class="more"><summary>More options</summary>
          <div class="stack" style="gap:12px;margin-top:12px">
            <div class="grid2" style="gap:12px">
              ${fld(s, 'next_number', 'Number for the next new order', 'inputmode="numeric"', 'Orders count up from here.')}
              ${fld(s, 'labor_cost_rate', `What ${L} costs you per hour`, 'inputmode="decimal"', 'Your tech’s pay. Only used to show your profit — never printed.')}
            </div>
            ${fld(s, 'shop_fee_label', 'Name of the shop supplies fee', '', 'Used when you tap “+ Fee” on an order.')}
          </div></details>
      </section>
      ${saveBar()}
    </form>`);
  const f = $('#priceF'), v = (n, x) => { const el = f.elements[n]; if (el) el.value = x; };
  const sum = () => {
    const t1 = f.elements.tax1_label.value, r1 = Number(f.elements.tax_rate.value) || 0, t2 = f.elements.tax2_label.value, r2 = Number(f.elements.tax2_rate.value) || 0;
    $('#taxSum').innerHTML = (t1 || r1) ? `Invoices will charge <strong>${esc(t1 || 'Tax')} ${r1}%</strong>${t2 ? ` plus <strong>${esc(t2)} ${r2}%</strong>` : ''}.` : 'Invoices won’t charge any tax.';
  };
  const applyProvince = code => {
    const p = CA_PROV[code]; if (!p) return;
    v('tax1_label', p[1]); v('tax_rate', p[2]); v('tax2_label', p[3]); v('tax2_rate', p[4]); v('tax2_labor', '1');
    v('tax_number_label', code === 'QC' ? 'GST # / QST #' : p[1] === 'HST' ? 'HST #' : 'GST #'); sum();
  };
  f.elements.country.onchange = e => {
    const ca = e.target.value === 'CA'; $('#provField').hidden = !ca;
    if (ca) { v('labor_taxable', '1'); if (f.elements.province.value) applyProvince(f.elements.province.value); else f.elements.province.focus(); }
    else { v('tax1_label', 'Sales tax'); v('tax2_label', ''); v('tax2_rate', '0'); v('tax_number_label', ''); sum(); }
  };
  f.elements.province.onchange = e => applyProvince(e.target.value);
  f.addEventListener('input', e => { if (/tax/.test(e.target.name)) sum(); });
  sum();
  f.onsubmit = async e => {
    e.preventDefault(); const b = formData(f);
    const want = b.country === 'CA' ? 'km' : 'mi';
    if (b.country !== s.country && (s.distance_unit || 'mi') !== want) Object.assign(b, convertDistances(s, want));
    await saveSettings(b, 'Prices and taxes saved'); router();
  };
}

/* ----- Email & text ----- */
const PLACEHOLDERS = [['{name}', 'Customer name'], ['{vehicle}', 'Vehicle'], ['{number}', 'Invoice number'], ['{total}', 'Total'], ['{balance}', 'Amount owing'], ['{services}', 'Services due'], ['{shop}', 'Shop name'], ['{shop_phone}', 'Shop phone']];
const PROVIDERS = { gmail: ['smtp.gmail.com', '587', '0'], outlook: ['smtp-mail.outlook.com', '587', '0'], m365: ['smtp.office365.com', '587', '0'], yahoo: ['smtp.mail.yahoo.com', '465', '1'] };
function guessProvider(host) { return Object.keys(PROVIDERS).find(k => PROVIDERS[k][0] === host) || (host ? 'other' : ''); }
async function setMessages(s) {
  const tpl = (k, label, rows, hint) => `<div class="field"><label for="s_${k}">${label}</label><textarea class="input tpl" id="s_${k}" name="${k}" rows="${rows}">${esc(s[k])}</textarea><span class="hint">${hint}</span>
    <div class="chips" data-for="s_${k}">${PLACEHOLDERS.map(([p, t]) => `<button type="button" class="chip" data-ins="${p}">+ ${t}</button>`).join('')}</div></div>`;
  const prov = guessProvider(s.smtp_host);
  const wording = `<form class="card pad stack" id="tplF" style="gap:16px">
      <h2 class="set-h">What the messages say</h2>
      <div class="hint">Tap a grey button to drop in details like the customer’s name. They’re filled in for each customer when the message is sent.</div>
      ${tpl('email_body', 'Invoice email', 5, 'Sent with the invoice PDF attached.')}
      ${tpl('sms_body', 'Invoice text message', 2, 'Keep it short — texts over 160 characters cost more.')}
      ${tpl('reminder_sms_body', 'Service reminder', 2, 'Used for both email and text reminders.')}
      ${saveBar()}
    </form>`;
  if (PHONE()) {
    view.innerHTML = setPage('Messages', 'On this phone, Send opens your own email or messages app with everything filled in.', wording);
  } else {
    view.innerHTML = setPage('Email &amp; text messages', 'Set these up once to send invoices, estimates and service reminders straight from the app. Passwords are kept encrypted on this computer.', `
      <form class="card pad stack" id="emailF" style="gap:14px">
        <div class="li-top"><h2 class="set-h">Email</h2>${s.smtp_host ? '<span class="pill completed">Set up</span>' : '<span class="pill estimate">Not set up</span>'}</div>
        <div class="field"><label for="prov">Who provides your email?</label><select class="input" id="prov">
          <option value="" ${!prov ? 'selected' : ''}>Choose…</option><option value="gmail" ${prov === 'gmail' ? 'selected' : ''}>Gmail</option><option value="outlook" ${prov === 'outlook' ? 'selected' : ''}>Outlook.com / Hotmail</option>
          <option value="m365" ${prov === 'm365' ? 'selected' : ''}>Microsoft 365 (work email)</option><option value="yahoo" ${prov === 'yahoo' ? 'selected' : ''}>Yahoo</option><option value="other" ${prov === 'other' ? 'selected' : ''}>Something else</option></select></div>
        <div class="grid2" style="gap:12px">
          <div class="field"><label for="s_smtp_user">Your email address</label><input class="input" id="s_smtp_user" name="smtp_user" value="${esc(s.smtp_user)}" inputmode="email" autocomplete="off"></div>
          <div class="field"><label for="s_smtp_pass">App password</label><input class="input" id="s_smtp_pass" type="password" autocomplete="new-password" placeholder="${s.smtp_pass_set ? 'Saved — type to change' : ''}"><span class="hint" id="passHelp"></span></div>
        </div>
        <details class="more" ${prov === 'other' ? 'open' : ''} id="smtpMore"><summary>Server details (only for “Something else”)</summary>
          <div class="grid2" style="gap:12px;margin-top:12px">
            ${fld(s, 'smtp_host', 'Outgoing mail server', 'placeholder="smtp.example.com"')}${fld(s, 'smtp_port', 'Port', 'inputmode="numeric"')}
            ${sel(s, 'smtp_secure', 'Security', [['0', 'STARTTLS (usually port 587)'], ['1', 'SSL/TLS (usually port 465)']])}
            ${fld(s, 'smtp_from', 'Send from (if different)', '', 'Leave blank to use your email address.')}
          </div></details>
        ${saveBar('Save email')}
      </form>
      <form class="card pad stack" id="smsF" style="gap:14px">
        <div class="li-top"><h2 class="set-h">Text messages</h2>${s.twilio_sid ? '<span class="pill completed">Set up</span>' : '<span class="pill estimate">Not set up</span>'}</div>
        <div class="hint">Texting goes through a Twilio account (twilio.com). Once you sign up, Twilio shows these three things on your account dashboard.</div>
        <div class="grid2" style="gap:12px">
          ${fld(s, 'twilio_sid', 'Account SID', 'autocomplete="off" placeholder="Starts with AC"')}
          <div class="field"><label for="s_twilio_token">Auth token</label><input class="input" id="s_twilio_token" type="password" autocomplete="new-password" placeholder="${s.twilio_token_set ? 'Saved — type to change' : ''}"></div>
          ${fld(s, 'twilio_from', 'Your Twilio phone number', 'placeholder="+17805550100"')}
        </div>
        ${saveBar('Save texting')}
      </form>
      <section class="card pad stack" style="gap:12px">
        <h2 class="set-h">Try it</h2>
        <div class="row" style="gap:8px;align-items:flex-end">
          <div class="field" style="flex:1 1 220px"><label for="testTo">Send a test message to</label><input class="input" id="testTo" placeholder="Your email or mobile number"></div>
          <button type="button" class="btn" id="testEmail">Send test email</button><button type="button" class="btn" id="testSms">Send test text</button>
        </div>
      </section>
      ${wording}`);
    const help = { gmail: 'Gmail needs an “app password”, not your normal password: Google Account → Security → 2-Step Verification → App passwords.', outlook: 'Use your normal password, or an app password if you use two-step sign-in.', m365: 'Ask whoever manages your work email to allow “SMTP AUTH”, then use your normal password.', yahoo: 'Yahoo needs an app password: Account Security → Generate app password.', other: 'Your email provider’s help pages list these server details.' };
    const pickProv = () => { const p = $('#prov').value; $('#passHelp').textContent = help[p] || ''; $('#smtpMore').open = p === 'other'; const d = PROVIDERS[p]; if (d) { $('#s_smtp_host').value = d[0]; $('#s_smtp_port').value = d[1]; $('#s_smtp_secure').value = d[2]; } };
    $('#prov').onchange = pickProv; $('#passHelp').textContent = help[prov] || '';
    $('#emailF').onsubmit = async e => {
      e.preventDefault(); const b = formData(e.target);
      if (!b.smtp_host) return toast('Choose who provides your email first');
      if (!b.smtp_from) b.smtp_from = b.smtp_user;
      await api('/settings', { method: 'PUT', body: b });
      if ($('#s_smtp_pass').value) await api('/settings/secrets', { method: 'PUT', body: { smtp_pass: $('#s_smtp_pass').value } });
      await loadSettings(); toast('Email saved'); router();
    };
    $('#smsF').onsubmit = async e => {
      e.preventDefault(); await api('/settings', { method: 'PUT', body: formData(e.target) });
      if ($('#s_twilio_token').value) await api('/settings/secrets', { method: 'PUT', body: { twilio_token: $('#s_twilio_token').value } });
      await loadSettings(); toast('Texting saved'); router();
    };
    const test = channel => async () => {
      const to = $('#testTo').value.trim(); if (!to) return toast('Type where to send the test');
      try { await api('/messaging/test', { method: 'POST', body: { channel, to } }); toast('Test sent'); } catch (err) { toast(err.message); }
    };
    $('#testEmail').onclick = test('email'); $('#testSms').onclick = test('sms');
  }
  $$('.chips').forEach(c => c.addEventListener('click', e => {
    const b = e.target.closest('[data-ins]'); if (!b) return;
    const ta = $('#' + c.dataset.for), p = ta.selectionStart ?? ta.value.length;
    ta.value = ta.value.slice(0, p) + b.dataset.ins + ta.value.slice(ta.selectionEnd ?? p); ta.focus(); ta.selectionStart = ta.selectionEnd = p + b.dataset.ins.length;
  }));
  $('#tplF').onsubmit = async e => { e.preventDefault(); await saveSettings(formData(e.target), 'Message wording saved'); };
}

/* ----- Service reminder rules ----- */
async function setReminders(s) {
  const D = DU() === 'km' ? 'km' : 'miles';
  const rows = String(s.service_intervals || '').split(/\r?\n/).map(l => l.split('|').map(x => x.trim())).filter(p => p[0]);
  const rowHtml = (r = []) => `<div class="ed-row rem">
      <div class="field"><label>Service</label><input class="input" data-k="0" value="${esc(r[0] || '')}" placeholder="e.g. Oil change"></div>
      <div class="field"><label>Every (${D})</label><input class="input" data-k="2" value="${esc(r[2] || '')}" inputmode="numeric"></div>
      <div class="field"><label>or every (months)</label><input class="input" data-k="3" value="${esc(r[3] || '')}" inputmode="numeric"></div>
      <div class="field wide"><label>Invoice lines that count as this service</label><input class="input" data-k="1" value="${esc(r[1] || '')}" placeholder="Words separated by commas"></div>
      <button type="button" class="btn sm danger ed-del" aria-label="Remove this service">Remove</button></div>`;
  view.innerHTML = setPage('Service reminder rules', 'The app looks at past invoices to see when each car last had a service here, then lists customers who are due on the reminders page.', `
    <form class="stack" id="remF" style="gap:16px">
      <section class="card pad stack" style="gap:12px">
        <div class="grid2" style="gap:12px">
          ${fld(s, 'reminder_lead_days', 'Show customers this many days before they’re due', 'inputmode="numeric"')}
          ${fld(s, 'avg_miles_per_day', `If we don’t know, guess a car drives this many ${D} a day`, 'inputmode="numeric"')}
        </div>
      </section>
      <section class="card pad stack" style="gap:12px">
        <h2 class="set-h">Services to remind about</h2>
        <div class="hint">A car is due when it reaches the distance or the months, whichever comes first. Leave either blank to ignore it.</div>
        <div id="remRows" class="stack" style="gap:10px">${rows.map(rowHtml).join('')}</div>
        <div><button type="button" class="btn" id="remAdd">+ Add a service</button></div>
      </section>
      ${saveBar()}
      <div class="small muted"><a href="#/reminders">See who’s due now →</a></div>
    </form>`);
  $('#remAdd').onclick = () => { $('#remRows').insertAdjacentHTML('beforeend', rowHtml()); $('#remRows .ed-row:last-child input').focus(); };
  $('#remRows').addEventListener('click', e => { if (e.target.closest('.ed-del')) e.target.closest('.ed-row').remove(); });
  $('#remF').onsubmit = async e => {
    e.preventDefault();
    const iv = $$('#remRows .ed-row').map(r => { const g = k => r.querySelector(`[data-k="${k}"]`).value.replace(/\|/g, '/').trim(); return g(0) ? [g(0), g(1) || g(0).toLowerCase(), g(2), g(3)].join(' | ') : ''; }).filter(Boolean).join('\n');
    await saveSettings({ reminder_lead_days: e.target.elements.reminder_lead_days.value, avg_miles_per_day: e.target.elements.avg_miles_per_day.value, service_intervals: iv }, 'Reminder rules saved'); router();
  };
}

/* ----- Inspection checklist ----- */
async function setInspection(s) {
  const groups = [];
  String(s.inspection_template || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => {
    const [a, b] = l.split('|').map(x => x.trim()); const sec = b ? a : 'General', item = b || a;
    let g = groups.find(x => x.name === sec); if (!g) groups.push(g = { name: sec, items: [] }); g.items.push(item);
  });
  const itemHtml = t => `<div class="ed-item"><input class="input" value="${esc(t)}" aria-label="Item"><button type="button" class="btn sm danger ed-del" aria-label="Remove">✕</button></div>`;
  const groupHtml = g => `<section class="card pad stack ed-group" style="gap:10px">
      <div class="row" style="gap:8px;align-items:center"><input class="input ed-gname" value="${esc(g.name)}" aria-label="Section name" placeholder="Section name, e.g. Brakes"><button type="button" class="btn sm danger ed-gdel">Remove section</button></div>
      <div class="ed-items stack" style="gap:6px">${g.items.map(itemHtml).join('')}</div>
      <div><button type="button" class="btn sm ed-iadd">+ Add item</button></div></section>`;
  view.innerHTML = setPage('Inspection checklist', 'These are the things listed when you start an inspection on a repair order. Each one gets marked good, needs attention or urgent.', `
    <form class="stack" id="inspF" style="gap:16px">
      <div id="inspGroups" class="stack" style="gap:16px">${groups.map(groupHtml).join('')}</div>
      <div><button type="button" class="btn" id="gAdd">+ Add a section</button></div>
      ${saveBar()}
    </form>`);
  const box = $('#inspGroups');
  $('#gAdd').onclick = () => { box.insertAdjacentHTML('beforeend', groupHtml({ name: '', items: [''] })); box.lastElementChild.querySelector('.ed-gname').focus(); };
  box.addEventListener('click', e => {
    if (e.target.closest('.ed-iadd')) { const it = e.target.closest('.ed-group').querySelector('.ed-items'); it.insertAdjacentHTML('beforeend', itemHtml('')); it.lastElementChild.querySelector('input').focus(); }
    else if (e.target.closest('.ed-gdel')) { if (confirm('Remove this whole section?')) e.target.closest('.ed-group').remove(); }
    else if (e.target.closest('.ed-del')) e.target.closest('.ed-item').remove();
  });
  $('#inspF').onsubmit = async e => {
    e.preventDefault();
    const lines = [];
    $$('.ed-group', box).forEach(g => { const n = g.querySelector('.ed-gname').value.replace(/\|/g, '/').trim() || 'General'; $$('.ed-item input', g).forEach(i => { const t = i.value.replace(/\|/g, '/').trim(); if (t) lines.push(`${n} | ${t}`); }); });
    await saveSettings({ inspection_template: lines.join('\n') }, 'Checklist saved'); router();
  };
}

/* ----- Phones & other computers ----- */
async function setDevices(s, sy) {
  const net = await api('/network');
  view.innerHTML = setPage('Look at invoices from a phone’s browser', 'For a quick look from any phone or tablet at the shop, without installing anything. To keep a full copy on the Android app or another computer, use <a href="#/settings/account">Account &amp; online sync</a> instead.', `
    <section class="card pad stack" style="gap:12px">
      <div class="li-top"><h2 class="set-h">Phone browser access</h2>${s.remote_enabled ? '<span class="pill completed">On</span>' : '<span class="pill estimate">Off</span>'}</div>
      <div class="hint">Set a PIN, then open the address below in the web browser on any phone or tablet connected to the shop Wi-Fi. It shows what’s on this computer — nothing is stored on the phone.</div>
      <div class="row" style="align-items:flex-end;gap:10px">
        <div class="field" style="flex:1 1 200px"><label for="pin">${s.remote_enabled ? 'New PIN' : 'Choose a PIN (4 to 12 numbers)'}</label><input class="input" id="pin" type="password" inputmode="numeric" autocomplete="new-password"></div>
        <button class="btn primary" id="setPin">${s.remote_enabled ? 'Change PIN' : 'Turn on'}</button>
        ${s.remote_enabled ? '<button class="btn danger" id="offPin">Turn off</button>' : ''}
      </div>
      <label class="check"><input type="checkbox" id="remoteEdit" ${s.remote_edit === '1' ? 'checked' : ''}> Let phones make changes too (otherwise they can only look)</label>
      ${s.remote_enabled ? `<div><div class="label" style="margin-bottom:6px">Type this into the phone’s browser</div>${net.urls.filter(u => !u.tailscale && !u.virtual).map(u => `<div class="addr">${esc(u.url)}</div>`).join('') || '<div class="muted small">This computer isn’t connected to a network.</div>'}</div>` : ''}
      <details class="more"><summary>Using it away from the shop</summary><div class="hint" style="margin-top:8px">Install the free Tailscale app on this computer and your phone and sign in to the same account on both. Then use this address instead: ${net.urls.filter(u => u.tailscale).map(u => `<span class="addr">${esc(u.url)}</span>`).join(' ') || '(it appears here once Tailscale is running)'}.</div></details>
    </section>
    <section class="card pad stack" id="netCheck" style="gap:10px" hidden></section>
    <div class="hint">If Windows asks whether to let Shop Invoice Manager through the firewall, choose <strong>Private networks</strong>.</div>`);
  $('#setPin').onclick = async () => { try { await api('/settings/pin', { method: 'POST', body: { pin: $('#pin').value } }); await loadSettings(); toast('Phone access is on'); router(); } catch (e) { toast(e.message); } };
  $('#offPin')?.addEventListener('click', async () => { if (!confirm('Turn off phone access? Phones that are signed in will be signed out.')) return; await api('/settings/pin', { method: 'POST', body: { pin: '' } }); await loadSettings(); toast('Phone access is off'); router(); });
  $('#remoteEdit').onchange = async e => { await saveSettings({ remote_edit: e.target.checked ? '1' : '0' }); };
  drawNetCheck();
}

// Windows: is the Wi-Fi Private, and does the firewall let phones in? (The two usual reasons a phone can't connect.)
async function drawNetCheck() {
  const box = $('#netCheck'); if (!box) return;
  let n; try { n = await api('/windows/network'); } catch { return; }
  if (!n.available) return;
  const nets = (n.networks || []).filter(x => x.name);
  const pub = nets.filter(x => x.category === 'Public');
  const fw = n.firewall;
  const ok = !pub.length && fw === 'allowed';
  box.hidden = false;
  box.innerHTML = `<div class="li-top"><h2 class="set-h">Can phones on the Wi-Fi reach this computer?</h2>${ok ? '<span class="pill completed">Ready</span>' : '<span class="pill estimate">Needs a fix</span>'}</div>
    <div class="stack" style="gap:8px">
      ${nets.length ? nets.map(x => `<div class="li-top"><span><strong>${esc(x.name)}</strong> <span class="small muted">(${esc(x.adapter || '')})</span></span>${x.category === 'Public'
        ? '<span class="pill estimate">Public — phones blocked</span>' : `<span class="pill completed">${esc(x.category)}</span>`}</div>`).join('') : '<div class="small muted">Not connected to a network.</div>'}
      ${pub.length ? `<div class="hint">Windows blocks other devices on a <strong>Public</strong> network. Open Wi-Fi settings, click the network, and choose <strong>Private network</strong>.</div>
        <div><button class="btn" id="openNet">Open network settings</button></div>` : ''}
      <div class="li-top"><span><strong>Windows Firewall</strong></span>${fw === 'allowed' ? '<span class="pill completed">Allowed</span>' : fw === 'blocked' ? '<span class="pill estimate">Blocked</span>' : '<span class="pill estimate">Not set up</span>'}</div>
      ${fw !== 'allowed' ? `<div class="hint">${fw === 'blocked' ? 'Windows Firewall is blocking Shop Invoice Manager, so phones can’t connect.' : 'Windows Firewall may stop phones connecting.'} This button fixes it — Windows will ask “Do you want to allow this app to make changes?”; choose <strong>Yes</strong>.</div>
        <div><button class="btn primary" id="fixFw">Let phones through Windows Firewall</button></div>` : ''}
      <div class="hint">Also: turn off any VPN on this computer (like Surfshark or NordVPN), and keep the phone on the same Wi-Fi.</div>
    </div>`;
  $('#openNet', box)?.addEventListener('click', () => api('/windows/open', { method: 'POST', body: { what: 'network' } }));
  $('#fixFw', box)?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Waiting for Windows…';
    try { const r = await api('/windows/firewall', { method: 'POST' }); toast(r.ok ? 'Phones can now reach this computer' : (r.error || 'That didn’t work')); }
    catch (err) { toast(err.message); }
    drawNetCheck();
  });
}

/* ----- Backups ----- */
async function setBackups() {
  if (PHONE()) {
    const last = (() => { try { return localStorage.getItem('sim_last_backup') || ''; } catch { return ''; } })();
    const days = last ? Math.floor((Date.now() - new Date(last + 'T12:00:00')) / 864e5) : null;
    const lastTxt = last ? (days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`) : 'never';
    const autos = (await window.SIM_LOCAL.listAutoBackups?.()) || [];
    const fname = `Shop Invoices backup ${todayStr()}.db`;
    const synced = !!ME.cloud?.signedIn;
    view.innerHTML = setPage('Backups', synced
      ? 'This phone is signed in to your shop account, so your online account and every other signed-in device have a full copy of everything — if the phone is lost or broken, nothing is lost. You can also save a backup file here.'
      : STANDALONE()
      ? 'Everything is stored only on this phone. If the phone is lost, broken or reset, or the app is removed, your records go with it. Every week or so, send a backup somewhere safe — like your email or Google Drive — or turn on online sync (Settings → Account &amp; online sync) so your account keeps a full copy.'
      : 'Everything is stored on this phone. If you clear your browser’s data it’s gone, so save a backup now and then — or turn on online sync.', `
      <section class="card pad stack" style="gap:12px">
        <div class="li-top"><div><div class="label">Last backup you made</div><div style="font-size:20px;font-weight:700;margin-top:4px">${esc(lastTxt[0].toUpperCase() + lastTxt.slice(1))}</div></div>
          ${synced ? '<span class="pill completed">Synced</span>' : days == null || days > 14 ? '<span class="pill estimate">Time for a backup</span>' : '<span class="pill completed">Up to date</span>'}</div>
        <div class="hint">One file holds everything: customers, vehicles, invoices, settings and photos.</div>
        <div class="row" style="gap:8px">
          ${ANDROID() ? '<button class="btn primary" id="shareBackup">Send a backup…</button>' : ''}
          <button class="btn ${ANDROID() ? '' : 'primary'}" id="dlBackup">Save backup to ${ANDROID() ? 'Downloads' : 'this device'}</button>
        </div>
        ${ANDROID() ? '<div class="hint">“Send a backup” lets you pick Gmail, Google Drive or any other app.</div>' : ''}
      </section>
      <section class="card pad stack" style="gap:10px">
        <h2 class="set-h">Restore</h2>
        <div class="hint">Replaces everything on this ${PHONE() ? 'phone' : 'device'} with what’s in the backup. You can also restore a backup from the Windows app to move your records here.</div>
        <div><label class="btn" style="cursor:pointer">Restore from a backup file…<input type="file" id="restoreIn" accept=".db,application/octet-stream,application/x-sqlite3,application/vnd.sqlite3" class="sr"></label></div>
        ${autos.length ? `<details class="more"><summary>Daily copies kept on this phone (${autos.length})</summary>
          <div class="hint" style="margin:8px 0">The app quietly saves a copy each day and keeps the last week. These don’t include photos, and they’re lost if the app is removed — they’re for undoing a mistake, not instead of a real backup.</div>
          <div class="stack" style="gap:6px">${autos.map(d => `<div class="li-top"><span>${esc(fmtDate(d))}</span><button class="btn sm" data-auto="${esc(d)}">Restore this day</button></div>`).join('')}</div></details>` : ''}
      </section>
      <section class="card pad stack" style="gap:8px">
        <h2 class="set-h">Spreadsheet</h2>
        <div class="hint">A list of every invoice with totals, for your accountant or Excel. It can’t be restored.</div>
        <div><a class="btn" href="/api/export/invoices.csv">Export invoices for a spreadsheet</a></div>
      </section>`);
    const made = () => { try { localStorage.setItem('sim_last_backup', todayStr()); } catch {} };
    const blob = () => new Blob([window.SIM_LOCAL.exportDb()], { type: 'application/octet-stream' });
    $('#dlBackup').onclick = () => { downloadBlob(blob(), fname); made(); setTimeout(router, 1200); };
    $('#shareBackup')?.addEventListener('click', async () => {
      const r = await androidSendBlob(blob(), fname, 'share', `Shop Invoices backup ${todayStr()}`, 'Backup of Shop Invoice Manager. To restore it: Settings → Backups → Restore from a backup file.');
      if (r.startsWith('ok:')) { made(); setTimeout(router, 1500); } else toast('Couldn’t make the backup' + (r.startsWith('error:') ? ` (${r.slice(6)})` : ''));
    });
    const restore = async run => {
      if (!confirm('Replace everything on this phone with this backup? Anything added since the backup was made will be lost.')) return;
      try { toast('Restoring…'); await run(); } catch { toast('That file isn’t a Shop Invoice Manager backup. Nothing was changed.'); }
    };
    $('#restoreIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) await restore(async () => window.SIM_LOCAL.importDb(new Uint8Array(await f.arrayBuffer()))); };
    $$('[data-auto]').forEach(btn => btn.addEventListener('click', () => restore(() => window.SIM_LOCAL.restoreAutoBackup(btn.dataset.auto))));
    return;
  }
  const [net, backups] = await Promise.all([api('/network'), api('/backups')]);
  view.innerHTML = setPage('Backups', 'The app saves a copy of everything once a day and keeps the last 30. You don’t need to do anything.', `
    <section class="card pad stack" style="gap:12px">
      <div><div class="label">Latest backup</div><div style="font-size:18px;font-weight:600;margin-top:4px">${backups.files.length ? esc(backups.files[0]) : 'None yet'}</div></div>
      <div class="row" style="gap:8px"><button class="btn primary" id="bk">Back up now</button><a class="btn" href="/api/export/invoices.csv">Export invoices for a spreadsheet</a></div>
    </section>
    <section class="card pad stack" style="gap:8px">
      <h2 class="set-h">Keep a copy somewhere else</h2>
      <div class="hint">If this computer breaks, backups on it go too. Every so often, copy this folder to a USB stick or a cloud folder like OneDrive or Google Drive:</div>
      <div class="addr">${esc(backups.dir)}</div>
      <details class="more"><summary>Where the main data file is</summary><div class="addr" style="margin-top:8px">${esc(net.dataDir)}</div></details>
    </section>`);
  $('#bk').onclick = async () => { await api('/backup', { method: 'POST' }); toast('Backup saved'); router(); };
}

/* ----- Screen & test mode ----- */
async function setScreen() {
  view.innerHTML = setPage('Light or dark screen', 'Dark is easier on the eyes in a dim shop. Automatic follows your ' + (PHONE() ? 'phone' : 'Windows') + ' setting.', `
    <section class="card pad">${themePicker('seg big')}</section><div class="hint">Each device remembers its own choice.</div>`);
  applyTheme();
}
async function setTest() { view.innerHTML = setPage('Test mode', '', testModeCard() || '<div class="card pad">Test mode is only available on the shop computer.</div>'); }

/* ---------------- service reminders ---------------- */
function dueBadge(sv) {
  const txt = sv.overdue ? `Overdue ${-sv.days_left} day${sv.days_left === -1 ? '' : 's'}` : sv.days_left === 0 ? 'Due today' : `Due in ${sv.days_left} day${sv.days_left === 1 ? '' : 's'}`;
  const cls = sv.overdue ? 'unpaid' : sv.due ? 'partial' : 'completed';
  return `<span class="pill ${cls}" title="Due ${esc(fmtDate(sv.due_date))}${sv.due_mileage ? ' or at ' + Number(sv.due_mileage).toLocaleString() + ' ' + DU() : ''}">${txt}</span>`;
}
async function renderReminders() {
  let hide = true;
  view.innerHTML = `<div class="page-head"><h1>Service reminders</h1>
    <label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="hideC" checked style="width:18px;height:18px"> Hide customers already contacted</label></div>
    <div class="small muted" style="margin:-8px 0 16px">Based on past invoices: when each service was last done here, the time/mileage interval in Settings, and how much each car is driven.</div>
    <div id="remBox" class="stack"></div>`;
  const load = async () => {
    const d = await api('/reminders?hide_contacted=' + (hide ? '1' : '0'));
    $('#remBox').innerHTML = d.rows.length ? d.rows.map((r, i) => `
      <section class="card pad" data-r="${i}">
        <div class="li-top" style="flex-wrap:wrap;align-items:flex-start">
          <div><a href="#/vehicle/${r.vehicle.id}" style="color:inherit;font-weight:700;font-size:16px;text-decoration:none">${esc(vehLabel(r.vehicle) || 'Vehicle')}</a>
            <div class="small muted">${esc(r.customer.name)}${r.customer.phone ? ' · ' + esc(r.customer.phone) : ''}${r.est_mileage ? ' · est. ' + Number(r.est_mileage).toLocaleString() + ' ' + DU() : ''}</div></div>
          ${ME.canEdit ? `<div class="row" style="gap:6px">
            <button class="btn sm" data-act="sms" ${(!d.sms && !PHONE()) || !r.customer.phone ? 'disabled title="Set up texting in Settings, and add a phone number"' : ''}>Text</button>
            <button class="btn sm" data-act="email" ${(!d.email && !PHONE()) || !r.customer.email ? 'disabled title="Set up email in Settings, and add an email address"' : ''}>Email</button>
            <button class="btn sm dark" data-act="called">Mark called</button></div>` : ''}
        </div>
        <div style="margin-top:10px">${r.services.map(sv => `<div class="li-top" style="padding:7px 0;border-top:1px solid var(--line2)"><span><strong>${esc(sv.name)}</strong> <span class="small muted">· last ${fmtDate(sv.last_date)}${sv.last_mileage ? ', ' + Number(sv.last_mileage).toLocaleString() + ' ' + DU() : ''}${sv.contacted ? ` · contacted ${fmtDate(sv.contacted.contacted_at)} by ${esc(sv.contacted.method)}` : ''}</span></span>${dueBadge(sv)}</div>`).join('')}</div>
      </section>`).join('') : `<div class="card empty">No services due in the next ${d.lead_days} days.</div>`;
    $$('[data-r]').forEach(card => {
      const r = d.rows[card.dataset.r]; const services = r.services.map(x => x.name);
      $$('[data-act]', card).forEach(b => b.addEventListener('click', async () => {
        b.disabled = true;
        try {
          if (b.dataset.act === 'called') await api('/reminders/contacted', { method: 'POST', body: { vehicle_id: r.vehicle.id, services, method: 'phone' } });
          else if (PHONE()) {
            const text = fillTpl(SETTINGS.reminder_sms_body, { name: (r.customer.name || '').split(' ')[0], vehicle: vehLabel(r.vehicle), services: services.join(', '), shop: SETTINGS.shop_name, shop_phone: SETTINGS.shop_phone || '' });
            await api('/reminders/contacted', { method: 'POST', body: { vehicle_id: r.vehicle.id, services, method: b.dataset.act === 'sms' ? 'text' : 'email' } });
            if (ME.testMode) toast('Test mode: reminder not sent'); else openComposer(b.dataset.act, b.dataset.act === 'sms' ? r.customer.phone : r.customer.email, text, `Service reminder from ${SETTINGS.shop_name}`);
          }
          else await api('/reminders/send', { method: 'POST', body: { vehicle_id: r.vehicle.id, services, channel: b.dataset.act } });
          toast(b.dataset.act === 'called' ? 'Marked as contacted' : 'Reminder sent'); load();
        } catch (err) { toast(err.message); b.disabled = false; }
      }));
    });
  };
  $('#hideC').addEventListener('change', e => { hide = e.target.checked; load(); });
  await load();
}

/* ---------------- first run ---------------- */
async function renderWelcome() {
  const s = await api('/settings');
  $('#sidebar').style.display = 'none'; $('#tabs').style.display = 'none';
  view.innerHTML = `
  <form class="card pad stack" id="wf" style="max-width:640px;margin:4vh auto;gap:14px">
    <div style="display:flex;gap:12px;align-items:center"><img src="${APP_ICON}" alt="" width="48" height="48" style="border-radius:12px"><div><h1 style="font-size:24px">Welcome to Shop Invoice Manager</h1><div class="small muted">A few details and you’re ready to write your first repair order. You can change any of this later in Settings.</div></div></div>
    ${ME.testMode ? '' : `<div class="welcome-acct"><div><strong>Already use Shop Invoice Manager on another computer or phone?</strong><span class="small muted">Sign in to your shop account and everything comes over automatically.</span></div><button type="button" class="btn" id="w_signin">Sign in instead</button></div>
    <div class="label" style="margin-top:2px">New shop? Fill these in:</div>`}
    <div class="field"><label for="w_name">Shop name</label><input class="input" id="w_name" name="shop_name" required value="${esc(s.shop_name === 'My Auto Repair' ? '' : s.shop_name)}" placeholder="e.g. Main Street Auto"></div>
    <div class="grid2" style="gap:12px">
      <div class="field"><label for="w_phone">Shop phone</label><input class="input" id="w_phone" name="shop_phone" type="tel" value="${esc(s.shop_phone)}"></div>
      <div class="field"><label for="w_email">Shop email</label><input class="input" id="w_email" name="shop_email" type="email" value="${esc(s.shop_email)}"></div>
    </div>
    <div class="field"><label for="w_addr">Address (printed on invoices)</label><input class="input" id="w_addr" name="shop_address" value="${esc(s.shop_address)}"></div>
    <div class="grid" style="gap:12px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr))">
      <div class="field"><label for="w_country">Country</label><select class="input" id="w_country" name="country"><option value="US" ${s.country !== 'CA' ? 'selected' : ''}>United States</option><option value="CA" ${s.country === 'CA' ? 'selected' : ''}>Canada</option></select></div>
      <div class="field" id="w_provF" ${s.country === 'CA' ? '' : 'hidden'}><label for="w_prov">Province / territory</label><select class="input" id="w_prov" name="province"><option value="">Choose…</option>${Object.entries(CA_PROV).map(([k, v]) => `<option value="${k}" ${s.province === k ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></div>
      <div class="field" id="w_taxF"><label for="w_tax">Sales tax %</label><input class="input" id="w_tax" name="tax_rate" inputmode="decimal" value="${esc(s.tax_rate)}"></div>
      <div class="field"><label for="w_lab">Hourly labour rate $</label><input class="input" id="w_lab" name="labor_rate" inputmode="decimal" value="${esc(s.labor_rate)}"></div>
    </div>
    <div class="small muted" id="w_taxNote"></div>
    <div class="actions"><button type="button" class="btn" id="w_skip">Skip for now</button><button class="btn primary">Start using the app</button></div>
  </form>`;
  const extra = {};
  const applyProv = () => {
    const p = CA_PROV[$('#w_prov').value];
    if (!p) return;
    Object.assign(extra, { tax1_label: p[1], tax_rate: p[2], tax2_label: p[3], tax2_rate: p[4], tax2_labor: '1', labor_taxable: '1', distance_unit: 'km', tax_number_label: p[0] === 'Quebec' ? 'GST # / QST #' : p[1] + ' #' });
    $('#w_tax').value = p[2];
    $('#w_taxNote').textContent = `${p[0]}: ${p[1]} ${p[2]}%${p[3] ? ` + ${p[3]} ${p[4]}%` : ''}, distances in kilometres. Add your GST/HST number later in Settings.`;
  };
  $('#w_country').onchange = e => {
    const ca = e.target.value === 'CA'; $('#w_provF').hidden = !ca; $('#w_taxF').hidden = ca;
    if (!ca) { Object.keys(extra).forEach(k => delete extra[k]); Object.assign(extra, { tax1_label: 'Sales tax', tax2_label: '', tax2_rate: 0, distance_unit: 'mi' }); $('#w_taxNote').textContent = ''; }
  };
  $('#w_prov').onchange = applyProv;
  if (s.country === 'CA') { $('#w_taxF').hidden = true; applyProv(); }
  const finish = async body => { await api('/settings', { method: 'PUT', body: { ...body, setup_done: '1' } }); await loadSettings(); $('#sidebar').style.display = ''; $('#tabs').style.display = ''; location.hash = '#/'; };
  $('#w_skip').onclick = () => finish({});
  $('#w_signin')?.addEventListener('click', () => { $('#sidebar').style.display = ''; $('#tabs').style.display = ''; location.hash = '#/settings/account'; });
  $('#wf').onsubmit = e => { e.preventDefault(); const b = Object.fromEntries(new FormData(e.target)); finish({ ...b, ...extra, tax_rate: extra.tax_rate ?? b.tax_rate }); };
}

function gettingStarted(s) {
  if (!ME.local || !ME.canEdit) return '';
  try { if (localStorage.getItem('sim_gs_hide') === '1') return ''; } catch {}
  const steps = [
    [SETTINGS.shop_name && SETTINGS.shop_name !== 'My Auto Repair', 'Add your shop details', '#/settings/shop'],
    [s.counts.customers > 0, 'Add your first customer', '#/customers'],
    [s.counts.invoices > 0, 'Write your first repair order', null],
    ...(STANDALONE() ? [[flatServices().length > 0, 'Save your flat-rate services (optional)', '#/settings/services']] : []),
    ...(ME.testMode ? [] : [[!!ME.cloud?.signedIn, 'Turn on online sync so all your devices match', '#/settings/account']]),
    ...(PHONE() ? [] : [
      [!!SETTINGS.smtp_host, 'Set up email so you can send invoices', '#/settings/messages']])
  ];
  if (steps.every(x => x[0]) || s.counts.invoices >= 25) return '';
  return `<section class="card pad" style="margin-bottom:20px" id="gs">
    <div class="li-top"><h2 style="font-size:16px">Getting started</h2><button class="btn sm" id="gsHide">Hide</button></div>
    <div class="stack small" style="gap:8px;margin-top:10px">${steps.map(([done, label, href], i) => `<div style="display:flex;gap:10px;align-items:center">
      <span aria-hidden="true" style="width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;${done ? 'background:var(--ok-bg);color:var(--ok)' : 'border:2px solid var(--border);color:var(--muted)'}">${done ? '✓' : i + 1}</span>
      ${done ? `<span class="muted" style="text-decoration:line-through">${label}</span>` : href ? `<a href="${href}" style="font-weight:600">${label}</a>` : `<button class="btn sm primary" data-gs-ro>${label}</button>`}</div>`).join('')}</div>
  </section>`;
}
document.addEventListener('click', e => {
  if (e.target.closest('#gsHide')) { try { localStorage.setItem('sim_gs_hide', '1'); } catch {} $('#gs')?.remove(); }
  if (e.target.closest('[data-gs-ro]')) newRepairOrder();
});

/* ---------------- keyboard shortcuts ---------------- */
document.addEventListener('keydown', e => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
  if (e.key === '/' && !typing && !document.querySelector('.modal-bg')) {
    const box = $('#view input[type=search]');
    if (box) { e.preventDefault(); box.focus(); } else { e.preventDefault(); location.hash = '#/'; setTimeout(() => $('#gsearch input')?.focus(), 300); }
  }
  if (e.key.toLowerCase() === 'n' && e.altKey && ME.canEdit) { e.preventDefault(); newRepairOrder(); }
});

/* ---------------- phone-only settings ---------------- */
/* ---------------- test mode ---------------- */
const TEST_COPY_KEYS = ['shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_website', 'tax_rate', 'labor_rate', 'labor_taxable', 'shop_fee_label', 'invoice_footer', 'warranty_text',
  'parts_markup', 'labor_cost_rate', 'inspection_template', 'service_intervals', 'reminder_lead_days', 'avg_miles_per_day', 'email_body', 'sms_body', 'reminder_sms_body',
  'country', 'province', 'distance_unit', 'tax1_label', 'tax2_label', 'tax2_rate', 'tax2_labor', 'tax_number_label', 'tax_number', 'invoice_style', 'shop_logo'];
function testModeCard() {
  if (ME.testMode) return `<section class="card pad stack" style="gap:10px;border-color:#F59E0B"><h2 style="font-size:16px">Test mode is on</h2>
    <div class="small muted">You’re in the practice copy. Sending email or texts only pretends, and sync is off.</div>
    <div class="row" style="gap:8px"><button class="btn" data-test="reset">Reset test data</button><button class="btn dark" data-test="exit">Exit test mode</button></div></section>`;
  if (!ME.local) return '';
  return `<section class="card pad stack" style="gap:10px"><h2 style="font-size:16px">Test mode</h2>
    <div class="small muted">Practice with a separate copy full of made-up customers, vehicles and repair orders. It uses your shop name, logo, taxes and invoice style so everything looks real, but nothing you do there touches your real records. Emails and texts only pretend to send, and sync is off.</div>
    <div><button class="btn primary" data-test="open">Open test mode</button></div></section>`;
}
function wireTestMode() { /* buttons are handled globally below so the banner works on every page */ }
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-test]'); if (!b) return;
  const act = b.dataset.test;
  try {
    if (act === 'open') {
      const shop = {}; TEST_COPY_KEYS.forEach(k => { if (SETTINGS[k] != null) shop[k] = SETTINGS[k]; });
      if (window.SIM_LOCAL) return window.SIM_LOCAL.enterTest(shop);
      b.disabled = true; b.textContent = 'Opening…';
      const r = await api('/test-mode/open', { method: 'POST' }); location.href = r.url;
    } else if (act === 'exit') {
      if (window.SIM_LOCAL) return window.SIM_LOCAL.exitTest();
      location.href = ME.realUrl || '/';
    } else if (act === 'reset') {
      if (!confirm('Reset test mode? All practice changes are thrown away and fresh demo data is loaded.')) return;
      if (window.SIM_LOCAL) return window.SIM_LOCAL.resetTest();
      await api('/test-mode/reset', { method: 'POST' }).catch(() => {});
      toast('Resetting…'); setTimeout(() => { location.hash = '#/'; location.reload(); }, 1800);
    }
  } catch (err) { toast(err.message); }
});
function showTestBanner() {
  if (!ME.testMode || $('#testBanner')) return;
  document.body.insertAdjacentHTML('afterbegin', `<div id="testBanner" role="status"><strong>TEST MODE</strong><span>Practice data — nothing here touches your real records.</span><span class="tb-btns"><button type="button" data-test="reset">Reset</button><button type="button" data-test="exit">Exit test mode</button></span></div>`);
  document.documentElement.classList.add('is-test');
}

/* ---------------- account & online sync ---------------- */
const FIRESTORE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /shops/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}`;
const CLOUD_STATE = {
  idle: ['paid', 'Up to date'], syncing: ['approved', 'Syncing…'], offline: ['estimate', 'Offline'], error: ['unpaid', 'Needs attention']
};
function cloudSetupHtml(c) {
  return `<section class="card pad stack" style="gap:12px">
      <h2 class="set-h">${c.configured ? 'Firebase project' : 'Step 1 — Connect your free Firebase project'}</h2>
      ${c.configured ? `<div class="hint">Connected to <strong>${esc(c.projectId)}</strong>${c.builtIn ? ' (built into this app)' : ''}.</div>` : `<div class="hint">Your invoices are stored in your own Google Firebase project, so only you can see them. This is a one-time setup on the first device and takes about 10 minutes. The free plan is plenty for one shop.</div>`}
      <details class="more" ${c.configured ? '' : 'open'}><summary>${c.configured ? 'Use a different Firebase project' : 'How to set up Firebase'}</summary>
        <ol class="setup-steps small">
          <li>On a computer, go to <strong>console.firebase.google.com</strong> and sign in with a Google account. Click <strong>Create a project</strong>, name it (for example “AD Auto Care”) and finish. Google Analytics isn’t needed.</li>
          <li>In the menu on the left open <strong>Security → Authentication</strong> and click <strong>Get started</strong>. Under <strong>Sign-in method</strong>, pick <strong>Email/Password</strong>, switch on the first option and click <strong>Save</strong>.</li>
          <li>Open <strong>Databases &amp; Storage → Firestore</strong> and click <strong>Create database</strong>. Pick a location close to you (for Alberta, a <em>northamerica</em> one), then <strong>Start in production mode</strong>.</li>
          <li>In Firestore, open the <strong>Rules</strong> tab, replace everything with the rules below and click <strong>Publish</strong>. They make sure each shop account can only see its own invoices.
            <pre class="addr" id="rulesTxt" style="white-space:pre;overflow:auto;margin-top:6px;font-size:12px">${esc(FIRESTORE_RULES)}</pre>
            <button class="btn sm" type="button" id="copyRules">Copy the rules</button></li>
          <li>Click the gear icon → <strong>Project settings</strong>. Copy the <strong>Project ID</strong> and the <strong>Web API key</strong> into the boxes below. (If it says there’s no Web API key yet, click the <strong>&lt;/&gt;</strong> button on that page to add a web app with any name, then look again.)</li>
        </ol>
        <form class="stack" id="cfgF" style="gap:12px;margin-top:12px">
          <div class="grid2" style="gap:12px">
            <div class="field"><label for="c_key">Web API key</label><input class="input" id="c_key" name="apiKey" autocomplete="off" spellcheck="false" placeholder="AIza…"></div>
            <div class="field"><label for="c_proj">Project ID</label><input class="input" id="c_proj" name="projectId" autocomplete="off" spellcheck="false" placeholder="ad-auto-care" value="${esc(c.builtIn ? '' : c.projectId || '')}"></div>
          </div>
          <div><button class="btn primary">Connect</button></div>
          <div class="hint">On your other computers and phones, enter the same two values, then just sign in.</div>
        </form>
      </details>
    </section>`;
}
async function setAccount() {
  const c = await api('/cloud/status');
  if (c.testMode) {
    view.innerHTML = setPage('Account &amp; online sync', '', `<div class="banner">Online sync is off while test mode is on, so practice data never reaches your real account. Turn test mode off to sign in.</div>`);
    return;
  }
  const signedIn = c.signedIn;
  const pill = CLOUD_STATE[c.state] || CLOUD_STATE.idle;
  view.innerHTML = setPage('Account &amp; online sync', signedIn
    ? 'Every computer and phone signed in to this account keeps a complete copy of your invoices, customers and photos. Changes are shared over the internet within a few seconds, and each device still works with no internet.'
    : 'Create one account for your shop, then sign in on each computer and phone. They all keep a complete copy and stay in step over the internet, so each one is also a backup of the others.', `
    ${signedIn ? `<section class="card pad stack" style="gap:12px">
      <div class="li-top" style="gap:10px"><h2 class="set-h" style="min-width:0;overflow-wrap:anywhere">Signed in as ${esc(c.login)}</h2><span class="pill ${pill[0]}" id="cState" style="flex-shrink:0">${pill[1]}</span></div>
      <div class="small" style="display:grid;grid-template-columns:auto 1fr;gap:6px 16px">
        <span class="muted">Last synced</span><span>${esc(ago(c.last_ok))}</span>
        <span class="muted">Waiting to send</span><span>${c.pending ? `${c.pending} change${c.pending === 1 ? '' : 's'}` : 'Nothing — all sent'}</span>
      </div>
      ${c.last_error ? `<div class="banner">${esc(c.last_error)}</div>` : ''}
      <div class="row" style="gap:10px"><button class="btn primary" id="cSync">Sync now</button><button class="btn" id="cOut">Sign out</button></div>
    </section>` : c.configured ? `<section class="card pad stack" style="gap:14px">
      <div class="seg" role="tablist" id="cTabs"><button type="button" class="on" data-tab="in">Sign in</button><button type="button" data-tab="new">Create the shop account</button></div>
      <form class="stack" id="authF" style="gap:12px" autocomplete="on">
        <div class="hint" id="authHint">Use the username or email you made on your first device.</div>
        <div class="field"><label for="c_login">Username or email</label><input class="input" id="c_login" name="login" autocomplete="username" autocapitalize="none" spellcheck="false" required></div>
        <div class="field"><label for="c_pw">Password</label><input class="input" id="c_pw" name="password" type="password" autocomplete="current-password" required minlength="8"></div>
        <div class="field" id="c_pw2F" hidden><label for="c_pw2">Type the password again</label><input class="input" id="c_pw2" type="password" autocomplete="new-password"></div>
        <label class="check small"><input type="checkbox" id="c_show"> Show password</label>
        <div id="authErr" class="small" style="color:var(--bad)" role="alert"></div>
        <div class="row" style="gap:10px;align-items:center"><button class="btn primary" id="authGo">Sign in</button><button type="button" class="btn sm" id="cForgot">Forgot password?</button></div>
      </form>
    </section>` : ''}
    ${cloudSetupHtml(c)}
    <div class="hint">Your password is never stored on this device; it stays signed in with a secure token until you sign out. Signing out keeps everything on this device.</div>`);

  $('#copyRules')?.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(FIRESTORE_RULES); toast('Rules copied'); }
    catch { const r = document.createRange(); r.selectNodeContents($('#rulesTxt')); getSelection().removeAllRanges(); getSelection().addRange(r); toast('Rules selected — copy them'); }
  });
  $('#cfgF')?.addEventListener('submit', async e => {
    e.preventDefault();
    try { await api('/cloud/configure', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Firebase project connected'); router(); }
    catch (err) { toast(err.message); }
  });
  let mode = 'in';
  const setMode = m => {
    mode = m;
    $$('#cTabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === m));
    $('#c_pw2F').hidden = m !== 'new';
    $('#c_pw').autocomplete = m === 'new' ? 'new-password' : 'current-password';
    $('#authGo').textContent = m === 'new' ? 'Create account' : 'Sign in';
    $('#cForgot').hidden = m === 'new';
    $('#authHint').innerHTML = m === 'new'
      ? 'Do this once, on the device that has your invoices. Use an email if you can — then you can reset the password if you forget it. Passwords need at least 8 characters.'
      : 'Use the username or email you made on your first device.';
    $('#authErr').textContent = '';
  };
  $$('#cTabs [data-tab]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.tab)));
  $('#c_show')?.addEventListener('change', e => { $('#c_pw').type = $('#c_pw2').type = e.target.checked ? 'text' : 'password'; });
  $('#authF')?.addEventListener('submit', async e => {
    e.preventDefault();
    const login = $('#c_login').value.trim(), password = $('#c_pw').value;
    if (mode === 'new' && password !== $('#c_pw2').value) { $('#authErr').textContent = 'The two passwords don’t match.'; return; }
    const btn = $('#authGo'); btn.disabled = true; btn.textContent = mode === 'new' ? 'Creating and uploading…' : 'Signing in and downloading…';
    try {
      const r = await api(mode === 'new' ? '/cloud/signup' : '/cloud/signin', { method: 'POST', body: { login, password } });
      toast(r.sync?.ok === false ? `Signed in. ${r.sync.error}` : mode === 'new' ? 'Account created — your invoices are online' : 'Signed in — everything is up to date');
      ME = await api('/me'); await loadSettings(); router();
    } catch (err) { btn.disabled = false; setMode(mode); $('#authErr').textContent = err.message; }
  });
  $('#cForgot')?.addEventListener('click', async () => {
    const login = $('#c_login').value.trim();
    if (!login) { $('#authErr').textContent = 'Type your email first, then tap “Forgot password?”.'; return; }
    try { const r = await api('/cloud/reset', { method: 'POST', body: { login } }); toast(r.message); $('#authErr').textContent = ''; }
    catch (err) { $('#authErr').textContent = err.message; }
  });
  $('#cSync')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Syncing…'; $('#cState').className = 'pill approved'; $('#cState').textContent = 'Syncing…';
    const r = await api('/cloud/sync', { method: 'POST' });
    toast(r.ok ? 'Everything is up to date' : r.error); ME = await api('/me'); await loadSettings(); router();
  });
  $('#cOut')?.addEventListener('click', async () => {
    if (!confirm('Sign out of the shop account on this device? Everything stays on this device, but it stops getting changes from your other devices until you sign in again.')) return;
    await api('/cloud/signout', { method: 'POST' }); ME = await api('/me'); await loadSettings(); toast('Signed out'); router();
  });
}

function ago(iso) {
  if (!iso) return 'never';
  const s = Math.round((Date.now() - new Date(iso)) / 1000);
  if (s < 45) return 'just now'; if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' hr ago'; return new Date(iso).toLocaleString();
}
/* ---------------- Google Drive ---------------- */
// Android: one invoice as a complete page, for Android to turn into a PDF in the background (Drive PDFs).
window.__invoicePdfHtml = async id => {
  const [inv, s] = await Promise.all([api('/invoices/' + id), api('/settings')]);
  const data = invoiceData(inv, s);
  if (window.SIM_LOCAL?.photoDataURL) data.photos = (inv.photos || []).filter(p => p.on_invoice).map(p => ({ src: window.SIM_LOCAL.photoDataURL(p.file), caption: p.caption }));
  const fonts = [...document.querySelectorAll('style')].map(x => x.textContent).filter(t => t.includes('@font-face')).join('\n');
  const kind = data.doc.isEstimate ? 'Estimate' : 'Invoice';
  return {
    name: `${kind} ${inv.number}`,
    html: `<!doctype html><html><head><meta charset="utf-8"><style>${fonts}
      @page{size:letter;margin:0.45in 0 0.4in} @page :first{margin-top:0}
      html,body{margin:0;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
      .print-wrap{width:816px;margin:0 auto;background:#fff}</style></head>
      <body><div class="print-wrap">${InvoiceStyles.render(s.invoice_style || 'classic', data)}</div></body></html>`
  };
};

let drivePoll = null;
function driveSetupHtml(d) {
  return `<details class="more" ${d.configured ? '' : 'open'}><summary>${d.configured ? 'Google Cloud setup (Client ID)' : 'How to set up Google Drive access'}</summary>
    <ol class="setup-steps small">
      <li>On a computer, go to <strong>console.cloud.google.com</strong> and pick your shop’s project at the top (your Firebase project works, or make a new one).</li>
      <li>Open <strong>APIs &amp; Services → Library</strong>, search for <strong>Google Drive API</strong> and click <strong>Enable</strong>.</li>
      <li>Open <strong>Google Auth Platform</strong> and click <strong>Get started</strong>. Give the app a name (like “AD Auto Care Invoices”), pick your email, choose <strong>External</strong>, and finish.</li>
      <li>In <strong>Audience</strong>, click <strong>Publish app</strong> so access doesn’t expire after 7 days. (The app only asks to see the files it makes itself, so Google doesn’t need to review it.)</li>
      <li>In <strong>Clients</strong>, click <strong>Create client</strong>, choose <strong>Desktop app</strong> (on Android too), name it and click <strong>Create</strong>. Copy the <strong>Client ID</strong> and <strong>Client secret</strong> into the boxes below. Copy the secret straight away: Google only shows it once.</li>
    </ol>
    <form class="stack" id="gcfgF" style="gap:12px;margin-top:12px">
      <div class="grid2" style="gap:12px">
        <div class="field"><label for="g_id">Client ID</label><input class="input" id="g_id" name="clientId" autocomplete="off" spellcheck="false" placeholder="…apps.googleusercontent.com" value="${esc(d.clientId || '')}"></div>
        <div class="field"><label for="g_secret">Client secret</label><input class="input" id="g_secret" name="clientSecret" type="password" autocomplete="off" spellcheck="false" placeholder="${d.hasSecret ? 'Saved — type to change' : 'GOCSPX-…'}"></div>
      </div>
      <div><button class="btn ${d.configured ? '' : 'primary'}">Save</button></div>
      <div class="hint">Use the same Client ID and secret on every computer and phone.</div>
    </form></details>`;
}
async function setDrive() {
  clearInterval(drivePoll);
  const d = await api('/drive/status');
  const fmtSize = n => n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  if (d.testMode) { view.innerHTML = setPage('Google Drive', '', '<div class="banner">Google Drive is off while test mode is on, so practice data never reaches your Drive.</div>'); return; }
  if (!d.available) { view.innerHTML = setPage('Google Drive', '', '<div class="card pad">Google Drive works in the Windows app and the Android app.</div>'); return; }
  const intro = 'Keep a backup of everything in your Google Drive every day, and save each finished invoice there as a PDF. The app can only see the files and folders it makes, never the rest of your Drive.';
  let body;
  if (!d.connected) {
    body = `<section class="card pad stack" style="gap:12px">
      <h2 class="set-h">${d.configured ? 'Connect your Google Drive' : 'Step 1 — Set up Google Drive access'}</h2>
      ${d.connecting ? `<div class="banner">Waiting for you to approve in the browser… When Google says it’s done, come back here.</div>
        <div class="row" style="gap:10px"><a class="btn" href="${esc(d.connectUrl)}" target="_blank" rel="noopener" id="gAgain">Open the Google page again</a><button class="btn" id="gCancel">Cancel</button></div>`
      : d.configured ? `<div class="hint">Your browser opens Google’s page. Sign in with the shop’s Google account and allow access, then come back here.</div>
        <div><button class="btn primary" id="gConnect">Connect Google Drive</button></div>` : `<div class="hint">A one-time setup in Google Cloud, about 5 minutes. After that, each device just taps <strong>Connect</strong>.</div>`}
      ${d.error ? `<div class="banner">${esc(d.error)}</div>` : ''}
    </section>
    <section class="card pad stack" style="gap:12px">${driveSetupHtml(d)}</section>`;
  } else {
    const b = d.backup, p = d.pdf;
    body = `<section class="card pad stack" style="gap:12px">
      <div class="li-top" style="gap:10px"><h2 class="set-h" style="min-width:0;overflow-wrap:anywhere">Connected to ${esc(d.email || 'Google Drive')}</h2><span class="pill paid" style="flex-shrink:0">Connected</span></div>
      <div class="hint">Files go in the <strong>Shop Invoice Manager</strong> folder in your Drive.</div>
      <div><button class="btn" id="gOff">Disconnect</button></div>
    </section>
    <section class="card pad stack" style="gap:12px">
      <div class="li-top"><h2 class="set-h">Daily backup</h2>${b.error ? '<span class="pill unpaid">Needs attention</span>' : b.last ? '<span class="pill paid">Backed up</span>' : ''}</div>
      <label class="check"><input type="checkbox" id="gBk" ${b.on ? 'checked' : ''}> Back up everything to Google Drive once a day</label>
      <div class="small" style="display:grid;grid-template-columns:auto 1fr;gap:6px 16px"><span class="muted">Last backup</span><span>${b.last ? esc(ago(b.last)) : 'Not yet'}</span><span class="muted">Folder</span><span>Shop Invoice Manager › Backups (newest 30 kept)</span></div>
      ${b.error ? `<div class="banner">${esc(b.error)}</div>` : ''}
      <div class="row" style="gap:10px"><button class="btn primary" id="gBkNow">${b.running ? 'Backing up…' : 'Back up now'}</button><button class="btn" id="gList">Restore from Google Drive…</button></div>
      <div id="gBackups"></div>
    </section>
    <section class="card pad stack" style="gap:12px">
      <div class="li-top"><h2 class="set-h">Invoice PDFs</h2>${p.error ? '<span class="pill unpaid">Needs attention</span>' : ''}</div>
      ${p.available ? `<label class="check"><input type="checkbox" id="gPdf" ${p.on ? 'checked' : ''}> Save each finished invoice to Google Drive as a PDF</label>
      <div class="hint">Folder: Shop Invoice Manager › Invoices › one folder per month. If an invoice changes later (a payment, a fix), its PDF is updated. If online sync is on, only one copy is saved, whichever device gets there first.</div>
      ${p.on ? `<div class="small" style="display:grid;grid-template-columns:auto 1fr;gap:6px 16px"><span class="muted">Saved</span><span>${p.saved} invoice${p.saved === 1 ? '' : 's'}</span><span class="muted">Waiting</span><span id="gWait">${p.waiting ? p.waiting + (p.running ? ' — saving now…' : '') : 'Nothing — all saved'}</span></div>
        ${p.error ? `<div class="banner">${esc(p.error)}</div>` : ''}
        <div class="row" style="gap:10px"><button class="btn" id="gPdfNow">Save now</button><button class="btn" id="gPast">Also save past invoices</button></div>` : ''}`
      : '<div class="hint">Invoice PDFs are made by the Windows app and the Android app.</div>'}
    </section>
    <section class="card pad stack" style="gap:12px">${driveSetupHtml(d)}</section>`;
  }
  view.innerHTML = setPage('Google Drive', intro, body);

  const refresh = () => { if (/#\/settings\/drive/.test(location.hash)) setDrive(); };
  $('#gcfgF')?.addEventListener('submit', async e => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target)); if (!b.clientSecret && d.hasSecret) delete b.clientSecret;
    try { await api('/drive/configure', { method: 'POST', body: b }); toast('Saved'); refresh(); } catch (err) { toast(err.message); }
  });
  $('#gConnect')?.addEventListener('click', async e => {
    e.target.disabled = true;
    try {
      await api('/drive/connect', { method: 'POST' }); // the app opens Google's page in the browser
      refresh();
    } catch (err) { toast(err.message); e.target.disabled = false; }
  });
  $('#gCancel')?.addEventListener('click', async () => { await api('/drive/disconnect', { method: 'POST' }); refresh(); });
  $('#gOff')?.addEventListener('click', async () => {
    if (!confirm('Disconnect Google Drive on this device? Files already in your Drive stay there.')) return;
    await api('/drive/disconnect', { method: 'POST' }); toast('Google Drive disconnected'); refresh();
  });
  $('#gBk')?.addEventListener('change', async e => { await api('/drive/options', { method: 'POST', body: { backup: e.target.checked } }); toast(e.target.checked ? 'Daily backups on' : 'Daily backups off'); });
  $('#gBkNow')?.addEventListener('click', async e => {
    e.target.disabled = true; e.target.textContent = 'Backing up…';
    const r = await api('/drive/backup', { method: 'POST' });
    toast(r.ok ? `Backed up to Google Drive (${fmtSize(r.size)})` : r.error); refresh();
  });
  $('#gList')?.addEventListener('click', async e => {
    const box = $('#gBackups'); e.target.disabled = true; box.innerHTML = '<div class="small muted">Looking in your Drive…</div>';
    try {
      const list = await api('/drive/backups');
      box.innerHTML = list.length ? `<div class="hint" style="margin-bottom:8px">Restoring replaces everything on this ${PHONE() ? 'phone' : 'computer'} with the backup. A copy of how things are now is kept first.${ME.cloud?.signedIn ? ' Online sync then brings back anything newer from your other devices.' : ''}</div>
        <div class="stack" style="gap:6px">${list.slice(0, 40).map(x => `<div class="li-top" style="gap:10px;padding:8px 0;border-top:1px solid var(--line)">
          <span class="small"><strong>${esc(new Date(x.created).toLocaleString())}</strong><br><span class="muted">${esc(x.name.replace(/^Shop backup [\d-]+ [\d-]+ - /, '').replace(/\.db$/, ''))}${x.thisDevice ? ' (this device)' : ''} · ${fmtSize(x.size)}</span></span>
          <button class="btn sm" data-restore="${esc(x.id)}" data-when="${esc(new Date(x.created).toLocaleString())}">Restore</button></div>`).join('')}</div>`
        : '<div class="small muted">No backups in your Drive yet. Tap “Back up now”.</div>';
      $$('[data-restore]', box).forEach(btn => btn.addEventListener('click', async () => {
        if (!confirm(`Replace everything on this ${PHONE() ? 'phone' : 'computer'} with the backup from ${btn.dataset.when}?`)) return;
        btn.disabled = true; btn.textContent = 'Restoring…';
        try { await api('/drive/restore', { method: 'POST', body: { id: btn.dataset.restore } }); view.innerHTML = '<div class="empty">Restoring… the app restarts in a moment.</div>'; if (!window.SIM_LOCAL) setTimeout(() => location.reload(), 6000); }
        catch (err) { toast(err.message); btn.disabled = false; btn.textContent = 'Restore'; }
      }));
    } catch (err) { box.innerHTML = `<div class="banner">${esc(err.message)}</div>`; }
    e.target.disabled = false;
  });
  $('#gPdf')?.addEventListener('change', async e => { await api('/drive/options', { method: 'POST', body: { pdf: e.target.checked } }); toast(e.target.checked ? 'Finished invoices will be saved as PDFs' : 'Invoice PDFs off'); refresh(); });
  $('#gPdfNow')?.addEventListener('click', async e => { e.target.disabled = true; const r = await api('/drive/pdfs', { method: 'POST' }); toast(r.ok ? (r.waiting ? `Saving… ${r.waiting} still to go` : 'All invoice PDFs are saved') : r.error); refresh(); });
  $('#gPast')?.addEventListener('click', async () => {
    if (!confirm('Also save every past finished invoice to Google Drive? With a lot of invoices this takes a while; it carries on in the background.')) return;
    await api('/drive/options', { method: 'POST', body: { pastInvoices: true } }); toast('Saving past invoices in the background'); refresh();
  });
  // While waiting for Google, or while PDFs are going up, keep this page current.
  if (d.connecting || (d.connected && d.pdf.on && d.pdf.waiting)) drivePoll = setInterval(async () => {
    if (!/#\/settings\/drive/.test(location.hash)) return clearInterval(drivePoll);
    const n = await api('/drive/status').catch(() => null);
    if (!n) return;
    if (n.connected !== d.connected || n.error !== d.error || (d.connecting && !n.connecting)) { clearInterval(drivePoll); if (n.connected) toast('Google Drive connected'); setDrive(); return; }
    const w = $('#gWait'); if (w) w.textContent = n.pdf.waiting ? n.pdf.waiting + (n.pdf.running ? ' — saving now…' : '') : 'Nothing — all saved';
    if (!n.pdf.waiting && !n.connecting) { clearInterval(drivePoll); setDrive(); }
  }, 2000);
}

/* ---------------- sign-in for remote devices ---------------- */
function renderLogin() {
  $('#sidebar').style.display = 'none'; $('#tabs').style.display = 'none';
  view.innerHTML = `
  <form class="login card pad" id="lf">
    <img src="${APP_ICON}" alt="" width="56" height="56" style="border-radius:12px">
    <h1 style="font-size:22px">${esc(ME.shopName || 'Shop Invoice Manager')}</h1>
    ${ME.remoteEnabled ? `<div class="small muted">Enter the shop PIN to view invoices on this device.</div>
      <div class="field"><label for="lp">PIN</label><input class="input" id="lp" type="password" inputmode="numeric" autocomplete="current-password" required></div>
      <button class="btn primary">Sign in</button><div id="lerr" class="small" style="color:var(--bad)"></div>`
      : '<div class="small muted">Remote access is turned off. On the shop computer, open Settings and set a PIN.</div>'}
  </form>`;
  $('#lf').onsubmit = async e => {
    e.preventDefault();
    try { await api('/login', { method: 'POST', body: { pin: $('#lp').value } }); location.hash = '#/'; location.reload(); }
    catch (err) { $('#lerr').textContent = err.message; }
  };
}

/* ---------------- boot ---------------- */
async function loadSettings() {
  SETTINGS = await api('/settings');
  $('#brandName').textContent = SETTINGS.shop_name || 'Shop';
  document.title = (SETTINGS.shop_name || 'Shop') + ' · Invoices';
  $('#serverCard').innerHTML = ME.local
    ? (ME.cloud?.signedIn
      ? `<div><span class="dot" style="background:${ME.cloud.last_error ? '#FBBF24' : '#4ADE80'}"></span><b>${ME.cloud.state === 'offline' ? 'Offline' : ME.cloud.last_error ? 'Sync needs attention' : 'Synced online'}</b></div><div>${ME.cloud.state === 'offline' ? 'Changes will send when back online' : ME.cloud.last_error ? 'Tap below for details' : esc(ago(ME.cloud.last_ok))}</div><div><a href="#/settings/account" style="color:#FDBA74">Account &amp; sync</a></div>`
      : `<div><span class="dot" style="background:#9CA3AF"></span><b>On this ${PHONE() ? 'phone' : 'computer'} only</b></div><div>Online sync is off</div><div><a href="#/settings/account" style="color:#FDBA74">Turn on online sync</a></div>`)
    : `<div><span class="dot"></span><b>Connected to shop</b></div><div>${ME.canEdit ? 'Can edit' : 'View-only'}</div>`;
  if (!$('#sidebar .theme-switch')) $('#serverCard').insertAdjacentHTML('afterend', themePicker('theme-switch'));
  applyTheme();
}
(async function boot() {
  ME = await api('/me');
  if (!ME.authed) { location.hash = '#/login'; renderLogin(); return; }
  await loadSettings();
  showTestBanner();
  if (ME.local && SETTINGS.setup_done !== '1' && location.hash !== '#/welcome' && !location.hash.includes('/print')) { location.hash = '#/welcome'; return; }
  router();
  if (ME.local) setInterval(async () => { try { ME = await api('/me'); await loadSettings(); } catch {} }, 30000);
})();
