// Naukri.com: result pages, job pages and the company page of external jobs.
// Everything is read from pages opened normally; nothing is submitted or signed in to.
const P = require('../lib/parse');
const { classifyTech } = require('../lib/tech');
const { Blocked, isExternalUrl, htmlToText, rupees, extractLabeled, samePosition, readExternal, externalFacts } = require('../lib/shared');
const { isSecurityCheck } = require('../lib/extractors');

const { waitTurn } = require('../lib/pace');
const { delayMs } = require('../config').naukri;

const BASE = 'https://www.naukri.com';
const myTurn = () => waitTurn('naukri.com', delayMs); // before every visit; shared by all terminals
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// When Naukri refuses a visit, Blocked ends the run; rows already saved are kept.
const REFUSED = [403, 406, 429];

// ---------- small helpers (no browser needed) ----------

const getJobId = (url) => (String(url || '').match(/(\d{12})(?=$|[/?#])/) || [])[1] || null;

// Naukri writes a dot as "dot" in its addresses: vue.js -> vue-dot-js
const slug = (s) => String(s).toLowerCase().replace(/\./g, ' dot ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Naukri's "Freshness" filter offers these ages only, so other ages are rounded up.
const jobAge = (seconds) => (seconds ? [1, 3, 7, 15, 30].find((d) => d * 86400 >= seconds) || null : null);

function searchUrl({ keywords, location, seconds }) {
  const u = new URL(`/${[slug(keywords), 'jobs', location && `in-${slug(location)}`].filter(Boolean).join('-')}`, BASE);
  if (keywords) u.searchParams.set('k', keywords);
  if (location) u.searchParams.set('l', location);
  if (jobAge(seconds)) u.searchParams.set('jobAge', jobAge(seconds));
  return u.href.replace(/\+/g, '%20'); // spaces the way Naukri writes them
}

// createdDate has no time zone; it is Indian time.
function daysSince(createdDate, now = Date.now()) {
  const t = createdDate ? Date.parse(`${String(createdDate).trim().replace(' ', 'T')}+05:30`) : NaN;
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86400000));
}

function salaryOf(s, domText) {
  if (!s) return domText && !/not disclosed/i.test(domText) ? { salary: domText, maxLpa: P.maxLpa(domText) } : { salary: 'Not shown', maxLpa: null };
  const { minimumSalary: min, maximumSalary: max } = s;
  if (s.hideSalary || (!min && !max)) return { salary: 'Not shown', maxLpa: null };
  if (s.currency && s.currency !== 'INR') return { salary: s.salaryText || `${s.currency} ${min} - ${max}`, maxLpa: null };
  return { salary: [min, max].filter(Boolean).map(rupees).join(' - '), maxLpa: max ? Math.round(max / 10000) / 10 : null };
}

// ---------- result pages ----------

function readCards() { // runs in the page
  const t = (c, s) => { const e = c.querySelector(s); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; };
  const cards = [...document.querySelectorAll('.srp-jobtuple-wrapper')].map((c) => ({
    url: (c.querySelector('a.title') || {}).href || '',
    title: t(c, 'a.title'), company: t(c, 'a.comp-name'), location: t(c, 'span.locWdth'), experience: t(c, 'span.expwdth'), posted: t(c, 'span.job-post-day'),
  }));
  return cards;
}

async function openResults(page, url) {
  await myTurn();
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (res && REFUSED.includes(res.status())) throw new Blocked(`Naukri refused the search page (HTTP ${res.status()}).`);
  await page.waitForSelector('.srp-jobtuple-wrapper', { timeout: 45000 }).catch(() => {});
  await sleep(1000);
}

async function stopIfChecked(page) {
  if (await page.evaluate(isSecurityCheck).catch(() => false)) throw new Blocked('Naukri is showing a security check.');
}

async function firstResults(page, url) {
  await openResults(page, url);
  const lostFilters = () => new URL(url).search && !new URL(page.url()).search;
  if (lostFilters()) { // Naukri moved to its own spelling of the address and dropped the filters: add them again
    await openResults(page, new URL(page.url()).origin + new URL(page.url()).pathname + new URL(url).search);
    if (lostFilters()) console.log('  note: Naukri ignored the filters, so older jobs may be included');
  }
  const cards = await page.evaluate(readCards);
  if (!cards.length) await stopIfChecked(page);
  return cards;
}

// Presses "Next". (Opening page 2 by its address would lose the filters.) Returns [] after the last page.
async function nextResults(page) {
  const next = (await page.evaluateHandle(() => [...document.querySelectorAll('[class*="pagination"] a, #lastCompMark a')]
    .find((a) => /^next$/i.test(a.innerText.trim()) && !a.hasAttribute('disabled')))).asElement();
  if (!next) return [];
  const before = await page.evaluate(readCards);
  await myTurn();
  await next.scrollIntoView();
  await next.click();
  const moved = await page.waitForFunction((old) => { const a = document.querySelector('.srp-jobtuple-wrapper a.title'); return a && a.href !== old; }, { timeout: 20000 }, before[0].url).catch(() => null);
  if (!moved) {
    await stopIfChecked(page);
    console.log('  Naukri did not open the next page for this search; continuing with the jobs found so far');
    return [];
  }
  await sleep(1000);
  return page.evaluate(readCards);
}

// ---------- job page ----------

function readDom() { // runs in the page; class names end in a random part, so only their start is used
  const txt = (s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/\s+/g, ' ').trim() : ''; };
  const stats = {};
  document.querySelectorAll('[class*="jhc__stat__"]').forEach((el) => {
    const [k, ...v] = el.innerText.split(':');
    stats[k.trim().toLowerCase()] = v.join(':').trim();
  });
  const details = {};
  document.querySelectorAll('[class*="other-details"] [class*="details__"]').forEach((el) => {
    const label = el.querySelector('label');
    if (label) details[label.innerText.replace(/:\s*$/, '').trim()] = el.innerText.replace(label.innerText, '').replace(/^\s*:\s*/, '').replace(/\s+/g, ' ').trim();
  });
  const desc = document.querySelector('[class*="dang-inner-html"]');
  return {
    title: txt('h1[class*="jd-header-title"]'), company: txt('[class*="jd-header-comp-name"] a'),
    experience: txt('[class*="jhc__exp__"]'), salary: txt('[class*="jhc__salary"]'), location: txt('[class*="jhc__loc"]'),
    posted: stats.posted || '', openings: stats.openings || '', applicants: stats.applicants || '',
    keySkills: [...document.querySelectorAll('[class*="key-skill"] a[class*="chip"]')].map((a) => a.innerText.trim()),
    details, education: txt('[class*="education"]'), description: desc ? desc.innerText.trim() : '',
    companySiteButton: !!document.querySelector('#company-site-button'), applyButton: !!document.querySelector('#apply-button'),
  };
}

// Opens one job and returns { api, apiStatus, dom }. The page asks Naukri for the job's data
// while it loads; that answer is read as it arrives. It is never requested separately.
async function readJobPage(browser, url) {
  const jobId = getJobId(url);
  await myTurn();
  const page = await browser.newPage();
  try {
    const answer = page.waitForResponse((r) => r.request().method() === 'GET' && r.url().includes(`/jobapi/v4/job/${jobId}`), { timeout: 30000 }).catch(() => null);
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (res && REFUSED.includes(res.status())) throw new Blocked(`Naukri refused the job page (HTTP ${res.status()}).`);
    if (getJobId(page.url()) !== jobId) return { api: null, apiStatus: null, dom: {}, movedTo: page.url() };
    const resp = await answer;
    const apiStatus = resp ? resp.status() : null;
    if (REFUSED.includes(apiStatus)) throw new Blocked(`Naukri refused the job details (HTTP ${apiStatus}).`);
    const api = apiStatus === 200 ? await resp.json().catch(() => null) : null;
    await page.waitForSelector('h1[class*="jd-header-title"]', { timeout: 15000 }).catch(() => {});
    if (getJobId(page.url()) !== jobId) return { api, apiStatus, dom: {}, movedTo: page.url() };
    const dom = await page.evaluate(readDom);
    if (!api && !dom.title) {
      if (await page.evaluate(isSecurityCheck).catch(() => false)) throw new Blocked('Naukri is showing a security check.');
      if (!apiStatus) throw Object.assign(new Error('the job page did not load in time'), { name: 'TimeoutError' });
    }
    return { api, apiStatus, dom };
  } finally {
    await page.close().catch(() => {});
  }
}

// ---------- one table row ----------

function toNaukriRow({ url, api, apiStatus, dom = {}, card = {}, external, now = Date.now() }) {
  const d = (api && api.jobDetails) || {};
  const active = !!(d.title || dom.title);
  const naukriUrl = (d.staticUrl || url).split('?')[0];
  // The button text cannot be trusted when signed out: external jobs also say "Apply".
  const externalUrl = isExternalUrl(d.applyRedirectUrl) ? d.applyRedirectUrl : null;
  const applyType = externalUrl ? 'external' : d.title ? 'naukri' : dom.companySiteButton ? 'external' : dom.applyButton ? 'naukri' : 'unknown';
  const more = dom.details || {};
  const title = d.title || dom.title || card.title || '(title not found)';
  const ext = externalFacts(external, title);
  const sameJob = ext && ext.same ? ext : {}; // a general careers page must not fill this job's own columns

  const labels = [...((d.keySkills || {}).preferred || []), ...((d.keySkills || {}).other || [])].map((k) => k.label).concat(dom.keySkills || []).filter(Boolean);
  const keySkills = labels.filter((s, i) => labels.findIndex((x) => x.toLowerCase() === s.toLowerCase()) === i);
  const description = htmlToText(d.description) || dom.description || '';
  let text = [keySkills.join(', '), description, sameJob.description].filter(Boolean).join('\n'); // for the skill check
  let tech = classifyTech([title, text].join('\n'));
  if (!Object.values(tech).flat().length && sameJob.text) { tech = classifyTech(sameJob.text); text = [text, sameJob.text].join('\n'); }
  const cell = (list) => list.join(', ') || '—';

  let { salary, maxLpa } = salaryOf(d.salaryDetail, dom.salary);
  if (salary === 'Not shown' && /\d/.test(sameJob.salary || '')) { // not "Competitive"
    salary = sameJob.salary;
    maxLpa = P.maxLpa(salary);
  }
  const expText = d.experienceText || dom.experience || card.experience || sameJob.experience || '';
  const years = expText.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
  let location = (d.locations || []).map((l) => {
    const areas = (l.localities || []).map((x) => (typeof x === 'string' ? x : (x || {}).label)).filter(Boolean);
    return l.label && areas.length ? `${l.label} (${areas.join(', ')})` : l.label;
  }).filter(Boolean).join(', ') || dom.location || card.location || sameJob.location || 'Not stated';
  if (P.isRemote(`${card.location || ''} ${title}`) && !/remote/i.test(location)) location += ' (remote mentioned)';

  const posted = dom.posted || card.posted || '';
  const exactDays = daysSince(d.createdDate, now);
  const daysAgo = exactDays ?? (/few|just|today|hour|minute/i.test(posted) ? 0 : P.daysAgo(posted, new Date(now)));
  const notes = [!active && 'UNAVAILABLE', exactDays == null && daysAgo != null && 'Days ago is approximate', 'naukri.com'].filter(Boolean).join('. ');

  return {
    applyType,
    applyUrl: applyType === 'external' ? externalUrl : applyType === 'naukri' ? naukriUrl : null,
    row: {
      url: naukriUrl, title, company: (d.companyDetail || {}).name || dom.company || card.company || '',
      posted: posted || 'Not shown', minExp: d.minimumExperience ?? (years ? Number(years[1]) : P.minExperience(expText)) ?? 'Not stated',
      frontend: cell(tech.frontend), backend: cell(tech.backend), tools: cell(tech.tools),
      salary, location, maxLpa, daysAgo, notes, closed: !active,
    },
    details: { // the extra columns
      status: active ? 'active' : 'unavailable',
      naukri_url: naukriUrl, external_apply_url: externalUrl, naukri_job_id: getJobId(url),
      max_exp: d.maximumExperience ?? (years ? Number(years[2]) : null),
      openings: String(d.vacancy || dom.openings || ''), applicants: dom.applicants || String(d.applyCount ?? ''),
      key_skills: keySkills.join(', '), role: d.jobRole || more.Role || '', role_category: d.roleCategory || more['Role Category'] || '',
      department: d.functionalArea || more.Department || '', industry: d.industry || more['Industry Type'] || '',
      employment_type: d.employmentType || more['Employment Type'] || '',
      education: [...((d.education || {}).ug || []), ...((d.education || {}).pg || [])].join(', ') || dom.education || '',
      external_title: (ext && ext.title) || '', external_location: (ext && ext.location) || '',
      external_experience: (ext && ext.experience) || '', external_salary: (ext && ext.salary) || '',
      external_status: ext ? ext.status : applyType === 'external' ? 'Not read' : '',
      scraped_at: new Date(now).toISOString(),
    },
    raw: { api: api || null, description, external: external || null },
    text,
    mode: d.mode || null, wfhType: d.wfhType ?? null, apiStatus,
  };
}

// Reads one job, and its company page when it is an external job.
async function scrapeJob(browser, card, { followExternal = true } = {}) {
  let read;
  for (let attempt = 1; ; attempt++) {
    try { read = await readJobPage(browser, card.url); break; } catch (e) {
      if (e instanceof Blocked || attempt === 2 || !(e.name === 'TimeoutError' || /net::|timeout/i.test(e.message))) throw e;
    }
  }
  const link = read.api && read.api.jobDetails && read.api.jobDetails.applyRedirectUrl;
  const external = followExternal && isExternalUrl(link) ? await readExternal(browser, link) : null;
  return { ...toNaukriRow({ url: card.url, card, ...read, external }), movedTo: read.movedTo };
}

module.exports = { Blocked, getJobId, isExternalUrl, jobAge, searchUrl, htmlToText, daysSince, salaryOf, extractLabeled, samePosition, externalFacts, toNaukriRow, firstResults, nextResults, scrapeJob };
