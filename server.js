#!/usr/bin/env node
// Web page + API for the job table. No extra packages needed.
//   node server.js        then open http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const db = require('./lib/db');
const sheet = require('./lib/sheet');
const { onlyThisComputer, startSearch } = require('./lib/start-search');
const { searchAddress, addJob } = require('./lib/by-hand');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const readBody = (req) => new Promise((resolve, reject) => {
  let data = '';
  req.on('data', (c) => { data += c; if (data.length > 5e6) req.destroy(); });
  req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
});

function exportRows(q) {
  return sheet.prepare(db.listJobs(), {
    list: q.get('list') || undefined,
    maxDays: q.get('maxDays') ? Number(q.get('maxDays')) : undefined,
    keepDuplicates: q.get('keepDuplicates') === '1',
  });
}

const routes = {
  'GET /api/state': () => {
    const jobs = db.listJobs();
    const lists = {};
    jobs.forEach((j) => { const k = j.list || '(no list)'; lists[k] = (lists[k] || 0) + 1; });
    return { workers: db.listWorkers(), queue: db.queueStats(), lists, count: jobs.length, applied: jobs.filter((j) => j.applied).length, updated: Math.max(0, ...jobs.map((j) => Date.parse(j.updated_at) || 0)) };
  },
  'GET /api/jobs': () => db.listJobs(),
  'POST /api/applied': (b) => { db.setApplied(b.key, !!b.applied); return { ok: true }; },
  'POST /api/links': (b) => db.addLinks(String(b.links || '').split(/\s+/).filter(Boolean), b.list || null),
  'POST /api/add-job': (b, req) => { onlyThisComputer(req); return addJob(b); },
  'POST /api/delete': (b) => { db.deleteJobs(b.keys || []); return { ok: true }; },
  'POST /api/retry-failed': () => { db.retryFailed(); return { ok: true }; },
  'POST /api/search/start': (b, req) => { onlyThisComputer(req); return startSearch(b, db.listWorkers()); },
  'POST /api/search/stop': (b, req) => {
    onlyThisComputer(req);
    if (!db.requestStop(b.name)) throw Object.assign(new Error('This search is no longer running.'), { status: 404 });
    return { ok: true };
  },
  'POST /api/clear-all': (b, req) => {
    // Other websites cannot send JSON here without permission, so they cannot trigger this.
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON only'), { status: 415 });
    return { ok: true, ...db.clearAll() };
  },
  'POST /api/clear-workers': () => { db.clearFinishedWorkers(); return { ok: true }; },
};

const handler = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname === '/api/export.xlsx') {
      const name = (url.searchParams.get('list') || 'jobs').replace(/[^\w.-]+/g, '_');
      return send(res, 200, sheet.toXlsx(exportRows(url.searchParams), url.searchParams.get('list') || 'Jobs'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { 'Content-Disposition': `attachment; filename="${name}.xlsx"` });
    }
    if (url.pathname === '/api/export.csv') {
      const name = (url.searchParams.get('list') || 'jobs').replace(/[^\w.-]+/g, '_');
      return send(res, 200, sheet.toCsv(exportRows(url.searchParams)), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}.csv"` });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/open/')) return send(res, 302, '', 'text/plain', { Location: searchAddress(url.pathname.slice(6), url.searchParams.get('q')), 'Referrer-Policy': 'no-referrer' });
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return send(res, 200, await route(req.method === 'POST' ? await readBody(req) : {}, req));
    // static files
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, e.status || 500, { error: e.message });
  }
};

// Only this computer can open the page. "localhost" is ::1 or 127.0.0.1, so both are used.
const ipv6 = http.createServer(handler);
const main = () => http.createServer(handler).listen(PORT, '127.0.0.1', () => console.log(`Job table: http://localhost:${PORT}  (database: ${db.DB_FILE})`));
ipv6.once('error', (e) => { if (e.code === 'EADDRINUSE') throw e; main(); }); // a PC without IPv6
ipv6.listen(PORT, '::1', main);
