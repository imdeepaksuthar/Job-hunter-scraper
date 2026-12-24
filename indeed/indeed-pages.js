// Indeed India (in.indeed.com): result pages, job pages and the company page of external jobs.
// Everything is read from pages opened normally; nothing is submitted, clicked or signed in to.
// Indeed often refuses automated browsers. Then the run stops; checks are never worked around.
const { classifyTech } = require('../lib/tech');
const { Blocked, isExternalUrl, htmlToText, techCell, rupees, parseRelativeDays, readExternal, externalFacts } = require('../lib/shared');
const { waitTurn } = require('../lib/pace');
const config = require('../config').indeed;

const SITE = 'https://in.indeed.com';
const INDEED = /(^|\.)indeed\.(com|co\.in)$/i;
const DAY = 86400000;
const CHALLENGE = /just a moment|security check|attention required|verify you are human|additional verification/i;
const myTurn = () => waitTurn('in.indeed.com', config.delayMs); // before every visit; shared by all terminals
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jobUrl = (jobkey) => `${SITE}/viewjob?jk=${encodeURIComponent(jobkey)}`;

// Why Indeed is refusing this page, or null when it is not.
function refusal({ status, title, url }) {
  if (/^https:\/\/secure\.indeed\.com\/auth/i.test(url || '')) return 'Indeed asked for a sign-in instead of showing the page.';
  if (CHALLENGE.test(title || '')) return 'Indeed is showing a security check.';
  if ([401, 403, 429].includes(status)) return `Indeed refused the page (HTTP ${status}).`;
  return null;
}

// Opens a page and makes sure it holds the data it should: hasData() runs in the page.
async function visit(page, url, hasData) {
  await myTurn();
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  const status = res ? res.status() : null;
  if (status === 404 || status === 410) return { gone: true };
  const now = async () => refusal({ status, title: await page.title().catch(() => ''), url: page.url() });
  let why = await now();
  if (!why) {
    const ready = await page.waitForFunction(hasData, { timeout: 8000 }).then(() => true, () => false);
    why = (await now()) || (!ready && 'Indeed showed a page without job data.');
  }
  if (why) throw new Blocked(why);
  return { gone: false };
}

// ---------- results list ----------

function searchUrl({ keywords, location, seconds }, start = 0) {
  const u = new URL('/jobs', SITE);
  u.searchParams.set('q', keywords);
  if (location) u.searchParams.set('l', location);
  if (seconds) u.searchParams.set('fromage', String(Math.ceil(seconds / 86400)));
  if (start) u.searchParams.set('start', String(start));
  return u.href;
}

function readCards() { // runs in the page
  const m = ((((window.mosaic || {}).providerData || {})['mosaic-provider-jobcards'] || {}).metaData || {}).mosaicProviderJobCardsModel;
  return ((m && m.results) || []).filter((r) => r && r.jobkey).map((r) => {
    const shown = r.salarySnippet || {};
    const pay = r.extractedSalary || {};
    return {
      jobkey: r.jobkey, title: r.displayTitle || r.title || '', company: r.company || '', companyRating: r.companyRating || null,
      location: r.formattedLocation || '', remote: !!r.remoteLocation,
      salary: { text: shown.text || null, source: shown.source || null, currency: shown.currency || null, min: pay.min ?? null, max: pay.max ?? null, type: pay.type || null },
      pubDate: r.pubDate || null, relativeTime: r.formattedRelativeTime || '', easyApply: !!r.indeedApplyEnabled,
      jobTypes: (r.taxonomyAttributes || []).filter((t) => t.label === 'job-types').flatMap((t) => (t.attributes || []).map((a) => a.label)),
      snippet: r.snippet || '', sponsored: !!r.sponsored, expired: !!r.expired,
    };
  });
}

async function collect(browser, q, opts, isKnown) {
  const page = await browser.newPage();
  try {
    const found = new Map();
    const fits = (c) => !q.seconds || !c.pubDate || Date.now() - c.pubDate <= q.seconds * 1000 + DAY; // pubDate is a day, not a time
    const fresh = () => [...found.values()].filter((c) => fits(c) && !isKnown(`indeed:${c.jobkey}`));
    for (let n = 0; n < config.maxPages; n++) {
      try {
        await visit(page, searchUrl(q, n * 10), () => !!(window.mosaic && window.mosaic.providerData));
      } catch (e) {
        if (!(e instanceof Blocked) || !found.size) throw e;
        console.log(`  page ${n + 1}: ${e.message} Continuing with the jobs found so far`);
        break;
      }
      const before = found.size;
      for (const c of await page.evaluate(readCards)) if (!found.has(c.jobkey)) found.set(c.jobkey, c);
      const old = [...found.values()].filter((c) => !fits(c)).length;
      console.log(`  page ${n + 1}: ${found.size} jobs found, ${fresh().length} new${old ? `, ${old} left out because they are older` : ''}`);
      if (found.size === before || fresh().length >= opts.max) break;
    }
    const cards = fresh().slice(0, opts.max).map((c) => ({ key: `indeed:${c.jobkey}`, url: jobUrl(c.jobkey), card: c, listJob: toIndeedRow({ card: c }) }));
    return { total: [...found.values()].filter(fits).length, cards };
  } finally {
    await page.close().catch(() => {});
  }
}

// ---------- job page ----------

function readDetail() { // runs in the page
  const v = (window._initialData || {}).viewJobClientSideModel;
  if (!v) return null;
  const info = (v.jobInfoWrapperModel || {}).jobInfoModel || {};
  const head = info.jobInfoHeaderModel || {};
  const summary = info.structuredDataJobSummaryModel || {};
  const s = v.salaryInfoModel || {};
  const button = (v.viewJobButtonLinkContainerModel || {}).viewJobButtonLinkModel || {};
  return {
    title: v.jobTitle || head.jobTitle || '', company: head.companyName || '', location: head.formattedLocation || v.jobLocation || '', remote: !!head.remoteLocation,
    descriptionHtml: info.sanitizedJobDescription || '', jobTypes: [].concat((summary.jobTypeAndShiftSectionApp || {}).jobType || []),
    salary: { min: s.salaryMin ?? null, max: s.salaryMax ?? null, type: s.salaryType || null, text: s.salaryText || summary.salary || null, source: s.salarySource || null, currency: s.salaryCurrency || null },
    age: (v.jobMetadataFooterModel || {}).age || '',
    expired: !!(info.showExpiredHeader || info.expiredJobMetadataModel || v.showExpiredHeader || v.expiredJobMetadataModel),
    easyApply: !!v.indeedApplyButtonContainer, applyStart: button.href || button.alternateApplyUrl || null,
  };
}

// Follows Indeed's own redirect to the company page and returns the address it ends on.
async function resolveApplyStart(page, href, { waitMs = 10000, turn = myTurn } = {}) {
  try {
    const link = new URL(href, SITE).href;
    if (!INDEED.test(new URL(link).hostname)) return isExternalUrl(link, INDEED) ? { url: link, status: 'resolved' } : { url: null, status: 'redirect_not_resolved' };
    await turn();
    await page.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const until = Date.now() + waitMs; // some redirects are done by a script on the page
    while (Date.now() < until && INDEED.test(new URL(page.url()).hostname)) await sleep(300);
    return isExternalUrl(page.url(), INDEED) ? { url: page.url(), status: 'resolved' } : { url: null, status: 'redirect_not_resolved' };
  } catch (e) {
    if (e.stopped) throw e;
    return { url: null, status: `Failed: ${String(e.message).split('\n')[0].slice(0, 120)}` };
  }
}

async function read(browser, { card }, { followExternal = true }) {
  const page = await browser.newPage();
  try {
    const { gone } = await visit(page, jobUrl(card.jobkey), () => !!(window._initialData && window._initialData.viewJobClientSideModel));
    if (gone) return toIndeedRow({ card, gone });
    const detail = await page.evaluate(readDetail);
    let apply = null;
    let external = null;
    if (!detail.easyApply && detail.applyStart && followExternal) {
      apply = await resolveApplyStart(page, detail.applyStart);
      if (apply.url) external = await readExternal(browser, apply.url);
    }
    return toIndeedRow({ card, detail, apply, external });
  } finally {
    await page.close().catch(() => {});
  }
}

// ---------- one table row ----------

// "3+ years" -> { min: 3, max: null }; "2-4 yrs" -> { min: 2, max: 4 }. A number next to the word
// "experience" wins over the first number of years in the text.
function parseExperience(text) {
  const s = String(text || '');
  const all = [...s.matchAll(/(?<![\d.])(\d{1,2}(?:\.\d+)?)\s*(?:\+|-|–|to)?\s*(\d{1,2}(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\b/gi)].map((m) => {
    const after = s.slice(m.index + m[0].length, m.index + m[0].length + 60);
    return {
      m,
      near: /experience|\bexp\b/i.test(`${s.slice(Math.max(0, m.index - 40), m.index).split(/[.;]/).pop()} ${after.split(/[.;\n]/)[0]}`), // same sentence
      company: /^\s*(old\b|of age|in business|of excellence|history)/i.test(after), // about the company, not the job
    };
  }).filter((x) => !x.company);
  const hit = all.find((x) => x.near) || all[0];
  if (!hit) return { min: null, max: null };
  const min = Number(hit.m[1]);
  const max = hit.m[2] ? Number(hit.m[2]) : null;
  return { min, max: max !== null && max >= min ? max : null };
}

// Indeed often guesses the pay period: "₹40,000 - ₹50,000 a year" is almost certainly per month.
// Its text is kept; such a row gets a flag instead of a yearly figure.
function salaryFields(s) {
  const pay = s || {};
  const [min, max] = [pay.min, pay.max].map((n) => (n > 0 ? n : null));
  if (min == null && max == null) return { salary: pay.text || 'Not shown', maxLpa: null, flag: '' };
  const salary = pay.text || `${[min, max].filter(Boolean).map(rupees).join(' - ')}${pay.type ? ` (${pay.type.toLowerCase()})` : ''}`;
  const top = max ?? min;
  const lpa = (yearly) => Math.round(yearly / 10000) / 10;
  if (pay.currency && pay.currency !== 'INR') return { salary, maxLpa: null, flag: '' };
  if (pay.type === 'YEARLY') return top < 100000 ? { salary, maxLpa: null, flag: 'suspect: likely monthly' } : { salary, maxLpa: lpa(top), flag: '' };
  return { salary, maxLpa: pay.type === 'MONTHLY' ? lpa(top * 12) : null, flag: '' };
}

// Without detail the row holds only what the results list says; the next run then tries the job again.
function toIndeedRow({ card = {}, detail = null, gone = false, apply = null, external = null, now = Date.now() }) {
  const d = detail || {};
  const url = jobUrl(card.jobkey);
  const title = d.title || card.title || '(title not found)';
  const ext = externalFacts(external, title, { headingLast: true });
  const sameJob = ext && ext.same ? ext : {};
  const applyType = detail ? (d.easyApply ? 'indeed' : d.applyStart ? 'external' : 'unknown') : card.easyApply ? 'indeed' : 'unknown';
  const externalUrl = applyType === 'external' ? (apply && apply.url) || d.applyStart : null;

  const description = htmlToText(detail ? d.descriptionHtml : card.snippet);
  let exp = parseExperience(description);
  if (exp.min == null) exp = parseExperience(sameJob.experience);
  const pay = detail && (d.salary.text || d.salary.min || d.salary.max) ? d.salary : card.salary || {};
  const { salary, maxLpa, flag } = salaryFields(pay);
  const tech = classifyTech([title, description, sameJob.description].filter(Boolean).join('\n'));
  const closed = gone || !!d.expired || !!card.expired;
  const place = d.location || card.location || sameJob.location || 'Not stated';
  const remote = (detail ? d.remote : card.remote) && !/remote/i.test(place);
  const posted = card.relativeTime || d.age;
  const jobTypes = (d.jobTypes || []).length ? d.jobTypes : card.jobTypes || [];

  return {
    applyType,
    applyUrl: applyType === 'indeed' ? url : externalUrl,
    row: {
      url, title, company: d.company || card.company || '', posted: posted || 'Not shown', minExp: exp.min ?? 'Not stated',
      frontend: techCell(tech.frontend), backend: techCell(tech.backend), tools: techCell(tech.tools),
      salary, maxLpa, location: remote ? `${place} (Remote)` : place,
      daysAgo: card.pubDate ? Math.max(0, Math.floor((now - Number(card.pubDate)) / DAY)) : parseRelativeDays(posted),
      notes: [gone ? 'UNAVAILABLE' : closed && 'CLOSED', !detail && !gone && 'From the results list only: open the job for full details', flag && `Salary ${flag}`, 'indeed.com'].filter(Boolean).join('. '),
      closed,
    },
    details: { // the extra columns
      status: gone ? 'unavailable' : !detail ? 'list only' : closed ? 'closed' : 'active',
      indeed_url: url, external_apply_url: externalUrl, indeed_job_key: card.jobkey, max_exp: exp.max, job_type: jobTypes.join(', '),
      salary_type: pay.type || '', salary_source: pay.source || '', salary_flag: flag, company_rating: card.companyRating || null,
      sponsored: card.sponsored ? 'Yes' : 'No', industry: sameJob.industry || '',
      external_title: (ext && ext.title) || '', external_location: (ext && ext.location) || '',
      external_experience: (ext && ext.experience) || '', external_salary: (ext && ext.salary) || '',
      external_status: ext ? ext.status : apply ? apply.status : applyType === 'external' ? 'Not read' : '',
      scraped_at: new Date(now).toISOString(),
    },
    raw: { card, detail, external },
    text: [description, sameJob.description].filter(Boolean).join('\n'), // for the skill check
  };
}

module.exports = { refusal, searchUrl, readCards, readDetail, resolveApplyStart, collect, read, parseExperience, salaryFields, toIndeedRow };
