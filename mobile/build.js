'use strict';
// Builds dist-mobile/Shop-Invoice-Manager-Phone.html: one self-contained file (app + database engine).
const fs = require('fs');
const path = require('path');
const esbuild = require('esbuild');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist-mobile');
fs.mkdirSync(path.join(__dirname, 'vendor'), { recursive: true });
fs.copyFileSync(require.resolve('sql.js/dist/sql-wasm.js'), path.join(__dirname, 'vendor', 'sql-wasm.js'));

const shims = path.join(__dirname, 'shims');
const misc = path.join(shims, 'misc.js');
const virt = { os: 'os', path: 'path', 'bonjour-service': 'bonjour', nodemailer: 'nodemailer' };
const plugin = {
  name: 'phone-shims',
  setup(b) {
    // sql.js only touches node:* modules when running under Node, never in the phone's browser.
    b.onResolve({ filter: /^node:/ }, a => ({ path: a.path, namespace: 'empty' }));
    b.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: 'module.exports = {};' }));
    b.onResolve({ filter: /^(express|fs|crypto)$/ }, a => ({ path: path.join(shims, a.path + '.js') }));
    b.onResolve({ filter: /^(os|path|bonjour-service|nodemailer)$/ }, a => ({ path: a.path, namespace: 'misc' }));
    b.onLoad({ filter: /.*/, namespace: 'misc' }, a => ({ contents: `module.exports = require(${JSON.stringify(misc)}).${virt[a.path]};`, resolveDir: shims }));
  }
};

async function build(edition, fileName) {
  const r = await esbuild.build({
    entryPoints: [path.join(__dirname, 'entry.js')], bundle: true, write: false, format: 'iife', platform: 'browser', target: 'es2020',
    minify: true, plugins: [plugin], define: { 'process.env.NODE_ENV': '"production"', __dirname: '"/app"', __EDITION__: JSON.stringify(edition) },
    inject: [], logLevel: 'warning', nodePaths: [path.join(root, 'node_modules')], absWorkingDir: root
  });
  const core = r.outputFiles[0].text;
  // Optional: the shop's Firebase project built in (cloud-config.json or the CLOUD_API_KEY / CLOUD_PROJECT_ID
  // environment variables at build time), so each device only needs a username and password.
  let cloudDefaults = {};
  try { cloudDefaults = JSON.parse(fs.readFileSync(path.join(root, 'cloud-config.json'), 'utf8')); } catch {}
  if (process.env.CLOUD_API_KEY && process.env.CLOUD_PROJECT_ID) Object.assign(cloudDefaults, { apiKey: process.env.CLOUD_API_KEY, projectId: process.env.CLOUD_PROJECT_ID });
  if (process.env.GOOGLE_CLIENT_ID) Object.assign(cloudDefaults, { googleClientId: process.env.GOOGLE_CLIENT_ID, googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || '' });
  cloudDefaults = {
    ...(cloudDefaults.apiKey && cloudDefaults.projectId ? { apiKey: String(cloudDefaults.apiKey), projectId: String(cloudDefaults.projectId) } : {}),
    ...(cloudDefaults.googleClientId ? { googleClientId: String(cloudDefaults.googleClientId), googleClientSecret: String(cloudDefaults.googleClientSecret || '') } : {})
  };
  const wasm = fs.readFileSync(require.resolve('sql.js/dist/sql-wasm.wasm')).toString('base64');
  const pub = p => fs.readFileSync(path.join(root, 'public', p), 'utf8');
  const icon = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'public', 'icon.png')).toString('base64');
  // Fonts for invoice styles are embedded so the phone file works offline.
  const fontsCss = pub('fonts/fonts.css').replace(/url\(([\w.-]+\.woff2)\)/g, (m, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(root, 'public', 'fonts', f)).toString('base64')})`);
  let html = pub('index.html')
    .replace('<link rel="stylesheet" href="fonts/fonts.css">', () => `<style>${fontsCss}</style>`)
    .replace('<script src="invoice-styles.js"></script>', () => '<script>' + pub('invoice-styles.js').replace(/<\/script/gi, () => '<\\/script') + '</script>')
    .replace('<link rel="manifest" href="manifest.webmanifest">', '')
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    .replace('<link rel="stylesheet" href="styles.css">', () => `<style>${pub('styles.css')}</style>`)
    .replace(/href="icon.png"/g, `href="${icon}"`).replace(/src="icon.png"/g, `src="${icon}"`)
    .replace('<script src="app.js"></script>', () => `<script>window.APP_EDITION=${JSON.stringify(edition)};window.__CLOUD_DEFAULTS=${JSON.stringify(cloudDefaults)};</script>\n` + '<script>window.__SQL_WASM_B64="' + wasm + '";</script>\n<script>' + core.replace(/<\/script/gi, () => '<\\/script') + '</script>\n<script>' + pub('app.js').replace(/<\/script/gi, () => '<\\/script') + '</script>'); // function replacers: the code contains $ patterns
  fs.mkdirSync(out, { recursive: true });
  const file = path.join(out, fileName);
  fs.writeFileSync(file, html);
  console.log('built', file, (html.length / 1024 / 1024).toFixed(2) + ' MB');
}

(async () => {
  // The phone page (served by the Windows app at /phone) can sync and has test mode.
  await build('phone', 'Shop-Invoice-Manager-Phone.html');
  // The Android app is standalone: everything stays on the phone.
  await build('android', 'Shop-Invoice-Manager-Android.html');
})().catch(e => { console.error(e); process.exit(1); });
