// Saving Glassdoor jobs in jobs.db. Separate from the scraping, so a licensed job API can feed the same
// records later (see importJobs, used by POST /api/glassdoor/jobs).
//   - same Glassdoor job ID: the row is updated
//   - same title + company + city from another site: that row only gets its blank fields filled and keeps its Source
//   - otherwise a new row
// Applied and Notes are never changed on a row that exists.
const db = require('../lib/db');
const P = require('../lib/parse');

const SOURCE = 'glassdoor';
const NOTE = 'glassdoor.co.in';
const HOSTS = /(^|\.)glassdoor\.(co\.in|com)$/i;
const isBlank = (v) => v == null || (typeof v === 'string' && /^(|—|-|not shown|not stated|not disclosed)$/i.test(v.trim()));
const nowIso = () => new Date().toISOString();
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// ---------- checking a record ----------

const TEXT = { // field: longest length
  title: 300, company: 200, posted: 40, frontend: 300, backend: 300, tools: 300, salary: 120, salaryType: 10, salarySource: 30,
  salaryFlag: 200, location: 300, keySkills: 1000, employmentType: 100, description: 60000,
};
const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

// Returns { record, errors }: record has every field trimmed and typed; errors is a list of messages.
function validate(input, { allowLocal = false } = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const errors = [];
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) {
    const v = src[k] == null ? '' : src[k];
    if (typeof v !== 'string') { errors.push(`${k} must be text.`); continue; }
    out[k] = (k === 'description' ? v.replace(control, '') : v.replace(control, '').replace(/\s+/g, ' ')).trim();
    if (out[k].length > max) errors.push(`${k} is longer than ${max} characters.`);
  }
  const id = String(src.glassdoorJobId ?? '').trim();
  if (!/^\d{1,20}$/.test(id)) errors.push('glassdoorJobId must be the job ID in digits.');
  out.glassdoorJobId = id;
  try {
    const u = new URL(String(src.url || ''));
    const local = allowLocal && /^(127\.0\.0\.1|localhost)$/.test(u.hostname);
    if (!(local || (u.protocol === 'https:' && HOSTS.test(u.hostname))) || u.pathname.startsWith('/partner/') || u.searchParams.get('jl') !== id) throw new Error();
    out.url = u.href;
  } catch { errors.push('url must be a Glassdoor job address ending in ?jl=<the job ID>.'); }
  if (!out.title) errors.push('title is required.');
  out.applyType = String(src.applyType ?? '').toUpperCase();
  if (!['EASY', 'EXTERNAL', ''].includes(out.applyType)) errors.push('applyType must be EASY, EXTERNAL or empty.');
  const num = (k, lo, hi, whole) => {
    const v = src[k];
    if (v == null || v === '') return (out[k] = null);
    const n = Number(v);
    if (typeof v === 'boolean' || !Number.isFinite(n) || n < lo || n > hi || (whole && !Number.isInteger(n))) errors.push(`${k} must be a ${whole ? 'whole ' : ''}number from ${lo} to ${hi}.`);
    out[k] = n;
  };
  num('daysAgo', 0, 3650, true);
  num('minExp', 0, 60);
  num('maxExp', 0, 60);
  num('maxLpa', 0, 10000);
  num('companyRating', 0, 5);
  if (out.minExp != null && out.maxExp != null && out.maxExp < out.minExp) errors.push('maxExp is smaller than minExp.');
  out.workFromHome = String(src.workFromHome ?? '');
  if (!['Yes', ''].includes(out.workFromHome)) errors.push('workFromHome must be "Yes" or empty.');
  out.status = String(src.status || 'active');
  if (!['active', 'list only'].includes(out.status)) errors.push('status must be "active" or "list only".');
  out.scrapedAt = String(src.scrapedAt || nowIso());
  if (!Number.isFinite(Date.parse(out.scrapedAt))) errors.push('scrapedAt must be a date and time (ISO 8601).');
  else out.scrapedAt = new Date(out.scrapedAt).toISOString();
  if (!out.salary) out.salary = 'Not shown';
  return { record: out, errors };
}

// ---------- the table ----------

// Record -> the jobs columns it fills.
function columns(r) {
  return {
    url: r.url, apply_url: r.applyType ? r.url : null, apply_type: r.applyType ? r.applyType.toLowerCase() : null,
    title: r.title, company: r.company, posted: r.posted || null,
    posted_date: r.daysAgo == null ? null : isoDay(Date.parse(r.scrapedAt) - r.daysAgo * 86400000),
    min_exp: r.minExp == null ? '' : String(r.minExp), max_exp: r.maxExp,
    frontend: r.frontend || '—', backend: r.backend || '—', tools: r.tools || '—',
    salary: r.salary, max_lpa: r.maxLpa, salary_type: r.salaryType || null, salary_source: r.salarySource || null, salary_flag: r.salaryFlag || null,
    location: r.location || null, work_from_home: r.workFromHome || null, key_skills: r.keySkills || null,
    employment_type: r.employmentType || null, company_rating: r.companyRating, scraped_at: r.scrapedAt, status: r.status,
    glassdoor_url: r.url, glassdoor_job_id: r.glassdoorJobId, same_key: P.sameJobKey(r),
  };
}

// The cities of a location cell: "Ahmedabad, Gujarat, India" -> ahmedabad; "Pune, Mumbai" -> pune, mumbai.
const CITY_NAMES = { bengaluru: 'bangalore', gurugram: 'gurgaon', bombay: 'mumbai', 'new delhi': 'delhi', calcutta: 'kolkata', madras: 'chennai' };
function cities(location) {
  const s = String(location || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ');
  if (/\bremote\b|work from home/.test(s)) return new Set(['remote']);
  return new Set(s.split(/[;,/|]+/).map((x) => x.trim()).filter(Boolean).map((x) => CITY_NAMES[x] || x));
}
function sameCity(a, b) {
  const x = cities(a); const y = cities(b);
  return x.size > 0 && [...x].some((c) => y.has(c));
}

// Saves one checked record. -> { action: 'inserted' | 'updated' | 'merged' | 'unchanged', key }
// match: the skill check's columns (match_score, matched_skills, missing_skills), when the search made one.
function save(record, { list = null, query = null, raw = null, match = null } = {}) {
  const r = record;
  const key = `${SOURCE}:${r.glassdoorJobId}`;
  const cols = { ...columns(r), ...(match || {}) };
  return db.tx((d) => {
    const mine = d.prepare('SELECT * FROM jobs WHERE glassdoor_job_id = ? OR key = ? ORDER BY glassdoor_job_id IS NULL LIMIT 1').get(r.glassdoorJobId, key);
    const fillBlanks = (row) => {
      const ownApply = !isBlank(row.apply_url); // the row keeps its own apply button
      const set = Object.entries(cols).filter(([c, v]) => !['url', 'same_key', 'status'].includes(c) && !(ownApply && /^apply_/.test(c)) && !isBlank(v) && isBlank(row[c]));
      if (!set.length) return 'unchanged';
      d.prepare(`UPDATE jobs SET ${set.map(([c]) => `${c} = ?`).join(', ')}, updated_at = ? WHERE key = ?`).run(...set.map(([, v]) => v), nowIso(), row.key);
      return 'merged';
    };
    if (mine && mine.source === SOURCE) {
      // A job read in full is not made poorer by a later list-only save.
      if (r.status === 'list only' && mine.status !== 'list only') return { action: fillBlanks(mine) === 'merged' ? 'updated' : 'unchanged', key: mine.key };
      const set = Object.entries(cols);
      d.prepare(`UPDATE jobs SET ${set.map(([c]) => `${c} = ?`).join(', ')}, closed = 0, updated_at = ? WHERE key = ?`).run(...set.map(([, v]) => v), nowIso(), mine.key);
      if (raw) d.prepare('INSERT OR REPLACE INTO job_raw (key, raw, saved_at) VALUES (?,?,?)').run(mine.key, JSON.stringify(raw), nowIso());
      return { action: 'updated', key: mine.key };
    }
    if (mine) return { action: fillBlanks(mine), key: mine.key }; // another site's row already holds this Glassdoor job
    const twin = d.prepare('SELECT * FROM jobs WHERE same_key = ? AND COALESCE(source, \'\') <> ? ORDER BY created_at').all(cols.same_key, SOURCE).find((j) => sameCity(j.location, r.location));
    if (twin) {
      // The row already holds another Glassdoor posting of this job: remember this one, so it is not opened again.
      if (twin.glassdoor_job_id) d.prepare('INSERT OR REPLACE INTO skipped_jobs (key, reason, at) VALUES (?,?,?)').run(key, `same job as ${twin.key}`, nowIso());
      return { action: fillBlanks(twin), key: twin.key };
    }
    const all = { key, ...cols, notes: NOTE, closed: 0, source: SOURCE, query, list: list || query, applied: 0, created_at: nowIso(), updated_at: nowIso() };
    d.prepare(`INSERT INTO jobs (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map(() => '?').join(', ')})`).run(...Object.values(all));
    if (raw) d.prepare('INSERT OR REPLACE INTO job_raw (key, raw, saved_at) VALUES (?,?,?)').run(key, JSON.stringify(raw), nowIso());
    return { action: 'inserted', key };
  });
}

// A job counts as saved once its page was read (a row that holds only the search card is tried again),
// or when it is in another site's row. Jobs left out for not matching the keywords are not opened again.
function isKnown(id) {
  const row = db.open().prepare('SELECT source, status FROM jobs WHERE glassdoor_job_id = ?').get(String(id));
  if (row && (row.source !== SOURCE || row.status !== 'list only')) return true;
  // Only "same job as …" skips last. Older versions also skipped jobs here that did not match laravel|php,
  // for every later search; those are read again now (the skill check remembers its own, per search).
  return !!db.open().prepare("SELECT 1 FROM skipped_jobs WHERE key = ? AND COALESCE(reason, '') NOT LIKE 'does not match%'").get(`${SOURCE}:${id}`);
}
function skip(id, reason) {
  db.tx((d) => d.prepare('INSERT OR REPLACE INTO skipped_jobs (key, reason, at) VALUES (?,?,?)').run(`${SOURCE}:${id}`, reason, nowIso()));
}

// For POST /api/glassdoor/jobs: { jobs: [record, ...], list?, query? }. All are checked first; nothing is
// saved when one is wrong.
function importJobs(body) {
  const fail = (message, fields) => Object.assign(new Error(message), { status: 400, fields });
  const b = body && typeof body === 'object' ? body : {};
  if (!Array.isArray(b.jobs) || !b.jobs.length) throw fail('Send { "jobs": [ ... ] } with at least one job.');
  if (b.jobs.length > 500) throw fail('At most 500 jobs per request.');
  const text = (v, name) => { const s = String(v ?? '').replace(control, '').trim(); if (s.length > 200) throw fail(`${name} is longer than 200 characters.`); return s || null; };
  const list = text(b.list, 'list'); const query = text(b.query, 'query');
  const checked = b.jobs.map((j) => validate(j));
  const fields = Object.fromEntries(checked.map((c, i) => [i, c.errors]).filter(([, e]) => e.length));
  if (Object.keys(fields).length) throw fail(`${Object.keys(fields).length} of ${b.jobs.length} jobs are not valid; nothing was saved.`, fields);
  const ids = checked.map((c) => c.record.glassdoorJobId);
  if (new Set(ids).size !== ids.length) throw fail('The same glassdoorJobId is in the list twice.');
  const counts = { inserted: 0, updated: 0, merged: 0, unchanged: 0 };
  for (const c of checked) counts[save(c.record, { list, query }).action]++;
  return { ok: true, ...counts };
}

// ---------- pauses after a refusal ----------
// jobPages: Glassdoor refused a job page; searches then save only the search page for a while.
// site: it refused robots.txt or the search page; Glassdoor searches do not start for a while.
const PAUSE_KEYS = { jobPages: `${SOURCE}:job-pages`, site: `${SOURCE}:site` };
function pause(kind, ms, reason) {
  const now = Date.now();
  db.tx((d) => d.prepare('INSERT OR REPLACE INTO site_pauses (key, until, reason, at) VALUES (?,?,?,?)').run(PAUSE_KEYS[kind], now + ms, reason, now));
  return { until: now + ms, reason, at: now };
}
function paused(kind) {
  const p = db.open().prepare('SELECT until, reason, at FROM site_pauses WHERE key = ?').get(PAUSE_KEYS[kind]);
  return p && p.until > Date.now() ? p : null;
}
function resume(kind) { db.tx((d) => d.prepare('DELETE FROM site_pauses WHERE key = ?').run(PAUSE_KEYS[kind])); }

module.exports = { SOURCE, validate, save, isKnown, skip, importJobs, sameCity, isBlank, pause, paused, resume };
