'use strict';
/* Demo data for test mode: made-up customers, vehicles and repair orders so every screen has something in it.
   Uses the real shop's name, logo, taxes and style so printed invoices look like yours. */

const FIRST = ['Jordan', 'Casey', 'Riley', 'Morgan', 'Taylor', 'Avery', 'Quinn', 'Harper', 'Rowan', 'Emerson', 'Parker', 'Sasha', 'Devon', 'Reese', 'Logan', 'Kendall', 'Blake', 'Cameron', 'Drew', 'Hayden'];
const LAST = ['Ellis', 'Navarro', 'Brooks', 'Whitfield', 'Okoro', 'Lindqvist', 'Mercer', 'Delgado', 'Fairbanks', 'Huang', 'Petrov', 'Abara', 'Sinclair', 'Moreau', 'Kowalski', 'Ashford', 'Rahimi', 'Castellano', 'Byrne', 'Tanaka'];
const CARS = [['Honda', 'Civic'], ['Toyota', 'Camry'], ['Ford', 'F-150'], ['Chevrolet', 'Silverado 1500'], ['Toyota', 'RAV4'], ['Hyundai', 'Elantra'], ['Volkswagen', 'Jetta'], ['Nissan', 'Rogue'], ['Subaru', 'Outback'], ['Ram', '1500'], ['Mazda', 'CX-5'], ['Kia', 'Sorento'], ['Jeep', 'Grand Cherokee'], ['GMC', 'Sierra'], ['Dodge', 'Grand Caravan']];
const JOBS = [
  { concern: 'Due for oil change', items: [['service', 'Oil change package', 'Up to 5 L full synthetic, filter, fluid top-up, tire pressure check', 1, 89.95, 38]] },
  { concern: 'Grinding noise when braking', items: [['labor', 'Front brake pads & rotors', '', 1.8, null, 0], ['part', 'Ceramic brake pads (front)', 'D1089', 1, 89.99, 41], ['part', 'Brake rotor', '31508', 2, 74.5, 33]] },
  { concern: 'Headlight out', items: [['part', 'Headlight bulb', 'H7', 2, 25, 8], ['labor', 'Labour', '', 0.2, null, 0]] },
  { concern: 'Check engine light on', items: [['labor', 'Diagnose check engine light', '', 1, null, 0]] },
  { concern: 'Overheating in traffic', items: [['labor', 'Replace water pump & thermostat', '', 3.2, null, 0], ['part', 'Water pump assembly', 'AW6245', 1, 189.99, 92], ['part', 'Coolant 50/50 (4 L)', 'CL-4', 2, 24.99, 11]] },
  { concern: 'Tire rotation and balance', items: [['service', 'Tire rotation & balance', 'All four wheels, set pressures, torque check', 1, 79.95, 0]] },
  { concern: 'Won’t start on cold mornings', items: [['labor', 'Replace battery', '', 0.4, null, 0], ['part', 'Battery group 24F', 'BAT-24F', 1, 219, 140]] },
  { concern: 'Pulls to the right', items: [['labor', 'Four-wheel alignment', '', 1, null, 0]] },
  { concern: 'Transmission fluid service', items: [['labor', 'Transmission fluid exchange', '', 1.5, null, 0], ['part', 'ATF (1 L)', 'ATF-1', 8, 11.99, 5]] },
  { concern: 'Engine air filter dirty', items: [['part', 'Engine air filter', 'AF-221', 1, 32.99, 10], ['labor', 'Labour', '', 0.2, null, 0]] },
  { concern: 'Brake fluid flush due', items: [['labor', 'Brake fluid flush', '', 0.8, null, 0], ['part', 'DOT 4 brake fluid', 'BF-4', 1, 18.5, 7]] }
];
const TECHS = ['Dev S.', 'Marco T.', 'Aisha K.'];

function seedDemo(db, setSetting, shop = {}) {
  let r = 7;
  const rnd = () => { r = (r * 1103515245 + 12345) & 0x7fffffff; return r / 0x7fffffff; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const int = (a, b) => Math.floor(a + rnd() * (b - a + 1));
  const day = n => { const d = new Date(); d.setDate(d.getDate() - n); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const VIN = 'ABCDEFGHJKLMNPRSTUVWXYZ0123456789';

  // Copy the real shop's look and taxes so test invoices look like yours.
  for (const [k, v] of Object.entries(shop)) if (v != null) setSetting(k, v);
  setSetting('setup_done', '1');
  setSetting('next_number', '5001');
  let have = []; try { have = JSON.parse(shop.flat_rate_services || '[]'); } catch {}
  if (!have.length) setSetting('flat_rate_services', JSON.stringify([
    { name: 'Oil change package', price: 89.95, details: 'Up to 5 L full synthetic, filter, fluid top-up, tire pressure check', cost: 38, taxable: true },
    { name: 'Tire rotation & balance', price: 79.95, details: 'All four wheels, set pressures, torque check', cost: 0, taxable: true },
    { name: 'Seasonal tire swap (on rims)', price: 69.95, details: 'Swap, set pressures, torque check', cost: 0, taxable: true },
    { name: 'Four-wheel alignment', price: 129.95, details: 'Computer alignment with before/after printout', cost: 0, taxable: true },
    { name: 'Diagnostic scan', price: 99.95, details: 'Code scan and first hour of diagnosis', cost: 0, taxable: true },
    { name: 'Out-of-province inspection', price: 189.95, details: 'Full government inspection and report', cost: 0, taxable: true }
  ]));
  const labour = Number(shop.labor_rate) || 125;
  const tax = Number(shop.tax_rate) || 0, tax2 = Number(shop.tax2_rate) || 0;
  const taxLabour = shop.labor_taxable === '1';
  const unitKm = shop.distance_unit === 'km';

  db.tx(() => {
    const vehicles = [];
    for (let i = 0; i < 28; i++) {
      const name = `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`;
      const digits = `555${String(int(2000000, 9999999))}`;
      const phone = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
      const c = db.run('INSERT INTO customers (name, phone, email, notes) VALUES (?,?,?,?)', [name, phone, rnd() < 0.75 ? name.toLowerCase().replace(/[^a-z]/g, '.') + '@example.com' : null, i === 3 ? 'Fleet account — invoice monthly' : null]);
      const nv = i % 5 === 0 ? 2 : 1;
      for (let j = 0; j < nv; j++) {
        const [make, model] = pick(CARS);
        const year = String(int(2008, 2024));
        const miles = int(15000, unitKm ? 260000 : 165000);
        const v = db.run('INSERT INTO vehicles (customer_id, year, make, model, vin, plate, mileage) VALUES (?,?,?,?,?,?,?)',
          [c.id, year, make, model, Array.from({ length: 17 }, () => pick(VIN.split(''))).join(''), `${pick('ABCDEFGHJKLMNPRSTVWXYZ'.split(''))}${pick('ABCDEFGHJKLMNPRSTVWXYZ'.split(''))}${pick('ABCDEFGHJKLMNPRSTVWXYZ'.split(''))}-${int(1000, 9999)}`, miles]);
        vehicles.push({ id: v.id, customer_id: c.id, miles });
      }
    }

    let number = 5001;
    const addInvoice = (v, ageDays, status, job, opts = {}) => {
      const miIn = Math.max(1000, v.miles - Math.round(ageDays * (unitKm ? 45 : 28)));
      const inv = db.run(`INSERT INTO invoices (number, customer_id, vehicle_id, status, date, mileage_in, mileage_out, tech, concern, notes_customer, tax_rate, tax2_rate, tax1_label, tax2_label, tax2_labor)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [number++, v.customer_id, v.id, status, day(ageDays), miIn, status === 'completed' ? miIn + int(2, 12) : null, pick(TECHS), job.concern,
        opts.note || null, tax, tax2, shop.tax1_label || 'Sales tax', shop.tax2_label || '', shop.tax2_labor === '0' ? 0 : 1]);
      job.items.forEach(([type, desc, part, qty, rate, cost], i) => db.run('INSERT INTO items (invoice_id, type, description, part_no, qty, rate, cost, taxable, sort) VALUES (?,?,?,?,?,?,?,?,?)',
        [inv.id, type, desc, part || null, qty, rate == null ? labour : rate, type === 'labor' ? Number(shop.labor_cost_rate) || 0 : cost, type === 'labor' ? (taxLabour ? 1 : 0) : 1, i]));
      return inv.id;
    };
    const totalOf = id => {
      const items = db.all('SELECT * FROM items WHERE invoice_id = ?', [id]);
      const inv = db.get('SELECT * FROM invoices WHERE id = ?', [id]);
      let sub = 0, tx = 0, tx2 = 0;
      for (const it of items) { const a = Math.round(it.qty * it.rate * 100) / 100; sub += a; if (it.taxable) { tx += a; if (it.type !== 'labor' || inv.tax2_labor) tx2 += a; } }
      return Math.round((sub + Math.round(tx * inv.tax_rate) / 100 + Math.round(tx2 * inv.tax2_rate) / 100) * 100) / 100;
    };

    // History: finished, mostly paid invoices over the past ~14 months (oldest first so numbers rise with dates).
    const history = [];
    for (let k = 0; k < 110; k++) history.push({ v: pick(vehicles), age: int(3, 420), job: pick(JOBS) });
    history.sort((a, b) => b.age - a.age);
    for (const h of history) {
      const id = addInvoice(h.v, h.age, 'completed', h.job, { note: rnd() < 0.15 ? 'Rear brake pads at 4 mm — recommend replacing within 6 months.' : null });
      const total = totalOf(id);
      const roll = rnd();
      if (roll < 0.86 || h.age > 60) db.run('INSERT INTO payments (invoice_id, amount, method, date) VALUES (?,?,?,?)', [id, total, pick(['Debit card', 'Credit card', 'Cash', 'E-transfer']), day(Math.max(0, h.age - int(0, 3)))]);
      else if (roll < 0.93) db.run('INSERT INTO payments (invoice_id, amount, method, date) VALUES (?,?,?,?)', [id, Math.round(total * 50) / 100, 'Credit card', day(h.age)]);
    }
    // In the shop right now: estimates, approved jobs and work in progress, a couple with inspections.
    const open = [['estimate', JOBS[4]], ['estimate', JOBS[1]], ['approved', JOBS[6]], ['in_progress', JOBS[1]], ['in_progress', JOBS[8]], ['estimate', JOBS[3]]];
    open.forEach(([st, job], i) => {
      const id = addInvoice(vehicles[i * 3 % vehicles.length], i % 2, st, job);
      if (i < 2) {
        const insp = [['Under hood', 'Engine oil level & condition', 'good'], ['Under hood', 'Coolant level & condition', 'now', 'Low, dark — leak at water pump'], ['Under hood', 'Battery & terminals', 'soon', 'Tested weak'],
          ['Brakes', 'Front pads / shoes', 'now', '2 mm'], ['Brakes', 'Rear pads / shoes', 'good', '6 mm'], ['Tires', 'Tire pressure', 'good'], ['Exterior', 'Wipers', 'soon', 'Streaking']];
        insp.forEach(([sec, name, status, note], j) => db.run('INSERT INTO inspections (invoice_id, section, name, status, note, sort) VALUES (?,?,?,?,?,?)', [id, sec, name, status, note || null, j]));
      }
    });
    // Oil changes about 6–7 months ago so the Reminders page has cars due.
    for (let k = 0; k < 6; k++) {
      const id = addInvoice(vehicles[(k * 5 + 2) % vehicles.length], int(175, 215), 'completed', JOBS[0]);
      db.run('INSERT INTO payments (invoice_id, amount, method, date) VALUES (?,?,?,?)', [id, totalOf(id), 'Debit card', day(190)]);
    }
    db.run('UPDATE settings SET value = ? WHERE key = ?', [String(number), 'next_number']);
  });
}

module.exports = { seedDemo };
