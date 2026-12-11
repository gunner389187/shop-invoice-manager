'use strict';
// A tiny in-page stand-in for Express: the same route code runs inside the phone app,
// and the UI calls it directly instead of over the network.
function compile(path) {
  const keys = [];
  const re = new RegExp('^' + path.replace(/\/$/, '').replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  return { re, keys };
}
function Router() {
  const stack = [];
  const r = (req, res, next) => dispatch(stack, req, res, next);
  r.stack = stack;
  r.use = (a, ...fns) => { if (typeof a === 'string') fns.forEach(fn => stack.push({ prefix: a, fn })); else [a, ...fns].forEach(fn => stack.push({ prefix: '', fn })); return r; };
  for (const m of ['get', 'post', 'put', 'delete']) r[m] = (path, ...fns) => { stack.push({ method: m.toUpperCase(), ...compile(path), fns }); return r; };
  return r;
}
function dispatch(stack, req, res, done) {
  let i = 0;
  const base = req.baseUrl || '';
  const next = err => {
    if (res.finished) return;
    const layer = stack[i++];
    if (!layer) return done(err);
    const rel = req.path.slice(base.length) || '/';
    try {
      if (layer.fn) {
        if (layer.prefix && !(rel === layer.prefix || rel.startsWith(layer.prefix + '/'))) return next(err);
        const isErr = layer.fn.length === 4;
        if (err && !isErr) return next(err);
        if (!err && isErr) return next();
        const prevBase = req.baseUrl;
        if (layer.prefix) req.baseUrl = base + layer.prefix;
        const after = e => { req.baseUrl = prevBase; next(e); };
        const out = isErr ? layer.fn(err, req, res, after) : layer.fn(req, res, after);
        if (out && out.catch) out.catch(after);
        return;
      }
      if (err || layer.method !== req.method) return next(err);
      const m = layer.re.exec(rel);
      if (!m) return next();
      req.params = {}; layer.keys.forEach((k, j) => { req.params[k] = decodeURIComponent(m[j + 1]); });
      let j = 0;
      const step = e => { if (e) return next(e); const fn = layer.fns[j++]; if (!fn) return next(); const out = fn(req, res, step); if (out && out.catch) out.catch(step); };
      step();
    } catch (e) { next(e); }
  };
  next();
}
function makeRes(resolve) {
  const res = {
    statusCode: 200, headers: {}, finished: false,
    status(c) { res.statusCode = c; return res; },
    set(k, v) { res.headers[k.toLowerCase()] = v; return res; },
    json(d) { res.finished = true; resolve({ status: res.statusCode, headers: res.headers, json: d }); return res; },
    send(d) { res.finished = true; resolve({ status: res.statusCode, headers: res.headers, body: d }); return res; },
    end() { res.finished = true; resolve({ status: res.statusCode, headers: res.headers, body: '' }); return res; },
    sendFile(p) { res.finished = true; resolve({ status: res.statusCode, headers: res.headers, file: p }); return res; }
  };
  return res;
}
function express() {
  const app = Router();
  app.disable = () => {};
  app.listen = (port, host, cb) => {
    express._app = app;
    setTimeout(cb, 0);
    return { close() {}, on() {} };
  };
  return app;
}
express.Router = Router;
express.json = () => (req, res, next) => next();
express.raw = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();
// Called by the UI: handle(method, '/api/…?x=1', body) → { status, json | body | file }
express.handle = (method, url, body) => new Promise(resolve => {
  const u = new URL(url, 'http://local');
  const req = { method, url, path: u.pathname, query: Object.fromEntries(u.searchParams), body: body || {}, headers: {}, params: {}, baseUrl: '', socket: { remoteAddress: '127.0.0.1' } };
  const res = makeRes(resolve);
  dispatch(express._app.stack, req, res, err => {
    if (res.finished) return;
    if (err) resolve({ status: err.status || 500, json: { error: err.message } });
    else resolve({ status: 404, json: { error: 'Not found' } });
  });
});
module.exports = express;
