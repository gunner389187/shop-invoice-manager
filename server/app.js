'use strict';
const express = require('express');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { openDatabase } = require('./db');
const { createSync, SHOP_KEYS } = require('./sync');
const { createCloud } = require('./cloud');
const { createDrive } = require('./drive');
const APP_VERSION = require('../package.json').version;
const { registerFeatures } = require('./features');
const { seedDemo } = require('./demo');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); }; // local date, not UTC
const STATUSES = ['estimate', 'approved', 'in_progress', 'completed'];
const ITEM_TYPES = ['labor', 'part', 'fee', 'service'];

function isLocal(req) {
  const a = req.socket.remoteAddress || '';
  return a === '127.0.0.1' || a === '::1' || a === '::ffff:127.0.0.1';
}

async function createServer({ dataDir, port, renderPdf = null, secrets = { encrypt: s => s, decrypt: s => s }, dbOptions = {}, platform = 'desktop', host = '0.0.0.0', testMode = false, seedSettings = null, realUrl = '', onTestReset = null, standalone = false, windows = null, driveHooks = {} }) {
  const photosDir = path.join(dataDir, 'photos');
  const db = await openDatabase(dataDir, dbOptions);
  const setting = k => (db.get('SELECT value FROM settings WHERE key = ?', [k]) || {}).value;
  const setSetting = (k, v) => db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v)]);

  const sync = createSync({ db, setting: k => setting(k), setSetting: (k, v) => setSetting(k, v), port, photosDir });
  // Online sync through the shop's Firebase project. Built-in project details (if any) come from cloud-config.json.
  let cloudDefaults = {};
  try { cloudDefaults = (typeof window !== 'undefined' && window.__CLOUD_DEFAULTS) || JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cloud-config.json'), 'utf8')); } catch {}
  const cloud = createCloud({ db, setting: k => setting(k), setSetting: (k, v) => setSetting(k, v), photosDir, secrets, defaults: cloudDefaults || {} });
  cloud.setApply(sync.apply);
  // Settings that belong to this device, not to the backup being restored.
  const KEEP_KEYS = ['device_id', 'google_client_id', 'google_client_secret', 'google_refresh', 'google_email', 'google_emulator', 'google_folders', 'google_backup_on', 'google_pdf_on', 'google_pdf_since',
    'cloud_api_key', 'cloud_project', 'cloud_emulator', 'cloud_uid', 'cloud_email', 'cloud_refresh'];
  const keepOnRestore = () => ({ ...Object.fromEntries(KEEP_KEYS.map(k => [k, setting(k) ?? ''])), cloud_pulled_at: '', cloud_pulled_name: '', cloud_pending: '', shop_mtime: '0', cloud_shop_pushed: '0' });
  // Google Drive: daily backups and invoice PDFs. Windows supplies sign-in and PDFs from main.js; the phone from mobile/entry.js.
  const PHOTO_FILE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
  const drive = createDrive({
    db, setting: k => setting(k), setSetting: (k, v) => setSetting(k, v), secrets, defaults: cloudDefaults || {}, fullInvoice: id => fullInvoice(id),
    hooks: {
      deviceName: platform === 'phone' ? 'Android phone' : 'Windows PC',
      invoicePdf: renderPdf ? id => renderPdf(id, undefined, port) : null,
      backupBytes: platform === 'phone' ? null : () => {
        db.saveNow();
        const files = fs.existsSync(photosDir) ? fs.readdirSync(photosDir).filter(f => PHOTO_FILE.test(f)).map(f => ({ path: '/data/photos/' + f, bytes: fs.readFileSync(path.join(photosDir, f)) })) : [];
        return db.packBackup(files, { strip: true });
      },
      restoreBytes: platform === 'phone' ? null : async bytes => {
        const { clean, files } = db.unpackBackup(bytes, { keep: keepOnRestore() });
        db.backup(); // a copy of how things were, just in case
        fs.mkdirSync(photosDir, { recursive: true });
        for (const f of files) { const name = String(f.path).split('/').pop(); if (PHOTO_FILE.test(name)) fs.writeFileSync(path.join(photosDir, name), Buffer.from(f.bytes)); }
        db.replaceWith(clean);
        setTimeout(() => (driveHooks.restart || (() => process.exit(0)))(), 500);
        return { ok: true, restarting: true };
      },
      ...driveHooks
    }
  });
  const ctx = {};
  // Test mode: a separate practice database filled with demo data on first open.
  if (testMode && !db.get('SELECT 1 AS x FROM customers LIMIT 1')) seedDemo(db, (k, v) => setSetting(k, v), seedSettings || {});
  // Existing shops skip the first-run setup screen.
  if (!setting('setup_done') && db.get('SELECT 1 AS x FROM customers LIMIT 1')) setSetting('setup_done', '1');
  if (!setting('session_secret')) setSetting('session_secret', crypto.randomBytes(32).toString('hex'));

  // ---------- remote-device sign-in (PIN) ----------
  const hashPin = (pin, salt) => crypto.scryptSync(String(pin), salt, 32).toString('hex');
  const sign = payload => crypto.createHmac('sha256', setting('session_secret')).update(payload).digest('hex');
  function makeToken() {
    const exp = Date.now() + 1000 * 60 * 60 * 24 * 30; // 30 days
    const payload = `${exp}.${setting('pin_salt') || ''}`;
    return `${exp}.${sign(payload)}`;
  }
  function validToken(tok) {
    if (!tok) return false;
    const [exp, sig] = tok.split('.');
    if (!exp || !sig || Number(exp) < Date.now()) return false;
    const expected = sign(`${exp}.${setting('pin_salt') || ''}`);
    return sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  }
  function cookie(req, name) {
    const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  }
  const loginAttempts = new Map();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50mb' })); // first sync of a full shop history can be large
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Frame-Options', 'DENY');
    req.local = isLocal(req);
    req.authed = req.local || (setting('pin_hash') && validToken(cookie(req, 'sim_session')));
    req.canEdit = req.local || (req.authed && setting('remote_edit') === '1');
    next();
  });
  // The phone app calls the main computer's sync endpoints from its own origin; they use device tokens, not cookies.
  app.use('/api/sync', (req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  // Phone version for testing: open http://<shop computer>:4100/phone on a phone on the same network.
  app.get('/phone', (req, res) => {
    const f = path.join(__dirname, '..', 'dist-mobile', 'Shop-Invoice-Manager-Phone.html');
    if (!fs.existsSync(f)) return res.status(404).send('Phone version not included in this build.');
    res.set('Cache-Control', 'no-cache'); res.sendFile(f);
  });
  app.use(express.static(path.join(__dirname, '..', 'public')));

  const api = express.Router();
  api.get('/me', (req, res) => res.json({
    local: req.local, authed: !!req.authed, canEdit: !!req.canEdit,
    remoteEnabled: !!setting('pin_hash'), shopName: setting('shop_name'), platform, testMode, realUrl, standalone, version: APP_VERSION,
    cloud: req.local && !testMode ? (() => { const c = cloud.status(); return { configured: c.configured, signedIn: c.signedIn, login: c.login, state: c.state, last_ok: c.last_ok, last_error: c.last_error }; })() : null,
    sync: req.local ? { role: setting('sync_role') || 'hub', hub_name: setting('sync_hub_name') || '', last_ok: setting('sync_last_ok') || '', last_error: setting('sync_last_error') || '' } : null
  }));
  api.post('/login', (req, res) => {
    const ip = req.socket.remoteAddress;
    const rec = loginAttempts.get(ip) || { n: 0, until: 0 };
    if (rec.until > Date.now()) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    const salt = setting('pin_salt'); const hash = setting('pin_hash');
    if (!hash) return res.status(403).json({ error: 'Remote access is turned off. Set a PIN in Settings on the shop computer.' });
    const ok = hashPin(req.body.pin || '', salt) === hash;
    if (!ok) {
      rec.n += 1; if (rec.n >= 5) { rec.until = Date.now() + 5 * 60 * 1000; rec.n = 0; }
      loginAttempts.set(ip, rec);
      return res.status(401).json({ error: 'Wrong PIN.' });
    }
    loginAttempts.delete(ip);
    res.set('Set-Cookie', `sim_session=${encodeURIComponent(makeToken())}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${60 * 60 * 24 * 30}`);
    res.json({ ok: true });
  });
  api.post('/logout', (req, res) => { res.set('Set-Cookie', 'sim_session=; Path=/; Max-Age=0'); res.json({ ok: true }); });

  // ---------- device sync (hub endpoints use their own device tokens, not the PIN) ----------
  const wrap = fn => async (req, res, next) => { try { res.json(await fn(req, res)); } catch (e) { next(e); } };
  // The Android app has no test mode (it can still sync with the shop computer).
  api.use('/test-mode', (req, res, next) => (standalone ? res.status(404).json({ error: 'Test mode isn’t part of this app.' }) : next()));
  api.use('/sync', (req, res, next) => (testMode && !/\/status\/?$/.test(req.path || req.url || '') ? res.status(409).json({ error: 'Sync is turned off in test mode, so practice data never reaches your real computers.' }) : next()));
  // Wi-Fi pairing was replaced by online sync (Settings → Account & online sync).
  api.use('/sync', (req, res, next) => (/\/status\/?$/.test(req.path || req.url || '') ? res.json({ role: 'cloud', devices: [] }) : res.status(410).json({ error: 'Wi-Fi sync was replaced by online sync. Sign in under Settings → Account & online sync.' })));
  api.post('/sync/pair', wrap(req => sync.pair(req.body || {}, req.socket.remoteAddress)));
  api.post('/sync/exchange', wrap(req => sync.exchange(req)));
  api.post('/sync/photos/have', wrap(req => sync.photosHave(req)));
  api.put('/sync/photo/:file', express.raw({ type: () => true, limit: '20mb' }), wrap(req => sync.photoPut(req)));
  api.get('/sync/photo/:file', (req, res, next) => { try { sync.photoGet(req, res); } catch (e) { next(e); } });

  // Everything below needs a signed-in device; writes need edit rights.
  api.use((req, res, next) => {
    if (!req.authed) return res.status(401).json({ error: 'Sign in required' });
    if (req.method !== 'GET' && !req.canEdit) return res.status(403).json({ error: 'This device is view-only.' });
    next();
  });
  const localOnly = (req, res, next) => req.local ? next() : res.status(403).json({ error: 'Only available on the shop computer.' });

  // ---------- settings ----------
  const PUBLIC_SETTINGS = ['invoice_layout', 'flat_rate_services', 'shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_website', 'tax_rate', 'labor_rate', 'labor_taxable', 'shop_fee_label', 'invoice_footer', 'warranty_text', 'next_number', 'remote_edit',
    'setup_done', 'invoice_style', 'shop_logo', 'country', 'province', 'distance_unit', 'tax1_label', 'tax2_label', 'tax2_rate', 'tax2_labor', 'tax_number_label', 'tax_number',
    'parts_markup', 'labor_cost_rate', 'inspection_template', 'service_intervals', 'reminder_lead_days', 'avg_miles_per_day', 'email_body', 'sms_body', 'reminder_sms_body',
    'smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_from', 'twilio_sid', 'twilio_from'];
  const LOCAL_ONLY_SETTINGS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_from', 'twilio_sid', 'twilio_from'];
  api.get('/settings', (req, res) => {
    const out = {};
    for (const k of PUBLIC_SETTINGS) if (req.local || !LOCAL_ONLY_SETTINGS.includes(k)) out[k] = setting(k) ?? '';
    out.remote_enabled = !!setting('pin_hash');
    if (req.local) { out.smtp_pass_set = !!setting('smtp_pass'); out.twilio_token_set = !!setting('twilio_token'); }
    res.json(out);
  });
  api.put('/settings', localOnly, (req, res) => {
    for (const k of PUBLIC_SETTINGS) if (k in req.body) setSetting(k, k === 'shop_phone' ? (tidyPhone(req.body[k] ?? '') || '') : (req.body[k] ?? ''));
    // Shop details are shared by every signed-in device; the newest change wins.
    if (SHOP_KEYS.some(k => k in req.body)) setSetting('shop_mtime', Date.now());
    res.json({ ok: true });
  });
  api.post('/settings/pin', localOnly, (req, res) => {
    const pin = String(req.body.pin || '');
    if (!pin) { setSetting('pin_hash', ''); setSetting('pin_salt', ''); return res.json({ ok: true, remote_enabled: false }); }
    if (!/^\d{4,12}$/.test(pin)) return res.status(400).json({ error: 'PIN must be 4–12 digits.' });
    const salt = crypto.randomBytes(16).toString('hex');
    setSetting('pin_salt', salt); setSetting('pin_hash', hashPin(pin, salt)); // new salt also signs out old devices
    res.json({ ok: true, remote_enabled: true });
  });
  api.get('/network', localOnly, (req, res) => {
    // Real Wi-Fi / Ethernet addresses first. Virtual adapters (VirtualBox, VMware, Hyper-V/WSL, Docker,
    // Bluetooth, the Windows hotspot, VPNs) are marked so the app never tells a phone to use one of those.
    const VIRTUAL = /virtualbox|vmware|vmnet|vethernet|hyper-v|wsl|docker|bluetooth|loopback|local area connection\*|tap|tun|wireguard|surfshark|nord|proton|openvpn|zerotier|hamachi|radmin|vpn|npcap/i;
    const urls = [];
    for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
      for (const a of addrs || []) {
        if (a.family !== 'IPv4' && a.family !== 4) continue;
        if (a.internal || a.address.startsWith('169.254.')) continue;
        const tailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address) || /tailscale/i.test(name);
        const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address);
        const virtual = !tailscale && (VIRTUAL.test(name) || a.address.startsWith('192.168.56.'));
        const rank = tailscale ? 8 : virtual ? 9 : /wi-?fi|wlan|wireless/i.test(name) ? 0 : /ethernet|^en|^eth/i.test(name) ? 1 : isPrivate ? 2 : 5;
        urls.push({ name, url: `http://${a.address}:${port}`, tailscale, virtual, rank });
      }
    }
    urls.sort((x, y) => x.rank - y.rank);
    res.json({ hostname: os.hostname(), port, urls, dataDir });
  });
  // Windows only (the desktop app passes these helpers in): network type and firewall, so phones can connect.
  api.get('/windows/network', localOnly, wrap(async () => (windows ? { available: true, ...(await windows.network()) } : { available: false })));
  api.post('/windows/firewall', localOnly, wrap(async () => (windows ? windows.allowFirewall() : { ok: false, error: 'Only on Windows.' })));
  api.post('/windows/open', localOnly, wrap(async req => (windows ? (req.body?.what === 'firewall' ? windows.openFirewallSettings() : windows.openNetworkSettings()) : { ok: false })));
  // Where this device keeps everything, and how much (for Help and the More page).
  api.get('/storage', localOnly, (req, res) => {
    const n = sql => db.get(sql).n;
    let bytes = 0, photoBytes = 0, photos = 0;
    try { bytes = platform === 'phone' ? db.exportBytes().length : fs.statSync(path.join(dataDir, 'shop.db')).size; } catch {}
    try { for (const f of fs.readdirSync(photosDir)) { photos++; try { photoBytes += fs.statSync(path.join(photosDir, f)).size; } catch {} } } catch {}
    res.json({
      device: platform === 'phone' ? 'phone' : 'computer', path: platform === 'phone' ? '' : dataDir, bytes: bytes + photoBytes,
      counts: { invoices: n('SELECT COUNT(*) n FROM invoices'), customers: n('SELECT COUNT(*) n FROM customers'), vehicles: n('SELECT COUNT(*) n FROM vehicles'), payments: n('SELECT COUNT(*) n FROM payments'), photos }
    });
  });
  // ---------- account & online sync ----------
  const cloudOnly = (req, res, next) => (testMode ? res.status(409).json({ error: 'Online sync is off in test mode, so practice data never reaches your real account.' }) : next());
  api.get('/cloud/status', localOnly, (req, res) => res.json(testMode ? { configured: false, signedIn: false, testMode: true } : cloud.status()));
  api.post('/cloud/configure', localOnly, cloudOnly, wrap(req => cloud.configure(req.body || {})));
  api.post('/cloud/signup', localOnly, cloudOnly, wrap(req => cloud.createAccount(req.body || {})));
  api.post('/cloud/signin', localOnly, cloudOnly, wrap(req => cloud.signIn(req.body || {})));
  api.post('/cloud/reset', localOnly, cloudOnly, wrap(req => cloud.resetPassword(req.body || {})));
  api.post('/cloud/signout', localOnly, cloudOnly, wrap(() => cloud.signOut()));
  api.post('/cloud/sync', localOnly, cloudOnly, wrap(() => cloud.syncNow()));
  // ---------- Google Drive ----------
  const driveOnly = (req, res, next) => (testMode ? res.status(409).json({ error: 'Google Drive is off in test mode, so practice data never reaches your Drive.' }) : next());
  api.get('/drive/status', localOnly, (req, res) => res.json(testMode ? { available: false, testMode: true } : drive.status()));
  api.post('/drive/configure', localOnly, driveOnly, wrap(req => drive.configure(req.body || {})));
  api.post('/drive/connect', localOnly, driveOnly, wrap(() => drive.connect()));
  api.post('/drive/disconnect', localOnly, driveOnly, wrap(() => drive.disconnect()));
  api.post('/drive/options', localOnly, driveOnly, wrap(req => drive.setOptions(req.body || {})));
  api.post('/drive/backup', localOnly, driveOnly, wrap(() => drive.backupNow()));
  api.get('/drive/backups', localOnly, driveOnly, wrap(() => drive.listBackups()));
  api.post('/drive/restore', localOnly, driveOnly, wrap(req => drive.restore((req.body || {}).id)));
  api.post('/drive/pdfs', localOnly, driveOnly, wrap(() => drive.pdfRound()));
  api.get('/sync/discover', localOnly, wrap(() => sync.discover()));
  api.post('/sync/pairing-code', localOnly, (req, res) => res.json(sync.newPairingCode()));
  api.post('/sync/connect', localOnly, wrap(req => sync.connect(req.body || {})));
  api.post('/sync/now', localOnly, wrap(() => sync.syncNow()));
  api.post('/sync/disconnect', localOnly, (req, res) => { sync.disconnect(); res.json({ ok: true }); });
  api.delete('/sync/devices/:id', localOnly, (req, res) => { sync.revoke(req.params.id); res.json({ ok: true }); });
  api.post('/backup', localOnly, (req, res) => res.json({ file: db.backup() }));
  api.get('/backups', localOnly, (req, res) => {
    const dir = path.join(dataDir, 'backups');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort().reverse() : [];
    res.json({ dir, files });
  });

  // ---------- helpers ----------
  // ---------- totals ----------
  // One calculation used everywhere. Inputs are per-invoice sums of rounded line amounts.
  function computeTotals(inv, a) {
    const tax2Labor = inv.tax2_labor == null ? true : !!Number(inv.tax2_labor);
    const labor = round2(a.labor), parts = round2(a.parts), fees = round2(a.fees), services = round2(a.services || 0);
    const taxable = round2(a.taxable), taxable2 = round2(tax2Labor ? a.taxable : a.taxable_nolabor);
    const subtotal = round2(labor + parts + fees + services);
    // Each tax is calculated and rounded on its own (e.g. GST and PST in Canada).
    const tax1 = round2(taxable * (Number(inv.tax_rate) || 0) / 100);
    const tax2 = round2(taxable2 * (Number(inv.tax2_rate) || 0) / 100);
    const tax = round2(tax1 + tax2);
    const total = round2(subtotal + tax);
    const paid = round2(a.paid);
    const balance = round2(total - paid);
    const pay_status = total > 0 && balance <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
    const cost = round2(a.cost);
    const profit = round2(subtotal - cost);
    const margin = subtotal > 0 ? Math.round(profit / subtotal * 1000) / 10 : 0;
    return { labor, parts, fees, services, subtotal, taxable, tax1, tax2, tax, total, paid, balance, pay_status, cost, profit, margin };
  }
  function totalsFor(inv, items, payments) {
    const a = { labor: 0, parts: 0, fees: 0, services: 0, taxable: 0, taxable_nolabor: 0, cost: 0, paid: 0 };
    for (const it of items) {
      const amt = round2(it.qty * it.rate);
      a.cost += round2(it.qty * (Number(it.cost) || 0));
      if (it.type === 'labor') a.labor += amt; else if (it.type === 'fee') a.fees += amt; else if (it.type === 'service') a.services += amt; else a.parts += amt;
      if (it.taxable) { a.taxable += amt; if (it.type !== 'labor') a.taxable_nolabor += amt; }
    }
    a.paid = payments.reduce((s, p) => s + Number(p.amount), 0);
    return computeTotals(inv, a);
  }
  // Lists use one aggregated query instead of a query per invoice (fast with tens of thousands of invoices).
  const invListSql = (scope = '') => `
    SELECT i.*, c.name AS customer_name, c.phone AS customer_phone,
      TRIM(COALESCE(v.year,'') || ' ' || COALESCE(v.make,'') || ' ' || COALESCE(v.model,'')) AS vehicle_label,
      v.vin, v.plate,
      COALESCE(a.labor, 0) AS a_labor, COALESCE(a.parts, 0) AS a_parts, COALESCE(a.fees, 0) AS a_fees, COALESCE(a.services, 0) AS a_services,
      COALESCE(a.taxable, 0) AS a_taxable, COALESCE(a.taxable_nolabor, 0) AS a_taxable_nolabor, COALESCE(a.cost, 0) AS a_cost,
      COALESCE(p.paid, 0) AS a_paid
    FROM invoices i
    JOIN customers c ON c.id = i.customer_id
    LEFT JOIN vehicles v ON v.id = i.vehicle_id
    LEFT JOIN (SELECT invoice_id,
        SUM(CASE WHEN type = 'labor' THEN amt ELSE 0 END) AS labor,
        SUM(CASE WHEN type = 'fee' THEN amt ELSE 0 END) AS fees,
        SUM(CASE WHEN type = 'service' THEN amt ELSE 0 END) AS services,
        SUM(CASE WHEN type NOT IN ('labor', 'fee', 'service') THEN amt ELSE 0 END) AS parts,
        SUM(CASE WHEN taxable THEN amt ELSE 0 END) AS taxable,
        SUM(CASE WHEN taxable AND type != 'labor' THEN amt ELSE 0 END) AS taxable_nolabor,
        SUM(lc) AS cost
      FROM (SELECT invoice_id, type, taxable, r2(qty * rate) AS amt, r2(qty * cost) AS lc FROM items ${scope ? `WHERE invoice_id IN (SELECT id FROM invoices WHERE ${scope})` : ''})
      GROUP BY invoice_id) a ON a.invoice_id = i.id
    LEFT JOIN (SELECT invoice_id, SUM(amount) AS paid FROM payments ${scope ? `WHERE invoice_id IN (SELECT id FROM invoices WHERE ${scope})` : ''} GROUP BY invoice_id) p ON p.invoice_id = i.id`;
  function summarize(r) {
    const { a_labor, a_parts, a_fees, a_services, a_taxable, a_taxable_nolabor, a_cost, a_paid, ...inv } = r;
    return { ...inv, ...computeTotals(inv, { labor: a_labor, parts: a_parts, fees: a_fees, services: a_services, taxable: a_taxable, taxable_nolabor: a_taxable_nolabor, cost: a_cost, paid: a_paid }) };
  }
  // scope narrows the totals subqueries to a few invoices (e.g. one customer) — params for scope come first.
  const listInvoices = (where = '', params = [], tail = ' ORDER BY i.date DESC, i.number DESC', scope = null) =>
    db.all(invListSql(scope ? scope.sql : '') + where + tail, scope ? [...scope.params, ...scope.params, ...params] : params).map(summarize);
  function fullInvoice(id) {
    const inv = db.get(`SELECT i.*, c.name AS customer_name, c.phone AS customer_phone,
      TRIM(COALESCE(v.year,'') || ' ' || COALESCE(v.make,'') || ' ' || COALESCE(v.model,'')) AS vehicle_label, v.vin, v.plate
      FROM invoices i JOIN customers c ON c.id = i.customer_id LEFT JOIN vehicles v ON v.id = i.vehicle_id WHERE i.id = ?`, [id]);
    if (!inv) return null;
    const items = db.all('SELECT * FROM items WHERE invoice_id = ? ORDER BY sort, id', [id]);
    const payments = db.all('SELECT * FROM payments WHERE invoice_id = ? ORDER BY date, id', [id]);
    const customer = db.get('SELECT * FROM customers WHERE id = ?', [inv.customer_id]);
    const vehicle = inv.vehicle_id ? db.get('SELECT * FROM vehicles WHERE id = ?', [inv.vehicle_id]) : null;
    const inspections = db.all('SELECT * FROM inspections WHERE invoice_id = ? ORDER BY sort, id', [id]);
    const photos = db.all('SELECT * FROM photos WHERE invoice_id = ? ORDER BY sort, id', [id]);
    return { ...inv, items, payments, customer, vehicle, inspections, photos, totals: totalsFor(inv, items, payments) };
  }
  const like = q => `%${String(q).trim().replace(/[%_]/g, '')}%`;
  const str = v => (v == null ? null : String(v).trim().slice(0, 2000));
  const int = v => (v === '' || v == null || isNaN(Number(v)) ? null : Math.round(Number(v)));
  const page = req => ({ limit: Math.min(500, Math.max(1, Number(req.query.limit) || 100)), offset: Math.max(0, Number(req.query.offset) || 0) });

  // Search terms: plain text for names, digits-only for phones, letters+digits only for plates and VINs,
  // so "555-214-0937", "(555) 214 0937" and "5552140937" all match the same customer, and "ABC1234" matches "ABC-1234".
  function terms(q) {
    q = String(q || '').trim();
    const digits = q.replace(/\D/g, '');
    const squashed = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return { q, p: like(q), d: digits.length >= 3 ? `%${digits}%` : null, s: squashed.length >= 2 ? `%${squashed}%` : null, num: /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : null };
  }
  const custMatch = t => ({ sql: `(c.name LIKE ? OR c.email LIKE ?${t.d ? ' OR digits(c.phone) LIKE ?' : ''})`, params: [t.p, t.p, ...(t.d ? [t.d] : [])] });
  const vehMatch = t => ({ sql: `(${t.s ? 'squash(v.vin) LIKE ? OR squash(v.plate) LIKE ? OR ' : ''}(COALESCE(v.year,'')||' '||COALESCE(v.make,'')||' '||COALESCE(v.model,'')) LIKE ? OR (COALESCE(v.make,'')||' '||COALESCE(v.model,'')) LIKE ?)`, params: [...(t.s ? [t.s, t.s] : []), t.p, t.p] });

  // ---------- dashboard ----------
  let statsCache = { v: -1, data: null };
  api.get('/stats', (req, res) => {
    if (statsCache.v !== db.version || statsCache.day !== today()) {
      const all = listInvoices();
      const t = today();
      const paidToday = db.get('SELECT SUM(amount) AS s FROM payments WHERE date = ?', [t]).s || 0;
      const monthStart = t.slice(0, 8) + '01';
      const month = all.filter(i => i.status === 'completed' && i.date >= monthStart);
      const unpaid = all.filter(i => i.status === 'completed' && i.balance > 0);
      const sub = month.reduce((s, i) => s + i.subtotal, 0), prof = month.reduce((s, i) => s + i.profit, 0);
      statsCache = { v: db.version, day: t, data: {
        open: all.filter(i => i.status !== 'completed').length,
        awaiting_approval: all.filter(i => i.status === 'estimate').length,
        in_progress: all.filter(i => i.status === 'in_progress').length,
        unpaid_count: unpaid.length,
        unpaid_total: round2(unpaid.reduce((s, i) => s + i.balance, 0)),
        collected_today: round2(paidToday),
        month_revenue: round2(month.reduce((s, i) => s + i.total, 0)),
        month_labor: round2(month.reduce((s, i) => s + i.labor, 0)),
        month_parts: round2(month.reduce((s, i) => s + i.parts, 0)),
        month_services: round2(month.reduce((s, i) => s + (i.services || 0), 0)),
        month_profit: round2(prof),
        month_margin: sub > 0 ? Math.round(prof / sub * 1000) / 10 : 0,
        reminders_due: ctx.remindersAll ? ctx.remindersAll().filter(r => r.services.some(s => s.due && !s.contacted)).length : 0,
        open_orders: all.filter(i => i.status !== 'completed').slice(0, 8),
        recent: all.filter(i => i.status === 'completed').slice(0, 8),
        counts: { customers: db.get('SELECT COUNT(*) AS n FROM customers').n, invoices: all.length }
      } };
    }
    res.json(statsCache.data);
  });

  api.get('/search', (req, res) => {
    const t = terms(req.query.q);
    if (!t.q) return res.json({ customers: [], vehicles: [], invoices: [] });
    const cm = custMatch(t), vm = vehMatch(t);
    res.json({
      customers: db.all(`SELECT c.* FROM customers c WHERE ${cm.sql} ORDER BY c.name LIMIT 10`, cm.params),
      vehicles: db.all(`SELECT v.*, c.name AS customer_name, c.phone AS customer_phone FROM vehicles v JOIN customers c ON c.id = v.customer_id WHERE ${vm.sql} LIMIT 10`, vm.params),
      invoices: t.num != null ? listInvoices(' WHERE i.number = ?', [t.num], ' LIMIT 5', { sql: 'number = ?', params: [t.num] }) : []
    });
  });

  // ---------- customers ----------
  api.get('/customers', (req, res) => {
    const t = terms(req.query.q); const { limit, offset } = page(req);
    const cm = t.q ? custMatch(t) : { sql: '1', params: [] };
    const total = db.get(`SELECT COUNT(*) AS n FROM customers c WHERE ${cm.sql}`, cm.params).n;
    const rows = db.all(`SELECT c.*, (SELECT COUNT(*) FROM vehicles v WHERE v.customer_id = c.id) AS vehicle_count,
      (SELECT COUNT(*) FROM invoices i WHERE i.customer_id = c.id) AS invoice_count,
      (SELECT MAX(i.date) FROM invoices i WHERE i.customer_id = c.id) AS last_visit
      FROM customers c WHERE ${cm.sql} ORDER BY c.name COLLATE NOCASE LIMIT ? OFFSET ?`, [...cm.params, limit, offset]);
    res.json({ rows, total, limit, offset });
  });
  api.get('/customers/check', (req, res) => {
    const d = String(req.query.phone || '').replace(/\D/g, '').replace(/^1(\d{10})$/, '$1');
    const email = String(req.query.email || '').trim().toLowerCase();
    const matches = [];
    if (d.length >= 7) matches.push(...db.all(`SELECT * FROM customers WHERE digits(phone) LIKE ? AND id != ? LIMIT 3`, ['%' + d, Number(req.query.exclude) || 0]));
    if (email) matches.push(...db.all(`SELECT * FROM customers WHERE lower(email) = ? AND id != ? LIMIT 3`, [email, Number(req.query.exclude) || 0]));
    res.json([...new Map(matches.map(m => [m.id, m])).values()]);
  });
  api.get('/customers/:id', (req, res) => {
    const c = db.get('SELECT * FROM customers WHERE id = ?', [req.params.id]);
    if (!c) return res.status(404).json({ error: 'Not found' });
    c.vehicles = db.all('SELECT * FROM vehicles WHERE customer_id = ? ORDER BY id DESC', [c.id]);
    c.invoices = listInvoices(' WHERE i.customer_id = ?', [c.id], undefined, { sql: 'customer_id = ?', params: [c.id] });
    c.lifetime = round2(c.invoices.filter(i => i.status === 'completed').reduce((s, i) => s + i.total, 0));
    c.balance = round2(c.invoices.filter(i => i.status === 'completed').reduce((s, i) => s + Math.max(0, i.balance), 0));
    res.json(c);
  });
  // Tidy phone numbers as they're saved: 10-digit North American numbers become (555) 214-0937.
  function tidyPhone(v) {
    const s = str(v); if (!s) return null;
    const d = s.replace(/\D/g, '');
    const nanp = ['US', 'CA', ''].includes(setting('country') || '');
    if (nanp && (d.length === 10 || (d.length === 11 && d[0] === '1')) && !/[a-z]/i.test(s)) {
      const x = d.slice(-10); return `(${x.slice(0, 3)}) ${x.slice(3, 6)}-${x.slice(6)}`;
    }
    return s;
  }
  // One-time tidy of phone numbers saved by older versions.
  if (setting('phones_tidied') !== '1') {
    db.tx(() => { for (const c of db.all('SELECT id, phone FROM customers WHERE phone IS NOT NULL')) { const t = tidyPhone(c.phone); if (t !== c.phone) db.run('UPDATE customers SET phone = ? WHERE id = ?', [t, c.id]); } });
    setSetting('phones_tidied', '1');
  }
  const custFields = b => [str(b.name) || 'Unnamed customer', tidyPhone(b.phone), str(b.email)?.toLowerCase() || null, str(b.address), str(b.notes)];
  api.post('/customers', (req, res) => {
    const { id } = db.run('INSERT INTO customers (name, phone, email, address, notes) VALUES (?,?,?,?,?)', custFields(req.body));
    res.json(db.get('SELECT * FROM customers WHERE id = ?', [id]));
  });
  api.put('/customers/:id', (req, res) => {
    if (!db.get('SELECT id FROM customers WHERE id = ?', [req.params.id])) return res.status(404).json({ error: 'Not found' });
    db.run('UPDATE customers SET name=?, phone=?, email=?, address=?, notes=? WHERE id=?', [...custFields(req.body), req.params.id]);
    res.json(db.get('SELECT * FROM customers WHERE id = ?', [req.params.id]));
  });
  api.delete('/customers/:id', (req, res) => {
    const c = db.get('SELECT id FROM customers WHERE id = ?', [req.params.id]);
    if (!c) return res.status(404).json({ error: 'Not found' });
    if (db.get('SELECT 1 AS x FROM invoices WHERE customer_id = ?', [c.id])) return res.status(400).json({ error: 'This customer has invoices, so they can’t be deleted. Their history is part of your records.' });
    db.tx(() => {
      for (const v of db.all('SELECT id FROM vehicles WHERE customer_id = ?', [c.id])) { db.run('DELETE FROM reminder_contacts WHERE vehicle_id = ?', [v.id]); db.run('DELETE FROM vehicles WHERE id = ?', [v.id]); }
      db.run('DELETE FROM customers WHERE id = ?', [c.id]);
    });
    res.json({ ok: true });
  });

  // ---------- vehicles ----------
  const vehFields = b => [str(b.year), str(b.make), str(b.model), str(b.trim), str(b.engine), str(b.vin)?.toUpperCase().replace(/\s/g, '') || null, str(b.plate)?.toUpperCase() || null, int(b.mileage), str(b.notes)];
  api.get('/vehicles/check', (req, res) => {
    const vin = String(req.query.vin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const plate = String(req.query.plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const ex = Number(req.query.exclude) || 0;
    const rows = [];
    if (vin.length >= 11) rows.push(...db.all('SELECT v.*, c.name AS customer_name FROM vehicles v JOIN customers c ON c.id = v.customer_id WHERE squash(v.vin) = ? AND v.id != ?', [vin, ex]));
    if (plate.length >= 3) rows.push(...db.all('SELECT v.*, c.name AS customer_name FROM vehicles v JOIN customers c ON c.id = v.customer_id WHERE squash(v.plate) = ? AND v.id != ?', [plate, ex]));
    res.json([...new Map(rows.map(r => [r.id, r])).values()]);
  });
  api.get('/vehicles/:id', (req, res) => {
    const v = db.get('SELECT * FROM vehicles WHERE id = ?', [req.params.id]);
    if (!v) return res.status(404).json({ error: 'Not found' });
    v.customer = db.get('SELECT * FROM customers WHERE id = ?', [v.customer_id]);
    v.invoices = listInvoices(' WHERE i.vehicle_id = ?', [v.id], undefined, { sql: 'vehicle_id = ?', params: [v.id] });
    v.reminders = ctx.remindersFor ? (ctx.remindersFor([v.id])[0] || {}) : {};
    v.lifetime = round2(v.invoices.filter(i => i.status === 'completed').reduce((s, i) => s + i.total, 0));
    res.json(v);
  });
  api.post('/vehicles', (req, res) => {
    const cust = db.get('SELECT id FROM customers WHERE id = ?', [req.body.customer_id]);
    if (!cust) return res.status(400).json({ error: 'Customer not found' });
    const { id } = db.run('INSERT INTO vehicles (year, make, model, trim, engine, vin, plate, mileage, notes, customer_id) VALUES (?,?,?,?,?,?,?,?,?,?)', [...vehFields(req.body), cust.id]);
    res.json(db.get('SELECT * FROM vehicles WHERE id = ?', [id]));
  });
  api.put('/vehicles/:id', (req, res) => {
    const v = db.get('SELECT id, customer_id FROM vehicles WHERE id = ?', [req.params.id]);
    if (!v) return res.status(404).json({ error: 'Not found' });
    // Optional: move the vehicle to another owner (car was sold to another customer).
    const newOwner = req.body.customer_id && Number(req.body.customer_id) !== v.customer_id && db.get('SELECT id FROM customers WHERE id = ?', [req.body.customer_id]);
    db.run(`UPDATE vehicles SET year=?, make=?, model=?, trim=?, engine=?, vin=?, plate=?, mileage=?, notes=?${newOwner ? ', customer_id=' + Number(newOwner.id) : ''} WHERE id=?`, [...vehFields(req.body), v.id]);
    res.json(db.get('SELECT * FROM vehicles WHERE id = ?', [v.id]));
  });
  api.delete('/vehicles/:id', (req, res) => {
    const v = db.get('SELECT id FROM vehicles WHERE id = ?', [req.params.id]);
    if (!v) return res.status(404).json({ error: 'Not found' });
    if (db.get('SELECT 1 AS x FROM invoices WHERE vehicle_id = ?', [v.id])) return res.status(400).json({ error: 'This vehicle has service history, so it can’t be deleted.' });
    db.tx(() => { db.run('DELETE FROM reminder_contacts WHERE vehicle_id = ?', [v.id]); db.run('DELETE FROM vehicles WHERE id = ?', [v.id]); });
    res.json({ ok: true });
  });

  // ---------- invoices ----------
  api.get('/invoices', (req, res) => {
    const where = []; const params = [];
    const t = terms(req.query.q);
    if (t.q) {
      const cm = custMatch(t), vm = vehMatch(t);
      where.push(`(${cm.sql} OR ${vm.sql} OR CAST(i.number AS TEXT) LIKE ? OR i.concern LIKE ?)`);
      params.push(...cm.params, ...vm.params, t.q.replace('#', '') + '%', t.p);
    }
    if (req.query.status === 'open') where.push(`i.status != 'completed'`);
    else if (STATUSES.includes(req.query.status)) { where.push('i.status = ?'); params.push(req.query.status); }
    if (req.query.from) { where.push('i.date >= ?'); params.push(req.query.from); }
    if (req.query.to) { where.push('i.date <= ?'); params.push(req.query.to); }
    if (req.query.tech) { where.push('i.tech = ?'); params.push(req.query.tech); }
    let rows = listInvoices(where.length ? ' WHERE ' + where.join(' AND ') : '', params);
    if (['paid', 'partial', 'unpaid'].includes(req.query.pay)) rows = rows.filter(r => r.status === 'completed' && r.pay_status === req.query.pay);
    if (req.query.pay === 'owing') rows = rows.filter(r => r.status === 'completed' && r.balance > 0);
    const { limit, offset } = page(req);
    const sum = round2(rows.reduce((s, r) => s + r.total, 0)), owing = round2(rows.reduce((s, r) => s + (r.status === 'completed' ? Math.max(0, r.balance) : 0), 0));
    res.json({ rows: rows.slice(offset, offset + limit), total: rows.length, sum, owing, limit, offset });
  });
  api.get('/invoices/:id', (req, res) => {
    const inv = fullInvoice(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Not found' });
    res.json(inv);
  });
  api.post('/invoices', (req, res) => {
    const cust = db.get('SELECT id FROM customers WHERE id = ?', [req.body.customer_id]);
    if (!cust) return res.status(400).json({ error: 'Pick a customer first' });
    const veh = req.body.vehicle_id ? db.get('SELECT * FROM vehicles WHERE id = ? AND customer_id = ?', [req.body.vehicle_id, cust.id]) : null;
    const id = db.tx(() => {
      const number = Number(setting('next_number')) || 1001;
      const taken = db.get('SELECT MAX(number) AS m FROM invoices').m || 0;
      const n = Math.max(number, taken + 1);
      const r = db.run('INSERT INTO invoices (number, customer_id, vehicle_id, status, date, mileage_in, tax_rate, tax2_rate, tax1_label, tax2_label, tax2_labor) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        [n, cust.id, veh ? veh.id : null, 'estimate', today(), veh ? veh.mileage : null, Number(setting('tax_rate')) || 0,
         Number(setting('tax2_rate')) || 0, setting('tax1_label') || 'Sales tax', setting('tax2_label') || '', setting('tax2_labor') === '0' ? 0 : 1]);
      setSetting('next_number', n + 1);
      return r.id;
    });
    res.json(fullInvoice(id));
  });
  api.put('/invoices/:id', (req, res) => {
    const inv = db.get('SELECT * FROM invoices WHERE id = ?', [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Not found' });
    const b = req.body;
    const status = STATUSES.includes(b.status) ? b.status : inv.status;
    const items = Array.isArray(b.items) ? b.items : null;
    const has = k => Object.prototype.hasOwnProperty.call(b, k);
    db.tx(() => {
      const next = [
        status, /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : inv.date,
        has('mileage_in') ? int(b.mileage_in) : inv.mileage_in, has('mileage_out') ? int(b.mileage_out) : inv.mileage_out,
        has('tech') ? str(b.tech) : inv.tech, has('concern') ? str(b.concern) : inv.concern,
        has('notes_customer') ? str(b.notes_customer) : inv.notes_customer, has('notes_internal') ? str(b.notes_internal) : inv.notes_internal,
        (!has('tax_rate') || b.tax_rate === '' || isNaN(Number(b.tax_rate))) ? inv.tax_rate : Number(b.tax_rate),
        b.vehicle_id !== undefined ? (int(b.vehicle_id)) : inv.vehicle_id,
        (!has('tax2_rate') || b.tax2_rate === '' || isNaN(Number(b.tax2_rate))) ? inv.tax2_rate : Number(b.tax2_rate)];
      const cur = [inv.status, inv.date, inv.mileage_in, inv.mileage_out, inv.tech, inv.concern, inv.notes_customer, inv.notes_internal, inv.tax_rate, inv.vehicle_id, inv.tax2_rate];
      // Only touch the row when something changed, so an idle "Save" never overrides an edit made on another device.
      if (next.some((v, i) => String(v ?? '') !== String(cur[i] ?? ''))) {
        db.run(`UPDATE invoices SET status=?, date=?, mileage_in=?, mileage_out=?, tech=?, concern=?, notes_customer=?, notes_internal=?, tax_rate=?, vehicle_id=?, tax2_rate=?, updated_at=datetime('now') WHERE id=?`, [...next, inv.id]);
      }
      if (items) {
        // Line items keep their global id (uid) so sync can tell an edit from a new line.
        const existing = new Map(db.all('SELECT * FROM items WHERE invoice_id = ?', [inv.id]).map(x => [x.uid, x]));
        const kept = new Set();
        items.forEach((it, i) => {
          const row = [ITEM_TYPES.includes(it.type) ? it.type : 'part', str(it.description), str(it.part_no), Number(it.qty) || 0, Number(it.rate) || 0, it.taxable ? 1 : 0, i, round2(Number(it.cost) || 0)];
          const ex = it.uid && existing.get(it.uid);
          if (ex) {
            kept.add(ex.uid);
            const old = [ex.type, ex.description, ex.part_no, ex.qty, ex.rate, ex.taxable, ex.sort, ex.cost];
            if (row.some((v, j) => String(v ?? '') !== String(old[j] ?? ''))) db.run('UPDATE items SET type=?, description=?, part_no=?, qty=?, rate=?, taxable=?, sort=?, cost=? WHERE id=?', [...row, ex.id]);
          } else {
            db.run('INSERT INTO items (type, description, part_no, qty, rate, taxable, sort, cost, invoice_id) VALUES (?,?,?,?,?,?,?,?,?)', [...row, inv.id]);
          }
        });
        for (const [uid, ex] of existing) if (!kept.has(uid)) db.run('DELETE FROM items WHERE id = ?', [ex.id]);
      }
      const mOut = int(b.mileage_out) || int(b.mileage_in);
      if (mOut && inv.vehicle_id) db.run('UPDATE vehicles SET mileage = ? WHERE id = ? AND (mileage IS NULL OR mileage < ?)', [mOut, inv.vehicle_id, mOut]);
    });
    res.json(fullInvoice(inv.id));
  });
  api.delete('/invoices/:id', (req, res) => {
    const inv = db.get('SELECT * FROM invoices WHERE id = ?', [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Not found' });
    if (inv.status === 'completed') return res.status(400).json({ error: 'Completed invoices can’t be deleted. Keep them for your records.' });
    db.tx(() => {
      const files = db.all('SELECT file FROM photos WHERE invoice_id = ?', [inv.id]).map(r => r.file);
      for (const child of ['items', 'payments', 'inspections', 'photos']) db.run(`DELETE FROM ${child} WHERE invoice_id = ?`, [inv.id]);
      for (const f of files) { try { if (/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(f)) fs.unlinkSync(path.join(photosDir, f)); } catch {} }
      db.run('DELETE FROM invoices WHERE id = ?', [inv.id]);
    });
    res.json({ ok: true });
  });
  api.post('/invoices/:id/payments', (req, res) => {
    const inv = db.get('SELECT id FROM invoices WHERE id = ?', [req.params.id]);
    if (!inv) return res.status(404).json({ error: 'Not found' });
    const amount = round2(req.body.amount);
    if (!(amount > 0)) return res.status(400).json({ error: 'Enter an amount above zero' });
    db.run('INSERT INTO payments (invoice_id, amount, method, date, note) VALUES (?,?,?,?,?)', [inv.id, amount, str(req.body.method) || 'Cash', /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '') ? req.body.date : today(), str(req.body.note)]);
    res.json(fullInvoice(inv.id));
  });
  api.delete('/payments/:id', (req, res) => {
    const p = db.get('SELECT * FROM payments WHERE id = ?', [req.params.id]);
    if (!p) return res.status(404).json({ error: 'Not found' });
    db.run('DELETE FROM payments WHERE id = ?', [p.id]);
    res.json(fullInvoice(p.invoice_id));
  });

  Object.assign(ctx, { db, setting, setSetting, localOnly, fullInvoice, today, str, photosDir, renderPdf, secrets, testMode, port });

  // ---------- test mode ----------
  // On Windows the practice copy is a second instance on the next port (this computer only), with its own data folder.
  const TEST_COPY = ['invoice_layout', 'flat_rate_services', 'shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_website', 'tax_rate', 'labor_rate', 'labor_taxable', 'shop_fee_label', 'invoice_footer', 'warranty_text',
    'parts_markup', 'labor_cost_rate', 'inspection_template', 'service_intervals', 'reminder_lead_days', 'avg_miles_per_day', 'email_body', 'sms_body', 'reminder_sms_body',
    'country', 'province', 'distance_unit', 'tax1_label', 'tax2_label', 'tax2_rate', 'tax2_labor', 'tax_number_label', 'tax_number', 'invoice_style', 'shop_logo'];
  let testSrv = null;
  async function openTestMode(reset = false) {
    const dir = path.join(dataDir, 'test-mode');
    if (reset && testSrv) { testSrv.close(); testSrv = null; await new Promise(r => setTimeout(r, 300)); }
    if (reset) fs.rmSync(dir, { recursive: true, force: true });
    if (!testSrv) {
      const shop = {}; for (const k of TEST_COPY) shop[k] = setting(k);
      testSrv = await createServer({ dataDir: dir, port: port + 1, host: '127.0.0.1', testMode: true, seedSettings: shop, renderPdf, platform,
        realUrl: `http://localhost:${port}/`, onTestReset: () => openTestMode(true) });
    }
    return `http://localhost:${port + 1}/`;
  }
  if (!testMode && platform === 'desktop') {
    api.post('/test-mode/open', localOnly, wrap(async () => ({ url: await openTestMode(false) })));
  }
  if (testMode) {
    api.post('/test-mode/reset', localOnly, (req, res) => { res.json({ ok: true }); setTimeout(() => onTestReset && onTestReset(), 50); });
  }
  registerFeatures(api, ctx);

  // ---------- CSV export ----------
  api.get('/export/invoices.csv', (req, res) => {
    const rows = listInvoices('', [], ' ORDER BY i.number');
    const cols = ['number', 'date', 'status', 'customer_name', 'customer_phone', 'vehicle_label', 'vin', 'plate', 'labor', 'parts', 'services', 'fees', 'tax1', 'tax2', 'tax', 'total', 'paid', 'balance', 'pay_status', 'cost', 'profit', 'margin'];
    const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
    res.set('Content-Type', 'text/csv');
    res.set('Content-Disposition', `attachment; filename="invoices-${today()}.csv"`);
    res.send([cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n'));
  });

  app.use('/api', api);
  app.use((err, req, res, next) => {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(err); res.status(500).json({ error: 'Something went wrong: ' + err.message });
  });

  // Daily automatic backup (checks hourly; one per calendar day).
  function autoBackup() {
    const t = today();
    if (setting('last_backup_day') !== t) { try { db.backup(); setSetting('last_backup_day', t); } catch (e) { console.error('Backup failed', e); } }
  }
  if (!testMode) { autoBackup(); cloud.start(); drive.start(); }
  const backupTimer = testMode ? null : setInterval(autoBackup, 60 * 60 * 1000);

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, host, () => resolve(s));
    s.on('error', reject);
  });
  return {
    server, port, db, keepOnRestore,
    close() {
      clearInterval(backupTimer); sync.stop(); cloud.stop(); drive.stop(); db.saveNow(); server.close(); server.closeAllConnections?.();
      if (testSrv) { testSrv.close(); testSrv = null; }
    }
  };
}

module.exports = { createServer };
