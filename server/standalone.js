'use strict';
// Run without the desktop window (e.g. on a spare mini PC): `npm run server`
const path = require('path');
const { createServer } = require('./app');

const port = Number(process.env.PORT) || 4100;
const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

createServer({ dataDir, port }).then(s => {
  console.log(`Shop Invoice Manager running at http://localhost:${port}`);
  console.log(`Data folder: ${dataDir}`);
  const stop = () => { s.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}).catch(err => { console.error(err); process.exit(1); });
