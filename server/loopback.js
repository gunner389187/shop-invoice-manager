'use strict';
// Windows (and the test server): catches Google's answer after you approve access in the browser.
// It listens on a random port on this computer only, answers once with a "you can close this tab" page, then stops.
const http = require('http');

const page = ok => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shop Invoice Manager</title>
<body style="font-family:Segoe UI,system-ui,sans-serif;background:#111827;color:#F9FAFB;display:grid;place-items:center;min-height:90vh;margin:0">
<div style="text-align:center;max-width:420px;padding:24px">
<h1 style="font-size:22px">${ok ? 'Google Drive is connected' : 'Google Drive wasn’t connected'}</h1>
<p style="color:#D1D5DB">You can close this tab and go back to Shop Invoice Manager.</p></div></body>`;

function oauthListen({ timeoutMs = 10 * 60 * 1000 } = {}) {
  return new Promise((resolveStart, rejectStart) => {
    let done, fail;
    const result = new Promise((res, rej) => { done = res; fail = rej; });
    const server = http.createServer((req, res) => {
      const u = req.url || '/';
      if (!/[?&](code|error)=/.test(u)) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
      res.end(page(/[?&]code=/.test(u)));
      clearTimeout(timer);
      setImmediate(() => server.close());
      done(u);
    });
    const timer = setTimeout(() => { server.close(); fail(new Error('Google sign-in timed out. Try again.')); }, timeoutMs);
    server.on('error', e => { clearTimeout(timer); rejectStart(e); });
    server.listen(0, '127.0.0.1', () => resolveStart({ port: server.address().port, result, close: () => { clearTimeout(timer); server.close(); } }));
  });
}

module.exports = { oauthListen };
