'use strict';
/*
 * Google Drive: daily backups and invoice PDFs, in the shop's own Google Drive.
 *
 * Sign-in is Google's standard flow for installed apps: the phone's or computer's browser opens Google's page,
 * you approve, and Google sends the browser back to a one-time address on this device (http://127.0.0.1:<port>)
 * with a code. PKCE protects the code. The scope is drive.file: the app can only see files and folders it made,
 * never the rest of your Drive.
 *
 * Layout in Drive (found again by hidden tags, so renaming or moving the folders in Drive is fine):
 *   Shop Invoice Manager/
 *     Backups/               Shop backup 2026-12-14 09-30 - Windows PC.db   (newest 30 per device kept)
 *     Invoices/2026-12/      Invoice 1052 - John Smith.pdf                    (updated when the invoice changes)
 *
 * Platform pieces come in as hooks: open a URL, listen for Google's answer, make an invoice PDF, make or restore
 * a backup file. Windows (Electron) and Android each supply their own.
 */
const crypto = require('crypto');
const { SPEC, ORDER, SHOP_KEYS } = require('./sync');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';
const KEEP_BACKUPS = 30;
const PDF_BATCH = 25;                 // PDFs per round, so a big catch-up never blocks the app for long
const MULTIPART_MAX = 4 * 1024 * 1024; // bigger files use a resumable upload
const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const q = v => String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function createDrive({ db, setting, setSetting, secrets = { encrypt: s => s, decrypt: s => s }, defaults = {}, hooks = {}, fullInvoice, log = console }) {
  db.run('CREATE TABLE IF NOT EXISTS drive_pdfs (uid TEXT PRIMARY KEY, file_id TEXT, hash TEXT, at TEXT)');

  let accessToken = null, accessExpires = 0;
  let connecting = null;           // { state, verifier, redirect, url, started, error }
  let backupRunning = null, pdfRunning = null;
  let timer = null, watch = null, lastSeq = 0, quietSince = 0;
  let pdfState = { done: 0, waiting: 0, running: false };

  const available = () => !!(hooks.oauthListen && hooks.openUrl);
  const cfg = () => ({
    clientId: setting('google_client_id') || defaults.googleClientId || '',
    clientSecret: setting('google_client_secret') || defaults.googleClientSecret || ''
  });
  const configured = () => !!cfg().clientId;
  const connected = () => !!setting('google_refresh');
  const base = () => setting('google_emulator') || '';
  const urls = () => {
    const e = base();
    return {
      auth: e ? `${e}/o/oauth2/v2/auth` : 'https://accounts.google.com/o/oauth2/v2/auth',
      token: e ? `${e}/token` : 'https://oauth2.googleapis.com/token',
      revoke: e ? `${e}/revoke` : 'https://oauth2.googleapis.com/revoke',
      api: e ? `${e}/drive/v3` : 'https://www.googleapis.com/drive/v3',
      upload: e ? `${e}/upload/drive/v3` : 'https://www.googleapis.com/upload/drive/v3'
    };
  };
  const err = (message, status = 400, code = '') => Object.assign(new Error(message), { status, code });

  /* ---------------- errors in plain words ---------------- */
  function plain(status, body) {
    const e = body && body.error;
    const reason = (e && (e.errors?.[0]?.reason || e.status)) || (typeof e === 'string' ? e : '') || '';
    const msg = (e && e.message) || (body && body.error_description) || '';
    if (reason === 'invalid_grant') return { m: 'Google access was removed or has expired. Sign in with Google again (Settings → Google account).', signout: true };
    if (reason === 'invalid_client' || reason === 'unauthorized_client') return { m: 'Google didn’t accept the Client ID or Client secret. Check them under Settings → Google account → For the app’s owner.' };
    if (reason === 'accessNotConfigured' || /has not been used|is disabled/i.test(msg)) return { m: 'The Google Drive API isn’t turned on in your Google Cloud project. Turn it on (APIs & Services → Library → Google Drive API → Enable), wait a minute and try again.' };
    if (reason === 'storageQuotaExceeded') return { m: 'Your Google Drive is full. Free up space or get more storage, then try again.' };
    if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || status === 429) return { m: 'Google Drive is busy. It will try again in a few minutes.' };
    if (status === 401) return { m: 'Google asked to sign in again. Sign in with Google again (Settings → Google account).', signout: true };
    if (status === 403) return { m: 'Google Drive refused this. ' + (msg || 'Check the Google Drive setup steps.') };
    if (status === 404) return { m: 'A Drive folder or file the app made was removed. It will be made again.', missing: true };
    if (status >= 500) return { m: 'Google Drive is having trouble. It will try again in a few minutes.' };
    return { m: msg || 'Google Drive didn’t accept that (error ' + status + ').' };
  }

  // Turns a failed connection into a plain reason, keeping the technical cause so a tester can report it.
  function netErr(e, what = 'Google') {
    const raw = [e && e.message, e && e.cause && (e.cause.code || e.cause.message)].filter(Boolean).join(' / ');
    const t = raw.toLowerCase();
    let m;
    if (/unknownhost|unable to resolve|enotfound|eai_again|no address associated/.test(t)) m = `This device can’t reach the internet right now (it couldn’t find ${what}). Check Wi-Fi or mobile data. If other apps work, check that this app is allowed to use data, and turn off any ad blocker or “Private DNS” that blocks Google.`;
    else if (/ssl|certificate|certpath|trust anchor|handshake|cert_/.test(t)) m = `Couldn’t make a secure connection to ${what}. Check that the date and time on this device are set automatically, and turn off any VPN or ad blocker, then try again.`;
    else if (/timeout|timed out|etimedout/.test(t)) m = `${what} took too long to answer. Check the signal and try again.`;
    else if (/econnrefused|connectexception|network is unreachable|enetunreach|failed to connect|ehostunreach/.test(t)) m = 'No internet connection right now. It will try again when you’re back online.';
    else m = 'Couldn’t connect to ' + what + '. Check the internet connection and try again.';
    if (raw) m += ` (Details: ${raw.slice(0, 160)})`;
    return err(m, 503, 'OFFLINE');
  }

  async function call(url, { method = 'GET', headers = {}, body, json, form, raw, auth = true, retry = true } = {}) {
    let res;
    const h = { ...headers };
    if (auth) h.Authorization = 'Bearer ' + (await token());
    if (json !== undefined) h['Content-Type'] = 'application/json';
    if (form) h['Content-Type'] = 'application/x-www-form-urlencoded';
    // Android's network layer can't send PATCH; Google accepts POST with this header everywhere.
    if (method === 'PATCH') { h['X-HTTP-Method-Override'] = 'PATCH'; method = 'POST'; }
    try {
      res = await fetch(url, { method, headers: h, body: json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : body });
    } catch (e) {
      throw netErr(e);
    }
    if (res.status === 401 && auth && retry) { accessToken = null; return call(url, { method: h['X-HTTP-Method-Override'] || method, headers, body, json, form, raw, auth, retry: false }); }
    if (raw && res.ok) return res;
    const text = res.status === 204 ? '' : await res.text();
    let data = {}; try { data = text ? JSON.parse(text) : {}; } catch { data = { error: { message: text.slice(0, 200) } }; }
    if (!res.ok) {
      const p = plain(res.status, data);
      if (p.signout) forget();
      throw err(p.m, res.status, p.missing ? 'MISSING' : p.signout ? 'SIGNED_OUT' : '');
    }
    return data;
  }

  /* ---------------- connecting ---------------- */
  async function connect() {
    if (!available()) throw err('Google Drive works in the Windows and Android apps.');
    if (!configured()) throw err('Add your Google Client ID first (see the setup steps).');
    const verifier = b64url(crypto.randomBytes(48));
    const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
    const state = b64url(crypto.randomBytes(16));
    const listener = await hooks.oauthListen();
    if (!listener || !listener.port) throw err('Couldn’t start Google sign-in on this device. Try again.');
    const redirect = `http://127.0.0.1:${listener.port}`;
    const params = new URLSearchParams({
      client_id: cfg().clientId, redirect_uri: redirect, response_type: 'code', scope: SCOPE,
      code_challenge: challenge, code_challenge_method: 'S256', state, access_type: 'offline', prompt: 'consent'
    });
    const url = `${urls().auth}?${params}`;
    const attempt = connecting = { state, verifier, redirect, url, started: Date.now(), error: '' };
    setSetting('google_error', '');
    // Wait for Google to send the browser back, in the background.
    (async () => {
      try {
        const got = await Promise.race([listener.result, new Promise((_, rej) => setTimeout(() => rej(err('Google sign-in timed out. Try again.')), 10 * 60 * 1000))]);
        if (connecting !== attempt) return;
        const qs = new URLSearchParams(String(got || '').replace(/^[^?]*\?/, ''));
        if (qs.get('error')) throw err(qs.get('error') === 'access_denied' ? 'Google Drive wasn’t connected (access was not allowed).' : 'Google sign-in failed: ' + qs.get('error'));
        if (qs.get('state') !== attempt.state) throw err('Google sign-in didn’t match. Try again.');
        await finishConnect(qs.get('code'), attempt);
      } catch (e) {
        if (connecting === attempt) { attempt.error = e.message; setSetting('google_error', e.message); }
      }
    })();
    try { hooks.openUrl(url); } catch {}
    return { ok: true, url };
  }
  async function finishConnect(code, attempt) {
    const { clientId, clientSecret } = cfg();
    const d = await call(urls().token, { method: 'POST', auth: false, form: { code, client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}), redirect_uri: attempt.redirect, grant_type: 'authorization_code', code_verifier: attempt.verifier } });
    if (!d.refresh_token) throw err('Google didn’t give lasting access. Remove the app at myaccount.google.com/permissions and connect again.');
    accessToken = d.access_token; accessExpires = Date.now() + (Number(d.expires_in) || 3600) * 1000;
    // Which Google account this is, before the page shows "connected".
    let email = '';
    try { const r = await fetch(`${urls().api}/about?fields=user(emailAddress,displayName)`, { headers: { Authorization: 'Bearer ' + accessToken } }); const me = await r.json(); email = me.user?.emailAddress || me.user?.displayName || ''; } catch {}
    setSetting('google_email', email);
    setSetting('google_error', '');
    const sameAccount = email && email === setting('gsync_account');
    setSetting('google_refresh', secrets.encrypt(d.refresh_token));
    setSetting('google_folders', '');
    if (!sameAccount) {
      resetSync(); setSetting('gsync_account', email);
      // Joining a shop that's already in this Google account: its shop details win over this device's.
      try { if (await shopFile()) { setSetting('shop_mtime', 0); } } catch {}
    }
    connecting = null;
    if (!setting('google_backup_on')) setSetting('google_backup_on', '1');
    start();
    await syncNow().catch(() => {});
  }
  async function token() {
    if (accessToken && Date.now() < accessExpires - 60000) return accessToken;
    const refresh = secrets.decrypt(setting('google_refresh') || '');
    if (!refresh) throw err('Google Drive isn’t connected.', 401, 'SIGNED_OUT');
    const { clientId, clientSecret } = cfg();
    const d = await call(urls().token, { method: 'POST', auth: false, form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: clientId, ...(clientSecret ? { client_secret: clientSecret } : {}) } });
    accessToken = d.access_token; accessExpires = Date.now() + (Number(d.expires_in) || 3600) * 1000;
    return accessToken;
  }
  function forget() {
    accessToken = null;
    for (const k of ['google_refresh', 'google_email', 'google_folders']) setSetting(k, '');
    stop(); stopSync(); syncState = 'idle';
  }
  async function disconnect() {
    const refresh = secrets.decrypt(setting('google_refresh') || '');
    if (refresh) { try { await fetch(`${urls().revoke}?token=${encodeURIComponent(refresh)}`, { method: 'POST' }); } catch {} }
    forget(); connecting = null; setSetting('google_error', '');
    return { ok: true };
  }
  function configure({ clientId, clientSecret, emulator }) {
    clientId = String(clientId || '').trim(); clientSecret = String(clientSecret || '').trim();
    if (emulator !== undefined) setSetting('google_emulator', /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(emulator)) ? String(emulator) : '');
    if (!/^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(clientId)) throw err('The Client ID ends in “.apps.googleusercontent.com” — copy it from Google Cloud → Google Auth Platform → Clients.');
    if (clientSecret && !/^[A-Za-z0-9_-]{10,}$/.test(clientSecret)) throw err('That Client secret doesn’t look right. It usually starts with “GOCSPX-”.');
    if (connected() && clientId !== cfg().clientId) forget();
    // A desktop-app Client secret isn't truly secret (Google says so), but it's still kept on this device only.
    setSetting('google_client_id', clientId); setSetting('google_client_secret', clientSecret);
    return status();
  }

  /* ---------------- folders ---------------- */
  let folders = null;
  function loadFolders() { if (!folders) { try { folders = JSON.parse(setting('google_folders') || '{}'); } catch { folders = {}; } } return folders; }
  function saveFolders() { setSetting('google_folders', JSON.stringify(folders || {})); }
  async function findTagged(tags, extra = '') {
    const cond = Object.entries(tags).map(([k, v]) => `appProperties has { key='${q(k)}' and value='${q(v)}' }`).join(' and ');
    const r = await call(`${urls().api}/files?` + new URLSearchParams({ q: `${cond} and trashed=false${extra}`, fields: 'files(id,name,parents,appProperties,modifiedTime,size,createdTime)', pageSize: '100', spaces: 'drive' }));
    return r.files || [];
  }
  async function folder(role, name, parentRole) {
    const f = loadFolders();
    if (f[role]) return f[role];
    const parent = parentRole ? await folder(...parentRole) : null;
    const found = await findTagged({ sim_role: role }, ` and mimeType='${FOLDER}'`);
    let id = found[0]?.id;
    if (!id) {
      const made = await call(`${urls().api}/files?fields=id`, { method: 'POST', json: { name, mimeType: FOLDER, ...(parent ? { parents: [parent] } : {}), appProperties: { sim_role: role } } });
      id = made.id;
    }
    f[role] = id; saveFolders();
    return id;
  }
  const ROOT = ['root', 'Shop Invoice Manager'];
  const backupsFolder = () => folder('backups', 'Backups', ROOT);
  const invoicesFolder = () => folder('invoices', 'Invoices', ROOT);
  const monthFolder = month => folder('month:' + month, month, ['invoices', 'Invoices', ROOT]);
  async function withFolders(fn) {
    try { return await fn(); }
    catch (e) { if (e.code === 'MISSING') { folders = {}; saveFolders(); return fn(); } throw e; }
  }

  /* ---------------- uploads ---------------- */
  function multipart(meta, bytes, mime) {
    const boundary = 'sim' + b64url(crypto.randomBytes(12));
    const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${boundary}--`);
    return { body: Buffer.concat([head, Buffer.from(bytes), tail]), type: `multipart/related; boundary=${boundary}` };
  }
  // Creates a file (no id) or replaces its contents and details (id).
  async function upload({ id, meta, bytes, mime }) {
    const method = id ? 'PATCH' : 'POST';
    const path = id ? `/files/${id}` : '/files';
    const extra = id && meta.parents ? { addParents: meta.parents.join(','), removeParents: meta.removeParents || '' } : {};
    const m = { ...meta }; delete m.removeParents; if (id) delete m.parents;
    if (bytes.length <= MULTIPART_MAX) {
      const mp = multipart(m, bytes, mime);
      return call(`${urls().upload}${path}?` + new URLSearchParams({ uploadType: 'multipart', fields: 'id,name,size', ...extra }), { method, headers: { 'Content-Type': mp.type }, body: mp.body });
    }
    // Large file: ask Drive for an upload address, then send it in one go.
    const tok = await token();
    let start;
    try {
      start = await fetch(`${urls().upload}${path}?` + new URLSearchParams({ uploadType: 'resumable', fields: 'id,name,size', ...extra }), {
        method: method === 'PATCH' ? 'POST' : 'POST',
        headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(bytes.length), ...(method === 'PATCH' ? { 'X-HTTP-Method-Override': 'PATCH' } : {}) },
        body: JSON.stringify(m)
      });
    } catch (e) { throw netErr(e); }
    if (!start.ok) { let d = {}; try { d = await start.json(); } catch {} const p = plain(start.status, d); throw err(p.m, start.status, p.missing ? 'MISSING' : ''); }
    const where = start.headers.get('location');
    if (!where) throw err('Google Drive didn’t give an upload address. Try again.');
    let put;
    try { put = await fetch(where, { method: 'PUT', headers: { 'Content-Type': mime }, body: Buffer.from(bytes) }); }
    catch (e) { const x = netErr(e); x.message = 'The upload was cut off. ' + x.message; throw x; }
    const text = await put.text(); let d = {}; try { d = JSON.parse(text); } catch {}
    if (!put.ok) { const p = plain(put.status, d); throw err(p.m, put.status); }
    return d;
  }

  /* ---------------- backups ---------------- */
  const deviceId = () => setting('device_id') || 'device';
  const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}`; };
  const today = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  async function backupNow() {
    if (!connected()) throw err('Connect Google Drive first.');
    if (!hooks.backupBytes) throw err('Backups to Drive aren’t available here.');
    if (backupRunning) return backupRunning;
    backupRunning = (async () => {
      await null;
      try {
        const bytes = await hooks.backupBytes();
        const name = `Shop backup ${stamp()} - ${hooks.deviceName || 'This device'}.db`;
        const made = await withFolders(async () => upload({ meta: { name, parents: [await backupsFolder()], appProperties: { sim_kind: 'backup', sim_device: deviceId(), sim_day: today() }, description: 'Shop Invoice Manager backup — restore it from Settings → Google Drive.' }, bytes, mime: 'application/x-sqlite3' }));
        setSetting('google_last_backup', new Date().toISOString()); setSetting('google_last_backup_day', today()); setSetting('google_backup_error', '');
        // Keep the newest backups from this device; older ones go to Drive's bin.
        const mine = (await findTagged({ sim_kind: 'backup', sim_device: deviceId() })).sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)));
        for (const old of mine.slice(KEEP_BACKUPS)) { try { await call(`${urls().api}/files/${old.id}`, { method: 'PATCH', json: { trashed: true } }); } catch {} }
        return { ok: true, name: made.name || name, size: bytes.length };
      } catch (e) {
        setSetting('google_backup_error', e.message);
        return { ok: false, error: e.message };
      } finally { backupRunning = null; }
    })();
    return backupRunning;
  }
  async function listBackups() {
    if (!connected()) return [];
    const files = await findTagged({ sim_kind: 'backup' });
    return files.sort((a, b) => String(b.createdTime).localeCompare(String(a.createdTime)))
      .map(f => ({ id: f.id, name: f.name, size: Number(f.size) || 0, created: f.createdTime, thisDevice: f.appProperties?.sim_device === deviceId() }));
  }
  async function restore(id) {
    if (!hooks.restoreBytes) throw err('Restoring isn’t available here.');
    if (!/^[A-Za-z0-9_-]{5,}$/.test(String(id))) throw err('Pick a backup to restore.');
    const res = await call(`${urls().api}/files/${id}?alt=media`, { raw: true });
    const bytes = new Uint8Array(await res.arrayBuffer());
    return hooks.restoreBytes(bytes);
  }

  /* ---------------- invoice PDFs ---------------- */
  function invoiceHash(inv) {
    // Only what's on the invoice: row numbers differ between devices, so they're left out (two synced devices agree).
    const strip = o => JSON.parse(JSON.stringify(o, (k, v) => (['id', 'mtime', 'seq', 'origin', 'updated_at', 'created_at'].includes(k) || /_id$/.test(k) ? undefined : v)));
    return crypto.createHash('sha256').update(JSON.stringify(strip(inv)) + '|' + (setting('invoice_style') || '') + '|' + (setting('invoice_layout') || '')).digest('hex').slice(0, 32);
  }
  const safe = s => String(s || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  function pdfCandidates() {
    const since = Number(setting('google_pdf_since') || 0);
    // The newest change to the invoice, its lines, payments or photos (a payment turns it "Paid", so the PDF changes).
    return db.all(`SELECT id, uid, m AS mtime FROM (
        SELECT i.id, i.uid, MAX(COALESCE(i.mtime, 0), COALESCE((SELECT MAX(mtime) FROM items WHERE invoice_id = i.id), 0),
          COALESCE((SELECT MAX(mtime) FROM payments WHERE invoice_id = i.id), 0),
          COALESCE((SELECT MAX(mtime) FROM photos WHERE invoice_id = i.id), 0)) AS m
        FROM invoices i WHERE i.status = 'completed') x
      WHERE m >= ? AND NOT EXISTS (SELECT 1 FROM drive_pdfs d WHERE d.uid = x.uid AND d.at >= x.m) ORDER BY m`, [since]);
  }
  async function pdfOne(row) {
    const inv = fullInvoice(row.id);
    if (!inv) return;
    const hash = invoiceHash(inv);
    const mark = fileId => db.run('INSERT OR REPLACE INTO drive_pdfs (uid, file_id, hash, at) VALUES (?, ?, ?, ?)', [row.uid, fileId, hash, Math.max(Number(row.mtime) || 0, Date.now())]);
    const local = db.get('SELECT file_id, hash FROM drive_pdfs WHERE uid = ?', [row.uid]);
    if (local && local.hash === hash) { mark(local.file_id); return; }
    // Another device signed in to the same Google account may have saved it already.
    const existing = (await findTagged({ sim_invoice: row.uid }))[0];
    if (existing && existing.appProperties?.sim_hash === hash) { mark(existing.id); return; }
    const month = String(inv.date || today()).slice(0, 7);
    const parent = await withFolders(() => monthFolder(month));
    const kind = inv.status === 'estimate' ? 'Estimate' : 'Invoice';
    const name = `${kind} ${inv.number} - ${safe(inv.customer?.name || inv.customer_name || 'Customer')}.pdf`;
    const bytes = await hooks.invoicePdf(row.id);
    const meta = { name, parents: [parent], appProperties: { sim_invoice: row.uid, sim_hash: hash, sim_number: String(inv.number) } };
    let made;
    try {
      made = existing
        ? await upload({ id: existing.id, meta: { ...meta, removeParents: (existing.parents || []).filter(p => p !== parent).join(',') }, bytes, mime: 'application/pdf' })
        : await upload({ meta, bytes, mime: 'application/pdf' });
    } catch (e) {
      if (e.code !== 'MISSING' || !existing) throw e;
      made = await upload({ meta, bytes, mime: 'application/pdf' });
    }
    mark(made.id);
    pdfState.done++;
  }
  async function pdfRound() {
    if (!connected() || setting('google_pdf_on') !== '1' || !hooks.invoicePdf) return { ok: true, waiting: 0 };
    if (pdfRunning) return pdfRunning;
    pdfRunning = (async () => {
      await null; // let pdfRunning be set before this can finish (a round with nothing to do ends at once)
      pdfState.running = true;
      try {
        const list = pdfCandidates();
        for (const row of list.slice(0, PDF_BATCH)) await pdfOne(row);
        pdfState.waiting = pdfCandidates().length;
        setSetting('google_pdf_error', ''); setSetting('google_last_pdf', new Date().toISOString());
        if (pdfState.waiting) setTimeout(() => { if (timer) pdfRound(); }, 1500);
        return { ok: true, waiting: pdfState.waiting };
      } catch (e) {
        setSetting('google_pdf_error', e.message);
        pdfState.waiting = pdfCandidates().length;
        return { ok: false, error: e.message, waiting: pdfState.waiting };
      } finally { pdfRunning = null; pdfState.running = false; }
    })();
    return pdfRunning;
  }
  function setOptions({ backup, pdf, pastInvoices, sync }) {
    if (sync !== undefined) { setSetting('gsync_on', sync ? '1' : '0'); if (sync) startSync(); else stopSync(); }
    if (backup !== undefined) setSetting('google_backup_on', backup ? '1' : '0');
    if (pdf !== undefined) {
      const was = setting('google_pdf_on') === '1';
      setSetting('google_pdf_on', pdf ? '1' : '0');
      if (pdf && !was) setSetting('google_pdf_since', String(Date.now()));
    }
    if (pastInvoices) { setSetting('google_pdf_since', '0'); setSetting('google_pdf_on', '1'); }
    if (connected()) setTimeout(() => pdfRound(), 300);
    return status();
  }

  /* ---------------- sync through the shop's Google Drive ----------------
     Every device signed in to the same Google account keeps a full copy and shares its changes through files in
     Shop Invoice Manager › Sync (hidden tags mark them; the app can only see files it made):
       • change files  — what changed on one device (records and deletions), newest change wins on merge
       • a snapshot    — everything, written now and then so old change files can be tidied away
       • Shop details  — the shop's name, logo, taxes and prices (newest wins)
       • photos        — in Sync › Photos
     Merging uses the same tested rules as before (last change wins, invoice-number clashes renumbered the same way
     on every device, children that arrive before their parent wait for it). */
  db.run('CREATE TABLE IF NOT EXISTS gsync_photos (file TEXT PRIMARY KEY)');
  const PHOTO_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
  const CHANGE_ROWS = 3000;              // records per change file
  const OVERLAP = 10 * 60 * 1000;        // re-list this far back each time, in case Drive shows a file late
  // Tests only (the test server sets these): tidy up after seconds instead of days.
  const testEnv = (typeof process !== 'undefined' && process.env) || {};
  const COMPACT_AFTER = Number(testEnv.SIM_TEST_GSYNC_COMPACT_AFTER) || 150; // old change files before a snapshot + tidy-up
  const KEEP_CHANGES = Number(testEnv.SIM_TEST_GSYNC_KEEP_MS) || 2 * 864e5;   // change files newer than this are never tidied away
  const COMPACT_EVERY = testEnv.SIM_TEST_GSYNC_KEEP_MS ? 0 : 6 * 3600e3;
  let applyFn = null, syncRunning = null, syncState = 'idle', syncTimer = null, syncWatch = null, syncSeenSeq = -1;
  const syncOn = () => connected() && setting('gsync_on') !== '0';
  const syncFolder = () => folder('sync', 'Sync', ROOT);
  const photoFolder = () => folder('sync-photos', 'Photos', ['sync', 'Sync', ROOT]);
  const photoPath = f => (PHOTO_RE.test(f) && hooks.photosDir ? require('path').join(hooks.photosDir, f) : null);
  const fsx = () => require('fs');

  async function listAll(query, orderBy = 'modifiedTime', fields = 'id,name,modifiedTime,appProperties,size') {
    const out = []; let pageToken = '';
    for (let guard = 0; guard < 500; guard++) {
      const r = await call(`${urls().api}/files?` + new URLSearchParams({ q: query + ' and trashed=false', orderBy, pageSize: '1000', fields: `nextPageToken,files(${fields})`, spaces: 'drive', ...(pageToken ? { pageToken } : {}) }));
      out.push(...(r.files || []));
      if (!r.nextPageToken) break;
      pageToken = r.nextPageToken;
    }
    return out;
  }
  async function download(id) { const res = await call(`${urls().api}/files/${id}?alt=media`, { raw: true }); return new Uint8Array(await res.arrayBuffer()); }
  const asText = u8 => new TextDecoder().decode(u8);
  const toBytes = s => new TextEncoder().encode(s);

  // Everything changed on this device since `since` (records and deletions), oldest first.
  function collect(since) {
    const out = [];
    for (const t of ORDER) {
      const { cols, fks } = SPEC[t];
      const fkSel = Object.entries(fks).map(([fk, [parent]]) => `(SELECT uid FROM ${parent} WHERE id = x.${fk}) AS ${fk}`).join(', ');
      for (const r of db.all(`SELECT x.uid, x.mtime, x.origin, x.seq, ${cols.map(c => 'x.' + c).join(', ')}${fkSel ? ', ' + fkSel : ''} FROM ${t} x WHERE x.seq > ?`, [since])) {
        const { uid, mtime, origin, seq, ...d } = r;
        out.push({ t, uid, mtime, origin, seq, d });
      }
    }
    const tombs = db.all('SELECT tbl AS t, uid, mtime, origin, seq FROM tombstones WHERE seq > ?', [since]).filter(tb => SPEC[tb.t]);
    return { rows: out.sort((a, b) => a.seq - b.seq), tombs };
  }

  async function pushChanges() {
    const since = Number(setting('gsync_last_pushed')) || 0;
    const top = db.seq();
    const { rows, tombs } = collect(since);
    if (!rows.length && !tombs.length) { setSetting('gsync_last_pushed', top); return 0; }
    const parent = await withFolders(syncFolder);
    // Deletions ride with the first file; big first uploads are split so each file stays small.
    for (let i = 0; i < Math.max(rows.length, 1); i += CHANGE_ROWS) {
      const part = rows.slice(i, i + CHANGE_ROWS);
      const body = JSON.stringify({ v: 1, device: deviceId(), rows: part, tombs: i === 0 ? tombs : [] });
      await withFolders(async () => upload({ meta: { name: `changes ${deviceId().slice(0, 8)} ${Date.now()}-${i}.json`, parents: [await syncFolder()], appProperties: { sim_kind: 'chg', sim_device: deviceId() } }, bytes: toBytes(body), mime: 'application/json' }));
      setSetting('gsync_last_pushed', i + CHANGE_ROWS >= rows.length ? top : part[part.length - 1].seq);
    }
    void parent;
    return rows.length + tombs.length;
  }

  function applyBatch(rows, tombs) {
    let pending = []; try { pending = JSON.parse(setting('gsync_pending') || '[]'); } catch {}
    const seen = new Set(rows.map(r => r.t + r.uid));
    const all = [...rows.map(r => ({ ...r, seq: 0 })), ...pending.filter(r => !seen.has(r.t + r.uid))];
    const pushedUpTo = Number(setting('gsync_last_pushed')) || 0;
    const before = db.seq();
    const stats = all.length || tombs.length ? applyFn({ rows: all, tombs: tombs.map(x => ({ ...x, seq: 0 })) }, { asHub: false, cloud: true }) : { applied: 0, skipped: 0, deleted: 0, renumbered: 0, orphans: [] };
    // What we just wrote came from the other devices; no need to send it back (unless something changed here meanwhile).
    if (before === pushedUpTo && !stats.renumbered) setSetting('gsync_last_pushed', db.seq());
    setSetting('gsync_pending', stats.orphans.length ? JSON.stringify(stats.orphans.slice(-5000)) : '');
    return stats;
  }

  async function pullChanges() {
    const parent = await withFolders(syncFolder);
    const cursor = setting('gsync_pulled_at') || '';
    const totals = { received: 0, applied: 0, deleted: 0, renumbered: 0 };
    const add = s => { totals.applied += s.applied; totals.deleted += s.deleted; totals.renumbered += s.renumbered; };
    // A new device, or one that was away long enough for old change files to be tidied: start from the latest snapshot.
    const snaps = await listAll(`'${parent}' in parents and appProperties has { key='sim_kind' and value='snap' }`, 'modifiedTime desc');
    const snap = snaps[0];
    if (snap && (!cursor || cursor < (snap.appProperties?.sim_cut || ''))) {
      const data = JSON.parse(asText(await download(snap.id)));
      add(applyBatch(data.rows || [], data.tombs || []));
      totals.received += (data.rows || []).length;
      setSetting('gsync_pulled_at', snap.appProperties.sim_cut); setSetting('gsync_seen', '{}');
    }
    const from = setting('gsync_pulled_at') || '';
    const since = from ? new Date(Date.parse(from) - OVERLAP).toISOString() : '';
    const files = await listAll(`'${parent}' in parents and appProperties has { key='sim_kind' and value='chg' }${since ? ` and modifiedTime > '${since}'` : ''}`);
    let seen = {}; try { seen = JSON.parse(setting('gsync_seen') || '{}'); } catch {}
    let newest = from;
    const rows = [], tombs = [];
    for (const f of files) {
      if (f.modifiedTime > newest) newest = f.modifiedTime;
      if (seen[f.id] || f.appProperties?.sim_device === deviceId()) { seen[f.id] = f.modifiedTime; continue; }
      const data = JSON.parse(asText(await download(f.id)));
      rows.push(...(data.rows || [])); tombs.push(...(data.tombs || []));
      seen[f.id] = f.modifiedTime;
      if (rows.length >= 20000) { add(applyBatch(rows.splice(0), tombs.splice(0))); }
    }
    if (rows.length || tombs.length) add(applyBatch(rows, tombs));
    totals.received += files.length;
    // Forget ids older than the overlap window, so the list stays small.
    const keepAfter = newest ? new Date(Date.parse(newest) - OVERLAP - 60000).toISOString() : '';
    for (const [id, t] of Object.entries(seen)) if (keepAfter && t < keepAfter) delete seen[id];
    setSetting('gsync_seen', JSON.stringify(seen));
    if (newest) setSetting('gsync_pulled_at', newest);
    return totals;
  }

  // Shop details: the newest change on any device wins; a device that was never set up never overwrites.
  async function shopFile() { return (await listAll(`'${await withFolders(syncFolder)}' in parents and appProperties has { key='sim_kind' and value='shop' }`))[0]; }
  async function pushShop(existing) {
    const mine = Number(setting('shop_mtime')) || 0;
    if (!mine || mine <= (Number(setting('gsync_shop_pushed')) || 0)) return;
    const f = existing === undefined ? await shopFile() : existing;
    if (f && Number(f.appProperties?.sim_mtime || 0) >= mine) return;
    const shop = Object.fromEntries(SHOP_KEYS.map(k => [k, setting(k) ?? '']));
    const meta = { name: 'Shop details.json', parents: [await withFolders(syncFolder)], appProperties: { sim_kind: 'shop', sim_mtime: String(mine), sim_device: deviceId() } };
    await upload({ id: f?.id, meta, bytes: toBytes(JSON.stringify({ data: shop, mtime: mine })), mime: 'application/json' });
    setSetting('gsync_shop_pushed', mine);
  }
  async function pullShop(f) {
    if (!f) return false;
    const theirs = Number(f.appProperties?.sim_mtime || 0);
    if (theirs <= (Number(setting('shop_mtime')) || 0)) return false;
    const { data } = JSON.parse(asText(await download(f.id)));
    for (const k of SHOP_KEYS) if (data && data[k] != null) setSetting(k, data[k]);
    setSetting('shop_mtime', theirs); setSetting('gsync_shop_pushed', theirs);
    if (data?.shop_name) setSetting('setup_done', '1');
    return true;
  }

  async function pushPhotos() {
    if (!hooks.photosDir) return 0;
    const files = db.all('SELECT DISTINCT file FROM photos WHERE file NOT IN (SELECT file FROM gsync_photos)').map(r => r.file);
    let n = 0;
    for (const file of files) {
      const p = photoPath(file);
      if (!p || !fsx().existsSync(p)) continue;
      const bytes = fsx().readFileSync(p);
      await withFolders(async () => upload({ meta: { name: file, parents: [await photoFolder()], appProperties: { sim_photo: file } }, bytes, mime: file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg' }));
      db.run('INSERT OR IGNORE INTO gsync_photos (file) VALUES (?)', [file]);
      n++;
    }
    return n;
  }
  async function pullPhotos() {
    if (!hooks.photosDir) return 0;
    const missing = db.all('SELECT DISTINCT file FROM photos').map(r => r.file).filter(f => { const p = photoPath(f); return p && !fsx().existsSync(p); });
    if (!missing.length) return 0;
    const want = new Set(missing);
    const list = await listAll(`'${await withFolders(photoFolder)}' in parents`, 'modifiedTime', 'id,name,appProperties');
    let n = 0;
    for (const f of list) {
      const file = f.appProperties?.sim_photo || f.name;
      if (!want.has(file)) continue;
      fsx().mkdirSync(hooks.photosDir, { recursive: true });
      fsx().writeFileSync(photoPath(file), Buffer.from(await download(f.id)));
      db.run('INSERT OR IGNORE INTO gsync_photos (file) VALUES (?)', [file]);
      want.delete(file); n++;
    }
    return n;
  }

  // Now and then one device writes a snapshot of everything and moves old change files to Drive's bin.
  async function maybeCompact() {
    if (Date.now() - (Number(setting('gsync_last_compact')) || 0) < COMPACT_EVERY) return false;
    setSetting('gsync_last_compact', Date.now());
    const parent = await withFolders(syncFolder);
    const cut = new Date(Date.now() - KEEP_CHANGES).toISOString();
    const old = await listAll(`'${parent}' in parents and appProperties has { key='sim_kind' and value='chg' } and modifiedTime < '${cut}'`, 'modifiedTime', 'id,modifiedTime');
    if (old.length < COMPACT_AFTER) return false;
    // We've just pulled, so this device holds every change up to now; the snapshot is safe to start from at `cut`.
    const { rows, tombs } = collect(0);
    await upload({ meta: { name: `snapshot ${new Date().toISOString().slice(0, 10)}.json`, parents: [parent], appProperties: { sim_kind: 'snap', sim_cut: cut, sim_device: deviceId() } }, bytes: toBytes(JSON.stringify({ v: 1, rows, tombs })), mime: 'application/json' });
    for (const f of old) { try { await call(`${urls().api}/files/${f.id}`, { method: 'PATCH', json: { trashed: true } }); } catch {} }
    const snaps = await listAll(`'${parent}' in parents and appProperties has { key='sim_kind' and value='snap' }`, 'modifiedTime desc', 'id');
    for (const s of snaps.slice(2)) { try { await call(`${urls().api}/files/${s.id}`, { method: 'PATCH', json: { trashed: true } }); } catch {} }
    return true;
  }

  async function syncNow() {
    if (!connected()) return { ok: false, error: 'Sign in with Google first.' };
    if (setting('gsync_on') === '0') return { ok: false, error: 'Sync is turned off on this device.' };
    if (!applyFn) return { ok: false, error: 'Sync isn’t ready yet.' };
    if (syncRunning) return syncRunning;
    syncRunning = (async () => {
      await null;
      syncState = 'syncing';
      try {
        const sent = await pushChanges();
        const down = await pullChanges();
        const sf = await shopFile();
        const shop = await pullShop(sf);
        // Shop details never shared yet: share them as the oldest version, so a real change elsewhere still wins.
        if (!(Number(setting('shop_mtime')) > 0) && setting('setup_done') === '1') setSetting('shop_mtime', 1);
        await pushShop(shop ? undefined : sf);
        // Our invoices renumbered because of a clash with another device go straight back up.
        if (down.renumbered) await pushChanges();
        const photosUp = await pushPhotos(), photosDown = await pullPhotos();
        await maybeCompact().catch(() => false);
        setSetting('gsync_last_ok', new Date().toISOString()); setSetting('gsync_last_error', '');
        syncState = 'idle';
        return { ok: true, sent, ...down, shop, photos: photosUp + photosDown };
      } catch (e) {
        setSetting('gsync_last_error', e.message);
        syncState = e.code === 'OFFLINE' ? 'offline' : 'error';
        return { ok: false, error: e.message, code: e.code || '' };
      } finally {
        syncRunning = null; syncSeenSeq = db.seq();
        if (syncState === 'idle' && db.seq() > (Number(setting('gsync_last_pushed')) || 0)) setTimeout(() => { if (syncTimer) syncNow(); }, 3000);
      }
    })();
    return syncRunning;
  }
  function startSync() {
    stopSync();
    if (!syncOn()) return;
    syncTimer = setInterval(() => syncNow(), 60000);
    // A few seconds after any change on this device, send it.
    let quiet = 0;
    syncWatch = setInterval(() => {
      const s = db.seq();
      if (s === syncSeenSeq) return;
      if (!quiet) quiet = Date.now();
      if (Date.now() - quiet >= 3000) { quiet = 0; syncSeenSeq = s; syncNow(); }
    }, 1000);
    setTimeout(() => syncNow(), 500);
  }
  function stopSync() { clearInterval(syncTimer); clearInterval(syncWatch); syncTimer = syncWatch = null; }
  function syncStatus() {
    return {
      on: syncOn(), state: syncRunning ? 'syncing' : syncState,
      last_ok: setting('gsync_last_ok') || '', last_error: setting('gsync_last_error') || '',
      pending: connected() ? (c => c.rows.length + c.tombs.length)(collect(Number(setting('gsync_last_pushed')) || 0)) : 0
    };
  }
  function resetSync() {
    for (const k of ['gsync_pulled_at', 'gsync_seen', 'gsync_pending', 'gsync_last_error', 'gsync_shop_pushed', 'gsync_last_compact']) setSetting(k, '');
    setSetting('gsync_last_pushed', 0);
    db.run('DELETE FROM gsync_photos');
  }

  /* ---------------- schedule ---------------- */
  function start() {
    stop();
    if (!connected()) return;
    startSync();
    // Daily backup: checked every 30 minutes (and soon after start).
    const daily = () => { if (setting('google_backup_on') !== '0' && setting('google_last_backup_day') !== today()) backupNow(); };
    timer = setInterval(() => { daily(); pdfRound(); }, 30 * 60 * 1000);
    setTimeout(() => { if (timer) { daily(); pdfRound(); } }, 60 * 1000);
    // Invoices finished here go up about 20 seconds after the last change.
    lastSeq = db.seq();
    watch = setInterval(() => {
      const s = db.seq();
      if (s === lastSeq) { if (quietSince && Date.now() - quietSince >= 20000) { quietSince = 0; pdfRound(); } return; }
      lastSeq = s; quietSince = Date.now();
    }, 2000);
  }
  function stop() { clearInterval(timer); clearInterval(watch); timer = watch = null; stopSync(); }

  function status() {
    return {
      available: available(), configured: configured(), builtIn: !!(defaults.googleClientId && !setting('google_client_id')),
      clientId: setting('google_client_id') || '', hasSecret: !!cfg().clientSecret,
      connected: connected(), email: setting('google_email') || '',
      connecting: !!(connecting && !connecting.error && Date.now() - connecting.started < 10 * 60 * 1000), connectUrl: connecting?.url || '',
      error: (connecting && connecting.error) || setting('google_error') || '',
      sync: syncStatus(),
      backup: { on: setting('google_backup_on') !== '0', last: setting('google_last_backup') || '', error: setting('google_backup_error') || '', running: !!backupRunning, available: !!hooks.backupBytes },
      pdf: { on: setting('google_pdf_on') === '1', last: setting('google_last_pdf') || '', error: setting('google_pdf_error') || '', running: pdfState.running, waiting: connected() && setting('google_pdf_on') === '1' ? pdfCandidates().length : 0, saved: db.get('SELECT COUNT(*) n FROM drive_pdfs').n, available: !!hooks.invoicePdf }
    };
  }

  return { connect, disconnect, configure, status, backupNow, listBackups, restore, pdfRound, setOptions, start, stop, connected, syncNow, syncStatus, setApply(fn) { applyFn = fn; }, _token: token };
}

module.exports = { createDrive };
