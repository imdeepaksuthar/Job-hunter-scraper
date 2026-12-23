#!/usr/bin/env node
// Web page + API for the job table. No extra packages needed.
//   node server.js        then open http://localhost:3000
const http = require('http');
const fs = require('fs');
const path = require('path');
const db = require('./lib/db');
const sheet = require('./lib/sheet');
const { SITES, onlyThisComputer, startSearch } = require('./lib/start-search');
const { searchAddress, addJob } = require('./lib/by-hand');
const profile = require('./lib/profile');
const glassdoorStore = require('./glassdoor/glassdoor-store');
const glassdoorSignin = require('./glassdoor/glassdoor-signin');
const match = require('./lib/match');

const PORT = Number(process.env.PORT) || 3000;

// The page warns when the code on disk is newer than this running server (it then needs a restart),
// because a server started before an update would quietly skip what it does not know yet.
const CODE_DIRS = ['.', 'lib', 'linkedin', 'naukri', 'indeed', 'hirist', 'glassdoor'];
function codeTime() {
  let t = 0;
  for (const d of CODE_DIRS) {
    try { for (const f of fs.readdirSync(path.join(__dirname, d))) if (f.endsWith('.js')) t = Math.max(t, fs.statSync(path.join(__dirname, d, f)).mtimeMs); } catch { /* folder missing */ }
  }
  return t;
}
const STARTED_WITH = codeTime();
let codeCheck = { at: 0, stale: false };
function serverInfo() {
  if (Date.now() - codeCheck.at > 10000) codeCheck = { at: Date.now(), stale: codeTime() > STARTED_WITH + 1000 };
  return { stale: codeCheck.stale, sites: SITES };
}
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

// The raw bytes of an upload (the resume), at most max bytes.
const readBytes = (req, max) => new Promise((resolve, reject) => {
  const parts = []; let size = 0;
  req.on('data', (c) => { size += c.length; if (size <= max) parts.push(c); }); // past the limit the rest is read and dropped, so the answer still arrives
  req.on('end', () => (size > max ? reject(Object.assign(new Error('The file is larger than 5 MB.'), { status: 413 })) : resolve(Buffer.concat(parts))));
  req.on('error', reject);
});
const jsonOnly = (req) => { if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('JSON only'), { status: 415 }); };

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
    return { server: serverInfo(), workers: db.listWorkers(), queue: db.queueStats(), lists, count: jobs.length, applied: jobs.filter((j) => j.applied).length, updated: Math.max(0, ...jobs.map((j) => Date.parse(j.updated_at) || 0)) };
  },
  'GET /api/jobs': () => db.listJobs(),
  // New search: which skills the skill check reads in the search text, and what it keeps. Reads nothing stored.
  'POST /api/match/preview': (b) => {
    const mode = match.MODES.includes(b.mode) ? b.mode : match.settings().mode;
    const m = match.matcher(String(b.keywords || '').slice(0, 200), mode);
    return { skills: m.skills, mode, text: m.describe().replace(/^Skill check: /, ''), readFactor: match.settings().readFactor };
  },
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
    onlyThisComputer(req); // also checked for every request (onlyFromThisPage)
    return { ok: true, ...db.clearAll() };
  },
  'POST /api/clear-workers': () => { db.clearFinishedWorkers(); return { ok: true }; },
  // Glassdoor jobs from another program on this computer (for example a licensed job API); checked in glassdoor-store.js
  'POST /api/glassdoor/jobs': (b, req) => { onlyThisComputer(req); return glassdoorStore.importJobs(b); },
  // The sign-in window for Glassdoor searches (your own browser profile on this computer)
  'GET /api/glassdoor/signin': (b, req) => { profile.onlyHere(req); return glassdoorSignin.status(db.listWorkers()); },
  'POST /api/glassdoor/signin': (b, req) => { onlyThisComputer(req); return glassdoorSignin.open(db.listWorkers()); },
  'POST /api/glassdoor/resume-job-pages': (b, req) => { onlyThisComputer(req); return glassdoorSignin.resumeJobPages(); },
  // Settings: only on this computer through http://localhost
  'GET /api/profile': (b, req) => { profile.onlyHere(req); return profile.getProfile(); },
  // Settings → Tech stack suggestions: the names the skill check knows (lib/tech.js and extraTech in config.js)
  'GET /api/tech-names': (b, req) => { profile.onlyHere(req); return require('./lib/tech').techNames(); },
  'POST /api/profile': (b, req) => { profile.onlyHere(req); jsonOnly(req); return profile.saveProfile(b); },
  'POST /api/resume/delete': (b, req) => { profile.onlyHere(req); jsonOnly(req); return profile.deleteResume(); },
};

// Only this computer, from this page, for every request:
// - the address must be localhost: a website that points its own name at this computer (DNS rebinding) is refused,
//   so it can neither read the jobs nor change them;
// - every change must be sent as JSON, which another website cannot send here without this server's permission.
//   (The resume upload has its own check: a custom header, which other websites cannot send either.)
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function onlyFromThisPage(req, url) {
  if (!LOCAL.test(req.headers.host || '')) throw Object.assign(new Error(`Open the job table at http://localhost:${PORT}.`), { status: 403 });
  if (req.method === 'POST' && url.pathname !== '/api/resume' && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw Object.assign(new Error('JSON only'), { status: 415 });
  }
  if (!['GET', 'POST', 'HEAD'].includes(req.method)) throw Object.assign(new Error('Not allowed'), { status: 405 });
}

const handler = async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    onlyFromThisPage(req, url);
    if (url.pathname === '/api/export.xlsx') {
      const name = (url.searchParams.get('list') || 'jobs').replace(/[^\w.-]+/g, '_');
      return send(res, 200, sheet.toXlsx(exportRows(url.searchParams), url.searchParams.get('list') || 'Jobs'),
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { 'Content-Disposition': `attachment; filename="${name}.xlsx"` });
    }
    if (url.pathname === '/api/export.csv') {
      const name = (url.searchParams.get('list') || 'jobs').replace(/[^\w.-]+/g, '_');
      return send(res, 200, sheet.toCsv(exportRows(url.searchParams)), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${name}.csv"` });
    }
    if (url.pathname === '/api/resume' && req.method === 'GET') {
      profile.onlyHere(req);
      const f = profile.getResumeFile();
      if (!f) return send(res, 404, { error: 'No resume saved yet.' });
      const how = url.searchParams.get('download') === '1' || f.mime !== 'application/pdf' ? 'attachment' : 'inline';
      return send(res, 200, f.data, f.mime, { 'Content-Disposition': `${how}; filename="${f.name.replace(/[^\w.-]+/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`, 'X-Content-Type-Options': 'nosniff' });
    }
    if (url.pathname === '/api/resume' && req.method === 'POST') {
      profile.onlyHere(req);
      // A custom header: other websites cannot send it without this server's permission, so they cannot upload here.
      if (!req.headers['x-file-name']) throw Object.assign(new Error('Missing file name'), { status: 400 });
      let name = ''; try { name = decodeURIComponent(req.headers['x-file-name']); } catch { name = 'resume'; }
      return send(res, 200, profile.saveResume(name, await readBytes(req, profile.MAX_RESUME)));
    }
    if (req.method === 'GET' && url.pathname.startsWith('/open/')) return send(res, 302, '', 'text/plain', { Location: searchAddress(url.pathname.slice(6), url.searchParams.get('q')), 'Referrer-Policy': 'no-referrer' });
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return send(res, 200, await route(req.method === 'POST' ? await readBody(req) : {}, req));
    // static files
    const file = path.join(PUBLIC, url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^(\.\.[/\\])+/, ''));
    if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, 200, fs.readFileSync(file), TYPES[path.extname(file)] || 'application/octet-stream');
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, e.status || 500, { error: e.message, ...(e.fields ? { fields: e.fields } : {}) });
  }
};

// Only this computer can open the page. "localhost" is ::1 or 127.0.0.1, so both are used.
const ipv6 = http.createServer(handler);
const main = () => http.createServer(handler).listen(PORT, '127.0.0.1', () => console.log(`Job table: http://localhost:${PORT}  (database: ${db.DB_FILE})`));
ipv6.once('error', (e) => { if (e.code === 'EADDRINUSE') throw e; main(); }); // a PC without IPv6
ipv6.listen(PORT, '::1', main);
