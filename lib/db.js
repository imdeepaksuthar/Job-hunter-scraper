// One SQLite file shared by every terminal (search scripts, workers and the web server).
// SQLite handles several processes writing at once; WAL mode + busy_timeout make them wait their turn.
process.removeAllListeners('warning'); // hide Node's "SQLite is experimental" notice
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const P = require('./parse');

const DB_FILE = process.env.JOBS_DB || path.join(__dirname, '..', 'jobs.db');
// linkedin-jobs.js keeps every link it found in these files (its default --out), next to the database.
const LINK_FILES = ['linkedin-links.txt', 'linkedin-links.json'].map((f) => path.join(path.dirname(DB_FILE), f));
// Extra columns filled by the Naukri, Indeed, Hirist and Glassdoor searches; empty where a site does not have them.
const EXTRA = {
  status: 'TEXT', naukri_url: 'TEXT', external_apply_url: 'TEXT', naukri_job_id: 'TEXT', max_exp: 'INTEGER', openings: 'INTEGER', applicants: 'TEXT',
  key_skills: 'TEXT', role: 'TEXT', role_category: 'TEXT', department: 'TEXT', industry: 'TEXT', employment_type: 'TEXT', education: 'TEXT',
  external_title: 'TEXT', external_location: 'TEXT', external_experience: 'TEXT', external_salary: 'TEXT', external_status: 'TEXT', scraped_at: 'TEXT',
  indeed_url: 'TEXT', indeed_job_key: 'TEXT', job_type: 'TEXT', salary_type: 'TEXT', salary_source: 'TEXT', salary_flag: 'TEXT', company_rating: 'REAL', sponsored: 'TEXT',
  hirist_url: 'TEXT', hirist_job_id: 'TEXT', recruiter_actions: 'INTEGER', work_from_home: 'TEXT', crawled: 'TEXT',
  glassdoor_url: 'TEXT', glassdoor_job_id: 'TEXT',
  match_score: 'INTEGER', matched_skills: 'TEXT', missing_skills: 'TEXT',
};
// Set by glassdoor-store.js only, also on another site's row of the same job: other saves keep them.
const KEEP_ON_SAVE = ['glassdoor_url', 'glassdoor_job_id'];
// Set only when a search checked the job's skills: a save without a skill check keeps them.
KEEP_ON_SAVE.push('match_score', 'matched_skills', 'missing_skills');
let db;

function open() {
  if (db) return db;
  db = new DatabaseSync(DB_FILE);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 15000;
    CREATE TABLE IF NOT EXISTS jobs (
      key TEXT PRIMARY KEY, url TEXT, apply_url TEXT, apply_type TEXT,
      title TEXT, company TEXT, posted TEXT, posted_date TEXT,
      min_exp TEXT, frontend TEXT, backend TEXT, tools TEXT,
      salary TEXT, location TEXT, max_lpa REAL, notes TEXT,
      closed INTEGER DEFAULT 0, source TEXT, query TEXT, list TEXT,
      same_key TEXT, applied INTEGER DEFAULT 0, applied_at TEXT,
      created_at TEXT, updated_at TEXT
    );
    CREATE INDEX IF NOT EXISTS jobs_same ON jobs(same_key);
    CREATE TABLE IF NOT EXISTS queue (
      key TEXT PRIMARY KEY, url TEXT, host TEXT, list TEXT,
      status TEXT DEFAULT 'queued', worker TEXT, claimed_at INTEGER,
      attempts INTEGER DEFAULT 0, error TEXT, added_at TEXT
    );
    CREATE TABLE IF NOT EXISTS hosts (host TEXT PRIMARY KEY, next_at INTEGER);
    CREATE TABLE IF NOT EXISTS workers (
      name TEXT PRIMARY KEY, pid INTEGER, kind TEXT, query TEXT, status TEXT,
      done INTEGER, total INTEGER, current TEXT, message TEXT,
      started_at TEXT, updated_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS stops (pid INTEGER PRIMARY KEY, at INTEGER);
    CREATE TABLE IF NOT EXISTS job_raw (key TEXT PRIMARY KEY, raw TEXT, saved_at TEXT);
    CREATE TABLE IF NOT EXISTS skipped_jobs (key TEXT PRIMARY KEY, reason TEXT, at TEXT);
    CREATE TABLE IF NOT EXISTS site_pauses (key TEXT PRIMARY KEY, until INTEGER, reason TEXT, at INTEGER);
    CREATE TABLE IF NOT EXISTS unmatched_jobs (key TEXT, rule TEXT, title TEXT, reason TEXT, at TEXT, PRIMARY KEY (key, rule));
  `);
  addMissingColumns(db);
  // One row per Glassdoor job: the (source, external id) key of the Glassdoor search.
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS jobs_glassdoor_job_id ON jobs(glassdoor_job_id) WHERE glassdoor_job_id IS NOT NULL');
  return db;
}

// A jobs.db made by an earlier version gets the new columns; its rows stay as they are.
function addMissingColumns(d) {
  const missing = () => { const have = new Set(d.prepare('PRAGMA table_info(jobs)').all().map((c) => c.name)); return Object.keys(EXTRA).filter((c) => !have.has(c)); };
  if (!missing().length) return;
  d.exec('BEGIN IMMEDIATE'); // several terminals may start at the same time
  try { missing().forEach((c) => d.exec(`ALTER TABLE jobs ADD COLUMN ${c} ${EXTRA[c]}`)); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; }
}

// Runs fn inside one write transaction (the other terminals wait for it).
function tx(fn) {
  const d = open();
  for (let i = 0; ; i++) {
    try { d.exec('BEGIN IMMEDIATE'); break; } catch (e) { if (i > 40 || !/busy|locked/i.test(e.message)) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250); }
  }
  try { const r = fn(d); d.exec('COMMIT'); return r; } catch (e) { d.exec('ROLLBACK'); throw e; }
}

const nowIso = () => new Date().toISOString();
const isoDay = (d) => d.toISOString().slice(0, 10);

// row = output of rows.toRow(): { url, title, company, posted, daysAgo, ... }
// extra.details = values for the EXTRA columns; extra.raw = the site's own data, kept for checking
function saveJob(row, extra = {}) {
  const key = extra.key || P.jobKey(row.url);
  const postedDate = row.daysAgo == null ? null : isoDay(new Date(Date.now() - row.daysAgo * 86400000));
  return tx((d) => {
    const extraCols = Object.keys(EXTRA);
    const old = d.prepare('SELECT * FROM jobs WHERE key = ?').get(key) || {};
    if (extra.addDetails) extra = { ...extra, details: { ...old, ...extra.addDetails } }; // only these columns change
    d.prepare(`INSERT OR REPLACE INTO jobs
      (key, url, apply_url, apply_type, title, company, posted, posted_date, min_exp, frontend, backend, tools,
       salary, location, max_lpa, notes, closed, source, query, list, same_key, applied, applied_at, created_at, updated_at, ${extraCols.join(', ')})
      VALUES (${Array(25 + extraCols.length).fill('?').join(',')})`).run(
      key, row.url, extra.applyUrl || old.apply_url || null, extra.applyType || old.apply_type || null,
      row.title, row.company, row.posted, postedDate, String(row.minExp ?? ''), row.frontend, row.backend, row.tools,
      row.salary, row.location, row.maxLpa ?? null, row.notes, row.closed ? 1 : 0, extra.source || null, extra.query || null,
      old.list || extra.list || null, P.sameJobKey(row), old.applied || 0, old.applied_at || null, old.created_at || nowIso(), nowIso(),
      ...extraCols.map((c) => (KEEP_ON_SAVE.includes(c) && !(extra.details && extra.details[c] != null) ? old : extra.details || old)[c] ?? null),
    );
    if (extra.raw) d.prepare('INSERT OR REPLACE INTO job_raw (key, raw, saved_at) VALUES (?,?,?)').run(key, JSON.stringify(extra.raw), nowIso());
    return key;
  });
}

const hasJob = (key) => !!open().prepare('SELECT 1 FROM jobs WHERE key = ?').get(key);
// Jobs that could not be opened last time, or were only seen in the results list, are worth another try.
const hasReadableJob = (key) => !!open().prepare("SELECT 1 FROM jobs WHERE key = ? AND COALESCE(status, '') NOT IN ('unavailable', 'list only')").get(key);
function setApplyLink(key, applyUrl, applyType) {
  tx((d) => d.prepare('UPDATE jobs SET apply_url = COALESCE(?, apply_url), apply_type = COALESCE(?, apply_type), updated_at = ? WHERE key = ?').run(applyUrl || null, applyType || null, nowIso(), key));
}
function setApplied(key, applied) {
  tx((d) => d.prepare('UPDATE jobs SET applied = ?, applied_at = ? WHERE key = ?').run(applied ? 1 : 0, applied ? nowIso() : null, key));
}
function deleteJobs(keys) { tx((d) => ['jobs', 'job_raw'].forEach((t) => { const s = d.prepare(`DELETE FROM ${t} WHERE key = ?`); keys.forEach((k) => s.run(k)); })); }

// Days ago is worked out from the stored posted date, so it stays right on later days.
function listJobs() {
  const today = Date.parse(isoDay(new Date()));
  return open().prepare('SELECT * FROM jobs').all().map((j) => ({
    ...j,
    days_ago: j.posted_date ? Math.round((today - Date.parse(j.posted_date)) / 86400000) : null,
    closed: !!j.closed, applied: !!j.applied,
  }));
}

// ----- queue for worker.js -----
function addLinks(urls, list) {
  const added = [], skipped = [];
  tx((d) => {
    const inQ = d.prepare('SELECT 1 FROM queue WHERE key = ?');
    const ins = d.prepare("INSERT INTO queue (key, url, host, list, status, added_at) VALUES (?,?,?,?, 'queued', ?)");
    const seen = new Set();
    for (const raw of urls) {
      const url = String(raw).trim();
      if (!/^https?:\/\//i.test(url)) continue;
      const key = P.jobKey(url);
      if (seen.has(key)) { skipped.push({ url, why: 'repeated in this list' }); continue; }
      seen.add(key);
      if (hasJob(key)) { skipped.push({ url, why: 'already in the table' }); continue; }
      if (inQ.get(key)) { skipped.push({ url, why: 'already waiting in the queue' }); continue; }
      let host = ''; try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
      ins.run(key, url, host, list || null, nowIso());
      added.push(url);
    }
  });
  return { added, skipped };
}

// Gives the next link to a worker. Two workers never get the same link,
// and a site is not visited again until its wait time has passed (across all terminals).
function claimNext(worker, delayFor) {
  return tx((d) => {
    const now = Date.now();
    // links held by a terminal that stopped answering for 10 minutes go back in the queue
    d.prepare("UPDATE queue SET status='queued', worker=NULL WHERE status='claimed' AND claimed_at < ?").run(now - 600000);
    const next = d.prepare(`SELECT q.* FROM queue q LEFT JOIN hosts h ON h.host = q.host
      WHERE q.status = 'queued' AND COALESCE(h.next_at, 0) <= ? ORDER BY q.added_at, q.rowid LIMIT 1`).get(now);
    if (!next) {
      const left = d.prepare("SELECT COUNT(*) n FROM queue WHERE status IN ('queued','claimed')").get().n;
      return left ? { wait: true } : null;
    }
    d.prepare("UPDATE queue SET status='claimed', worker=?, claimed_at=?, attempts=attempts+1 WHERE key=?").run(worker, now, next.key);
    d.prepare('INSERT OR REPLACE INTO hosts (host, next_at) VALUES (?, ?)').run(next.host, now + delayFor(next.host));
    return next;
  });
}
// Asks to visit a site now. Returns 0 when it is this terminal's turn (the next visit, by any
// terminal, is then allowed after delay ms); otherwise the time left to wait.
function takeTurn(host, delay) {
  return tx((d) => {
    const now = Date.now();
    const left = ((d.prepare('SELECT next_at FROM hosts WHERE host = ?').get(host) || {}).next_at || 0) - now;
    if (left > 0) return left;
    d.prepare('INSERT OR REPLACE INTO hosts (host, next_at) VALUES (?, ?)').run(host, now + Math.round(delay));
    return 0;
  });
}
// Nobody visits the site for the next ms.
function holdSite(host, ms) {
  tx((d) => d.prepare('INSERT INTO hosts (host, next_at) VALUES (?, ?) ON CONFLICT(host) DO UPDATE SET next_at = MAX(next_at, excluded.next_at)').run(host, Date.now() + ms));
}
function finishLink(key, error) {
  tx((d) => d.prepare('UPDATE queue SET status=?, error=? WHERE key=?').run(error ? 'failed' : 'done', error || null, key));
}
function queueStats() {
  const rows = open().prepare('SELECT status, COUNT(*) n FROM queue GROUP BY status').all();
  return Object.fromEntries(rows.map((r) => [r.status, r.n]));
}
function retryFailed() { tx((d) => d.prepare("UPDATE queue SET status='queued', worker=NULL WHERE status='failed'").run()); }

// ----- progress of each terminal, for the web page -----
function heartbeat(name, fields) {
  tx((d) => {
    const old = d.prepare('SELECT * FROM workers WHERE name = ?').get(name) || { started_at: nowIso() };
    const w = { ...old, ...fields, name, pid: process.pid, updated_at: Date.now() };
    d.prepare(`INSERT OR REPLACE INTO workers (name, pid, kind, query, status, done, total, current, message, started_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(w.name, w.pid, w.kind || null, w.query || null, w.status || null, w.done ?? 0, w.total ?? 0, w.current || null, w.message || null, w.started_at, w.updated_at);
  });
}
// A search that is only waiting (its turn, or a pause after "too many requests") is not stuck:
// this keeps its card from showing "No update for 2+ min". At most every 20 seconds.
let lastTouch = 0;
function touch() {
  if (Date.now() - lastTouch < 20000) return;
  lastTouch = Date.now();
  try { tx((d) => d.prepare("UPDATE workers SET updated_at = ? WHERE pid = ? AND status IN ('running', 'waiting')").run(Date.now(), process.pid)); } catch { /* only for display */ }
}
// The web page's Stop button. The search notices it before its next page and closes by itself.
function requestStop(name) {
  const w = listWorkers().find((x) => x.name === name && x.alive && /search$/.test(x.kind || '') && !/^(finished|stopped|error|blocked)$/.test(x.status));
  if (w) tx((d) => d.prepare('INSERT OR REPLACE INTO stops (pid, at) VALUES (?, ?)').run(w.pid, Date.now()));
  return !!w;
}
// Windows gives old process numbers out again, so a request from before this process started is not for it.
function stopRequested() {
  const s = open().prepare('SELECT at FROM stops WHERE pid = ?').get(process.pid);
  return !!s && s.at >= Date.now() - process.uptime() * 1000;
}
function listWorkers() {
  const stops = new Map(open().prepare('SELECT pid, at FROM stops').all().map((s) => [s.pid, s.at]));
  return open().prepare('SELECT * FROM workers ORDER BY started_at DESC').all().map((w) => {
    let alive = true;
    try { process.kill(w.pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
    const stale = Date.now() - w.updated_at > 120000;
    return { ...w, alive, stopping: alive && stops.get(w.pid) >= Date.parse(w.started_at), status: !alive && /running|waiting/.test(w.status) ? 'stopped' : stale && w.status === 'running' ? 'no update for 2+ min' : w.status };
  });
}
function clearFinishedWorkers() { tx((d) => d.prepare("DELETE FROM workers WHERE status IN ('finished','stopped','error')").run()); }

// ----- "Clear all records" on the web page -----
// Terminals that would write old records back while they are being cleared.
function busyWorkers() {
  const holdsLink = open().prepare("SELECT 1 FROM queue WHERE status = 'claimed' AND worker = ?");
  return listWorkers().filter((w) => w.alive && /^(running|waiting)/.test(w.status) && (w.kind !== 'detail worker' || holdsLink.get(w.name)));
}
// Deletes all jobs, the queue, the cards of closed terminals and the saved link files.
// The wait times per site are kept, so sites are still not read too fast.
// Jobs left out by the skill check, per rule (mode and skills): the same search does not read them again,
// a search for other skills still does.
const wasUnmatched = (key, rule) => !!open().prepare('SELECT 1 FROM unmatched_jobs WHERE key = ? AND rule = ?').get(key, rule);
function markUnmatched(key, rule, title, reason) {
  tx((d) => d.prepare('INSERT OR REPLACE INTO unmatched_jobs (key, rule, title, reason, at) VALUES (?,?,?,?,?)').run(key, rule, title || '', reason || '', nowIso()));
}

function clearAll() {
  return tx((d) => {
    const busy = busyWorkers();
    if (busy.length) {
      throw Object.assign(new Error(`Stop these searches first, then try again: ${busy.map((w) => w.name).join(', ')}`), { status: 409 });
    }
    const jobs = Number(d.prepare('DELETE FROM jobs').run().changes);
    d.exec('DELETE FROM job_raw');
    d.exec('DELETE FROM skipped_jobs');
    d.exec('DELETE FROM unmatched_jobs');
    const queue = Number(d.prepare('DELETE FROM queue').run().changes);
    const del = d.prepare('DELETE FROM workers WHERE name = ?');
    listWorkers().filter((w) => !w.alive || /^(finished|stopped|error)$/.test(w.status)).forEach((w) => del.run(w.name));
    LINK_FILES.forEach((f) => fs.rmSync(f, { force: true, maxRetries: 5 })); // if this fails, the deletes above are undone
    return { jobs, queue };
  });
}

module.exports = { open, tx, EXTRA, saveJob, hasJob, hasReadableJob, wasUnmatched, markUnmatched, setApplyLink, setApplied, deleteJobs, listJobs, addLinks, claimNext, takeTurn, holdSite, finishLink, queueStats, retryFailed, heartbeat, listWorkers, touch, requestStop, stopRequested, clearFinishedWorkers, clearAll, DB_FILE };
