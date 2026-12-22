// Search speed from Settings: how long each site waits between pages, and how many result pages one run opens.
// config.js holds the defaults, which are also the fastest allowed: Settings can only make a site
// wait longer or open fewer pages, never go faster. Each search reads this once, when it starts.
// (New jobs per run stays with "Max jobs per site" in New search.)
const path = require('path');

const MAX_WAIT = 600; // seconds
// What can be set per site. LinkedIn has no page limit in config.js, only the wait.
// Glassdoor opens one search page; its job-page limit is config.glassdoor.maxJobPages (--max lowers it).
const FIELDS = { linkedin: ['wait'], naukri: ['wait', 'maxPages'], indeed: ['wait', 'maxPages'], hirist: ['wait', 'maxPages'], glassdoor: ['wait'] };
const NAMES = { linkedin: 'LinkedIn', naukri: 'Naukri', indeed: 'Indeed', hirist: 'Hirist', glassdoor: 'Glassdoor' };

let base = null; // config.js as written, before Settings are applied

function snapshot(config) {
  const out = {};
  for (const [site, fields] of Object.entries(FIELDS)) {
    const c = config[site];
    out[site] = { waitMin: c.delayMs[0] / 1000, waitMax: c.delayMs[1] / 1000 };
    if (fields.includes('maxPages')) out[site].maxPages = c.maxPages;
  }
  return out;
}
// The defaults from config.js, in seconds: { naukri: { waitMin, waitMax, maxPages }, ... }
function defaults() {
  if (!base) require('../config'); // loading config.js calls apply(), which takes the snapshot
  return JSON.parse(JSON.stringify(base));
}

// Checks what the Settings page sent. Empty means "use the default". Adds messages to errors under
// "speed-<site>-<field>" and returns only the values that were set, as numbers.
function clean(input, errors, defs = defaults()) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const [site, fields] of Object.entries(FIELDS)) {
    const s = src[site] && typeof src[site] === 'object' ? src[site] : {};
    const d = defs[site]; const keep = {};
    const num = (k) => { const v = s[k]; if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : NaN; };
    const err = (k, m) => { errors[`speed-${site}-${k}`] = `${NAMES[site]}: ${m}`; };
    const wMin = num('waitMin'); const wMax = num('waitMax');
    if (wMin !== null) {
      if (!Number.isInteger(wMin) || wMin < d.waitMin || wMin > MAX_WAIT) err('waitMin', `the shortest wait must be a whole number from ${d.waitMin} to ${MAX_WAIT} seconds.`);
      else keep.waitMin = wMin;
    }
    const low = Math.max(d.waitMax, keep.waitMin ?? d.waitMin);
    if (wMax !== null) {
      if (!Number.isInteger(wMax) || wMax < low || wMax > MAX_WAIT) err('waitMax', `the longest wait must be a whole number from ${low} to ${MAX_WAIT} seconds.`);
      else keep.waitMax = wMax;
    } else if (keep.waitMin !== undefined && keep.waitMin > d.waitMax) {
      err('waitMax', `the longest wait must be at least the shortest (${keep.waitMin} seconds).`);
    }
    if (fields.includes('maxPages')) {
      const v = num('maxPages');
      if (v !== null) {
        if (!Number.isInteger(v) || v < 1 || v > d.maxPages) err('maxPages', `result pages per run must be a whole number from 1 to ${d.maxPages}.`);
        else keep.maxPages = v;
      }
    }
    if (Object.keys(keep).length) out[site] = keep;
  }
  return out;
}

// One site's settings on top of the config.js defaults (d), with the limits checked again,
// in case config.js was changed after they were saved.
function merge(d, saved = {}) {
  const pick = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  const waitMin = Math.min(MAX_WAIT, Math.max(d.waitMin, pick(saved.waitMin, d.waitMin)));
  const waitMax = Math.min(MAX_WAIT, Math.max(d.waitMax, waitMin, pick(saved.waitMax, d.waitMax)));
  const out = { waitMin, waitMax };
  if (d.maxPages !== undefined) out.maxPages = Math.max(1, Math.min(d.maxPages, Math.round(pick(saved.maxPages, d.maxPages))));
  return out;
}

// The Settings saved in jobs.db (read only; anything missing or broken means "use the defaults").
function readSaved() {
  try {
    const { DatabaseSync } = require('node:sqlite');
    const file = process.env.JOBS_DB || path.join(__dirname, '..', 'jobs.db');
    const d = new DatabaseSync(file, { readOnly: true });
    try {
      const r = d.prepare('SELECT data FROM profile WHERE id = 1').get();
      const speed = r ? JSON.parse(r.data).speed : null;
      return speed && typeof speed === 'object' ? speed : {};
    } finally { d.close(); }
  } catch { return {}; }
}

// Called at the end of config.js: puts your Settings into the config every search reads.
function apply(config) {
  if (!base) base = snapshot(config);
  const saved = readSaved();
  for (const site of Object.keys(FIELDS)) {
    const m = merge(base[site], saved[site]);
    config[site].delayMs = [m.waitMin * 1000, m.waitMax * 1000];
    if (m.maxPages !== undefined) config[site].maxPages = m.maxPages;
  }
  return config;
}

// "Naukri speed: waits 10–20 s between pages, at most 10 result pages per run (from Settings)"
function describe(site, config = require('../config')) {
  const c = config[site]; const d = base[site];
  const parts = [`waits ${c.delayMs[0] / 1000}–${c.delayMs[1] / 1000} s between pages`];
  if (d.maxPages !== undefined) parts.push(`at most ${c.maxPages} result page${c.maxPages === 1 ? '' : 's'} per run`);
  const changed = c.delayMs[0] / 1000 !== d.waitMin || c.delayMs[1] / 1000 !== d.waitMax || (d.maxPages !== undefined && c.maxPages !== d.maxPages);
  return `${NAMES[site]} speed: ${parts.join(', ')}${changed ? ' (from Settings)' : ' (defaults)'}`;
}

module.exports = { FIELDS, MAX_WAIT, defaults, clean, merge, apply, describe };
