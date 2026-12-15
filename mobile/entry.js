'use strict';
/* Phone platform layer: runs the same app core in the page, with the database and photos
   stored on the device (IndexedDB). The UI talks to it through window.SIM_LOCAL. */
const { Buffer } = require('buffer');
globalThis.Buffer = globalThis.Buffer || Buffer;
const fs = require('fs');
const express = require('express');
const initSqlJs = require('./vendor/sql-wasm.js');
const { createServer } = require('../server/app');

// The Android app is a standalone edition: all data stays on the phone, no syncing, no test mode.
/* global __EDITION__ */
const STANDALONE = __EDITION__ === 'android';

// Inside the Android app, requests to other addresses (the shop computer on the Wi-Fi, the VIN lookup)
// are made by Android itself (window.AndroidApp.http), so the browser engine's local-network and
// cross-site rules can't block syncing. Requests to the app's own pages still use the normal fetch.
if (typeof window !== 'undefined' && window.AndroidApp && typeof window.AndroidApp.http === 'function') {
  const pending = new Map();
  let seq = 0;
  const toB64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const fromB64 = b64 => { const s = atob(b64 || ''); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; };
  window.__httpDone = (id, status, type, b64, err, location) => {
    const p = pending.get(id); if (!p) return;
    pending.delete(id);
    if (!status) return p.reject(new TypeError(err || 'Couldn’t connect'));
    const body = status === 204 || status === 304 ? null : fromB64(b64);
    const headers = {}; if (type) headers['Content-Type'] = type; if (location) headers.Location = location;
    p.resolve(new Response(body, { status, headers }));
  };
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (!/^https?:\/\//i.test(url) || url.startsWith(location.origin + '/')) return nativeFetch(input, init);
    let bytes = null;
    const b = init.body;
    if (b != null) {
      if (typeof b === 'string') bytes = new TextEncoder().encode(b);
      else if (b instanceof ArrayBuffer) bytes = new Uint8Array(b);
      else if (ArrayBuffer.isView(b)) bytes = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
      else if (b instanceof Blob) bytes = new Uint8Array(await b.arrayBuffer());
      else bytes = new TextEncoder().encode(String(b));
    }
    const headers = {};
    new Headers(init.headers || {}).forEach((v, k) => { headers[k] = v; });
    const id = 'h' + (++seq);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      if (init.signal) {
        if (init.signal.aborted) { pending.delete(id); return reject(new DOMException('Aborted', 'AbortError')); }
        init.signal.addEventListener('abort', () => { if (pending.delete(id)) reject(new DOMException('Aborted', 'AbortError')); });
      }
      window.AndroidApp.http(id, String(init.method || 'GET').toUpperCase(), url, JSON.stringify(headers), bytes ? toB64(bytes) : '');
    });
  };
}
// Test mode (phone page only) keeps its practice data in a separate store on the phone.
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const TEST = !STANDALONE && lsGet('sim_test_mode') === '1';
const DB_NAME = 'shop-invoice-manager' + (TEST ? '-test' : '');
function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('files'); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const tx = (db, store, mode, fn) => new Promise((resolve, reject) => {
  const t = db.transaction(store, mode); const s = t.objectStore(store);
  const out = fn(s); t.oncomplete = () => resolve(out && out.result !== undefined ? out.result : out); t.onerror = () => reject(t.error);
});

async function boot() {
  const store = await idb();
  try { await navigator.storage?.persist?.(); } catch {}

  // Photos: load from device storage, then mirror every change back.
  await new Promise((resolve, reject) => {
    const t = store.transaction('files', 'readonly'); const req = t.objectStore('files').openCursor();
    req.onsuccess = () => { const c = req.result; if (c) { fs._files.set(c.key, new Uint8Array(c.value)); c.continue(); } else resolve(); };
    req.onerror = () => reject(req.error);
  });
  fs._onChange((op, path, bytes) => { tx(store, 'files', 'readwrite', s => (op === 'put' ? s.put(bytes, path) : s.delete(path))).catch(e => console.error('photo save', e)); });

  // Database file: kept in IndexedDB; writes are queued so the newest always wins.
  let writing = Promise.resolve();
  const storage = {
    read: () => tx(store, 'kv', 'readonly', s => s.get('db')).then(v => (v ? new Uint8Array(v) : null)),
    write(bytes) { const copy = bytes.slice(); writing = writing.then(() => tx(store, 'kv', 'readwrite', s => s.put(copy, 'db'))).catch(e => console.error('save failed', e)); },
    backup(bytes, keep) {
      const day = new Date().toISOString().slice(0, 10);
      tx(store, 'kv', 'readwrite', s => { s.put(bytes.slice(), 'backup-' + day); return s.getAllKeys(); })
        .then(keys => { const old = keys.filter(k => String(k).startsWith('backup-')).sort(); const extra = old.slice(0, Math.max(0, old.length - 7)); if (extra.length) tx(store, 'kv', 'readwrite', s => extra.forEach(k => s.delete(k))); });
      return 'phone-backup-' + day;
    }
  };

  // Puts a restored database and its photos in place, then restarts the app on it.
  async function writeRestored(clean, files) {
    await writing;
    if (files) await tx(store, 'files', 'readwrite', s => { s.clear(); for (const f of files) if (String(f.path).startsWith('/data/photos/')) s.put(f.bytes, f.path); });
    await tx(store, 'kv', 'readwrite', s => s.put(clean, 'db'));
    location.reload();
  }
  const wasm = Uint8Array.from(atob(globalThis.__SQL_WASM_B64), c => c.charCodeAt(0));
  const SQL = await initSqlJs({ wasmBinary: wasm });
  let seed = null; if (TEST) { try { seed = JSON.parse(lsGet('sim_test_seed') || 'null'); } catch {} }
  const srv = await createServer({ dataDir: '/data', port: 0, dbOptions: { SQL, storage }, platform: 'phone', testMode: TEST, seedSettings: seed, standalone: STANDALONE, driveHooks: androidDriveHooks(() => srv) });
  // Saves are batched; this writes everything now (called when the app goes to the background).
  window.__flushNow = () => { srv.db.saveNow(); return true; };
  window.addEventListener('pagehide', () => srv.db.saveNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') srv.db.saveNow(); });

  const urls = new Map();
  window.SIM_LOCAL = {
    handle: (method, url, body) => express.handle(method, url, body),
    // A photo as a data: address, for pages made outside this screen (Drive PDFs).
    photoDataURL(file) {
      const bytes = fs._files.get('/data/photos/' + file);
      if (!bytes) return '';
      let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return `data:${file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg'};base64,${btoa(bin)}`;
    },
    photoURL(file) {
      if (urls.has(file)) return urls.get(file);
      const bytes = fs._files.get('/data/photos/' + file);
      if (!bytes) return '';
      const u = URL.createObjectURL(new Blob([bytes], { type: file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg' }));
      urls.set(file, u); return u;
    },
    // A backup is the database file with every photo tucked inside it, so one file restores everything.
    exportDb() {
      srv.db.saveNow();
      const d = new SQL.Database(srv.db.exportBytes());
      try {
        d.run('CREATE TABLE IF NOT EXISTS backup_files (path TEXT PRIMARY KEY, data BLOB)');
        const st = d.prepare('INSERT OR REPLACE INTO backup_files (path, data) VALUES (?, ?)');
        for (const [p, b] of fs._files) if (p.startsWith('/data/photos/')) st.run([p, b]);
        st.free();
        return d.export();
      } finally { d.close(); }
    },
    standalone: STANDALONE,
    testMode: TEST,
    ...(STANDALONE ? {} : { enterTest(shop) { try { localStorage.setItem('sim_test_seed', JSON.stringify(shop || {})); localStorage.setItem('sim_test_mode', '1'); } catch {} srv.db.saveNow(); setTimeout(() => location.reload(), 300); },
    exitTest() { try { localStorage.removeItem('sim_test_mode'); } catch {} location.hash = '#/'; location.reload(); },
    async resetTest() {
      store.close();
      await new Promise(res => { const r = indexedDB.deleteDatabase(DB_NAME); r.onsuccess = r.onerror = r.onblocked = () => res(); });
      location.hash = '#/'; location.reload();
    } }),
    // Saved automatic daily copies (newest first), for restoring if something goes wrong.
    async listAutoBackups() {
      const keys = await tx(store, 'kv', 'readonly', s => s.getAllKeys());
      return keys.filter(k => String(k).startsWith('backup-')).map(k => String(k).slice(7)).sort().reverse();
    },
    async restoreAutoBackup(day) {
      const bytes = await tx(store, 'kv', 'readonly', s => s.get('backup-' + day));
      if (!bytes) throw new Error('That copy is gone.');
      return this.importDb(new Uint8Array(bytes));
    },
    async writeRestored(clean, files) { return writeRestored(clean, files); },
    async importDb(bytes) {
      // Check it really is a Shop Invoice Manager backup before touching anything.
      let d;
      try { d = new SQL.Database(bytes); } catch { throw new Error('not a backup'); }
      let files = null, clean;
      try {
        const t = d.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('invoices','customers','settings')");
        if (!t.length || t[0].values.length < 3) throw new Error('not a backup');
        const hasFiles = d.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='backup_files'").length > 0;
        if (hasFiles) { const r = d.exec('SELECT path, data FROM backup_files'); files = r.length ? r[0].values : []; d.run('DROP TABLE backup_files'); }
        clean = d.export();
      } catch (e) { throw new Error('not a backup'); } finally { d.close(); }
      return writeRestored(clean, files && files.map(([path, b]) => ({ path, bytes: b })));
    }
  };
}
/* Google Drive on the Android app: sign-in through the phone's browser, PDFs made by Android in the background,
   and backups in the same format as "Send a backup". (The phone page in a normal browser doesn't offer Drive.) */
function androidDriveHooks(getSrv) {
  const A = typeof window !== 'undefined' && window.AndroidApp;
  if (!A || typeof A.oauthListen !== 'function' || typeof A.htmlPdf !== 'function') return {};
  const oauthWaits = new Map(), pdfWaits = new Map();
  let pdfSeq = 0;
  window.__oauthDone = (port, target) => { const w = oauthWaits.get(Number(port)); if (w) { oauthWaits.delete(Number(port)); w(target); } };
  window.__pdfDone = (id, b64, error) => {
    const w = pdfWaits.get(id); if (!w) return;
    pdfWaits.delete(id);
    if (!b64) return w.reject(new Error(error || 'The PDF couldn’t be made on this phone.'));
    const s = atob(b64); const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    w.resolve(out);
  };
  const photoFiles = () => [...fs._files].filter(([p]) => p.startsWith('/data/photos/')).map(([path, bytes]) => ({ path, bytes }));
  return {
    async oauthListen() { const port = Number(A.oauthListen()); if (!port) return null; return { port, result: new Promise(r => oauthWaits.set(port, r)) }; },
    openUrl: url => (A.openUrl ? A.openUrl(url) : window.open(url, '_blank')),
    async invoicePdf(id) {
      if (!window.__invoicePdfHtml) throw new Error('The app is still starting. It will try again shortly.');
      const doc = await window.__invoicePdfHtml(id);
      return new Promise((resolve, reject) => {
        const key = 'pdf' + (++pdfSeq);
        pdfWaits.set(key, { resolve, reject });
        setTimeout(() => { if (pdfWaits.delete(key)) reject(new Error('Making the PDF took too long. It will try again.')); }, 90000);
        A.htmlPdf(key, doc.html, doc.name);
      });
    },
    backupBytes() { const srv = getSrv(); srv.db.saveNow(); return srv.db.packBackup(photoFiles(), { strip: true }); },
    async restoreBytes(bytes) {
      const srv = getSrv();
      const { clean, files } = srv.db.unpackBackup(bytes, { keep: srv.keepOnRestore() });
      srv.db.replaceWith(clean);
      setTimeout(() => window.SIM_LOCAL.writeRestored(clean, files), 300);
      return { ok: true, restarting: true };
    }
  };
}

window.SIM_READY = boot().catch(e => { document.body.innerHTML = '<pre style="padding:20px;white-space:pre-wrap">Couldn’t start: ' + (e && e.stack || e) + '</pre>'; throw e; });
