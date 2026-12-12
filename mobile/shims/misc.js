'use strict';
// Small stand-ins for Node modules the phone doesn't have.
// The name the shop computer shows for this device, e.g. "Galaxy S23 (Android app)".
function deviceName() {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const app = /ShopInvoiceAndroid/.test(ua) || (typeof window !== 'undefined' && window.APP_EDITION === 'android') ? 'Android app' : 'phone page';
  const m = ua.match(/Android [\d.]+; ([^;)]+?)(?: Build|\)|;)/);
  const model = m ? m[1].trim() : '';
  const galaxy = { 'SM-S911': 'Galaxy S23', 'SM-S916': 'Galaxy S23+', 'SM-S918': 'Galaxy S23 Ultra', 'SM-S921': 'Galaxy S24', 'SM-S926': 'Galaxy S24+', 'SM-S928': 'Galaxy S24 Ultra', 'SM-S931': 'Galaxy S25', 'SM-S936': 'Galaxy S25+', 'SM-S938': 'Galaxy S25 Ultra' };
  const nice = galaxy[model.slice(0, 7)] || (model && model !== 'K' ? model : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android phone' : 'Phone');
  return `${nice} (${app})`;
}
exports.os = { hostname: deviceName, networkInterfaces: () => ({}) };
exports.path = {
  join: (...p) => p.filter(Boolean).join('/').replace(/\/+/g, '/'),
  basename: p => String(p).split('/').pop(),
  dirname: p => String(p).split('/').slice(0, -1).join('/') || '/'
};
class Bonjour { publish() { return { stop() {} }; } find() { return { stop() {} }; } destroy() {} }
exports.bonjour = { Bonjour };
exports.nodemailer = { createTransport() { throw new Error('On the phone, invoices are emailed with your phone’s mail app.'); } };
