#!/usr/bin/env node
/*
 * Collects LinkedIn job links for a search string and saves them to a text file.
 *
 *   npm install puppeteer
 *   node linkedin-jobs.js "vue.js jobs posted in last week in india"
 *   node linkedin-jobs.js "vue.js jobs posted in last week in india" --login
 *
 * Run it in several terminals at once (same folder): all links go into one file.
 *
 * Options
 *   --login       sign in by hand once, so external company links can be read
 *   --max 50      stop after this many jobs (good for a first try)
 *   --out x.txt   output file (default: linkedin-links.txt)
 *   --headless    run without a visible window (not possible with a first --login)
 */
const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');

const BASE = process.env.LINKEDIN_BASE || 'https://www.linkedin.com';
const PROFILE_DIR = path.join(__dirname, '..', 'linkedin-profile');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pause = (min, max) => sleep(min + Math.random() * (max - min));

// ---------- input ----------

function parseArgs(argv) {
  const opts = { query: '', login: false, headless: false, max: Infinity, out: 'linkedin-links.txt' };
  const words = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--login') opts.login = true;
    else if (a === '--headless') opts.headless = true;
    else if (a === '--max') {
      opts.max = Number(argv[++i]);
      if (!(opts.max > 0)) throw new Error('--max needs a number, for example --max 50');
    } else if (a === '--out') {
      opts.out = argv[++i];
      if (!opts.out) throw new Error('--out needs a file name');
    } else if (a.startsWith('--')) throw new Error(`Unknown option: ${a}`);
    else words.push(a);
  }
  opts.query = words.join(' ').trim();
  return opts;
}

// "vue.js jobs posted in last week in india" -> { keywords, location, seconds }
function parseQuery(text) {
  const DAY = 86400;
  const unit = { hour: 3600, day: DAY, week: 7 * DAY, month: 30 * DAY };
  let s = ` ${text} `;
  let seconds = null;

  const time =
    /\s(?:posted\s+)?(?:(?:in|within|from|during)\s+)?(?:the\s+)?(?:last|past)\s+(?:(\d+)\s+)?(hour|day|week|month)s?(?=\s)/i;
  const m = s.match(time);
  if (m) {
    seconds = Number(m[1] || 1) * unit[m[2].toLowerCase()];
    s = s.replace(time, ' ');
  } else if (/\s(?:posted\s+)?today(?=\s)/i.test(s)) {
    seconds = DAY;
    s = s.replace(/\s(?:posted\s+)?today(?=\s)/i, ' ');
  }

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

// Opens a page. Waits and retries when LinkedIn says "too many requests",
// and stops the run if LinkedIn asks for a sign-in or a security check.
async function open(page, url) {
  for (let attempt = 1; ; attempt++) {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const status = res ? res.status() : 0;
    if (/\/(authwall|checkpoint|uas\/login|login)/.test(new URL(page.url()).pathname)) {
      throw new Blocked('LinkedIn is asking for a sign-in or security check.');
    }
    if (status !== 429 && status !== 999) return status;
    if (attempt === 3) throw new Blocked('LinkedIn is limiting requests. Try again later.');
    console.log(`  LinkedIn asked to slow down, waiting ${attempt} min...`);
    await sleep(attempt * 60000);
  }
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

// Returns easy | external | unknown for a job page seen while signed out.
async function readApplyType(page, id) {
  const status = await open(page, `${BASE}/jobs/view/${id}`);
  if (status >= 400) return 'unknown';
  return page.evaluate(() => {
    const has = (name) => !!document.querySelector(`[data-tracking-control-name*="${name}"]`);
    if (has('apply-link-offsite')) return 'external';
    if (has('apply-link-onsite')) return 'easy';
    return 'unknown';
  });
}

// ---------- external links (signed in) ----------

// LinkedIn wraps outside links, for example /safety/go/?url=https%3A%2F%2Fcompany.com
function unwrap(href) {
  try {
    const u = new URL(href);
    const onLinkedIn = /(^|\.)linkedin\.com$/.test(u.hostname) || u.origin === new URL(BASE).origin;
    if (!onLinkedIn) return /^https?:$/.test(u.protocol) ? u.href : null;
    const inner = u.searchParams.get('url');
    return inner && /^https?:/.test(inner) ? inner : null;
  } catch {
    return null;
  }
}

async function ensureLogin(browser, page) {
  const signedIn = async () => (await page.cookies(BASE)).some((c) => c.name === 'li_at');
  if (await signedIn()) return;
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  console.log('Sign in to LinkedIn in the browser window. Waiting up to 10 minutes...');
  for (let i = 0; i < 300; i++) {
    await sleep(2000);
    if (await signedIn()) return console.log('Signed in.');
  }
  throw new Error('No sign-in after 10 minutes.');
}

async function readExternalLink(browser, page, id) {
  await open(page, `${BASE}/jobs/view/${id}/`);

  // Finds the visible external Apply control and never touches Easy Apply.
  const findApply = () => {
    const label = (e) => `${e.innerText || ''} ${e.getAttribute('aria-label') || ''}`.trim();
    return (
      [...document.querySelectorAll('a, button')].find(
        (e) => e.offsetParent !== null && /^apply\b/i.test(label(e)) && !/easy apply/i.test(label(e))
      ) || null
    );
  };
  await page.waitForFunction(findApply, { timeout: 15000 }).catch(() => {});
  const handle = (await page.evaluateHandle(findApply)).asElement();
  if (!handle) return null;

  const href = await handle.evaluate((e) => (e.tagName === 'A' ? e.href : ''));
  if (href && unwrap(href)) return unwrap(href);

  // A plain button opens the company site in a new tab: read its address and close it.
  const before = new Set(browser.targets());
  await handle.click();
  let link = null;
  for (let i = 0; i < 20 && !link; i++) {
    await sleep(500);
    for (const t of browser.targets()) {
      if (!before.has(t) && t.type() === 'page') link = unwrap(t.url()) || link;
    }
  }
  for (const t of browser.targets()) {
    if (before.has(t) || t.type() !== 'page') continue;
    const p = await t.page().catch(() => null);
    if (p) await p.close().catch(() => {});
  }
  return link;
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
async function withLock(file, fn, waitingText) {
  let told = false;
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
    if (waitingText && !told) console.log(waitingText);
    told = true;
    await sleep(50 + Math.random() * (waitingText ? 2000 : 150));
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

const launch = (opts, extra = {}) =>
  puppeteer.launch({ headless: opts.headless, defaultViewport: { width: 1280, height: 900 }, ...extra });

// Opens the signed-in browser. Chrome allows one at a time, so terminals take turns.
function withMember(opts, fn) {
  return withLock(
    `${PROFILE_DIR}.lock`,
    async () => {
      const browser = await launch(opts, { userDataDir: PROFILE_DIR });
      try {
        const page = await browser.newPage();
        await ensureLogin(browser, page);
        fs.writeFileSync(path.join(PROFILE_DIR, 'signed-in.txt'), 'ok');
        return await fn(browser, page);
      } finally {
        await browser.close();
      }
    },
    '  Another terminal is using the signed-in browser, waiting for my turn...'
  );
}

async function resolveLinks(opts, jobs) {
  if (!jobs.length) return;
  console.log(`Reading ${jobs.length} external links...`);
  await withMember(opts, async (browser, page) => {
    for (const job of jobs) {
      if (isDone(readStore(opts.out)[job.id])) continue; // another terminal got it meanwhile
      try {
        job.link = await readExternalLink(browser, page, job.id);
      } catch (e) {
        if (e instanceof Blocked) throw e;
        console.log(`  job ${job.id}: ${e.message}`);
      }
      await save(opts.out, [job]);
      console.log(`  ${job.link || `no external link found for ${jobUrl(job.id)}`}`);
      await pause(1500, 3500);
    }
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.query) {
    console.log('Usage: node linkedin-jobs.js "vue.js jobs posted in last week in india" [--login] [--max 50] [--out links.txt]');
    process.exit(1);
  }
  const q = parseQuery(opts.query);
  console.log(`Keywords: ${q.keywords || '(any)'} | Location: ${q.location || '(any)'} | Posted: ${q.seconds ? `last ${q.seconds / 3600} hours` : 'any time'}`);

  // First use: sign in before the long work starts.
  if (opts.login && !fs.existsSync(path.join(PROFILE_DIR, 'signed-in.txt'))) await withMember(opts, async () => {});

  const BATCH = 20; // external links read per turn, so terminals share the signed-in browser
  const browser = await launch(opts);
  let found = 0;
  try {
    // The search runs signed out; your account is only used for external links.
    const page = await browser.newPage();
    console.log('Loading the job list...');
    const ids = await collectJobIds(page, searchUrl(q), opts.max);
    if (!ids.length) return console.log('No jobs found for this search.');
    found = ids.length;
    let store = await save(opts.out, ids.map((id) => ({ id })));

    let waiting = [];
    for (const [i, id] of ids.entries()) {
      const known = store[id];
      if (isDone(known)) {
        console.log(`[${i + 1}/${ids.length}] already saved ${known.link || jobUrl(id)}`);
        continue;
      }
      const job = { id, type: known && known.type };
      if (job.type !== 'external') {
        try {
          job.type = await readApplyType(page, id);
        } catch (e) {
          if (e instanceof Blocked) throw e;
          job.type = 'unknown';
          console.log(`  job ${id}: ${e.message}`);
        }
        store = await save(opts.out, [job]); // saved after every job
        await pause(1500, 3500);
      }
      console.log(`[${i + 1}/${ids.length}] ${job.type} ${jobUrl(id)}`);
      if (opts.login && job.type === 'external') waiting.push(job);
      if (waiting.length === BATCH) {
        await resolveLinks(opts, waiting);
        waiting = [];
      }
    }
    await resolveLinks(opts, waiting);
  } catch (e) {
    if (!(e instanceof Blocked)) throw e;
    console.log(`\nStopped: ${e.message} Run the same command later to continue.`);
    process.exitCode = 2;
  } finally {
    if (found) console.log(`Finished with this search (${found} jobs). Links are in ${path.resolve(opts.out)}`);
    await browser.close();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  });
}

module.exports = { parseQuery, searchUrl, unwrap };
