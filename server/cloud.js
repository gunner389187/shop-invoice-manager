'use strict';
/*
 * Online sync through the shop's own Firebase project (Authentication + Cloud Firestore), using
 * Google's public REST APIs — no SDK, so the same code runs in the Windows app, the phone page and the
 * Android app.
 *
 * One shop account (email or username + password) signs in on every device. All data lives under
 * shops/{uid}/… in Firestore, readable and writable only by that account (see CLOUD-SETUP.md for the rules).
 *
 *   rows/{n~table~uid}   one document per record: { t, uid, mtime, origin, deleted, data (JSON), updated }
 *   photos/{file}        the photo itself (bytes, up to ~950 KB — photos are shrunk to ~1600 px before saving)
 *   meta/shop            shop details & settings that every device shares, with their change time
 *
 * A sync: upload local changes since the last upload (in change order, 400 per request), then download
 * every document changed since the last download (paged, with a 2-minute overlap so nothing slips through),
 * then fetch any photos this device doesn't have. Every device keeps a complete copy and works offline;
 * per record, the newest change wins.
 */
const fs = require('fs');
const path = require('path');
const { SPEC, ORDER, SHOP_KEYS } = require('./sync');

const PHOTO_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const CHUNK = 400;           // writes per commit (Firestore allows 500)
const PAGE = 400;            // documents per download page
const OVERLAP_MS = 15 * 1000; // only for a device upgraded from a build that kept no record name
const MAX_PHOTO = 950 * 1024;

function createCloud({ db, setting, setSetting, photosDir, secrets = { encrypt: s => s, decrypt: s => s }, log = console, defaults = {} }) {
  const cfg = () => ({
    apiKey: (setting('cloud_api_key') || defaults.apiKey || '').trim(),
    projectId: (setting('cloud_project') || defaults.projectId || '').trim(),
    emulator: (setting('cloud_emulator') || '').replace(/\/$/, '')
  });
  const configured = () => { const c = cfg(); return !!(c.apiKey && c.projectId); };
  const urls = () => {
    const c = cfg();
    const auth = c.emulator ? `${c.emulator}/identitytoolkit.googleapis.com/v1` : 'https://identitytoolkit.googleapis.com/v1';
    const token = c.emulator ? `${c.emulator}/securetoken.googleapis.com/v1` : 'https://securetoken.googleapis.com/v1';
    const fsBase = `${c.emulator || 'https://firestore.googleapis.com'}/v1/projects/${encodeURIComponent(c.projectId)}/databases/(default)/documents`;
    return { auth, token, fsBase, docBase: `projects/${c.projectId}/databases/(default)/documents` };
  };
  const deviceId = () => setting('device_id');
  const photoPath = f => (PHOTO_RE.test(f) ? path.join(photosDir, f) : null);

  db.run('CREATE TABLE IF NOT EXISTS cloud_photos (file TEXT PRIMARY KEY)');

  /* ---------------- errors in plain words ---------------- */
  const FIREBASE_MSG = {
    EMAIL_EXISTS: 'There’s already an account with that name. Sign in instead.',
    INVALID_LOGIN_CREDENTIALS: 'That username or password isn’t right.',
    INVALID_PASSWORD: 'That username or password isn’t right.',
    EMAIL_NOT_FOUND: 'That username or password isn’t right.',
    USER_DISABLED: 'This account has been turned off in Firebase.',
    TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many tries. Wait a few minutes and try again.',
    OPERATION_NOT_ALLOWED: 'Sign-in with email and password isn’t switched on in your Firebase project (Authentication → Sign-in method → Email/Password).',
    INVALID_EMAIL: 'That doesn’t look like a valid email or username.',
    WEAK_PASSWORD: 'Choose a longer password (at least 8 characters).',
    TOKEN_EXPIRED: 'You’ve been signed out. Sign in again.',
    INVALID_REFRESH_TOKEN: 'You’ve been signed out. Sign in again.',
    USER_NOT_FOUND: 'This account no longer exists. Sign in again.',
    API_KEY_INVALID: 'The Firebase Web API key isn’t right. Check it in Settings → Account & online sync.',
    PERMISSION_DENIED: 'Firebase refused access. Check the Firestore security rules (see the setup steps).',
    NOT_FOUND: 'The Firestore database wasn’t found. Create it in the Firebase console (Firestore Database → Create database).',
    RESOURCE_EXHAUSTED: 'Today’s free Firebase limit is used up. Sync will carry on automatically tomorrow; nothing is lost.',
    UNAUTHENTICATED: 'You’ve been signed out. Sign in again.',
    UNAVAILABLE: 'Firebase is busy right now. Sync will try again in a minute; nothing is lost.',
    DEADLINE_EXCEEDED: 'Firebase is busy right now. Sync will try again in a minute; nothing is lost.',
    INTERNAL: 'Firebase is busy right now. Sync will try again in a minute; nothing is lost.'
  };
  const plain = (code, fallback) => {
    const key = String(code || '').split(/[ :]/)[0];
    return FIREBASE_MSG[key] || (/API key not valid/i.test(code) ? FIREBASE_MSG.API_KEY_INVALID : fallback || String(code || 'Something went wrong with online sync.'));
  };
  const err = (msg, status = 400, code = '') => Object.assign(new Error(msg), { status, code });

  async function call(url, { method = 'POST', body, token, form } = {}) {
    let res;
    try {
      res = await fetch(url, {
        method,
        headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: form ? new URLSearchParams(form).toString() : body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw err('No internet connection right now. Everything is saved on this device and will sync when you’re back online.', 503, 'OFFLINE');
    }
    const text = await res.text();
    let data = {}; try { data = text ? JSON.parse(text) : {}; } catch {}
    if (!res.ok) {
      const e = Array.isArray(data) ? data[0]?.error : data.error;
      const code = (e && (e.status || e.message)) || String(res.status);
      const auth = e?.message && /^[A-Z_]{3,}(\s|:|$)/.test(e.message);   // Identity Toolkit codes like EMAIL_EXISTS
      throw err(plain(auth ? e.message : code, res.status >= 500 ? FIREBASE_MSG.UNAVAILABLE : e?.message), res.status, auth ? e.message.split(/[ :]/)[0] : code);
    }
    return data;
  }

  /* ---------------- account ---------------- */
  // Firebase signs in with an email. A plain username becomes <username>@<project>.firebaseapp.com
  // (no email is ever sent there, so a forgotten password can't be reset for usernames).
  const toEmail = login => {
    const v = String(login || '').trim().toLowerCase();
    if (!v) throw err('Type your username or email.');
    if (v.includes('@')) return v;
    if (!/^[a-z0-9][a-z0-9._-]{2,40}$/.test(v)) throw err('A username can use letters, numbers, dots, dashes and underscores (3–40 characters).');
    return `${v}@${cfg().projectId}.firebaseapp.com`;
  };
  const displayName = email => (email && email.endsWith(`@${cfg().projectId}.firebaseapp.com`) ? email.split('@')[0] : email);
  let idToken = null, idExpires = 0;

  function saveSession(d, email) {
    setSetting('cloud_uid', d.localId || d.user_id);
    setSetting('cloud_email', email || d.email || setting('cloud_email'));
    setSetting('cloud_refresh', secrets.encrypt(d.refreshToken || d.refresh_token));
    idToken = d.idToken || d.id_token;
    idExpires = Date.now() + (Number(d.expiresIn || d.expires_in) || 3600) * 1000 - 60000;
  }
  function requireConfig() { if (!configured()) throw err('Connect this app to your Firebase project first (Web API key and project ID).'); }

  async function createAccount({ login, password }) {
    requireConfig();
    if (String(password || '').length < 8) throw err('Choose a password with at least 8 characters.');
    const email = toEmail(login);
    const d = await call(`${urls().auth}/accounts:signUp?key=${encodeURIComponent(cfg().apiKey)}`, { body: { email, password, returnSecureToken: true } });
    saveSession(d, email);
    resetCursors(true); setSetting('cloud_shop_pushed', 0);
    return afterSignIn();
  }
  async function signIn({ login, password }) {
    requireConfig();
    if (!password) throw err('Type your password.');
    const email = toEmail(login);
    const d = await call(`${urls().auth}/accounts:signInWithPassword?key=${encodeURIComponent(cfg().apiKey)}`, { body: { email, password, returnSecureToken: true } });
    const sameAccount = setting('cloud_uid') === d.localId;
    saveSession(d, email);
    // Signing in to an account that already exists: its shop details win over this device's.
    if (!sameAccount) { resetCursors(true); setSetting('shop_mtime', 0); setSetting('cloud_shop_pushed', 0); }
    return afterSignIn();
  }
  async function resetPassword({ login }) {
    requireConfig();
    const email = toEmail(login);
    if (email.endsWith(`@${cfg().projectId}.firebaseapp.com`)) throw err('Password reset only works for accounts made with a real email. Create a new account, or reset it in the Firebase console (Authentication → Users).');
    await call(`${urls().auth}/accounts:sendOobCode?key=${encodeURIComponent(cfg().apiKey)}`, { body: { requestType: 'PASSWORD_RESET', email } });
    return { ok: true, message: `If ${email} has an account, a reset link is on its way.` };
  }
  function signOut() {
    stop();
    for (const k of ['cloud_uid', 'cloud_email', 'cloud_refresh', 'cloud_last_ok', 'cloud_last_error']) setSetting(k, '');
    idToken = null; idExpires = 0;
    return { ok: true };
  }
  function resetCursors(full) {
    // A new account (or another account) on this device: upload everything and download everything.
    setSetting('cloud_last_pushed', 0);
    setSetting('cloud_pulled_at', ''); setSetting('cloud_pulled_name', '');
    setSetting('cloud_pending', '');
    if (full) db.run('DELETE FROM cloud_photos');
  }
  async function afterSignIn() {
    start();
    const r = await syncNow();
    return { ok: true, ...status(), sync: r };
  }
  async function token() {
    if (idToken && Date.now() < idExpires) return idToken;
    const refresh = secrets.decrypt(setting('cloud_refresh') || '');
    if (!refresh) throw err('Not signed in.', 401, 'SIGNED_OUT');
    try {
      const d = await call(`${urls().token}/token?key=${encodeURIComponent(cfg().apiKey)}`, { form: { grant_type: 'refresh_token', refresh_token: refresh } });
      saveSession(d);
    } catch (e) {
      if (e.status === 400 || e.status === 401 || e.status === 403) { setSetting('cloud_refresh', ''); throw err('You’ve been signed out. Sign in again in Settings → Account & online sync.', 401, 'SIGNED_OUT'); }
      throw e;
    }
    return idToken;
  }
  const signedIn = () => !!(setting('cloud_uid') && setting('cloud_refresh'));

  /* ---------------- Firestore value helpers ---------------- */
  const S = v => ({ stringValue: String(v ?? '') });
  const I = v => ({ integerValue: String(Math.trunc(Number(v) || 0)) });
  const B = v => ({ booleanValue: !!v });
  const val = f => (f == null ? undefined : 'stringValue' in f ? f.stringValue : 'integerValue' in f ? Number(f.integerValue) : 'booleanValue' in f ? f.booleanValue
    : 'timestampValue' in f ? f.timestampValue : 'bytesValue' in f ? f.bytesValue : 'doubleValue' in f ? f.doubleValue : 'nullValue' in f ? null : undefined);
  const shopPath = () => `${urls().docBase}/shops/${setting('cloud_uid')}`;
  const rowId = (t, uid) => `${ORDER.indexOf(t)}~${t}~${uid}`; // table order in the id keeps parents ahead of children

  /* ---------------- upload ---------------- */
  async function commit(writes) {
    if (!writes.length) return;
    await call(`${urls().fsBase}:commit`, { token: await token(), body: { writes } });
  }
  const rowWrite = ch => ({
    update: {
      name: `${shopPath()}/rows/${rowId(ch.t, ch.uid)}`,
      fields: { t: S(ch.t), uid: S(ch.uid), mtime: I(ch.mtime), origin: S(ch.origin), deleted: B(ch.deleted), data: S(ch.deleted ? '' : JSON.stringify(ch.d || {})) }
    },
    updateTransforms: [{ fieldPath: 'updated', setToServerValue: 'REQUEST_TIME' }]
  });

  function collect(since) {
    const out = [];
    for (const t of ORDER) {
      const { cols, fks } = SPEC[t];
      const fkSel = Object.entries(fks).map(([fk, [parent]]) => `(SELECT uid FROM ${parent} WHERE id = x.${fk}) AS ${fk}`).join(', ');
      for (const r of db.all(`SELECT x.uid, x.mtime, x.origin, x.seq, ${cols.map(c => 'x.' + c).join(', ')}${fkSel ? ', ' + fkSel : ''} FROM ${t} x WHERE x.seq > ?`, [since])) {
        const { uid, mtime, origin, seq, ...d } = r;
        out.push({ t, uid, mtime, origin, seq, d, deleted: false });
      }
    }
    for (const tb of db.all('SELECT tbl AS t, uid, mtime, origin, seq FROM tombstones WHERE seq > ?', [since])) if (SPEC[tb.t]) out.push({ ...tb, deleted: true });
    return out.sort((a, b) => a.seq - b.seq);
  }

  async function push() {
    const since = Number(setting('cloud_last_pushed')) || 0;
    const top = db.seq();
    const changes = collect(since);
    let sent = 0;
    for (let i = 0; i < changes.length; i += CHUNK) {
      const part = changes.slice(i, i + CHUNK);
      await commit(part.map(rowWrite));
      sent += part.length;
      // Saved after every chunk, so a big first upload carries on where it stopped (e.g. at the daily limit).
      setSetting('cloud_last_pushed', i + CHUNK >= changes.length ? top : part[part.length - 1].seq);
    }
    if (!changes.length) setSetting('cloud_last_pushed', top);
    const photos = await pushPhotos();
    await pushShop();
    return { sent, photos };
  }

  async function pushPhotos() {
    const files = db.all('SELECT DISTINCT file FROM photos WHERE file NOT IN (SELECT file FROM cloud_photos)').map(r => r.file);
    let n = 0;
    for (const file of files) {
      const p = photoPath(file);
      if (!p || !fs.existsSync(p)) continue;
      const bytes = fs.readFileSync(p);
      if (bytes.length > MAX_PHOTO) { log.warn && log.warn('photo too big for cloud', file, bytes.length); db.run('INSERT OR IGNORE INTO cloud_photos (file) VALUES (?)', [file]); continue; }
      await commit([{ update: { name: `${shopPath()}/photos/${file}`, fields: { bytes: { bytesValue: Buffer.from(bytes).toString('base64') } } }, updateTransforms: [{ fieldPath: 'updated', setToServerValue: 'REQUEST_TIME' }] }]);
      db.run('INSERT OR IGNORE INTO cloud_photos (file) VALUES (?)', [file]);
      n++;
    }
    return n;
  }

  // Shop details: the newest change (on any device) wins. A device that was never set up never overwrites.
  async function pushShop() {
    const mine = Number(setting('shop_mtime')) || 0;
    if (!mine || mine <= (Number(setting('cloud_shop_pushed')) || 0)) return;
    const shop = Object.fromEntries(SHOP_KEYS.map(k => [k, setting(k) ?? '']));
    await commit([{ update: { name: `${shopPath()}/meta/shop`, fields: { data: S(JSON.stringify(shop)), mtime: I(mine), origin: S(deviceId()) } }, updateTransforms: [{ fieldPath: 'updated', setToServerValue: 'REQUEST_TIME' }] }]);
    setSetting('cloud_shop_pushed', mine);
  }
  async function pullShop() {
    let d;
    try { d = await call(`${urls().fsBase}/shops/${setting('cloud_uid')}/meta/shop`, { method: 'GET', token: await token() }); }
    catch (e) { if (e.status === 404) return false; throw e; }
    const theirs = val(d.fields?.mtime) || 0;
    if (theirs <= (Number(setting('shop_mtime')) || 0)) return false;
    let shop = {}; try { shop = JSON.parse(val(d.fields?.data) || '{}'); } catch {}
    for (const k of SHOP_KEYS) if (shop[k] != null) setSetting(k, shop[k]);
    setSetting('shop_mtime', theirs); setSetting('cloud_shop_pushed', theirs);
    if (shop.shop_name) setSetting('setup_done', '1');
    return true;
  }

  /* ---------------- download ---------------- */
  async function pull() {
    // Carry on straight after the last record we saw (Firestore stamps anything written later with a later time).
    const startIso = setting('cloud_pulled_at') || '', startName = setting('cloud_pulled_name') || '';
    const docs = [];
    let cursor = startIso && startName ? { values: [{ timestampValue: startIso }, { referenceValue: startName }], before: false }
      : { values: [{ timestampValue: startIso ? new Date(Date.parse(startIso) - OVERLAP_MS).toISOString() : '1970-01-01T00:00:00Z' }], before: true };
    let newest = startIso, newestName = startName;
    for (let guard = 0; guard < 2000; guard++) {
      const res = await call(`${urls().fsBase}/shops/${setting('cloud_uid')}:runQuery`, {
        token: await token(),
        body: { structuredQuery: { from: [{ collectionId: 'rows' }], orderBy: [{ field: { fieldPath: 'updated' }, direction: 'ASCENDING' }, { field: { fieldPath: '__name__' }, direction: 'ASCENDING' }], startAt: cursor, limit: PAGE } }
      });
      const page = (Array.isArray(res) ? res : []).map(x => x.document).filter(Boolean);
      docs.push(...page);
      if (page.length < PAGE) break;
      const last = page[page.length - 1];
      cursor = { values: [{ timestampValue: last.fields.updated.timestampValue }, { referenceValue: last.name }], before: false };
    }
    // The query returns records oldest first, so the last one is where the next download starts.
    const lastDoc = docs[docs.length - 1];
    if (lastDoc?.fields?.updated?.timestampValue) { newest = lastDoc.fields.updated.timestampValue; newestName = lastDoc.name; }
    const rows = [], tombs = [];
    for (const doc of docs) {
      const f = doc.fields || {};
      const t = val(f.t), uid = val(f.uid);
      if (!SPEC[t] || !uid) continue;
      const base = { t, uid, mtime: val(f.mtime) || 0, origin: val(f.origin) || '', seq: 0 };
      if (val(f.deleted)) tombs.push(base);
      else { let d = {}; try { d = JSON.parse(val(f.data) || '{}'); } catch {} rows.push({ ...base, d }); }
    }
    // Rows that arrived before their parent last time get another go now.
    let pending = []; try { pending = JSON.parse(setting('cloud_pending') || '[]'); } catch {}
    const seen = new Set(rows.map(r => r.t + r.uid));
    const all = [...rows, ...pending.filter(r => !seen.has(r.t + r.uid))];
    const pushedUpTo = Number(setting('cloud_last_pushed')) || 0;
    const before = db.seq();
    const stats = all.length || tombs.length ? applyFn({ rows: all, tombs }, { asHub: false, cloud: true }) : { applied: 0, skipped: 0, deleted: 0, renumbered: 0, orphans: [] };
    // Records written just now came from the cloud — no need to upload them again (unless something changed here meanwhile).
    if (before === pushedUpTo && !stats.renumbered) setSetting('cloud_last_pushed', db.seq());
    setSetting('cloud_pending', stats.orphans.length ? JSON.stringify(stats.orphans.slice(-5000)) : '');
    if (newest) { setSetting('cloud_pulled_at', newest); setSetting('cloud_pulled_name', newestName); }
    const shopChanged = await pullShop();
    const photos = await pullPhotos();
    return { received: docs.length, applied: stats.applied, deleted: stats.deleted, renumbered: stats.renumbered, waiting: stats.orphans.length, shopChanged, photos };
  }

  async function pullPhotos() {
    const missing = db.all('SELECT DISTINCT file FROM photos').map(r => r.file).filter(f => { const p = photoPath(f); return p && !fs.existsSync(p); });
    let n = 0;
    for (let i = 0; i < missing.length; i += 20) {
      const part = missing.slice(i, i + 20);
      const res = await call(`${urls().fsBase}:batchGet`, { token: await token(), body: { documents: part.map(f => `${shopPath()}/photos/${f}`) } });
      for (const x of Array.isArray(res) ? res : []) {
        const doc = x.found; if (!doc) continue;
        const file = doc.name.split('/').pop(); const p = photoPath(file); const b = val(doc.fields?.bytes);
        if (!p || !b) continue;
        fs.mkdirSync(photosDir, { recursive: true });
        fs.writeFileSync(p, Buffer.from(b, 'base64'));
        db.run('INSERT OR IGNORE INTO cloud_photos (file) VALUES (?)', [file]);
        n++;
      }
    }
    return n;
  }

  /* ---------------- sync loop ---------------- */
  let applyFn = null; // set by the server (shared with the Wi-Fi sync engine's apply)
  let running = null, timer = null, watch = null, lastSeenSeq = -1, state = 'idle';
  async function syncNow() {
    if (!configured()) return { ok: false, error: 'Online sync isn’t set up on this device.' };
    if (!signedIn()) return { ok: false, error: 'Not signed in.' };
    if (running) return running;
    running = (async () => {
      state = 'syncing';
      try {
        const up = await push();
        const down = await pull();
        // Shop details never stamped (set up before online sync, or the account had none): share them,
        // as the oldest version so any real change from another device still wins.
        if (!(Number(setting('shop_mtime')) > 0) && setting('setup_done') === '1') { setSetting('shop_mtime', 1); await pushShop(); }
        // Our renumbered invoices (number clash with another device) go straight back up.
        if (down.renumbered) await push();
        setSetting('cloud_last_ok', new Date().toISOString());
        setSetting('cloud_last_error', '');
        state = 'idle';
        return { ok: true, sent: up.sent, ...down };
      } catch (e) {
        setSetting('cloud_last_error', e.message);
        state = e.code === 'OFFLINE' ? 'offline' : 'error';
        return { ok: false, error: e.message, code: e.code || '' };
      } finally {
        running = null; lastSeenSeq = db.seq();
        // Something was changed here while syncing: send it shortly.
        if (state !== 'error' && db.seq() > (Number(setting('cloud_last_pushed')) || 0)) setTimeout(() => { if (timer) syncNow(); }, 3000);
      }
    })();
    return running;
  }
  function start() {
    stop();
    if (!configured() || !signedIn()) return;
    timer = setInterval(() => { syncNow(); }, 60000);
    // A few seconds after any change on this device, send it up.
    let quietSince = 0;
    watch = setInterval(() => {
      const s = db.seq();
      if (s === lastSeenSeq) return;
      if (!quietSince) quietSince = Date.now();
      if (Date.now() - quietSince >= 3000) { quietSince = 0; lastSeenSeq = s; syncNow(); }
    }, 1000);
    setTimeout(() => syncNow(), 500);
  }
  function stop() { clearInterval(timer); clearInterval(watch); timer = watch = null; }
  function status() {
    const pending = signedIn() ? collect(Number(setting('cloud_last_pushed')) || 0).length : 0;
    return {
      configured: configured(), builtIn: !!(defaults.apiKey && defaults.projectId && !setting('cloud_api_key')),
      projectId: cfg().projectId, signedIn: signedIn(), login: displayName(setting('cloud_email') || ''),
      last_ok: setting('cloud_last_ok') || '', last_error: setting('cloud_last_error') || '', state: running ? 'syncing' : state, pending
    };
  }
  function configure({ apiKey, projectId, emulator }) {
    apiKey = String(apiKey || '').trim(); projectId = String(projectId || '').trim();
    // For testing against a local stand-in for Firebase (never a public address).
    if (emulator !== undefined) setSetting('cloud_emulator', /^https?:\/\/(localhost|127\.0\.0\.1|10\.|192\.168\.)/.test(String(emulator)) ? String(emulator) : '');
    if (!/^AIza[0-9A-Za-z_-]{30,}$/.test(apiKey)) throw err('The Web API key starts with “AIza” — copy it from Firebase → Project settings → General.');
    if (!/^[a-z0-9-]{4,40}$/.test(projectId)) throw err('The project ID is lowercase letters, numbers and dashes, like “ad-auto-care”.');
    if (signedIn() && projectId !== cfg().projectId) signOut();
    setSetting('cloud_api_key', apiKey); setSetting('cloud_project', projectId);
    return status();
  }

  return {
    setApply(fn) { applyFn = fn; },
    createAccount, signIn, signOut, resetPassword, configure, status, syncNow, start, stop, signedIn, configured,
    _collect: collect
  };
}

module.exports = { createCloud };
