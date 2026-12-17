'use strict';
/* Messaging (email / text), PDF, inspections, photos, service reminders and VIN decoding. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const money = n => '$' + (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PHOTO_RE = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const httpErr = (status, message) => Object.assign(new Error(message), { status });

function registerFeatures(api, ctx) {
  const { db, setting, setSetting, localOnly, fullInvoice, today, str, photosDir, renderPdf, secrets } = ctx;
  const wrap = fn => async (req, res, next) => { try { const r = await fn(req, res); if (r !== undefined) res.json(r); } catch (e) { next(e); } };
  const vehLabel = v => v ? [v.year, v.make, v.model].filter(Boolean).join(' ') : 'vehicle';
  const getSecret = k => { const v = setting(k); if (!v) return ''; try { return secrets.decrypt(v); } catch { return ''; } };

  /* ---------------- templates ---------------- */
  // Fills {placeholders}. A sentence whose detail is blank (e.g. "Questions? Call {shop_phone}." with no shop phone) is dropped
  // instead of leaving "Questions? Call ." in a customer's message.
  function fill(tpl, vars) {
    const blank = k => k in vars && !String(vars[k] ?? '').trim();
    const cleaned = String(tpl || '').split(/(?<=[.!])[ \t]+/).filter(part => !(part.match(/\{(\w+)\}/g) || []).some(p => blank(p.slice(1, -1)))).join(' ');
    // "this is AD Auto Care Ltd.." -> one full stop (a name ending in "." followed by the template's own ".").
    return cleaned.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? '') : m)).replace(/(?<!\.)\.\.(?!\.)/g, '.');
  }
  function invoiceVars(inv) {
    return {
      name: (inv.customer.name || '').split(' ')[0] || inv.customer.name, full_name: inv.customer.name,
      number: inv.number, vehicle: vehLabel(inv.vehicle), total: money(inv.totals.total), balance: money(inv.totals.balance),
      shop: setting('shop_name'), shop_phone: setting('shop_phone') || '', date: inv.date
    };
  }

  /* ---------------- email & text ---------------- */
  const emailReady = () => ctx.testMode || !!(setting('smtp_host') && (setting('smtp_from') || setting('smtp_user')));
  const smsReady = () => ctx.testMode || !!(setting('twilio_sid') && getSecret('twilio_token') && setting('twilio_from'));

  async function sendEmail({ to, subject, text, attachments }) {
    if (ctx.testMode) { if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to || '')) throw httpErr(400, 'That email address doesn’t look right.'); return; } // test mode: pretend
    if (!emailReady()) throw httpErr(400, 'Email isn’t set up yet. Add your email server details in Settings → Email & text.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to || '')) throw httpErr(400, 'That email address doesn’t look right.');
    const nodemailer = require('nodemailer');
    const host = String(setting('smtp_host')).trim(), port = Number(setting('smtp_port')) || 587;
    let pass = getSecret('smtp_pass') || '';
    // Google shows app passwords as "abcd efgh ijkl mnop"; the spaces aren't part of it.
    if (/gmail\.com|googlemail\.com/i.test(host)) pass = pass.replace(/\s+/g, '');
    const transport = nodemailer.createTransport({
      host, port, secure: port === 465 ? true : setting('smtp_secure') === '1' && port !== 587,
      auth: setting('smtp_user') ? { user: String(setting('smtp_user')).trim(), pass } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000
    });
    const from = setting('smtp_from') || setting('smtp_user');
    try {
      await transport.sendMail({ from: setting('shop_name') ? `"${setting('shop_name').replace(/"/g, '')}" <${from}>` : from, to, subject, text, attachments, replyTo: setting('shop_email') || undefined });
    } catch (e) { throw httpErr(502, smtpPlain(e, host)); }
  }
  // Email server errors in plain words (the technical message is kept at the end for support).
  function smtpPlain(e, host) {
    const raw = String((e && (e.response || e.message)) || e || '').replace(/\s+/g, ' ').trim();
    const code = e && e.code, rc = e && e.responseCode;
    const gmail = /gmail|google/i.test(host) || /google\.com\/mail|gsmtp/i.test(raw), outlook = /outlook|office365|hotmail|live\.com/i.test(host);
    let m;
    if (code === 'EAUTH' || rc === 535 || rc === 534 || /username and password not accepted|invalid login|authentication (failed|unsuccessful)|application-specific password/i.test(raw)) {
      m = gmail
        ? 'Gmail didn’t accept the email and password. Gmail needs an “app password”, not your normal Gmail password: go to myaccount.google.com → Security → 2-Step Verification (turn it on), then search “App passwords”, make one, and paste its 16 letters in Settings → Email & text messages.'
        : outlook
          ? 'Outlook didn’t accept the email and password. Check them in Settings → Email & text messages. If your account uses two-step sign-in, you may need an app password.'
          : 'The email server didn’t accept the user name and password. Check them in Settings → Email & text messages.';
    } else if (/wrong version number|ssl routines|unknown protocol/i.test(raw) || code === 'ESOCKET' && /tls|ssl/i.test(raw)) {
      m = 'The email server settings don’t match: use port 587 (most providers), or 465 with “secure connection” on. Check Settings → Email & text messages.';
    } else if (code === 'EDNS' || /getaddrinfo|enotfound/i.test(raw)) {
      m = `This computer couldn’t find the email server “${host}”. Check the internet connection and the server name in Settings → Email & text messages.`;
    } else if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || /timeout|econnrefused|econnreset/i.test(raw)) {
      m = 'Couldn’t reach the email server. Check the internet connection. Antivirus or a work network can block sending email (port 587); try again on another network or allow Shop Invoice Manager in the antivirus.';
    } else if (code === 'EENVELOPE' || rc === 550 || rc === 553 || /recipient|mailbox unavailable|no such user/i.test(raw)) {
      m = 'The email server refused the address. Check the customer’s email address, and the “From” address in Settings → Email & text messages.';
    } else if (rc === 552 || /size|too large/i.test(raw)) {
      m = 'The email was too large for the email server. Try sending without photos, or use Download PDF.';
    } else m = 'The email wasn’t sent.';
    return raw ? `${m} (Details: ${raw.slice(0, 180)})` : m;
  }
  function e164(phone) {
    const d = String(phone || '').replace(/[^\d+]/g, '');
    if (/^\+\d{8,15}$/.test(d)) return d;
    const digits = d.replace(/\D/g, '');
    if (digits.length === 10) return '+1' + digits;
    if (digits.length === 11 && digits[0] === '1') return '+' + digits;
    throw httpErr(400, 'That phone number doesn’t look right. Use a 10-digit US number or +country format.');
  }
  async function sendSms({ to, text }) {
    if (ctx.testMode) { e164(to); return; } // test mode: pretend
    if (!smsReady()) throw httpErr(400, 'Texting isn’t set up yet. Add your Twilio details in Settings → Email & text.');
    const sid = setting('twilio_sid');
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: 'Basic ' + Buffer.from(sid + ':' + getSecret('twilio_token')).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: e164(to), From: setting('twilio_from'), Body: text.slice(0, 1500) })
    }).catch(() => { throw httpErr(502, 'Couldn’t reach Twilio. Is this computer online?'); });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw httpErr(400, 'Text not sent: ' + (data.message || res.status));
  }
  function logSent(row) {
    db.run('INSERT INTO sent_log (invoice_id, vehicle_id, channel, recipient, subject, ok, error) VALUES (?,?,?,?,?,?,?)',
      [row.invoice_id || null, row.vehicle_id || null, row.channel, row.recipient, row.subject || null, row.ok ? 1 : 0, row.error || null]);
  }

  api.get('/messaging/status', (req, res) => res.json({ email: emailReady(), sms: smsReady(), pdf: !!renderPdf }));

  api.get('/invoices/:id/pdf', wrap(async (req, res) => {
    if (!renderPdf) throw httpErr(501, 'PDF export is available in the Windows app.');
    const inv = fullInvoice(req.params.id); if (!inv) throw httpErr(404, 'Not found');
    const pdf = await renderPdf(inv.id, /^[a-z]+$/.test(req.query.style || '') ? req.query.style : undefined, ctx.port);
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${inv.status === 'completed' ? 'Invoice' : 'Estimate'}-${inv.number}.pdf"`);
    res.send(pdf);
  }));

  // The phone hands messages to its own Mail / Messages apps; this records them in the invoice's history.
  api.post('/invoices/:id/messages/phone', (req, res) => {
    const inv = db.get('SELECT id, vehicle_id FROM invoices WHERE id = ?', [req.params.id]);
    if (!inv) throw httpErr(404, 'Invoice not found');
    const channel = req.body?.channel === 'sms' ? 'sms' : 'email';
    logSent({ invoice_id: inv.id, vehicle_id: inv.vehicle_id, channel, recipient: String(req.body?.to || '').slice(0, 200), subject: `Opened in the phone’s ${channel === 'sms' ? 'Messages' : 'email'} app${req.body?.format === 'image' ? ' with a picture of the invoice' : req.body?.pdf ? ' with the PDF' : ''}`, ok: true });
    res.json({ ok: true });
  });
  api.get('/invoices/:id/messages', (req, res) => res.json(db.all('SELECT * FROM sent_log WHERE invoice_id = ? ORDER BY id DESC LIMIT 50', [req.params.id])));

  api.post('/invoices/:id/send', wrap(async req => {
    const inv = fullInvoice(req.params.id); if (!inv) throw httpErr(404, 'Not found');
    const { channel, to } = req.body || {};
    const vars = invoiceVars(inv);
    const kind = inv.status === 'completed' ? 'Invoice' : 'Estimate';
    try {
      if (channel === 'email') {
        const subject = str(req.body.subject) || `${kind} #${inv.number} from ${setting('shop_name')}`;
        const text = str(req.body.body) || fill(setting('email_body'), vars);
        const attachments = renderPdf && !ctx.testMode ? [{ filename: `${kind}-${inv.number}.pdf`, content: await renderPdf(inv.id, undefined, ctx.port) }] : [];
        await sendEmail({ to, subject, text, attachments });
        logSent({ invoice_id: inv.id, channel, recipient: to, subject: ctx.testMode ? '(test mode — not really sent) ' + subject : subject, ok: true });
      } else if (channel === 'sms') {
        const text = str(req.body.body) || fill(setting('sms_body'), vars);
        await sendSms({ to, text });
        logSent({ invoice_id: inv.id, channel, recipient: to, ok: true });
      } else throw httpErr(400, 'Pick email or text');
    } catch (e) {
      logSent({ invoice_id: inv.id, channel, recipient: to, ok: false, error: e.message });
      throw e.status ? e : httpErr(502, 'Not sent: ' + e.message);
    }
    return { ok: true };
  }));

  api.get('/messaging/preview/:id', (req, res) => {
    const inv = fullInvoice(req.params.id); if (!inv) return res.status(404).json({ error: 'Not found' });
    const vars = invoiceVars(inv); const kind = inv.status === 'completed' ? 'Invoice' : 'Estimate';
    res.json({ subject: `${kind} #${inv.number} from ${setting('shop_name')}`, email: fill(setting('email_body'), vars), sms: fill(setting('sms_body'), vars),
      to_email: inv.customer.email || '', to_phone: inv.customer.phone || '', ...{ emailReady: emailReady(), smsReady: smsReady(), pdf: !!renderPdf } });
  });

  api.post('/messaging/test', localOnly, wrap(async req => {
    const { channel, to } = req.body || {};
    if (channel === 'email') await sendEmail({ to, subject: `Test from ${setting('shop_name')}`, text: 'Email is set up correctly in Shop Invoice Manager.' });
    else await sendSms({ to, text: `Test from ${setting('shop_name')}: texting is set up correctly.` });
    return { ok: true };
  }));

  /* ---------------- inspections ---------------- */
  function templateRows() {
    return String(setting('inspection_template') || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
      .map(l => { const [a, b] = l.split('|').map(x => x.trim()); return b ? { section: a, name: b } : { section: 'General', name: a }; });
  }
  api.post('/invoices/:id/inspection/start', (req, res) => {
    const inv = db.get('SELECT id FROM invoices WHERE id = ?', [req.params.id]); if (!inv) return res.status(404).json({ error: 'Not found' });
    if (!db.get('SELECT 1 AS x FROM inspections WHERE invoice_id = ?', [inv.id])) {
      db.tx(() => templateRows().forEach((r, i) => db.run('INSERT INTO inspections (invoice_id, section, name, status, sort) VALUES (?,?,?,?,?)', [inv.id, r.section, r.name, '', i])));
    }
    res.json(fullInvoice(inv.id).inspections);
  });
  api.post('/invoices/:id/inspection/item', (req, res) => {
    const inv = db.get('SELECT id FROM invoices WHERE id = ?', [req.params.id]); if (!inv) return res.status(404).json({ error: 'Not found' });
    const sort = (db.get('SELECT MAX(sort) AS m FROM inspections WHERE invoice_id = ?', [inv.id]).m ?? -1) + 1;
    db.run('INSERT INTO inspections (invoice_id, section, name, status, sort) VALUES (?,?,?,?,?)', [inv.id, str(req.body.section) || 'Other', str(req.body.name) || 'Item', '', sort]);
    res.json(fullInvoice(inv.id).inspections);
  });
  api.put('/inspections/:id', (req, res) => {
    const row = db.get('SELECT * FROM inspections WHERE id = ?', [req.params.id]); if (!row) return res.status(404).json({ error: 'Not found' });
    const status = ['', 'good', 'soon', 'now', 'na'].includes(req.body.status) ? req.body.status : row.status;
    const note = 'note' in req.body ? str(req.body.note) : row.note;
    if (status !== row.status || (note || '') !== (row.note || '')) db.run('UPDATE inspections SET status = ?, note = ? WHERE id = ?', [status, note, row.id]);
    res.json(db.get('SELECT * FROM inspections WHERE id = ?', [row.id]));
  });
  api.delete('/invoices/:id/inspection', (req, res) => { db.run('DELETE FROM inspections WHERE invoice_id = ?', [req.params.id]); res.json({ ok: true }); });

  /* ---------------- photos ---------------- */
  const photoPath = f => PHOTO_RE.test(f) ? path.join(photosDir, f) : null;
  api.post('/invoices/:id/photos', (req, res) => {
    const inv = db.get('SELECT id FROM invoices WHERE id = ?', [req.params.id]); if (!inv) return res.status(404).json({ error: 'Not found' });
    const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(req.body.data || '');
    if (!m) return res.status(400).json({ error: 'Unsupported image. Use a JPG, PNG or WebP photo.' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > 15 * 1024 * 1024) return res.status(400).json({ error: 'Photo is too large (15 MB max).' });
    const file = crypto.randomBytes(16).toString('hex') + '.' + (m[1] === 'jpeg' ? 'jpg' : m[1]);
    fs.mkdirSync(photosDir, { recursive: true });
    fs.writeFileSync(path.join(photosDir, file), buf);
    const sort = (db.get('SELECT MAX(sort) AS m FROM photos WHERE invoice_id = ?', [inv.id]).m ?? -1) + 1;
    db.run('INSERT INTO photos (invoice_id, file, caption, on_invoice, sort) VALUES (?,?,?,?,?)', [inv.id, file, str(req.body.caption), 1, sort]);
    res.json(fullInvoice(inv.id).photos);
  });
  api.get('/photos/:file', (req, res) => {
    const p = photoPath(req.params.file);
    if (!p || !fs.existsSync(p)) return res.status(404).json({ error: 'Photo not on this device yet. It will appear after the next sync.' });
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.sendFile(p);
  });
  api.put('/photos/:id', (req, res) => {
    const row = db.get('SELECT * FROM photos WHERE id = ?', [req.params.id]); if (!row) return res.status(404).json({ error: 'Not found' });
    const caption = 'caption' in req.body ? str(req.body.caption) : row.caption;
    const on = 'on_invoice' in req.body ? (req.body.on_invoice ? 1 : 0) : row.on_invoice;
    if ((caption || '') !== (row.caption || '') || on !== row.on_invoice) db.run('UPDATE photos SET caption = ?, on_invoice = ? WHERE id = ?', [caption, on, row.id]);
    res.json(fullInvoice(row.invoice_id).photos);
  });
  api.delete('/photos/:id', (req, res) => {
    const row = db.get('SELECT * FROM photos WHERE id = ?', [req.params.id]); if (!row) return res.status(404).json({ error: 'Not found' });
    db.run('DELETE FROM photos WHERE id = ?', [row.id]);
    if (!db.get('SELECT 1 AS x FROM photos WHERE file = ?', [row.file])) { try { fs.unlinkSync(photoPath(row.file)); } catch {} }
    res.json(fullInvoice(row.invoice_id).photos);
  });

  /* ---------------- service reminders ---------------- */
  function intervals() {
    return String(setting('service_intervals') || '').split(/\r?\n/).map(l => l.split('|').map(x => x.trim())).filter(p => p[0])
      .map(([name, kw, miles, months]) => ({ name, keywords: (kw || name).split(',').map(k => k.trim().toLowerCase()).filter(Boolean), miles: Number(miles) || 0, months: Number(months) || 0 }));
  }
  const addMonths = (d, m) => { const x = new Date(d + 'T12:00:00'); x.setMonth(x.getMonth() + m); return x.toISOString().slice(0, 10); };
  const daysBetween = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000);
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };

  // Computes reminders for many vehicles at once with a handful of queries (fast for big shops).
  function remindersFor(vehicleIds) {
    const t = today();
    const lead = Number(setting('reminder_lead_days')) || 21;
    const defRate = Number(setting('avg_miles_per_day')) || 35;
    const ivs = intervals();
    const want = new Set(vehicleIds.map(Number));
    if (!want.size || !ivs.length) return [];
    const one = want.size === 1 ? [...want][0] : null;
    const invRows = db.all(`SELECT i.id, i.vehicle_id, i.date, COALESCE(i.mileage_out, i.mileage_in) AS mi, i.concern,
        (SELECT GROUP_CONCAT(description, ' ') FROM items WHERE invoice_id = i.id) AS descs
      FROM invoices i WHERE i.status = 'completed' AND i.vehicle_id IS NOT NULL ${one ? 'AND i.vehicle_id = ?' : ''}
      ORDER BY i.date DESC, i.id DESC`, one ? [one] : []);
    const byVeh = new Map();
    for (const r of invRows) { if (!want.has(r.vehicle_id)) continue; if (!byVeh.has(r.vehicle_id)) byVeh.set(r.vehicle_id, []); byVeh.get(r.vehicle_id).push(r); }
    if (!byVeh.size) return [];
    const vehicles = new Map(db.all(`SELECT * FROM vehicles ${one ? 'WHERE id = ?' : ''}`, one ? [one] : []).map(v => [v.id, v]));
    const customers = new Map(db.all(`SELECT * FROM customers ${one ? 'WHERE id = (SELECT customer_id FROM vehicles WHERE id = ?)' : ''}`, one ? [one] : []).map(c => [c.id, c]));
    const contacts = new Map();
    for (const c of db.all(`SELECT vehicle_id, service, contacted_at, method FROM reminder_contacts ${one ? 'WHERE vehicle_id = ?' : ''} ORDER BY contacted_at DESC`, one ? [one] : [])) {
      const k = c.vehicle_id + '|' + c.service; if (!contacts.has(k)) contacts.set(k, c);
    }
    const out = [];
    for (const [vid, invs] of byVeh) {
      const v = vehicles.get(vid); if (!v) continue;
      // Estimate how far the car is driven per day from its own history.
      const pts = invs.filter(i => i.mi).map(i => ({ d: i.date, mi: i.mi }));
      if (v.mileage) pts.push({ d: pts[0]?.d || invs[0].date, mi: v.mileage });
      let rate = defRate;
      if (pts.length >= 2) {
        const first = pts.reduce((a, b) => (a.d < b.d ? a : b)), last = pts.reduce((a, b) => (a.d > b.d || (a.d === b.d && a.mi > b.mi) ? a : b));
        const days = daysBetween(first.d, last.d);
        if (days >= 30 && last.mi > first.mi) rate = Math.min(150, Math.max(5, (last.mi - first.mi) / days));
      }
      const latest = pts.length ? pts.reduce((a, b) => (b.mi > a.mi ? b : a)) : null;
      const estMiles = latest ? Math.round(latest.mi + rate * Math.max(0, daysBetween(latest.d, t))) : null;
      const texts = invs.map(i => ((i.descs || '') + ' ' + (i.concern || '')).toLowerCase());

      const services = [];
      for (const iv of ivs) {
        const idx = texts.findIndex(txt => iv.keywords.some(k => txt.includes(k)));
        if (idx < 0) continue; // only remind about services this shop has done on the car
        const hit = invs[idx];
        const candidates = [];
        if (iv.months) candidates.push(addMonths(hit.date, iv.months));
        let dueMiles = null;
        if (iv.miles && hit.mi) {
          dueMiles = hit.mi + iv.miles;
          if (estMiles != null) candidates.push(addDays(t, Math.round((dueMiles - estMiles) / rate)));
        }
        if (!candidates.length) continue;
        const due = candidates.sort()[0];
        const daysLeft = daysBetween(t, due);
        const c = contacts.get(vid + '|' + iv.name);
        const contacted = c && c.contacted_at >= hit.date ? { contacted_at: c.contacted_at, method: c.method } : null;
        services.push({ name: iv.name, last_date: hit.date, last_mileage: hit.mi, last_invoice_id: hit.id, due_date: due, due_mileage: dueMiles, days_left: daysLeft, due: daysLeft <= lead, overdue: daysLeft < 0, contacted });
      }
      if (!services.length) continue;
      out.push({ vehicle: v, customer: customers.get(v.customer_id) || {}, est_mileage: estMiles, miles_per_day: Math.round(rate), services: services.sort((a, b) => a.days_left - b.days_left) });
    }
    return out;
  }
  let remCache = { v: -1, day: '', data: [] };
  function remindersAll() {
    if (remCache.v !== db.version || remCache.day !== today()) {
      const ids = db.all(`SELECT DISTINCT vehicle_id AS id FROM invoices WHERE vehicle_id IS NOT NULL AND status = 'completed'`).map(r => r.id);
      remCache = { v: db.version, day: today(), data: remindersFor(ids) };
    }
    return remCache.data;
  }
  ctx.remindersAll = remindersAll;
  ctx.remindersFor = remindersFor;

  api.get('/reminders', (req, res) => {
    let rows = remindersAll().map(r => ({ ...r, services: r.services.filter(s => s.due) })).filter(r => r.services.length);
    if (req.query.hide_contacted === '1') rows = rows.map(r => ({ ...r, services: r.services.filter(s => !s.contacted) })).filter(r => r.services.length);
    rows.sort((a, b) => a.services[0].days_left - b.services[0].days_left);
    res.json({ rows, lead_days: Number(setting('reminder_lead_days')) || 21, email: emailReady(), sms: smsReady() });
  });
  function markContacted(vehicle_id, services, method, note) {
    const t = today();
    db.tx(() => services.forEach(s => db.run('INSERT INTO reminder_contacts (vehicle_id, service, contacted_at, method, note) VALUES (?,?,?,?,?)', [vehicle_id, String(s).slice(0, 100), t, method || 'phone', note || null])));
  }
  api.post('/reminders/contacted', (req, res) => {
    const { vehicle_id, services = [], method, note } = req.body || {};
    if (!db.get('SELECT id FROM vehicles WHERE id = ?', [vehicle_id]) || !services.length) return res.status(400).json({ error: 'Pick a vehicle and service' });
    markContacted(vehicle_id, services, method, str(note));
    res.json({ ok: true });
  });
  api.post('/reminders/send', wrap(async req => {
    const { vehicle_id, services = [], channel } = req.body || {};
    const v = db.get('SELECT * FROM vehicles WHERE id = ?', [vehicle_id]); if (!v || !services.length) throw httpErr(400, 'Pick a vehicle and service');
    const c = db.get('SELECT * FROM customers WHERE id = ?', [v.customer_id]);
    const text = fill(setting('reminder_sms_body'), { name: (c.name || '').split(' ')[0], full_name: c.name, vehicle: vehLabel(v), services: services.join(', '), shop: setting('shop_name'), shop_phone: setting('shop_phone') || '' });
    const to = channel === 'email' ? c.email : c.phone;
    if (!to) throw httpErr(400, `No ${channel === 'email' ? 'email address' : 'phone number'} on file for ${c.name}.`);
    try {
      if (channel === 'email') await sendEmail({ to, subject: `Service reminder from ${setting('shop_name')}`, text });
      else await sendSms({ to, text });
      logSent({ vehicle_id: v.id, channel, recipient: to, subject: 'Service reminder', ok: true });
    } catch (e) { logSent({ vehicle_id: v.id, channel, recipient: to, ok: false, error: e.message }); throw e.status ? e : httpErr(502, 'Not sent: ' + e.message); }
    markContacted(v.id, services, channel === 'email' ? 'email' : 'text');
    return { ok: true };
  }));

  /* ---------------- VIN decode (free NHTSA vPIC service) ---------------- */
  const vinCache = new Map();
  api.get('/vin/:vin', wrap(async req => {
    const vin = String(req.params.vin || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw httpErr(400, 'A VIN is 17 letters and numbers (no I, O or Q).');
    if (vinCache.has(vin)) return vinCache.get(vin);
    let data;
    try {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 12000);
      const r = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`, { signal: ctrl.signal });
      clearTimeout(t);
      data = (await r.json()).Results?.[0];
    } catch { throw httpErr(502, 'Couldn’t reach the VIN lookup service. Check the internet connection, or type the details in yourself.'); }
    if (!data || !data.Make) throw httpErr(404, 'No vehicle found for that VIN. ' + (data?.ErrorText || ''));
    const title = s => String(s || '').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(Bmw|Gmc|Ram|Mini|Vw)\b/g, m => m.toUpperCase());
    const disp = data.DisplacementL ? Number(data.DisplacementL).toFixed(1) + 'L' : '';
    const cyl = data.EngineCylinders ? (data.EngineConfiguration && /v/i.test(data.EngineConfiguration) ? 'V' + data.EngineCylinders : data.EngineCylinders + '-cyl') : '';
    const out = {
      vin, year: data.ModelYear || '', make: title(data.Make), model: data.Model || '', trim: data.Trim || data.Series || '',
      engine: [disp, cyl, data.FuelTypePrimary && !/gasoline/i.test(data.FuelTypePrimary) ? data.FuelTypePrimary : ''].filter(Boolean).join(' '),
      warning: data.ErrorCode && !String(data.ErrorCode).startsWith('0') ? data.ErrorText : ''
    };
    vinCache.set(vin, out);
    return out;
  }));

  /* ---------------- settings with secrets ---------------- */
  api.put('/settings/secrets', localOnly, (req, res) => {
    for (const k of ['smtp_pass', 'twilio_token']) {
      if (!(k in (req.body || {}))) continue;
      const v = String(req.body[k] || '');
      setSetting(k, v ? secrets.encrypt(v) : '');
    }
    res.json({ ok: true });
  });
}

module.exports = { registerFeatures };
