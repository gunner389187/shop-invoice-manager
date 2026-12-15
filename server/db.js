'use strict';
// SQLite storage via sql.js (WebAssembly) — no native modules, so it runs on any Windows PC.
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, phone TEXT, email TEXT, address TEXT, notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  year TEXT, make TEXT, model TEXT, trim TEXT, engine TEXT,
  vin TEXT, plate TEXT, mileage INTEGER, notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER UNIQUE NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  vehicle_id INTEGER REFERENCES vehicles(id),
  status TEXT NOT NULL DEFAULT 'estimate',
  date TEXT NOT NULL,
  mileage_in INTEGER, mileage_out INTEGER,
  tech TEXT, concern TEXT, notes_customer TEXT, notes_internal TEXT,
  tax_rate REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  type TEXT NOT NULL DEFAULT 'part',
  description TEXT, part_no TEXT,
  qty REAL NOT NULL DEFAULT 1, rate REAL NOT NULL DEFAULT 0,
  taxable INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  amount REAL NOT NULL, method TEXT, date TEXT NOT NULL, note TEXT
);
CREATE INDEX IF NOT EXISTS idx_vehicles_customer ON vehicles(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_customer ON invoices(customer_id);
CREATE INDEX IF NOT EXISTS idx_invoices_vehicle ON invoices(vehicle_id);
CREATE INDEX IF NOT EXISTS idx_items_invoice ON items(invoice_id);
CREATE INDEX IF NOT EXISTS idx_payments_invoice ON payments(invoice_id);
CREATE TABLE IF NOT EXISTS inspections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  section TEXT, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT '', note TEXT, sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_inspections_invoice ON inspections(invoice_id);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  file TEXT NOT NULL, caption TEXT, on_invoice INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_photos_invoice ON photos(invoice_id);
CREATE TABLE IF NOT EXISTS reminder_contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  service TEXT NOT NULL, contacted_at TEXT NOT NULL, method TEXT, note TEXT
);
CREATE INDEX IF NOT EXISTS idx_reminders_vehicle ON reminder_contacts(vehicle_id);
CREATE TABLE IF NOT EXISTS sent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, invoice_id INTEGER, vehicle_id INTEGER,
  channel TEXT, recipient TEXT, subject TEXT, ok INTEGER, error TEXT, sent_at TEXT DEFAULT (datetime('now'))
);
`;

const DEFAULT_SETTINGS = {
  flat_rate_services: '[]',
  invoice_layout: 'grouped',
  shop_name: 'My Auto Repair',
  shop_address: '',
  shop_phone: '',
  shop_email: '',
  shop_website: '',
  tax_rate: '8.25',
  labor_rate: '125',
  labor_taxable: '0',
  shop_fee_label: 'Shop supplies & disposal',
  invoice_footer: 'Thank you for your business.',
  warranty_text: '',
  parts_markup: '40',
  invoice_style: 'classic', shop_logo: '',
  country: 'US', province: '', distance_unit: 'mi',
  tax1_label: 'Sales tax', tax2_label: '', tax2_rate: '0', tax2_labor: '1',
  tax_number_label: '', tax_number: '',
  labor_cost_rate: '',
  inspection_template: [
    'Under hood | Engine oil level & condition', 'Under hood | Coolant level & condition', 'Under hood | Brake fluid', 'Under hood | Power steering fluid',
    'Under hood | Belts', 'Under hood | Hoses', 'Under hood | Battery & terminals', 'Under hood | Air filter', 'Under hood | Cabin filter',
    'Brakes | Front pads / shoes', 'Brakes | Rear pads / shoes', 'Brakes | Rotors / drums', 'Brakes | Brake lines',
    'Tires | Left front tread', 'Tires | Right front tread', 'Tires | Left rear tread', 'Tires | Right rear tread', 'Tires | Tire pressure',
    'Under vehicle | Suspension & steering', 'Under vehicle | CV axles & boots', 'Under vehicle | Exhaust', 'Under vehicle | Leaks',
    'Exterior | Lights', 'Exterior | Wipers', 'Exterior | Horn'
  ].join('\n'),
  service_intervals: [
    'Oil change | oil change, oil & filter, synthetic oil, lube oil | 5000 | 6',
    'Tire rotation | rotation, rotate | 7500 | 6',
    'Engine air filter | air filter | 15000 | 12',
    'Brake fluid | brake fluid | 30000 | 24',
    'Coolant flush | coolant flush, coolant exchange | 50000 | 60',
    'Transmission fluid | transmission fluid, trans fluid, atf | 50000 | 48'
  ].join('\n'),
  reminder_lead_days: '21',
  avg_miles_per_day: '35',
  smtp_host: '', smtp_port: '587', smtp_secure: '0', smtp_user: '', smtp_from: '',
  twilio_sid: '', twilio_from: '',
  email_body: 'Hi {name},\n\nAttached is invoice #{number} for your {vehicle}. Total: {total}. Balance due: {balance}.\n\nThank you,\n{shop}\n{shop_phone}',
  sms_body: 'Hi {name}, this is {shop}. Your invoice #{number} for the {vehicle} is {total} (balance {balance}). Questions? Call {shop_phone}.',
  reminder_sms_body: 'Hi {name}, this is {shop}. Your {vehicle} is due for: {services}. Reply or call {shop_phone} to book.',
  next_number: '1001',
  remote_edit: '0'
};

// Where the database file lives. On Windows it's a file on disk; the phone app passes its own storage.
function nodeStorage(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'shop.db');
  return {
    file,
    read: () => (fs.existsSync(file) ? fs.readFileSync(file) : null),
    write(bytes) {
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, Buffer.from(bytes));
      fs.renameSync(tmp, file); // atomic replace so a crash never leaves a half-written database
    },
    backup(bytes, keep) {
      const dir = path.join(dataDir, 'backups');
      fs.mkdirSync(dir, { recursive: true });
      const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
      const dest = path.join(dir, `shop-${stamp}.db`);
      fs.writeFileSync(dest, Buffer.from(bytes));
      const old = fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort();
      while (old.length > keep) fs.unlinkSync(path.join(dir, old.shift()));
      return dest;
    }
  };
}

async function openDatabase(dataDir, opts = {}) {
  const storage = opts.storage || nodeStorage(dataDir);
  const SQL = opts.SQL || await initSqlJs({ wasmBinary: fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')) });
  const existing = await storage.read();
  const db = existing ? new SQL.Database(existing) : new SQL.Database();
  const file = storage.file || 'shop.db';
  db.run('PRAGMA foreign_keys = ON;');
  // Helper SQL functions shared by every query, so lists, details and search all agree.
  db.create_function('r2', x => (x == null ? 0 : Math.round((Number(x) + Number.EPSILON) * 100) / 100));
  db.create_function('digits', x => (x == null ? '' : String(x).replace(/\D/g, '')));
  db.create_function('squash', x => (x == null ? '' : String(x).toUpperCase().replace(/[^A-Z0-9]/g, '')));
  db.exec(SCHEMA);

  let inTx = false, frozen = false;
  const store = {
    file,
    dataDir,
    all(sql, params = []) {
      const stmt = db.prepare(sql);
      try {
        stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally { stmt.free(); }
    },
    get(sql, params = []) { return store.all(sql, params)[0] || null; },
    version: 0,
    run(sql, params = []) {
      db.run(sql, params);
      store.version++;
      const id = store.get('SELECT last_insert_rowid() AS id').id;
      scheduleSave();
      return { id };
    },
    // Run fn while applying changes that came from another device:
    // triggers then keep the incoming timestamp/origin instead of stamping "now / this device".
    applying(fn) {
      db.run('INSERT INTO sync_ctx (applying) VALUES (1)');
      try { return fn(); } finally { db.run('DELETE FROM sync_ctx'); }
    },
    seq() { return store.get('SELECT n FROM sync_seq').n; },
    bumpSeq() { db.run('UPDATE sync_seq SET n = n + 1'); return store.seq(); },
    tx(fn) {
      // Nested calls join the outer transaction.
      if (inTx) return fn();
      db.exec('BEGIN'); inTx = true;
      try { const r = fn(); db.exec('COMMIT'); inTx = false; store.version++; scheduleSave(); return r; }
      catch (e) { inTx = false; try { db.exec('ROLLBACK'); } catch {} throw e; }
    },
    saveNow,
    backup,
    exportBytes: () => db.export(),
    // One backup file: the database with every photo tucked inside it (the same format the phone uses).
    packBackup(files = [], { strip = false } = {}) {
      const d = new SQL.Database(db.export());
      try {
        // Backups that leave the device carry no sign-in tokens: restoring one asks you to sign in again.
        if (strip) d.run("DELETE FROM settings WHERE key IN ('google_refresh','cloud_refresh','gsync_seen','gsync_pending')");
        d.run('CREATE TABLE IF NOT EXISTS backup_files (path TEXT PRIMARY KEY, data BLOB)');
        const st = d.prepare('INSERT OR REPLACE INTO backup_files (path, data) VALUES (?, ?)');
        for (const f of files) st.run([f.path, f.bytes]);
        st.free();
        return d.export();
      } finally { d.close(); }
    },
    // Checks a backup really is one of ours; returns the clean database and the photos inside it.
    unpackBackup(bytes, { keep = null } = {}) {
      let d;
      try { d = new SQL.Database(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); } catch { throw Object.assign(new Error('That file isn’t a Shop Invoice Manager backup.'), { status: 400 }); }
      try {
        const t = d.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('invoices','customers','settings')");
        if (!t.length || t[0].values.length < 3) throw new Error('bad');
        let files = [];
        if (d.exec("SELECT 1 FROM sqlite_master WHERE type='table' AND name='backup_files'").length) {
          const r = d.exec('SELECT path, data FROM backup_files'); files = r.length ? r[0].values.map(([p, b]) => ({ path: String(p), bytes: b })) : [];
          d.run('DROP TABLE backup_files');
        }
        if (keep) {
          // This device stays itself after a restore: its own ID, Google Drive and online-sync sign-in, and a fresh
          // start for Google sync (it re-reads Drive, and doesn't re-send what the backup already held).
          const put = d.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
          for (const [k, v] of Object.entries(keep)) put.run([k, v == null ? '' : String(v)]);
          put.free();
          try { d.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('gsync_last_pushed', (SELECT n FROM sync_seq))"); } catch {}
        }
        return { clean: d.export(), files };
      } catch { throw Object.assign(new Error('That file isn’t a Shop Invoice Manager backup.'), { status: 400 }); } finally { d.close(); }
    },
    // Replaces the database file and stops this copy from saving over it (the app restarts next).
    replaceWith(clean) { frozen = true; clearTimeout(timer); storage.write(clean); }
  };

  // Seed default settings without overwriting existing values.
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    db.run('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)', [k, v]);
  }
  db.run("INSERT OR IGNORE INTO settings (key, value) VALUES ('device_id', lower(hex(randomblob(8))))");
  const itemCols = db.exec('PRAGMA table_info(items)')[0].values.map(r => r[1]);
  if (!itemCols.includes('cost')) db.exec('ALTER TABLE items ADD COLUMN cost REAL NOT NULL DEFAULT 0');
  const invCols = db.exec('PRAGMA table_info(invoices)')[0].values.map(r => r[1]);
  if (!invCols.includes('tax2_rate')) db.exec(`ALTER TABLE invoices ADD COLUMN tax2_rate REAL NOT NULL DEFAULT 0;
    ALTER TABLE invoices ADD COLUMN tax1_label TEXT; ALTER TABLE invoices ADD COLUMN tax2_label TEXT;
    ALTER TABLE invoices ADD COLUMN tax2_labor INTEGER NOT NULL DEFAULT 1;`);
  migrateForSync(db);

  // Save shortly after changes stop, but never wait more than 2 s while the shop is busy.
  // A save never happens in the middle of a change (that would fail and undo the change); it waits for it to finish.
  let timer = null, pendingSince = 0;
  function scheduleSave() {
    clearTimeout(timer);
    if (!pendingSince) pendingSince = Date.now();
    if (!inTx && Date.now() - pendingSince > 2000) return saveNow();
    timer = setTimeout(saveNow, 250);
  }
  function saveNow() {
    clearTimeout(timer);
    if (frozen) return;
    if (inTx) { timer = setTimeout(saveNow, 50); return; }
    let bytes;
    try { bytes = db.export(); } catch (e) { console.error('save postponed:', e.message); timer = setTimeout(saveNow, 250); return; }
    pendingSince = 0;
    storage.write(bytes);
  }
  function backup(keep = 30) {
    if (inTx) return null;
    return storage.backup ? storage.backup(db.export(), keep) : null;
  }

  saveNow();
  return store;
}

// ---------- sync bookkeeping ----------
// Every synced row carries: uid (global id), mtime (ms of last change), origin (device that made it), seq (local change counter).
const SYNC_TABLES = ['customers', 'vehicles', 'invoices', 'items', 'payments', 'inspections', 'photos', 'reminder_contacts'];
const NOW_MS = "CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)";
const DEV = "(SELECT value FROM settings WHERE key = 'device_id')";

function migrateForSync(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sync_seq (n INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sync_ctx (applying INTEGER);
    CREATE TABLE IF NOT EXISTS tombstones (tbl TEXT NOT NULL, uid TEXT NOT NULL, mtime INTEGER NOT NULL, origin TEXT, seq INTEGER NOT NULL, PRIMARY KEY (tbl, uid));
    CREATE INDEX IF NOT EXISTS idx_tomb_seq ON tombstones(seq);
    CREATE TABLE IF NOT EXISTS sync_devices (
      id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT UNIQUE, name TEXT, token_hash TEXT NOT NULL,
      paired_at TEXT DEFAULT (datetime('now')), last_seen TEXT, revoked INTEGER NOT NULL DEFAULT 0);
    DELETE FROM sync_ctx;
  `);
  const has = db.exec('SELECT COUNT(*) FROM sync_seq')[0].values[0][0];
  if (!has) db.run('INSERT INTO sync_seq (n) VALUES (0)');

  for (const t of SYNC_TABLES) {
    const cols = db.exec(`PRAGMA table_info(${t})`)[0].values.map(r => r[1]);
    if (!cols.includes('uid')) {
      db.exec(`ALTER TABLE ${t} ADD COLUMN uid TEXT; ALTER TABLE ${t} ADD COLUMN mtime INTEGER;
               ALTER TABLE ${t} ADD COLUMN origin TEXT; ALTER TABLE ${t} ADD COLUMN seq INTEGER;`);
    }
    // Backfill rows created before sync existed.
    db.exec(`UPDATE ${t} SET uid = lower(hex(randomblob(16))) WHERE uid IS NULL;
             UPDATE ${t} SET mtime = ${NOW_MS} WHERE mtime IS NULL;
             UPDATE ${t} SET origin = ${DEV} WHERE origin IS NULL;`);
    const missing = db.exec(`SELECT id FROM ${t} WHERE seq IS NULL ORDER BY id`);
    for (const [id] of (missing[0] ? missing[0].values : [])) {
      db.run('UPDATE sync_seq SET n = n + 1');
      db.run(`UPDATE ${t} SET seq = (SELECT n FROM sync_seq) WHERE id = ?`, [id]);
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_${t}_uid ON ${t}(uid);
             CREATE INDEX IF NOT EXISTS idx_${t}_seq ON ${t}(seq);
             DROP TRIGGER IF EXISTS ${t}_sync_ai; DROP TRIGGER IF EXISTS ${t}_sync_au; DROP TRIGGER IF EXISTS ${t}_sync_ad;`);
    const stamp = `
        UPDATE sync_seq SET n = n + 1;
        UPDATE ${t} SET uid = COALESCE(NEW.uid, lower(hex(randomblob(16)))),
          mtime = CASE WHEN EXISTS (SELECT 1 FROM sync_ctx) THEN NEW.mtime ELSE ${NOW_MS} END,
          origin = CASE WHEN EXISTS (SELECT 1 FROM sync_ctx) THEN NEW.origin ELSE ${DEV} END,
          seq = (SELECT n FROM sync_seq)
        WHERE id = NEW.id;`;
    db.exec(`
      CREATE TRIGGER ${t}_sync_ai AFTER INSERT ON ${t} BEGIN ${stamp} END;
      CREATE TRIGGER ${t}_sync_au AFTER UPDATE ON ${t} BEGIN ${stamp} END;
      CREATE TRIGGER ${t}_sync_ad AFTER DELETE ON ${t} WHEN NOT EXISTS (SELECT 1 FROM sync_ctx) BEGIN
        UPDATE sync_seq SET n = n + 1;
        INSERT OR REPLACE INTO tombstones (tbl, uid, mtime, origin, seq) VALUES ('${t}', OLD.uid, ${NOW_MS}, ${DEV}, (SELECT n FROM sync_seq));
      END;`);
  }
}

module.exports = { openDatabase, SYNC_TABLES };
