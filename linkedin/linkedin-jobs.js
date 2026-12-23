#!/usr/bin/env node
/*
 * Collects LinkedIn job links for a search string, reads each job's details
 * (experience, tech, salary, location, posted date) and saves them:
 *   - links in a text file, as before
 *   - full details in jobs.db, shown on the web page (npm run web) and exported as a Batch-6 sheet
 *
 *   npm install puppeteer
 *   node linkedin/linkedin-jobs.js "vue.js jobs posted in last week in india"
 *   node linkedin/linkedin-jobs.js "vue.js jobs posted in last week in india" --list batch6-1
 *
 * Run it in several terminals at once (same folder): all links go into one file and one database.
 *
 * Options
 *   --max 50      stop after this many matching jobs (good for a first try)
 *   --match most  which jobs to keep: most | any | all | off (see lib/match.js)
 *   --out x.txt   output file (default: linkedin-links.txt in the main folder)
 *   --list name   name of the list these jobs belong to in the sheet (default: the search text)
 *   --headless    run without a visible window (automatic on a Linux server without a screen)
 *   --no-sandbox  only if Chrome cannot start on a server because of its sandbox
 *
 * All terminals share one waiting time between LinkedIn pages (delayMs in config.js), so more
 * terminals do not read LinkedIn faster.
 *
 * Never signs in to LinkedIn: it reads only the public job pages.
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const db = require('../lib/db');
const { waitTurn, slowDown } = require('../lib/pace');
const { closeBrowser } = require('../lib/close-browser');
const { delayMs } = require('../config').linkedin;
const { readJobPage } = require('../lib/extractors');
const { toRow } = require('../lib/rows');
const M = require('../lib/match');

const WORKER = `search-${process.pid}`; // this terminal's name on the web page
const progress = (fields) => { try { db.heartbeat(WORKER, { kind: 'linkedin search', ...fields }); } catch (e) { /* progress is only for display */ } };

const BASE = process.env.LINKEDIN_BASE || 'https://www.linkedin.com';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (min, max) => sleep(min + Math.random() * (max - min));

// A cloud server usually has no screen, so Chrome can only run without a window there.
const NO_SCREEN = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

// ---------- input ----------

function parseArgs(argv) {
  const opts = { query: '', headless: NO_SCREEN, noSandbox: false, max: Infinity, out: path.join(__dirname, '..', 'linkedin-links.txt'), list: '', match: M.settings().mode };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--headless') opts.headless = true;
    else if (a === '--no-sandbox') opts.noSandbox = true;
    else if (a === '--max') {
      opts.max = Number(argv[++i]);
      if (!(opts.max > 0)) throw new Error('--max needs a number, for example --max 50');
    } else if (a === '--out') {
      opts.out = argv[++i];
      if (!opts.out) throw new Error('--out needs a file name');
    } else if (a === '--list') {
      opts.list = argv[++i];
      if (!opts.list) throw new Error('--list needs a name, for example --list batch6-1');
    } else if (a === '--match') opts.match = M.checkMode(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else words.push(a);
  }
  opts.query = words.join(' ').trim();
  return opts;
}

// How recent: "last 24 hours", "past 3 days", "last 24 hrs", "posted within 24h", "posted 3 days", "… 24 hours" at the end,
// "today" (1 day), "yesterday" (2 days), "this week", "this month". A bare number counts only after posted/in/within or
// at the end, so "6 months internship" stays a keyword. -> { seconds, rest } (rest: the text without these words)
function readTime(s) {
  const U = '(hours?|hrs?|h|days?|weeks?|wks?|months?)';
  const PRE = '\\s(?:posted\\s+)?(?:(?:in|within|from|during)\\s+)?(?:the\\s+)?';
  const unit = (u) => ({ h: 3600, d: 86400, w: 7 * 86400, m: 30 * 86400 })[u.toLowerCase()[0]];
  const WORDS = { today: 1, yesterday: 2, 'this week': 7, 'this month': 30 };
  const tries = [
    [new RegExp(PRE + '(?:last|past)\\s+(?:(\\d+)\\s*)?' + U + '(?=\\s)', 'i'), (m) => Number(m[1] || 1) * unit(m[2])],
    [new RegExp('\\s(?:posted\\s+(?:(?:in|within|from|during)\\s+)?|(?:in|within|from|during)\\s+)(?:the\\s+)?(\\d+)\\s*' + U + '(?=\\s)', 'i'), (m) => Number(m[1]) * unit(m[2])],
    [new RegExp('\\s(\\d+)\\s*' + U + '\\s*$', 'i'), (m) => Number(m[1]) * unit(m[2])],
    [/\s(?:posted\s+)?(today|yesterday|this\s+week|this\s+month)(?=\s)/i, (m) => WORDS[m[1].toLowerCase().replace(/\s+/, ' ')] * 86400],
  ];
  for (const [re, secs] of tries) {
    const m = s.match(re);
    if (m && secs(m) > 0) return { seconds: secs(m), rest: s.replace(re, ' ') };
  }
  return { seconds: null, rest: s };
}

// "vue.js jobs posted in last week in india" -> { keywords, location, seconds }
// public/js/query.js readQuery() reads the same way (test/query.js checks it).
function parseQuery(text) {
  const time = readTime(` ${text} `);
  const seconds = time.seconds;
  let s = time.rest;

  let location = '';
  const loc = s.match(/^(.*)\sin\s+(.+?)\s*$/i); // the last " in ..." is the place
  if (loc) {
    s = loc[1];
    location = loc[2];
  }
  const keywords = s.replace(/\b(jobs?|posted)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return { keywords, location, seconds };
}

function searchUrl({ keywords, location, seconds }) {
  const u = new URL('/jobs/search', BASE);
  u.searchParams.set('keywords', keywords);
  if (location) u.searchParams.set('location', location);
  if (seconds) u.searchParams.set('f_TPR', `r${seconds}`);
  return u.href;
}

// ---------- page helpers ----------

class Blocked extends Error {}

const SITE = 'linkedin.com';

// Opens a page when it is this terminal's turn. Stops the run at once, with no retry, when LinkedIn
// refuses (401, 403), says "too many requests" (429, 999) or asks for a sign-in or a security check.
// Other terminals searching LinkedIn then wait 15 minutes too. Saved jobs are kept.
const REFUSED = [401, 403, 429, 999];
async function open(page, url) {
  await waitTurn(SITE, delayMs);
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const status = res ? res.status() : 0;
  if (/\/(authwall|checkpoint|uas\/login|login)/.test(new URL(page.url()).pathname)) {
    slowDown(SITE, 15 * 60000);
    throw new Blocked('LinkedIn is asking for a sign-in or security check.');
  }
  if (REFUSED.includes(status)) {
    slowDown(SITE, 15 * 60000);
    throw new Blocked(`LinkedIn refused the page (HTTP ${status}). Try again in 15 minutes or later.`);
  }
  return status;
}

const readCards = (page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll('.jobs-search__results-list [data-entity-urn*="jobPosting"]')];
    const end = document.querySelector('.see-more-jobs__viewed-all');
    return {
      total: cards.length,
      ids: [...new Set(cards.map((c) => c.dataset.entityUrn.split(':').pop()))],
      ended: !!end && !end.classList.contains('hidden'),
    };
  });

// Scrolls and presses "See more jobs" until no more jobs arrive.
async function collectJobIds(page, url, max) {
  await open(page, url);
  await page.waitForSelector('.jobs-search__results-list li', { timeout: 30000 }).catch(() => {});

  let state = await readCards(page);
  let quietRounds = 0;
  let best = state.ids.length;

  while (best < max && !state.ended && quietRounds < 12 && state.total > 0) {
    await waitTurn(SITE, [2000, 4000]);
    // New jobs only load when the page really moves, so go up a bit, then to the bottom.
    await page.evaluate(() => window.scrollBy(0, -1200));
    await sleep(400);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await pause(1200, 2200);
    await page.evaluate(() => {
      const b = document.querySelector('.infinite-scroller__show-more-button');
      if (b && b.offsetParent !== null) b.click();
    });
    await pause(800, 1500);

    state = await readCards(page);
    if (state.ids.length > best) {
      best = state.ids.length;
      quietRounds = 0;
    } else quietRounds++;
    process.stdout.write(`\r  ${best} jobs loaded `);
  }
  console.log(state.ended ? '- reached the end.' : best >= max ? '- reached --max.' : '- no more jobs loading.');
  return state.ids.slice(0, max);
}

// Opens the job page once (signed out) and reads both the apply type
// (easy | external | unknown) and the job details for the sheet.
async function readApplyTypeAndDetails(page, id) {
  const status = await open(page, `${BASE}/jobs/view/${id}`);
  if (status >= 400) return { type: 'unknown', row: null };
  await page.waitForSelector('.top-card-layout__title, h1', { timeout: 10000 }).catch(() => {});
  const type = await page.evaluate(() => {
    const has = (name) => !!document.querySelector(`[data-tracking-control-name*="${name}"]`);
    if (has('apply-link-offsite')) return 'external';
    if (has('apply-link-onsite')) return 'easy';
    return 'unknown';
  });
  let row = null;
  let text = ''; // skills and description, for the skill check
  try {
    const raw = await page.evaluate(readJobPage);
    text = [raw.skills, raw.description].filter(Boolean).join('\n');
    row = toRow(jobUrl(id), raw);
  } catch (e) {
    console.log(`  job ${id}: could not read details (${e.message})`);
  }
  return { type, row, text };
}

// Saves the details to jobs.db (shared by all terminals and shown on the web page).
function saveDetails(opts, id, row, type, link, details) {
  if (!row) return;
  try {
    db.saveJob(row, { key: `linkedin:${id}`, source: 'linkedin', query: opts.query, list: opts.list || opts.query, applyType: type, applyUrl: link, addDetails: details });
  } catch (e) {
    console.log(`  job ${id}: could not save details (${e.message})`);
  }
}

// ---------- sharing between terminals ----------

function holderIsAlive(file) {
  const pid = Number(fs.readFileSync(file, 'utf8'));
  if (!pid) return Date.now() - fs.statSync(file).mtimeMs < 10000; // just being created
  try {
    process.kill(pid, 0); // only asks whether that process still exists
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// Runs fn while no other terminal holds the same lock file.
async function withLock(file, fn) {
  for (let failures = 0; ; ) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      break;
    } catch (e) {
      if (e.code !== 'EEXIST' && ++failures > 50) throw e; // Windows can be briefly busy
    }
    try {
      if (!holderIsAlive(file)) {
        fs.unlinkSync(file); // left behind by a terminal that was closed
        continue;
      }
    } catch {
      /* the lock was released meanwhile: try again */
    }
    await sleep(50 + Math.random() * 150);
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(file, { force: true, maxRetries: 5 });
  }
}

// ---------- output ----------

const jobUrl = (id) => `${BASE}/jobs/view/${id}/`;
const dataFile = (out) => out.replace(/\.txt$/i, '') + '.json';
const isDone = (j) => !!j && (j.type === 'easy' || !!j.link);

// Keeps the links of a text file made by the first version of this script.
function importOldText(out) {
  const store = {};
  if (!fs.existsSync(out)) return store;
  let type;
  for (const line of fs.readFileSync(out, 'utf8').split(/\r?\n/)) {
    if (line.startsWith('# ')) type = /^# EASY/.test(line) ? 'easy' : /^# APPLY/.test(line) ? 'external' : undefined;
    else if (/^https?:/.test(line)) {
      const m = line.startsWith(`${BASE}/jobs/view/`) && line.match(/\/jobs\/view\/(\d+)/);
      if (m) store[m[1]] = { id: m[1], type };
      else store[line] = { id: null, type: 'external', link: line };
    }
  }
  return store;
}

function readStore(out) {
  const file = dataFile(out);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : importOldText(out);
}

function toText(store) {
  const jobs = Object.values(store);
  const view = (j) => jobUrl(j.id);
  const groups = [
    ['EASY APPLY (LinkedIn job links)', jobs.filter((j) => j.type === 'easy').map(view)],
    ['APPLY ON COMPANY SITE (external links)', jobs.filter((j) => j.link).map((j) => j.link)],
    [
      'APPLY ON COMPANY SITE (external link not available, LinkedIn job links)',
      jobs.filter((j) => j.type === 'external' && !j.link).map(view),
    ],
    ['NOT CHECKED OR NO APPLY BUTTON (LinkedIn job links)', jobs.filter((j) => !j.type || j.type === 'unknown').map(view)],
  ];
  return groups
    .map(([title, links]) => [title, [...new Set(links)]])
    .filter(([, links]) => links.length)
    .map(([title, links]) => `# ${title}: ${links.length}\n${links.join('\n')}\n`)
    .join('\n');
}

function replaceFile(file, text) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

// Adds jobs to the shared files without losing what other terminals saved.
// Returns everything saved so far.
function save(out, jobs) {
  return withLock(`${out}.lock`, () => {
    const store = readStore(out);
    for (const j of jobs) {
      const old = store[j.id] || {};
      const type = j.type && j.type !== 'unknown' ? j.type : old.type || j.type;
      store[j.id] = { id: j.id, type, link: j.link || old.link };
    }
    replaceFile(dataFile(out), JSON.stringify(store));
    try {
      fs.writeFileSync(out, toText(store));
    } catch (e) {
      console.log(`  could not update ${out} (${e.code}), will try again at the next save`);
    }
    return store;
  });
}

// ---------- main ----------

const launch = (opts) =>
  puppeteer.launch({
    headless: opts.headless,
    defaultViewport: { width: 1280, height: 900 },
    args: opts.noSandbox ? ['--no-sandbox'] : [],
  });

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.query) {
    console.log('Usage: node linkedin/linkedin-jobs.js "vue.js jobs posted in last week in india" [--max 50] [--out links.txt] [--list batch6-1]');
    process.exit(1);
  }
  const q = parseQuery(opts.query);
  console.log(require('../lib/speed').describe('linkedin'));
  console.log(`Keywords: ${q.keywords || '(any)'} | Location: ${q.location || '(any)'} | Posted: ${q.seconds ? `last ${q.seconds / 3600} hours` : 'any time'}`);
  const m = M.matcher(q.keywords, opts.match);
  console.log(m.describe());

  const browser = await launch(opts);
  let found = 0;
  let kept = 0; // new matching jobs saved
  let leftOut = 0; // read, but named too few of the skills
  const summary = () => [`${kept} jobs saved`, leftOut && `${leftOut} left out by the skill check`].filter(Boolean).join(', ');
  try {
    const page = await browser.newPage();
    console.log('Loading the job list...');
    progress({ query: opts.query, status: 'running', message: 'loading the job list', done: 0, total: 0, current: null });
    const all = await collectJobIds(page, searchUrl(q), M.readCap(opts.max, m));
    if (!all.length) return console.log('No jobs found for this search.');
    // Left out by the skill check in an earlier run of this search: not opened again.
    const ids = all.filter((id) => !(m.active && !db.hasJob(`linkedin:${id}`) && db.wasUnmatched(`linkedin:${id}`, m.rule)));
    if (ids.length < all.length) console.log(`  ${all.length - ids.length} left out by the skill check before; not opened again`);
    found = ids.length;
    let store = await save(opts.out, []); // the links file gets each job once it is read and kept

    for (const [i, id] of ids.entries()) {
      if (kept >= opts.max) { console.log(`Found ${kept} matching jobs (--max ${opts.max}); the rest are left for the next run.`); break; }
      progress({ status: 'running', message: 'reading job details', done: i, total: ids.length, current: jobUrl(id) });
      const known = store[id];
      const hasDetails = db.hasJob(`linkedin:${id}`);
      if (isDone(known) && hasDetails) {
        console.log(`[${i + 1}/${ids.length}] already saved ${known.link || jobUrl(id)}`);
        continue;
      }
      const job = { id, type: known && known.type, link: known && known.link };
      if (job.type !== 'external' || !hasDetails) {
        let row = null;
        let text = '';
        try {
          const read = await readApplyTypeAndDetails(page, id);
          job.type = read.type !== 'unknown' ? read.type : job.type || 'unknown';
          row = read.row;
          text = read.text;
        } catch (e) {
          if (e instanceof Blocked || e.stopped) throw e;
          job.type = job.type || 'unknown';
          console.log(`  job ${id}: ${e.message}`);
        }
        const r = row ? m.check(row.title, text) : { keep: true, score: null }; // unread jobs are kept, as before
        if (!r.keep) {
          leftOut++;
          db.markUnmatched(`linkedin:${id}`, m.rule, row.title, m.why(r));
          console.log(`[${i + 1}/${ids.length}] left out, ${m.why(r)}: ${row.title} – ${row.company}`);
          continue;
        }
        if (row) kept++;
        saveDetails(opts, id, row, job.type, job.link, m.columns(r)); // details first, then the text file
        store = await save(opts.out, [job]); // saved after every job
        if (row) console.log(`  ${row.title} – ${row.company} | ${row.posted} | exp ${row.minExp} | ${row.location}`);
      }
      console.log(`[${i + 1}/${ids.length}] ${job.type} ${jobUrl(id)}`);
    }
    progress({ status: 'finished', message: `done: ${summary()}`, done: found, total: found, current: null });
  } catch (e) {
    if (e.stopped) {
      progress({ status: 'stopped', message: `stopped from the web page. ${summary()}.`, current: null });
      return console.log(`\n${e.message} Saved jobs are kept.`);
    }
    progress({ status: e instanceof Blocked ? 'blocked' : 'error', message: e.message });
    if (!(e instanceof Blocked)) throw e;
    console.log(`\nStopped: ${e.message} Run the same command later to continue.`);
    process.exitCode = 2;
  } finally {
    if (found) console.log(`Finished with this search (${summary()}). Links are in ${path.resolve(opts.out)}; details are in ${db.DB_FILE} (see them with: npm run web)`);
    await closeBrowser(browser);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { parseQuery, searchUrl };
