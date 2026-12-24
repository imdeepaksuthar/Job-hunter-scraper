#!/usr/bin/env node
/*
 * Searches Glassdoor India and saves the jobs to jobs.db, next to the other sites' jobs.
 *
 *   node glassdoor/glassdoor-jobs.js --login                 sign in by hand, once (opens a window)
 *   node glassdoor/glassdoor-jobs.js "laravel jobs in india in last 24 hours" [--max 25] [--load-more 1] [--list name]
 *
 * One browser, one tab, one page at a time, 6-12 s apart (config.js, Settings → Search speed). Jobs already
 * saved are not opened again. A refusal (HTTP 401, 403, 429) or a verification page ends the run at once with
 * exit code 2; the jobs found so far are kept. Never solves or works around a check, never applies.
 * Your sign-in stays in the browser profile folder (config.glassdoor.profileDir); this script never sees it.
 */
const path = require('path');
const db = require('../lib/db');
const { Blocked } = require('../lib/shared');
const G = require('./glassdoor-pages');
const C = require('./glassdoor-clean');
const store = require('./glassdoor-store');
const M = require('../lib/match');

const ROOT = path.join(__dirname, '..');
const NO_SCREEN = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

function parseArgs(argv, config) {
  const opts = { query: '', login: false, headless: NO_SCREEN, noSandbox: false, max: config.maxJobPages, loadMore: config.loadMore, list: '', cardsOnly: false, match: M.settings().mode };
  const words = [];
  const count = (name, v, lo, hi) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} needs a whole number from ${lo} to ${hi}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--login') opts.login = true;
    else if (a === '--headless') opts.headless = true;
    else if (a === '--no-sandbox') opts.noSandbox = true;
    else if (a === '--no-external') { /* Glassdoor jobs never open company pages */ }
    else if (a === '--cards-only') opts.cardsOnly = true; // only the search page, no job pages
    else if (a === '--max') opts.max = Math.min(config.maxJobPages, count('--max', argv[++i], 1, 1000));
    else if (a === '--load-more') opts.loadMore = count('--load-more', argv[++i], 0, 10);
    else if (a === '--match') opts.match = M.checkMode(argv[++i]);
    else if (a === '--list') { opts.list = argv[++i]; if (!opts.list) throw new Error('--list needs a name, for example --list batch7'); }
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else words.push(a);
  }
  opts.query = words.join(' ').trim();
  return opts;
}

// Kept when the search text names a city: Glassdoor is searched for all of India.
const PLACE = { bengaluru: 'bangalore', gurugram: 'gurgaon', bombay: 'mumbai' };
// Glassdoor writes some cities with accents ("Rājkot"); they match the plain spelling.
const placeName = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/bengaluru|gurugram|bombay/g, (m) => PLACE[m]).trim();
function inPlace(location, wanted) {
  const want = placeName(wanted);
  if (!want || want === 'india') return true;
  const have = placeName(location);
  if (/^(remote|work from home|wfh)$/.test(want)) return /remote|work from home/.test(have);
  return have.includes(want);
}

/*
 * The whole run in an open tab: ctx from glassdoor-pages.context(). q from parseQuery().
 * -> exit code: 0 done, 2 refused or verification page, 1 failed
 */
// "Wed, 2:53 pm" (today: "2:53 pm")
function clock(ms) {
  const d = new Date(ms);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString('en-IN', { weekday: 'short' })}, ${time}`;
}

// match: the skill check (lib/match.js). mustMatch (config.js) is used only when the search names no known skill
// (and the skill check is not off): a "react" search must not keep only PHP jobs. Job pages stay capped at --max.
async function runSearch(ctx, q, opts, { progress = () => {}, mustMatch, match = M.matcher('', 'most'), allowLocal = false, pauseMs = { jobPages: 24 * 3600000, site: 3600000 } } = {}) {
  const log = ctx.log;
  const must = mustMatch && !match.active && match.mode !== 'off' ? mustMatch : null;
  const rule = must ? `must:${must}` : match.rule; // a left-out job is remembered for this rule only
  const remember = match.active || must;
  // After a refusal Glassdoor is left alone for a while, instead of being asked again by every run.
  const sitePause = store.paused('site');
  if (sitePause) {
    const message = `Not started. At ${clock(sitePause.at)}: ${sitePause.reason} Glassdoor searches start again after ${clock(sitePause.until)}.`;
    progress({ query: opts.query, status: 'blocked', message, done: 0, total: 0, current: null });
    log(message);
    return 2;
  }
  const jobPause = opts.cardsOnly ? null : store.paused('jobPages');
  const cardsOnly = opts.cardsOnly || !!jobPause;
  let stage = 'site'; // which part a refusal came from
  const list = opts.list || opts.query;
  const saved = { full: 0, listOnly: 0, merged: 0, leftOut: 0 };
  let pending = []; // cards with a matching title whose page is not read yet: saved from the card when the run ends early
  const keep = (r) => (!r.key.startsWith(`${store.SOURCE}:`) ? saved.merged++ : r.record.status === 'list only' ? saved.listOnly++ : saved.full++);
  const saveRecord = (record, raw, check) => {
    const { record: clean, errors } = store.validate(record, { allowLocal });
    if (errors.length) { log(`  not saved, the data is not valid: ${errors.join(' ')}`); return null; }
    const r = store.save(clean, { list, query: opts.query, raw, match: check ? match.columns(check) : null });
    keep({ ...r, record: clean });
    return r;
  };
  const saveCards = () => {
    for (const c of pending) saveRecord(C.toRecord({ card: c.card, url: c.url }), { card: c.card }, match.check(c.card.title));
    pending = [];
  };
  const summary = () => [saved.full && `${saved.full} saved with full details`, saved.listOnly && `${saved.listOnly} saved from the search page only`, saved.merged && `${saved.merged} matched jobs already in the table from other sites`, saved.leftOut && `${saved.leftOut} left out by the skill check`].filter(Boolean).join(', ');

  try {
    progress({ query: opts.query, status: 'running', message: 'reading robots.txt', done: 0, total: 0, current: null });
    ctx.robots = await G.loadRobots(ctx);
    progress({ message: 'loading the job list' });
    const found = await G.collect(ctx, q, opts);
    log(`  ${found.countText || 'No result count shown'}; ${found.cards.length} jobs on the page${found.siteFiltered ? '' : ' (ages checked here)'}`);
    if (!found.cards.length) {
      const message = found.count === 0 ? 'No jobs found for this search.' : 'The search page showed no jobs.';
      progress({ status: 'finished', message });
      log(message);
      return 0;
    }

    const seen = new Set();
    const why = { old: 0, place: 0, partner: 0, known: 0, unmatched: 0 };
    const cards = [];
    for (const card of found.cards) {
      const id = C.cardId(card);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const url = C.jobUrl(card.href, id, ctx.origin);
      if (!url) { why.partner++; continue; }
      if (!C.inWindow(C.parseAge(card.age), q.seconds, { siteFiltered: found.siteFiltered })) { why.old++; continue; }
      if (!inPlace(card.location, q.location)) { why.place++; continue; }
      if (store.isKnown(id)) { why.known++; continue; } // not opened: saved before
      if (remember && db.wasUnmatched(`${store.SOURCE}:${id}`, rule)) { why.unmatched++; continue; } // left out by this check before
      cards.push({ id, url, card, titleMatches: (!must || must.test(card.title)) && match.check(card.title).keep });
    }
    const left = [why.known && `${why.known} already saved`, why.old && `${why.old} older than the search asks`, why.place && `${why.place} in another place`, why.partner && `${why.partner} with a /partner/ link (robots.txt)`, why.unmatched && `${why.unmatched} left out by the skill check before`].filter(Boolean);
    log(`  ${cards.length} new jobs to read${left.length ? `; left out: ${left.join(', ')}` : ''}`);
    if (!cards.length) {
      const message = why.known ? `All ${why.known} jobs found are already in the table.` : 'No new jobs for this search.';
      progress({ status: 'finished', message });
      log(message);
      return 0;
    }

    cards.sort((a, b) => b.titleMatches - a.titleMatches); // the likeliest matches first
    const toRead = cards.slice(0, opts.max);
    pending = cards.filter((c) => c.titleMatches);
    if (cardsOnly) {
      toRead.length = 0;
      log(jobPause ? `  Job pages are paused until ${clock(jobPause.until)}: Glassdoor refused one at ${clock(jobPause.at)}. Saving what the search page shows.` : '  --cards-only: saving what the search page shows.');
    } else if (cards.length > toRead.length) log(`  reading ${toRead.length} job pages now (the limit per run); the rest are saved from the search page and read next time`);
    stage = 'job';
    for (const [i, c] of toRead.entries()) {
      const at = `[${i + 1}/${toRead.length}]`;
      progress({ status: 'running', message: 'reading job details', done: i, total: toRead.length, current: c.url });
      let job;
      try {
        job = await G.readJob(ctx, c.url);
      } catch (e) {
        if (e instanceof Blocked || e.stopped || !ctx.page.browser().connected) throw e;
        if (e instanceof G.RobotsRefused) { log(`${at} ${e.message} Job pages are not opened; the rest are saved from the search page.`); break; }
        log(`${at} could not read ${c.url} (${e.message}); the next run tries it again`);
        continue;
      }
      pending = pending.filter((p) => p.id !== c.id);
      if (job.gone) { log(`${at} no longer on Glassdoor: ${c.url}`); continue; }
      const record = C.toRecord({ card: c.card, job, url: c.url });
      if (must && !C.matches(must, record.title, record.description, record.keySkills)) {
        saved.leftOut++;
        db.markUnmatched(`${store.SOURCE}:${c.id}`, rule, record.title, `does not match ${must}`);
        log(`${at} left out, does not match ${must}: ${record.title} – ${record.company}`);
        continue;
      }
      const check = match.check(record.title, record.keySkills, record.description);
      if (!check.keep) {
        saved.leftOut++;
        db.markUnmatched(`${store.SOURCE}:${c.id}`, match.rule, record.title, match.why(check));
        log(`${at} left out, ${match.why(check)}: ${record.title} – ${record.company}`);
        continue;
      }
      const r = saveRecord(record, { card: c.card, job }, check);
      if (!r) continue;
      log(`  ${record.title} – ${record.company} | ${record.posted || 'age not shown'} | exp ${record.minExp ?? '?'} | ${record.salary} | ${record.location || 'place not shown'}`);
      log(`${at} ${r.key.startsWith(`${store.SOURCE}:`) ? r.action : `matched ${r.key} (another site's row; only its blank fields filled)`} ${c.url}`);
    }
    saveCards();
    const note = jobPause ? ` (job pages paused until ${clock(jobPause.until)} after Glassdoor refused one)` : '';
    progress({ status: 'finished', message: `done: ${summary() || 'nothing new'}${note}`, done: toRead.length, total: toRead.length, current: null });
    return 0;
  } catch (e) {
    try { saveCards(); } catch (err) { log(`Could not save the jobs from the search page: ${err.message}`); }
    const kept = summary() ? ` ${summary()}.` : '';
    if (e.stopped) {
      progress({ status: 'stopped', message: `stopped from the web page.${kept}`, current: null });
      log(`\n${e.message} Saved jobs are kept.`);
      return 0;
    }
    if (e instanceof Blocked) {
      const p = stage === 'job' ? store.pause('jobPages', pauseMs.jobPages, e.message) : store.pause('site', pauseMs.site, e.message);
      const next = stage === 'job'
        ? `Until ${clock(p.until)}, Glassdoor searches read only the search page (it was allowed) and save what it shows.`
        : `Glassdoor searches start again after ${clock(p.until)}.`;
      progress({ status: 'blocked', message: `${e.message}${kept} ${next}`, current: null });
      log(`\nStopped: ${e.message} Saved jobs are kept. ${next}`);
      return 2;
    }
    progress({ status: 'error', message: `${e.message}${kept}`, current: null });
    log(`\nError: ${e.message}`);
    return 1;
  } finally {
    if (summary()) log(`Finished with this search: ${summary()}. See them with: npm run web`);
  }
}

// For the offline tests only: a pretend Glassdoor on this computer (http://127.0.0.1:port), and its own profile.
function testOrigin() {
  const o = process.env.GLASSDOOR_TEST_ORIGIN;
  if (!o) return G.ORIGIN;
  const u = new URL(o);
  if (u.protocol !== 'http:' || u.hostname !== '127.0.0.1') throw new Error('GLASSDOOR_TEST_ORIGIN must be http://127.0.0.1:<port>');
  return u.origin;
}

async function launch(config, opts, { headless = opts.headless } = {}) {
  const puppeteer = require('puppeteer');
  const userDataDir = process.env.GLASSDOOR_TEST_ORIGIN && process.env.GLASSDOOR_TEST_PROFILE ? process.env.GLASSDOOR_TEST_PROFILE : path.resolve(ROOT, config.profileDir);
  try {
    return await puppeteer.launch({ headless, userDataDir, defaultViewport: { width: 1280, height: 900 }, args: opts.noSandbox ? ['--no-sandbox'] : [] });
  } catch (e) {
    if (/already running|SingletonLock|lock/i.test(e.message)) throw new Error(`The Glassdoor browser profile is in use (${config.profileDir}). Close the other Glassdoor window or search first.`);
    throw e;
  }
}

// Opens Glassdoor's sign-in page in a normal window with the saved profile. You type your details there;
// this script does not read, store or log them. Close the window when you are signed in.
async function login(config, opts) {
  const browser = await launch(config, opts, { headless: false });
  const [page] = await browser.pages();
  console.log(`Sign in to Glassdoor in the window that opened, then close that window.\nThe sign-in is kept in ${config.profileDir}/ on this computer (never uploaded: it is in .gitignore).`);
  await page.goto(`${G.ORIGIN}/profile/login_input.htm`, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await new Promise((r) => browser.once('disconnected', r));
  console.log('Window closed. Searches now use this sign-in.');
}

async function main(argv) {
  const config = require('../config').glassdoor;
  const opts = parseArgs(argv, config);
  if (opts.login) return login(config, opts);
  if (!opts.query) {
    console.log('Usage: node glassdoor/glassdoor-jobs.js "laravel jobs in india in last 24 hours" [--max 25] [--load-more 1] [--list batch7]\n       node glassdoor/glassdoor-jobs.js --login');
    process.exitCode = 1;
    return;
  }
  const { parseQuery } = require('../linkedin/linkedin-jobs');
  const { closeBrowser } = require('../lib/close-browser');
  const { waitTurn } = require('../lib/pace');
  const q = parseQuery(opts.query);
  if (!q.keywords) throw new Error('Say which job to search for, for example "laravel jobs in india"');
  console.log(require('../lib/speed').describe('glassdoor'));
  console.log(`Keywords: ${q.keywords} | Location: ${q.location || 'India'} | Posted: ${q.seconds ? `last ${Math.round(q.seconds / 3600)} hours` : 'not given'} | Job pages: at most ${opts.max} | Load more: ${opts.loadMore}`);
  console.log(M.matcher(q.keywords, opts.match).describe());
  const name = `glassdoor-${process.pid}`;
  const progress = (fields) => { try { db.heartbeat(name, { kind: 'glassdoor search', ...fields }); } catch { /* progress is only for display */ } };

  if (store.paused('site')) { // left alone after a refusal: Chrome is not even started
    process.exitCode = await runSearch({ log: console.log }, q, opts, { progress, mustMatch: config.mustMatch, match: M.matcher(q.keywords, opts.match) });
    return;
  }
  progress({ query: opts.query, status: 'running', message: 'starting Chrome', done: 0, total: 0, current: null }); // on the Searches page from the start
  const origin = testOrigin();
  let browser;
  try {
    browser = await launch(config, opts);
  } catch (e) {
    progress({ status: 'error', message: e.message });
    throw e;
  }
  try {
    const [page] = await browser.pages();
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    const ctx = G.context(page, { origin, turn: () => waitTurn('glassdoor.co.in', config.delayMs), retryWaitsMs: config.retryWaitsMs });
    const pauseMs = { jobPages: config.jobPagePauseHours * 3600000, site: config.sitePauseMinutes * 60000 };
    process.exitCode = await runSearch(ctx, q, opts, { progress, mustMatch: config.mustMatch, match: M.matcher(q.keywords, opts.match), allowLocal: origin !== G.ORIGIN, pauseMs });
  } finally {
    await closeBrowser(browser);
  }
}

if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });

module.exports = { parseArgs, inPlace, runSearch };
