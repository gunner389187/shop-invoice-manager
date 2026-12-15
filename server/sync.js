'use strict';
/*
 * Sync engine. Hub-and-spoke: one "main shop computer" (hub) and any number of synced devices (clients).
 * Every device keeps a full copy and works offline. A sync is one round trip:
 *   client → hub: "here are my changes since I last pushed; send me yours since <hubSeq>"
 *   hub applies them, answers with its changes, client applies those.
 * Conflict rule: per row, the most recent change wins (mtime, then device id as a tie-break).
 * Line items and payments are separate rows, so edits on two devices rarely touch the same row.
 * Deletes travel as tombstones. Invoice-number clashes are settled by the hub (it renumbers the newcomer).
 */
const crypto = require('crypto');
const os = require('os');
const fs = require('fs');
const path = require('path');
const PHOTO_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;

const SPEC = {
  customers: { cols: ['name', 'phone', 'email', 'address', 'notes', 'created_at'], fks: {} },
  vehicles: { cols: ['year', 'make', 'model', 'trim', 'engine', 'vin', 'plate', 'mileage', 'notes', 'created_at'], fks: { customer_id: ['customers', true] } },
  invoices: { cols: ['number', 'status', 'date', 'mileage_in', 'mileage_out', 'tech', 'concern', 'notes_customer', 'notes_internal', 'tax_rate', 'tax2_rate', 'tax1_label', 'tax2_label', 'tax2_labor', 'created_at', 'updated_at'], fks: { customer_id: ['customers', true], vehicle_id: ['vehicles', false] } },
  items: { cols: ['type', 'description', 'part_no', 'qty', 'rate', 'cost', 'taxable', 'sort'], fks: { invoice_id: ['invoices', true] } },
  payments: { cols: ['amount', 'method', 'date', 'note'], fks: { invoice_id: ['invoices', true] } },
  inspections: { cols: ['section', 'name', 'status', 'note', 'sort'], fks: { invoice_id: ['invoices', true] } },
  photos: { cols: ['file', 'caption', 'on_invoice', 'sort', 'created_at'], fks: { invoice_id: ['invoices', true] } },
  reminder_contacts: { cols: ['service', 'contacted_at', 'method', 'note'], fks: { vehicle_id: ['vehicles', true] } }
};
const ORDER = Object.keys(SPEC);
const SHOP_KEYS = ['invoice_layout', 'flat_rate_services', 'shop_name', 'shop_address', 'shop_phone', 'shop_email', 'shop_website', 'tax_rate', 'labor_rate', 'labor_taxable', 'shop_fee_label', 'invoice_footer', 'warranty_text', 'parts_markup', 'labor_cost_rate', 'inspection_template', 'service_intervals', 'reminder_lead_days', 'avg_miles_per_day', 'email_body', 'sms_body', 'reminder_sms_body', 'country', 'province', 'distance_unit', 'tax1_label', 'tax2_label', 'tax2_rate', 'tax2_labor', 'tax_number_label', 'tax_number', 'invoice_style', 'shop_logo'];
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const PROTOCOL = 1;

function createSync({ db, setting, setSetting, port, photosDir, log = console }) {
  const photoPath = f => PHOTO_RE.test(f) ? path.join(photosDir, f) : null;
  const hasPhoto = f => { const p = photoPath(f); return !!p && fs.existsSync(p); };
  const deviceId = () => setting('device_id');
  const role = () => setting('sync_role') || 'hub';

  /* ---------- collect local changes ---------- */
  function collect(sinceSeq) {
    const rows = [];
    for (const t of ORDER) {
      const { cols, fks } = SPEC[t];
      const fkSel = Object.entries(fks).map(([fk, [parent]]) => `(SELECT uid FROM ${parent} WHERE id = x.${fk}) AS ${fk}`).join(', ');
      const sql = `SELECT x.uid, x.mtime, x.origin, x.seq, ${cols.map(c => 'x.' + c).join(', ')}${fkSel ? ', ' + fkSel : ''} FROM ${t} x WHERE x.seq > ? ORDER BY x.seq`;
      for (const r of db.all(sql, [sinceSeq])) {
        const { uid, mtime, origin, seq, ...d } = r;
        rows.push({ t, uid, mtime, origin, seq, d });
      }
    }
    const tombs = db.all('SELECT tbl AS t, uid, mtime, origin, seq FROM tombstones WHERE seq > ? ORDER BY seq', [sinceSeq]);
    return { rows, tombs };
  }

  const newer = (a, b) => a.mtime > b.mtime || (a.mtime === b.mtime && String(a.origin) >= String(b.origin));

  /* ---------- apply changes from another device ---------- */
  // cloud: no main computer settles invoice-number clashes, so every device follows one rule —
  // the invoice with the smaller uid keeps the number; the other is renumbered by the device that made it.
  // Rows whose parent hasn't arrived yet are returned in stats.orphans so the caller can retry them later.
  function apply({ rows = [], tombs = [] }, { asHub, cloud = false }) {
    const stats = { applied: 0, skipped: 0, deleted: 0, renumbered: 0, orphans: [] };
    const me = deviceId();
    const nextFree = () => Math.max(Number(setting('next_number')) || 0, (db.get('SELECT MAX(number) AS m FROM invoices').m || 0) + 1);
    const cloudRenumber = [];
    const renumber = [];
    const sorted = rows.filter(r => SPEC[r.t] && r.uid)
      .sort((a, b) => ORDER.indexOf(a.t) - ORDER.indexOf(b.t) || (a.seq - b.seq));
    db.tx(() => {
      db.applying(() => {
        for (const r of sorted) {
          const { cols, fks } = SPEC[r.t];
          const tomb = db.get('SELECT mtime, origin FROM tombstones WHERE tbl = ? AND uid = ?', [r.t, r.uid]);
          if (tomb && newer(tomb, r)) { stats.skipped++; continue; }
          const local = db.get(`SELECT id, mtime, origin FROM ${r.t} WHERE uid = ?`, [r.uid]);
          if (local && newer(local, r)) { stats.skipped++; continue; }

          const vals = cols.map(c => r.d[c] === undefined ? null : r.d[c]);
          const fkCols = [], fkVals = [];
          let orphan = false;
          for (const [fk, [parent, required]] of Object.entries(fks)) {
            const puid = r.d[fk];
            const pid = puid ? (db.get(`SELECT id FROM ${parent} WHERE uid = ?`, [puid]) || {}).id : null;
            if (!pid && required) { orphan = true; break; }
            fkCols.push(fk); fkVals.push(pid || null);
          }
          if (orphan) { stats.skipped++; if (cloud) stats.orphans.push(r); continue; }

          if (r.t === 'invoices') {
            const num = Number(r.d.number);
            const clash = db.get('SELECT id, number FROM invoices WHERE number = ? AND uid != ?', [num, r.uid]);
            if (clash && cloud) {
              const loc = db.get('SELECT uid, origin FROM invoices WHERE id = ?', [clash.id]);
              if (String(r.uid) < String(loc.uid)) {
                // Incoming keeps the number. Move ours: for real if we made it (so the fix syncs), quietly if not.
                const n = nextFree(); setSetting('next_number', n + 1);
                db.run('UPDATE invoices SET number = ? WHERE id = ?', [n, clash.id]);
                if (loc.origin === me) cloudRenumber.push({ uid: loc.uid });
              } else {
                // Ours keeps it; park the incoming one on a free number until the device that made it renumbers it.
                const n = nextFree(); setSetting('next_number', n + 1);
                vals[cols.indexOf('number')] = n;
              }
            } else if (clash) {
              if (asHub) {
                // Keep the hub's numbering; give the incoming invoice the next free number.
                const next = Math.max(Number(setting('next_number')) || 0, (db.get('SELECT MAX(number) AS m FROM invoices').m || 0) + 1);
                vals[cols.indexOf('number')] = next;
                setSetting('next_number', next + 1);
                renumber.push({ uid: r.uid, number: next });
              } else {
                // Client: park the local clashing invoice on a temporary number; the hub's renumbered copy follows.
                db.run('UPDATE invoices SET number = ? WHERE id = ?', [-Math.abs(clash.number) - Date.now() % 100000, clash.id]);
              }
            }
          }

          const allCols = [...cols, ...fkCols];
          const allVals = [...vals, ...fkVals];
          if (local) {
            db.run(`UPDATE ${r.t} SET ${allCols.map(c => c + ' = ?').join(', ')}, mtime = ?, origin = ? WHERE id = ?`, [...allVals, r.mtime, r.origin, local.id]);
          } else {
            db.run(`INSERT INTO ${r.t} (uid, ${allCols.join(', ')}, mtime, origin) VALUES (?, ${allCols.map(() => '?').join(', ')}, ?, ?)`, [r.uid, ...allVals, r.mtime, r.origin]);
          }
          stats.applied++;
        }

        // Deletes: children first so foreign keys stay happy.
        const tsorted = tombs.filter(x => SPEC[x.t] && x.uid).sort((a, b) => ORDER.indexOf(b.t) - ORDER.indexOf(a.t));
        for (const tb of tsorted) {
          const existing = db.get('SELECT mtime, origin FROM tombstones WHERE tbl = ? AND uid = ?', [tb.t, tb.uid]);
          if (existing && newer(existing, tb)) continue;
          const local = db.get(`SELECT id, mtime, origin FROM ${tb.t} WHERE uid = ?`, [tb.uid]);
          if (local && newer(local, tb)) continue; // edited here after it was deleted there: keep it
          if (local) {
            if (tb.t === 'invoices') for (const child of ['items', 'payments', 'inspections', 'photos']) db.run(`DELETE FROM ${child} WHERE invoice_id = ?`, [local.id]);
            if (tb.t === 'vehicles') db.run('DELETE FROM reminder_contacts WHERE vehicle_id = ?', [local.id]);
            if (tb.t === 'customers' && db.get('SELECT 1 AS x FROM invoices WHERE customer_id = ?', [local.id])) continue;
            if (tb.t === 'vehicles') db.run('UPDATE invoices SET vehicle_id = NULL WHERE vehicle_id = ?', [local.id]);
            db.run(`DELETE FROM ${tb.t} WHERE id = ?`, [local.id]);
            stats.deleted++;
          }
          const seq = db.bumpSeq();
          db.run('INSERT OR REPLACE INTO tombstones (tbl, uid, mtime, origin, seq) VALUES (?, ?, ?, ?, ?)', [tb.t, tb.uid, tb.mtime, tb.origin, seq]);
        }
      });
      // Outside "applying" so these get stamped as fresh hub changes and flow back to every device.
      for (const rn of renumber) { db.run('UPDATE invoices SET number = ? WHERE uid = ?', [rn.number, rn.uid]); stats.renumbered++; }
      // Touch our own renumbered invoices outside "applying" so the new number is stamped as a fresh change and synced.
      for (const rn of cloudRenumber) { db.run('UPDATE invoices SET number = number WHERE uid = ?', [rn.uid]); stats.renumbered++; }
      if (!asHub) {
        const max = db.get('SELECT MAX(number) AS m FROM invoices').m || 0;
        if ((Number(setting('next_number')) || 0) <= max) setSetting('next_number', max + 1);
      }
    });
    return stats;
  }

  /* ---------- hub side ---------- */
  let pairing = null; // { code, expires }
  const pairFails = new Map();
  function newPairingCode() {
    pairing = { code: String(crypto.randomInt(0, 1000000)).padStart(6, '0'), expires: Date.now() + 10 * 60 * 1000 };
    return pairing;
  }
  function pair(body, ip) {
    if (role() !== 'hub') throw httpErr(409, 'That computer is not set up as the main shop computer.');
    const f = pairFails.get(ip) || { n: 0, until: 0 };
    if (f.until > Date.now()) throw httpErr(429, 'Too many attempts. Wait a few minutes.');
    if (!pairing || pairing.expires < Date.now() || String(body.code || '') !== pairing.code) {
      f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60 * 1000; f.n = 0; } pairFails.set(ip, f);
      throw httpErr(401, 'Pairing code is wrong or expired. Make a new one on the main shop computer.');
    }
    pairing = null; pairFails.delete(ip);
    const dev = String(body.device_id || '').slice(0, 64);
    if (!dev) throw httpErr(400, 'Missing device id');
    if (dev === deviceId()) throw httpErr(400, 'A computer can’t pair with itself.');
    const token = crypto.randomBytes(32).toString('hex');
    db.run(`INSERT INTO sync_devices (device_id, name, token_hash, revoked) VALUES (?, ?, ?, 0)
            ON CONFLICT(device_id) DO UPDATE SET name = excluded.name, token_hash = excluded.token_hash, revoked = 0, paired_at = datetime('now')`,
      [dev, String(body.name || 'Device').slice(0, 80), sha(token)]);
    return { token, hub_device_id: deviceId(), hub_name: setting('shop_name') + ' — ' + os.hostname(), protocol: PROTOCOL };
  }
  function authDevice(req) {
    const m = /^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization || '');
    const d = m && db.get('SELECT * FROM sync_devices WHERE token_hash = ? AND revoked = 0', [sha(m[1])]);
    if (!d) throw httpErr(401, 'This device is not paired (or was removed). Pair it again.');
    return d;
  }
  const DEFAULT_NAMES = ['', 'My Auto Repair'];
  function hubIsBlank() {
    const n = t => (db.get(`SELECT COUNT(*) AS n FROM ${t}`) || {}).n || 0;
    return n('customers') === 0 && n('invoices') === 0 && (setting('setup_done') !== '1' || DEFAULT_NAMES.includes(String(setting('shop_name') || '').trim()));
  }
  function exchange(req) {
    if (role() !== 'hub') throw httpErr(409, 'That computer is no longer the main shop computer.');
    const dev = authDevice(req);
    const b = req.body || {};
    // A brand-new main computer (never set up, no customers or invoices) takes the shop's details from the
    // device that's already in use, instead of handing it the blank defaults.
    if (b.shop && b.shop_ready && hubIsBlank()) {
      for (const k of SHOP_KEYS) if (b.shop[k] != null) setSetting(k, b.shop[k]);
      setSetting('setup_done', '1');
    }
    const stats = apply({ rows: b.rows, tombs: b.tombs }, { asHub: true });
    db.run("UPDATE sync_devices SET last_seen = datetime('now') WHERE id = ?", [dev.id]);
    const out = collect(Number(b.since) || 0);
    const shop = {}; for (const k of SHOP_KEYS) shop[k] = setting(k);
    return { ...out, hubSeq: db.seq(), shop, stats, protocol: PROTOCOL };
  }

  function photosHave(req) {
    authDevice(req);
    const files = (req.body?.files || []).filter(f => PHOTO_RE.test(f));
    return { missing: files.filter(f => !hasPhoto(f)) };
  }
  function photoPut(req) {
    authDevice(req);
    const p = photoPath(req.params.file);
    if (!p || !Buffer.isBuffer(req.body) || !req.body.length) throw httpErr(400, 'Bad photo');
    fs.mkdirSync(photosDir, { recursive: true });
    fs.writeFileSync(p, req.body);
    return { ok: true };
  }
  function photoGet(req, res) {
    authDevice(req);
    const p = photoPath(req.params.file);
    if (!p || !fs.existsSync(p)) throw httpErr(404, 'Not found');
    res.sendFile(p);
  }

  async function transferPhotos(url, token) {
    const auth = { Authorization: 'Bearer ' + token };
    const files = db.all('SELECT DISTINCT file FROM photos').map(r => r.file).filter(f => PHOTO_RE.test(f));
    const mine = files.filter(hasPhoto);
    let up = 0, down = 0;
    if (mine.length) {
      const r = await fetch(url + '/api/sync/photos/have', { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify({ files: mine }) });
      const { missing = [] } = await r.json();
      for (const f of missing) {
        const ok = await fetch(url + '/api/sync/photo/' + f, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg', ...auth }, body: fs.readFileSync(photoPath(f)) });
        if (ok.ok) up++;
      }
    }
    for (const f of files.filter(f => !hasPhoto(f))) {
      const r = await fetch(url + '/api/sync/photo/' + f, { headers: auth });
      if (r.ok) { fs.mkdirSync(photosDir, { recursive: true }); fs.writeFileSync(photoPath(f), Buffer.from(await r.arrayBuffer())); down++; }
    }
    return { up, down };
  }

  /* ---------- client side ---------- */
  let running = null;
  async function syncNow() {
    if (role() !== 'client') return { skipped: true };
    if (running) return running;
    running = (async () => {
      const url = setting('sync_hub_url'); const token = setting('sync_token');
      try {
        if (!url || !token) throw new Error('Not paired with a main shop computer yet.');
        const pushedUpTo = db.seq();
        const local = collect(Number(setting('sync_last_pushed')) || 0);
        const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 180000); // first sync of a big shop can take a while
        let res;
        try {
          res = await fetch(url.replace(/\/$/, '') + '/api/sync/exchange', {
            method: 'POST', signal: ctrl.signal,
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ since: Number(setting('sync_last_pulled')) || 0, device_id: deviceId(), ...local,
              shop: Object.fromEntries(SHOP_KEYS.map(k => [k, setting(k)])),
              shop_ready: setting('setup_done') === '1' && !DEFAULT_NAMES.includes(String(setting('shop_name') || '').trim()) })
          });
        } catch (e) { throw new Error(e.name === 'AbortError' ? 'The shop computer took too long to answer. It will try again in a minute.' : reachError(e, url) + ' Everything you do is kept and will sync next time.'); }
        finally { clearTimeout(timer); }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Sync failed (' + res.status + ')');
        setSetting('sync_last_pushed', pushedUpTo);
        const beforeApply = db.seq();
        const stats = apply(data, { asHub: false });
        // Rows we just received don't need to be sent back, unless something was edited locally meanwhile.
        if (beforeApply === pushedUpTo) setSetting('sync_last_pushed', db.seq());
        setSetting('sync_last_pulled', data.hubSeq);
        if (data.shop) for (const k of SHOP_KEYS) if (data.shop[k] != null) setSetting(k, data.shop[k]);
        let photos = null;
        try { photos = await transferPhotos(url.replace(/\/$/, ''), token); } catch (e) { log.error('Photo sync', e.message); }
        setSetting('sync_last_ok', new Date().toISOString());
        setSetting('sync_last_error', '');
        return { ok: true, sent: local.rows.length + local.tombs.length, received: stats, photos };
      } catch (e) {
        setSetting('sync_last_error', e.message);
        setSetting('sync_last_attempt', new Date().toISOString());
        return { ok: false, error: e.message };
      } finally { running = null; }
    })();
    return running;
  }
  // Turns a failed connection into a message that says what to check.
  function reachError(e, url) {
    const m = String((e && (e.message || e.name)) || '');
    const where = url.replace(/^https?:\/\//, '');
    if (/refused/i.test(m)) return `The shop computer at ${where} answered but Shop Invoice Manager isn’t running there. Open the app on the shop computer and try again.`;
    if (/abort|timed? ?out|timeout|unreachable|no route|EHOSTUNREACH|ENETUNREACH/i.test(m))
      return `Couldn’t reach the shop computer at ${where}. Check that: this phone is on the same Wi-Fi as the computer (not mobile data); the address matches the one shown on the computer exactly; Windows Firewall allows Shop Invoice Manager on Private networks (and the Wi-Fi is set to Private in Windows); and any VPN on the computer is turned off.`;
    if (/ENOTFOUND|resolve|unknown host/i.test(m)) return `“${where}” isn’t an address this phone can find. Type the numbers shown on the shop computer, like 192.168.1.20:4100.`;
    return `Couldn’t reach the shop computer at ${where}. Check the address, that the app is open on the computer, and that both are on the same Wi-Fi.`;
  }
  async function connect({ url, code }) {
    url = String(url || '').trim().replace(/\s+/g, '');
    if (!/^https?:\/\//i.test(url)) url = 'http://' + url;
    try { const u = new URL(url); url = `${u.protocol}//${u.hostname}:${u.port || 4100}`; } catch { throw httpErr(400, 'That address doesn’t look right. Type it as shown on the shop computer, like 192.168.1.20:4100.'); }
    code = String(code || '').replace(/\D/g, '');
    if (code.length !== 6) throw httpErr(400, 'The pairing code is the 6 numbers shown on the shop computer.');
    let res;
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 12000);
    try {
      res = await fetch(url + '/api/sync/pair', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ code, device_id: deviceId(), name: os.hostname() })
      });
    } catch (e) { throw httpErr(502, reachError(e, url)); }
    finally { clearTimeout(timer); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw httpErr(res.status, data.error || 'Pairing failed');
    setSetting('sync_role', 'client');
    setSetting('sync_hub_url', url);
    setSetting('sync_token', data.token);
    setSetting('sync_hub_name', data.hub_name || url);
    setSetting('sync_last_pushed', 0); // first sync sends everything this computer already has
    setSetting('sync_last_pulled', 0);
    stopDiscoveryAd();
    return syncNow();
  }
  function disconnect() {
    for (const k of ['sync_hub_url', 'sync_token', 'sync_hub_name', 'sync_last_ok', 'sync_last_error']) setSetting(k, '');
    setSetting('sync_role', 'hub');
    startDiscoveryAd();
  }

  /* ---------- discovery on the local network (mDNS / Bonjour) ---------- */
  let bonjour = null, ad = null;
  function getBonjour() {
    if (!bonjour) { try { const { Bonjour } = require('bonjour-service'); bonjour = new Bonjour(); } catch (e) { log.error('mDNS unavailable', e.message); } }
    return bonjour;
  }
  function startDiscoveryAd() {
    if (role() !== 'hub' || ad || !getBonjour()) return;
    try { ad = bonjour.publish({ name: `Shop Invoice Manager ${os.hostname()} ${deviceId().slice(0, 4)}`, type: 'shopinvoice', port, txt: { id: deviceId(), shop: String(setting('shop_name') || '').slice(0, 60) } }); }
    catch (e) { log.error('mDNS publish failed', e.message); }
  }
  function stopDiscoveryAd() { try { ad?.stop?.(); } catch {} ad = null; }
  function discover(ms = 2500) {
    return new Promise(resolve => {
      const b = getBonjour(); if (!b) return resolve([]);
      const found = new Map();
      const browser = b.find({ type: 'shopinvoice' }, svc => {
        if (svc.txt?.id === deviceId()) return;
        const ip = (svc.addresses || []).find(a => /^\d+\.\d+\.\d+\.\d+$/.test(a)) || svc.host;
        found.set(svc.txt?.id || svc.name, { name: svc.txt?.shop ? `${svc.txt.shop} (${svc.host})` : svc.name, url: `http://${ip}:${svc.port}` });
      });
      setTimeout(() => { try { browser.stop(); } catch {} resolve([...found.values()]); }, ms);
    });
  }

  let timer = null;
  function start() {
    startDiscoveryAd();
    timer = setInterval(() => { if (role() === 'client') syncNow(); }, 60 * 1000);
    if (role() === 'client') setTimeout(syncNow, 3000);
  }
  function stop() { clearInterval(timer); stopDiscoveryAd(); try { bonjour?.destroy(); } catch {} }

  function status() {
    return {
      role: role(), device_id: deviceId(), device_name: os.hostname(),
      hub_url: setting('sync_hub_url') || '', hub_name: setting('sync_hub_name') || '',
      last_ok: setting('sync_last_ok') || '', last_error: setting('sync_last_error') || '',
      pairing: pairing && pairing.expires > Date.now() ? pairing : null,
      devices: role() === 'hub' ? db.all('SELECT id, device_id, name, paired_at, last_seen FROM sync_devices WHERE revoked = 0 ORDER BY name') : []
    };
  }
  function revoke(id) { db.run('UPDATE sync_devices SET revoked = 1 WHERE id = ?', [id]); }

  return { collect, apply, pair, exchange, photosHave, photoPut, photoGet, syncNow, connect, disconnect, discover, newPairingCode, status, revoke, start, stop };
}

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

module.exports = { createSync, SPEC, ORDER, SHOP_KEYS };
