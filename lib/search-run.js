// The part of a search that is the same for Indeed and Hirist: options, progress on the web page,
// skipping known jobs, saving, Stop, and ending the run when a site refuses.
const puppeteer = require('puppeteer');
const db = require('./db');
const { closeBrowser } = require('./close-browser');
const { Blocked } = require('./shared');
const { parseQuery } = require('../linkedin/linkedin-jobs');
const M = require('./match');

const NO_SCREEN = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;

function parseArgs(argv, config) {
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

/*
 * site = { id: 'indeed', config,
 *   collect(browser, q, opts, isKnown) -> { total, cards: [{ key, url, listJob?, ... }], session }
 *   read(browser, card, opts, session) -> job }
 * job  = { row, details, raw, applyType, applyUrl, text }. listJob is what the results list already says about
 * a job; it is saved first, so it is kept even if the site then refuses to show the job itself.
 * text is the job's skills and description, for the skill check (lib/match.js); a card may carry
 * title and text too, so jobs whose list entry already names the skills are read first.
 * --max counts the matching jobs saved; up to readFactor (config.js) times as many are looked at.
 */
async function run(site, argv) {
  const { id, config } = site;
  const opts = parseArgs(argv, config);
  if (!opts.query) {
    console.log(`Usage: node ${id}/${id}-jobs.js "laravel jobs posted in last week in india" [--max 50] [--list batch7] [--no-external]`);
    process.exit(1);
  }
  const q = parseQuery(opts.query);
  if (!q.keywords) throw new Error('Say which job to search for, for example "laravel jobs in india"');
  console.log(require('./speed').describe(id));
  console.log(`Keywords: ${q.keywords} | Location: ${q.location || '(any)'} | Posted: ${q.seconds ? `last ${Math.ceil(q.seconds / 86400)} day(s)` : 'not given'}`);
  const m = M.matcher(q.keywords, opts.match);
  console.log(m.describe());

  const progress = (fields) => { try { db.heartbeat(`${id}-${process.pid}`, { kind: `${id} search`, ...fields }); } catch { /* progress is only for display */ } };
  const save = (key, job, r) => db.saveJob(job.row, { key, source: id, query: opts.query, list: opts.list || opts.query, applyType: job.applyType, applyUrl: job.applyUrl, details: { ...job.details, ...m.columns(r) }, raw: job.raw });
  const known = (key) => db.hasReadableJob(key) || (m.active && db.wasUnmatched(key, m.rule));
  const onCard = (c) => m.check(c.title || (c.listJob && c.listJob.row.title) || '', c.text || (c.listJob && c.listJob.text) || '');

  const browser = await puppeteer.launch({ headless: opts.headless, defaultViewport: { width: 1280, height: 900 }, args: opts.noSandbox ? ['--no-sandbox'] : [] });
  const full = new Set(); // saved with full details
  const listOnly = new Set(); // saved from the results list only
  let leftOut = 0; // read, but named too few of the skills
  const added = new Set(); // list entries this run added to the table (not there before)
  const summary = () => [full.size && `${full.size} jobs saved with full details`, listOnly.size && `${listOnly.size} saved from the results list only`, leftOut && `${leftOut} left out by the skill check`].filter(Boolean).join(', ');
  try {
    console.log('Loading the job list...');
    progress({ query: opts.query, status: 'running', message: 'loading the job list', done: 0, total: 0, current: null });
    const { total, cards: found, session } = await site.collect(browser, q, { ...opts, max: M.readCap(opts.max, m) }, known);
    // Jobs whose list entry already names the skills first (a stable sort keeps the site's order otherwise).
    const cards = m.active ? found.map((c) => ({ c, r: onCard(c) })).sort((a, b) => b.r.keep - a.r.keep).map(({ c }) => c) : found;
    if (!cards.length) {
      const message = total ? `All ${total} jobs found are already in the table.` : 'No jobs found for this search.';
      progress({ status: 'finished', message });
      return console.log(message);
    }
    // Only list entries that pass the skill check, at most --max of them.
    for (const c of cards) {
      const r = onCard(c);
      if (c.listJob && r.keep && listOnly.size < opts.max && !db.hasReadableJob(c.key)) { if (!db.hasJob(c.key)) added.add(c.key); save(c.key, c.listJob, r); listOnly.add(c.key); }
    }

    for (const [i, card] of cards.entries()) {
      if (full.size >= opts.max) { console.log(`Found ${full.size} matching jobs (--max ${opts.max}); the rest are left for the next run.`); break; }
      progress({ status: 'running', message: 'reading job details', done: i, total: cards.length, current: card.url });
      const at = `[${i + 1}/${cards.length}]`;
      if (db.hasReadableJob(card.key)) { listOnly.delete(card.key); console.log(`${at} already saved by another terminal`); continue; }
      let job;
      try {
        job = await site.read(browser, card, opts, session);
      } catch (e) {
        if (e instanceof Blocked || e.stopped || !browser.connected) throw e;
        console.log(`${at} could not read ${card.url} (${e.message}); the next run tries it again`);
        continue;
      }
      const { row, details } = job;
      const r = m.check(row.title, job.text || '');
      if (!r.keep && details.status !== 'unavailable') {
        leftOut++;
        db.markUnmatched(card.key, m.rule, row.title, m.why(r));
        if (listOnly.delete(card.key) && added.has(card.key)) db.deleteJobs([card.key]); // its list entry was saved above, before the full text was read
        console.log(`${at} left out, ${m.why(r)}: ${row.title} – ${row.company}`);
        continue;
      }
      save(card.key, job, r);
      listOnly.delete(card.key);
      if (details.status === 'unavailable') { console.log(`${at} no longer available ${card.url}`); continue; }
      (details.status === 'list only' ? listOnly : full).add(card.key);
      console.log(`  ${row.title} – ${row.company} | ${row.posted} | exp ${row.minExp} | ${row.salary} | ${row.location}`);
      console.log(`${at} ${job.applyType} ${job.applyUrl || row.url}${details.external_status ? ` | company page: ${details.external_status}` : ''}`);
    }
    progress({ status: 'finished', message: `done: ${summary() || 'nothing new'}`, done: cards.length, total: cards.length, current: null });
  } catch (e) {
    const kept = summary() ? ` ${summary()}.` : '';
    if (e.stopped) {
      progress({ status: 'stopped', message: `stopped from the web page.${kept}`, current: null });
      return console.log(`\n${e.message} Saved jobs are kept.`);
    }
    progress({ status: e instanceof Blocked ? 'blocked' : 'error', message: `${e.message}${kept}`, current: null });
    if (!(e instanceof Blocked)) throw e;
    console.log(`\nStopped: ${e.message} Saved jobs are kept. Wait a while before running it again.`);
    process.exitCode = 2;
  } finally {
    if (summary()) console.log(`Finished with this search: ${summary()}. See them with: npm run web`);
    await closeBrowser(browser);
  }
}

// For the last line of each site's script.
const main = (site) => run(site, process.argv.slice(2)).catch((e) => { console.error(`Error: ${e.message}`); process.exit(1); });

module.exports = { parseArgs, run, main };
