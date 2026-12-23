#!/usr/bin/env node
/*
 * Searches Naukri.com, reads each job's page (and the company page of jobs you apply to
 * outside Naukri) and saves the details to jobs.db, next to the LinkedIn jobs.
 *
 *   node naukri/naukri-jobs.js "laravel developer jobs posted in last week in india" --list batch7
 *
 * Options
 *   --max 50        save at most this many new matching jobs (default: maxJobs in config.js)
 *   --match most    which jobs to keep: most | any | all | off (see lib/match.js)
 *   --list name     name of the list these jobs belong to in the sheet (default: the search text)
 *   --no-external   do not open company pages
 *   --headless      run without a visible window (Naukri refused this when tested)
 *   --no-sandbox    only if Chrome cannot start on a server because of its sandbox
 *
 * Jobs already in the table are skipped, so running the same search again reads only new ones.
 * All terminals share one waiting time between Naukri pages (delayMs in config.js), so more
 * terminals do not read Naukri faster. Never signs in and never applies. If Naukri refuses or shows a security check, the run stops
 * and everything saved so far is kept.
 */
const puppeteer = require('puppeteer');
const config = require('../config').naukri;
const db = require('../lib/db');
const { closeBrowser } = require('../lib/close-browser');
const N = require('./naukri-pages');
const { parseQuery } = require('../linkedin/linkedin-jobs');
const M = require('../lib/match');

const WORKER = `naukri-${process.pid}`; // this terminal's name on the web page
const progress = (fields) => { try { db.heartbeat(WORKER, { kind: 'naukri search', ...fields }); } catch { /* progress is only for display */ } };
const NO_SCREEN = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

function parseArgs(argv) {
  const opts = { query: '', headless: NO_SCREEN, noSandbox: false, max: config.maxJobs, list: '', followExternal: config.followExternal, match: M.settings().mode };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--headless') opts.headless = true;
    else if (a === '--no-sandbox') opts.noSandbox = true;
    else if (a === '--no-external') opts.followExternal = false;
    else if (a === '--max') {
      opts.max = Number(argv[++i]);
      if (!(opts.max > 0)) throw new Error('--max needs a number, for example --max 50');
    } else if (a === '--list') {
      opts.list = argv[++i];
      if (!opts.list) throw new Error('--list needs a name, for example --list batch7');
    } else if (a === '--match') opts.match = M.checkMode(argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else words.push(a);
  }
  opts.query = words.join(' ').trim();
  return opts;
}

// Goes through the result pages until enough new jobs are found.
async function collectCards(browser, firstUrl, max, known) {
  const page = await browser.newPage();
  try {
    const seen = new Set();
    const cards = [];
    for (let n = 1; n <= config.maxPages; n++) {
      const found = n === 1 ? await N.firstResults(page, firstUrl) : await N.nextResults(page);
      if (!found.length) break;
      const before = seen.size;
      for (const c of found) {
        const id = N.getJobId(c.url);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        if (!known(`naukri:${id}`)) cards.push({ ...c, id });
      }
      console.log(`  page ${n}: ${seen.size} jobs found, ${cards.length} new`);
      if (seen.size === before || cards.length >= max) break;
    }
    return { total: seen.size, cards: cards.slice(0, max) };
  } finally {
    await page.close().catch(() => {});
  }
}

function report(job, at, url) {
  const { row, details } = job;
  if (details.status === 'unavailable') return console.log(`${at} no longer available (HTTP ${job.apiStatus ?? '-'}${job.movedTo ? `, sent to ${job.movedTo}` : ''}) ${url}`);
  console.log(`  ${row.title} – ${row.company} | ${row.posted} | exp ${row.minExp} | ${row.salary} | ${row.location}`);
  console.log(`${at} ${job.applyType} (mode ${job.mode || '-'}) ${job.applyUrl || row.url}${details.external_status ? ` | company page: ${details.external_status}` : ''}`);
  const expected = { jp: 'naukri', crawled: 'external' }[job.mode];
  if (job.mode && expected !== job.applyType) console.log(`  note: mode "${job.mode}" usually means ${expected || '(not seen before)'}, but this job is ${job.applyType}`);
  if (job.wfhType != null && String(job.wfhType) !== '0') console.log(`  note: wfhType ${job.wfhType}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.query) {
    console.log('Usage: node naukri/naukri-jobs.js "laravel developer jobs posted in last week in india" [--max 50] [--list batch7] [--no-external]');
    process.exit(1);
  }
  const q = parseQuery(opts.query);
  if (!q.keywords) throw new Error('Say which job to search for, for example "laravel developer jobs in india"');
  const age = N.jobAge(q.seconds);
  console.log(require('../lib/speed').describe('naukri'));
  console.log(`Keywords: ${q.keywords} | Location: ${q.location || '(any)'} | Posted: ${age ? `last ${age} day${age > 1 ? 's' : ''}` : 'any time'}`);
  const m = M.matcher(q.keywords, opts.match);
  console.log(m.describe());
  const known = (key) => db.hasReadableJob(key) || (m.active && db.wasUnmatched(key, m.rule));

  const browser = await puppeteer.launch({ headless: opts.headless, defaultViewport: { width: 1280, height: 900 }, args: opts.noSandbox ? ['--no-sandbox'] : [] });
  let read = 0;
  let leftOut = 0; // read, but named too few of the skills
  const summary = () => [`${read} jobs saved`, leftOut && `${leftOut} left out by the skill check`].filter(Boolean).join(', ');
  try {
    console.log('Loading the job list...');
    progress({ query: opts.query, status: 'running', message: 'loading the job list', done: 0, total: 0, current: null });
    const found = await collectCards(browser, N.searchUrl(q), M.readCap(opts.max, m), known);
    const { total } = found;
    // Titles that name a skill first (a stable sort keeps Naukri's order otherwise).
    const cards = m.active ? [...found.cards].sort((a, b) => m.inTitle(b.title || '') - m.inTitle(a.title || '')) : found.cards;
    if (!cards.length) {
      const message = total ? `All ${total} jobs found are already in the table.` : 'No jobs found for this search.';
      progress({ status: 'finished', message });
      return console.log(message);
    }

    for (const [i, card] of cards.entries()) {
      if (read >= opts.max) { console.log(`Found ${read} matching jobs (--max ${opts.max}); the rest are left for the next run.`); break; }
      progress({ status: 'running', message: 'reading job details', done: i, total: cards.length, current: card.url });
      const key = `naukri:${card.id}`;
      const at = `[${i + 1}/${cards.length}]`;
      if (db.hasReadableJob(key)) { console.log(`${at} already saved by another terminal`); continue; }
      let job;
      try {
        job = await N.scrapeJob(browser, card, opts);
      } catch (e) {
        if (e instanceof N.Blocked || e.stopped || !browser.connected) throw e;
        console.log(`${at} could not read ${card.url} (${e.message}); the next run tries it again`);
        continue;
      }
      const r = m.check(job.row.title, job.text || '');
      if (!r.keep && job.details.status !== 'unavailable') {
        leftOut++;
        db.markUnmatched(key, m.rule, job.row.title, m.why(r));
        console.log(`${at} left out, ${m.why(r)}: ${job.row.title} – ${job.row.company}`);
        continue;
      }
      db.saveJob(job.row, { key, source: 'naukri', query: opts.query, list: opts.list || opts.query, applyType: job.applyType, applyUrl: job.applyUrl, details: { ...job.details, ...m.columns(r) }, raw: job.raw });
      read++;
      report(job, at, card.url);
    }
    progress({ status: 'finished', message: `done: ${summary()}`, done: cards.length, total: cards.length, current: null });
  } catch (e) {
    if (e.stopped) {
      progress({ status: 'stopped', message: `stopped from the web page. ${summary()}.`, current: null });
      return console.log(`\n${e.message} Saved jobs are kept.`);
    }
    progress({ status: e instanceof N.Blocked ? 'blocked' : 'error', message: e.message });
    if (!(e instanceof N.Blocked)) throw e;
    console.log(`\nStopped: ${e.message} Saved jobs are kept. Run the same command later to continue.`);
    if (opts.headless) console.log('Naukri does not allow a hidden Chrome window. Run it again without --headless.');
    process.exitCode = 2;
  } finally {
    if (read) console.log(`Finished with this search (${read} jobs saved). See them with: npm run web`);
    await closeBrowser(browser);
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { parseArgs };
