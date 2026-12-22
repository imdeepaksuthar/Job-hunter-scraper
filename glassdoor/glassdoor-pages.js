// Glassdoor India in one browser tab: robots.txt, the search page (with "Load more") and job pages.
// Pages are read; nothing is submitted, applied to or signed in to. Every address is checked against
// robots.txt before it is opened. A refusal or verification page stops the run; it is never worked around.
const { Blocked } = require('../lib/shared');
const { parseRobots, allowed, decidingRule } = require('../lib/robots');
const C = require('./glassdoor-clean');

const ORIGIN = 'https://www.glassdoor.co.in';
const INDIA = { slug: 'india', id: 'IN115' };
const FROM_AGE = [1, 3, 7, 14, 30]; // the date filters Glassdoor offers, in days
// Never opened, whatever robots.txt says: later result pages and sponsored /partner/ links.
const ALWAYS_OFF = 'User-agent: *\nDisallow: /partner/\nDisallow: /Job/*_IP*\n';

class LoadFailed extends Error {} // the page did not load in full after every try
class RobotsRefused extends Error {} // robots.txt asks not to open this address

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/*
 * ctx = { page, origin, turn() (waits for this terminal's turn), sleep(ms), retryWaitsMs: [10000, 20000],
 *         readyMs (how long a page may take to show its data), navTimeoutMs, log(line), robots }
 */
function context(page, over = {}) {
  return { page, origin: ORIGIN, turn: async () => {}, sleep, retryWaitsMs: [10000, 20000], readyMs: 12000, navTimeoutMs: 45000, log: console.log, robots: null, ...over };
}

// ---------- addresses ----------

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// "laravel" in India, posted in the last day -> /Job/india-laravel-jobs-SRCH_IL.0,5_IN115_KO6,13.htm?fromAge=1
// Only India has a known location ID; a city in the search text is checked on each job instead.
function searchUrl({ keywords, seconds }, { origin = ORIGIN, filtered = true } = {}) {
  const kw = slug(keywords);
  const loc = INDIA.slug;
  const u = new URL(`/Job/${loc}-${kw}-jobs-SRCH_IL.0,${loc.length}_${INDIA.id}_KO${loc.length + 1},${loc.length + 1 + kw.length}.htm`, origin);
  const days = seconds ? Math.ceil(seconds / 86400) : null;
  const fromAge = days && FROM_AGE.find((d) => d >= days);
  if (filtered && fromAge) u.searchParams.set('fromAge', String(fromAge));
  return u.href;
}

function checkAllowed(ctx, url) {
  const u = new URL(url);
  if (u.origin !== new URL(ctx.origin).origin) throw new RobotsRefused(`${u.origin} is not Glassdoor India.`);
  const path = u.pathname + u.search;
  if (!ctx.robots || !allowed(ctx.robots, path)) throw new RobotsRefused(`robots.txt does not allow ${u.pathname} (${ctx.robots ? decidingRule(ctx.robots, path) : 'robots.txt not read'}).`);
}

// ---------- in the page ----------

function verificationSigns() { // runs in the page; the page text is not used, healthy pages hold similar words
  const t = document.title || '';
  if (/just a moment|attention required|security check|verify (that )?you are (a )?human|are you a robot|help us protect glassdoor|captcha|access denied|unusual (traffic|activity)/i.test(t)) return `Glassdoor is showing a verification page ("${t.trim()}").`;
  if (document.querySelector('#challenge-form, #challenge-running, #challenge-stage, .cf-turnstile, iframe[src*="challenges.cloudflare.com"], iframe[src*="captcha"], #px-captcha')) return 'Glassdoor is showing a verification check.';
  return '';
}

function searchReady() { // runs in the page: job cards, or a result count of 0
  if (document.querySelector('[data-test="jobListing"]')) return true;
  const t = document.querySelector('[data-test="search-title"]');
  return !!t && /^\s*0\b/.test(t.textContent);
}

function readSearchPage() { // runs in the page
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  const title = document.querySelector('[data-test="search-title"]');
  const cards = [...document.querySelectorAll('[data-test="jobListing"]')].map((c) => {
    const t = c.querySelector('[data-test="job-title"]');
    const a = t && (t.closest('a[href]') || t.querySelector('a[href]'));
    return {
      id: c.getAttribute('data-jobid') || '', title: text(t), href: a ? a.href : '',
      company: text(c.querySelector('[class*="EmployerProfile_compactEmployerName"]')), rating: text(c.querySelector('[class*="rating-single-star_RatingText"]')),
      location: text(c.querySelector('[data-test="emp-location"]')), salary: text(c.querySelector('[data-test="detailSalary"]')), age: text(c.querySelector('[data-test="job-age"]')),
    };
  });
  return { hasTitle: !!title, countText: text(title), cards, loadMore: !!document.querySelector('[data-test="load-more"]') };
}

function jobReady() { // runs in the page
  return [...document.querySelectorAll('script[type="application/ld+json"]')].some((s) => /"JobPosting"/.test(s.textContent));
}

function readJobPage() { // runs in the page
  let posting = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const j = JSON.parse(s.textContent);
      posting = posting || [].concat(j['@graph'] || j).find((x) => x && [].concat(x['@type']).includes('JobPosting')) || null;
    } catch { /* broken JSON on the page */ }
  }
  const prefix = 'verified-qualifications-list-';
  const skills = [...document.querySelectorAll(`div[data-test^="${prefix}"]`)].map((d) => d.getAttribute('data-test').slice(prefix.length).trim()).filter(Boolean);
  return { posting, easyApply: !!document.querySelector('[data-test="easyApply"]'), skills };
}

// ---------- opening a page ----------

// Why this page must stop the run, or ''.
async function refusal(ctx, status) {
  if ([401, 403, 429].includes(status)) return `Glassdoor refused the page (HTTP ${status}).`;
  const path = (() => { try { return new URL(ctx.page.url()).pathname; } catch { return ''; } })();
  if (/^\/(profile\/login|member\/profile\/login|profile\/joinNow)/i.test(path)) return 'Glassdoor asked for a sign-in. Run "npm run glassdoor:login" once, sign in, then search again.';
  return ctx.page.evaluate(verificationSigns).catch(() => '');
}

/*
 * Opens url in the tab and waits until ready() is true in the page. Timeouts, 5xx answers and half-loaded
 * pages are tried 3 times in all (waits from ctx.retryWaitsMs between). 401, 403, 429 and verification
 * pages throw Blocked at once. -> { gone: true } for 404 / 410.
 */
async function visit(ctx, url, ready) {
  checkAllowed(ctx, url);
  const tries = ctx.retryWaitsMs.length + 1;
  let why = '';
  for (let attempt = 1; attempt <= tries; attempt++) {
    await ctx.turn();
    let status = null;
    why = '';
    try {
      const res = await ctx.page.goto(url, { waitUntil: 'domcontentloaded', timeout: ctx.navTimeoutMs });
      status = res ? res.status() : null;
    } catch (e) {
      if (e.stopped || !ctx.page.browser().connected) throw e;
      why = /timeout/i.test(e.message) ? 'the page took too long' : `the page did not load (${String(e.message).split('\n')[0].slice(0, 80)})`;
    }
    if (!why) {
      const stop = await refusal(ctx, status);
      if (stop) throw new Blocked(stop);
      if (status === 404 || status === 410) return { gone: true };
      if (status >= 500) why = `Glassdoor answered HTTP ${status}`;
      else if (status >= 400) throw new LoadFailed(`Glassdoor answered HTTP ${status}.`);
      else if (!(await ctx.page.waitForFunction(ready, { timeout: ctx.readyMs }).then(() => true, () => false))) {
        const late = await refusal(ctx, status); // a check page can replace the page after it loaded
        if (late) throw new Blocked(late);
        why = 'the page loaded without its job data';
      }
    }
    if (!why) return { gone: false };
    if (attempt < tries) {
      const wait = ctx.retryWaitsMs[attempt - 1];
      ctx.log(`  ${why}; trying again in ${Math.round(wait / 1000)} s`);
      await ctx.sleep(wait);
    }
  }
  throw new LoadFailed(`${why[0].toUpperCase()}${why.slice(1)}, ${tries} times.`);
}

// robots.txt of the site, read in the same tab. Not readable for another reason than 404: the run stops.
async function loadRobots(ctx) {
  const url = new URL('/robots.txt', ctx.origin).href;
  const tries = ctx.retryWaitsMs.length + 1;
  for (let attempt = 1; ; attempt++) {
    await ctx.turn();
    let res = null;
    try { res = await ctx.page.goto(url, { waitUntil: 'domcontentloaded', timeout: ctx.navTimeoutMs }); } catch (e) { if (e.stopped) throw e; }
    const status = res ? res.status() : null;
    if ([401, 403, 429].includes(status)) throw new Blocked(`Glassdoor refused robots.txt (HTTP ${status}).`);
    if (status === 404) return parseRobots(ALWAYS_OFF);
    if (status === 200) return parseRobots(`${await res.text()}\n${ALWAYS_OFF}`);
    if (attempt >= tries) throw new LoadFailed(`Could not read Glassdoor's robots.txt (${status ? `HTTP ${status}` : 'no answer'}), so it is not known which pages may be opened.`);
    await ctx.sleep(ctx.retryWaitsMs[attempt - 1]);
  }
}

// ---------- search page ----------

// Clicks "Load more" while robots.txt is checked for every request the click makes; disallowed ones are
// cancelled. -> { added, refused: [paths] }
async function loadMore(ctx) {
  const { page } = ctx;
  const before = await page.$$eval('[data-test="jobListing"]', (l) => l.length);
  const refused = [];
  const host = new URL(ctx.origin).host;
  const onRequest = (req) => {
    if (req.isInterceptResolutionHandled()) return;
    let u; try { u = new URL(req.url()); } catch { return req.continue(); }
    if (u.host === host && !allowed(ctx.robots, u.pathname + u.search)) { refused.push(u.pathname); return req.abort('blockedbyclient'); }
    return req.continue();
  };
  await ctx.turn();
  await page.setRequestInterception(true);
  page.on('request', onRequest);
  let added = 0;
  try {
    await page.click('[data-test="load-more"]');
    added = await page.waitForFunction((n) => document.querySelectorAll('[data-test="jobListing"]').length > n, { timeout: ctx.readyMs }, before)
      .then(() => page.$$eval('[data-test="jobListing"]', (l) => l.length), () => before).then((n) => n - before);
  } finally {
    page.off('request', onRequest);
    await page.setRequestInterception(false).catch(() => {});
  }
  await page.keyboard.press('Escape'); // closes the job-alert dialog that "Load more" may open
  const stop = await refusal(ctx, 200);
  if (stop) throw new Blocked(stop);
  return { added, refused: [...new Set(refused)] };
}

async function readSearch(ctx, url, opts) {
  await visit(ctx, url, searchReady);
  let data = await ctx.page.evaluate(readSearchPage);
  for (let n = 0; n < opts.loadMore && data.loadMore; n++) {
    const r = await loadMore(ctx);
    if (r.refused.length) { ctx.log(`  "Load more" was stopped: it asks for ${r.refused.join(', ')}, which robots.txt does not allow`); break; }
    if (!r.added) { ctx.log('  "Load more" added no jobs'); break; }
    data = await ctx.page.evaluate(readSearchPage);
    ctx.log(`  "Load more" ${n + 1}: ${r.added} more jobs`);
  }
  return data;
}

/*
 * The search with Glassdoor's date filter. When that page fails to show its jobs (it can say "9 jobs" and
 * show none), the search without the filter is read and the ages are checked here instead.
 * -> { count, cards, siteFiltered }
 */
async function collect(ctx, q, opts) {
  const filtered = searchUrl(q, { origin: ctx.origin, filtered: true });
  const plain = searchUrl(q, { origin: ctx.origin, filtered: false });
  let data;
  let siteFiltered = filtered !== plain;
  try {
    data = await readSearch(ctx, filtered, opts);
  } catch (e) {
    if (!(e instanceof LoadFailed) || !siteFiltered) throw e;
    ctx.log(`  The date-filtered search did not show its jobs (${e.message}) Reading the search without the filter and checking each job's age here.`);
    siteFiltered = false;
    data = await readSearch(ctx, plain, opts);
  }
  return { count: C.countFromTitle(data.countText), countText: data.countText, cards: data.cards, siteFiltered };
}

// ---------- job page ----------

async function readJob(ctx, url) {
  const { gone } = await visit(ctx, url, jobReady);
  if (gone) return { gone: true };
  return { gone: false, ...(await ctx.page.evaluate(readJobPage)) };
}

module.exports = { ORIGIN, ALWAYS_OFF, LoadFailed, RobotsRefused, context, searchUrl, checkAllowed, loadRobots, collect, readJob, readSearchPage, readJobPage, verificationSigns };
