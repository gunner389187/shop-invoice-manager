'use strict';
// Run without the desktop window (e.g. on a spare mini PC): `npm run server`
const path = require('path');
const { createServer } = require('./app');
const { oauthListen } = require('./loopback');

const port = Number(process.env.PORT) || 4100;
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

// Google sign-in opens in your browser (or is printed here, on a computer with no screen).
const openUrl = url => {
  if (process.env.SIM_OPEN_URL_LOG) require('fs').appendFileSync(process.env.SIM_OPEN_URL_LOG, url + '\n');
  else console.log('Open this address to connect Google Drive:\n' + url);
};
// Tests only: a stand-in PDF maker (the Windows app draws real PDFs with its built-in browser).
const renderPdf = process.env.SIM_TEST_PDF ? async id => Buffer.from(`%PDF-1.4\n% test invoice ${id} ${Date.now()}\n%%EOF\n`) : null;
createServer({ dataDir, port, renderPdf, driveHooks: { oauthListen, openUrl } }).then(s => {
  console.log(`Shop Invoice Manager running at http://localhost:${port}`);
  console.log(`Data folder: ${dataDir}`);
  const stop = () => { s.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}).catch(err => { console.error(err); process.exit(1); });
