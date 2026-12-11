'use strict';
// In-memory file store for the phone (photos). Files are mirrored into IndexedDB by the platform layer.
const files = new Map();
const norm = p => String(p).replace(/\\/g, '/').replace(/\/+/g, '/');
const listeners = [];
const fs = {
  _files: files,
  _onChange(fn) { listeners.push(fn); },
  existsSync: p => files.has(norm(p)) || [...files.keys()].some(k => k.startsWith(norm(p) + '/')),
  readFileSync: p => { const v = files.get(norm(p)); if (!v) { const e = new Error('ENOENT ' + p); e.code = 'ENOENT'; throw e; } return v; },
  writeFileSync: (p, data) => { const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data); files.set(norm(p), bytes); listeners.forEach(fn => fn('put', norm(p), bytes)); },
  unlinkSync: p => { files.delete(norm(p)); listeners.forEach(fn => fn('del', norm(p))); },
  mkdirSync: () => {},
  readdirSync: dir => { const d = norm(dir) + '/'; return [...files.keys()].filter(k => k.startsWith(d) && !k.slice(d.length).includes('/')).map(k => k.slice(d.length)); },
  copyFileSync: (a, b) => fs.writeFileSync(b, fs.readFileSync(a)),
  renameSync: (a, b) => { fs.writeFileSync(b, fs.readFileSync(a)); fs.unlinkSync(a); }
};
module.exports = fs;
