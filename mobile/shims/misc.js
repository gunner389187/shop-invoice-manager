'use strict';
// Small stand-ins for Node modules the phone doesn't have.
exports.os = { hostname: () => 'Phone', networkInterfaces: () => ({}) };
exports.path = {
  join: (...p) => p.filter(Boolean).join('/').replace(/\/+/g, '/'),
  basename: p => String(p).split('/').pop(),
  dirname: p => String(p).split('/').slice(0, -1).join('/') || '/'
};
class Bonjour { publish() { return { stop() {} }; } find() { return { stop() {} }; } destroy() {} }
exports.bonjour = { Bonjour };
exports.nodemailer = { createTransport() { throw new Error('On the phone, invoices are emailed with your phone’s mail app.'); } };
