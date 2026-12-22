// Glassdoor page facts -> one clean record for glassdoor-store.js. Pure functions: no browser, no database.
// The record does not depend on how the facts were fetched, so a licensed job API can feed the same store.
const { classifyTech } = require('../lib/tech');
const { htmlToText, rupees, techCell } = require('../lib/shared');
const { parseExperience } = require('../indeed/indeed-pages');

const HOUR = 3600000;
const PER_YEAR = { YEAR: 1, MONTH: 12, WEEK: 52, DAY: 260, HOUR: 2080 };
const UNIT_ALIASES = { YEARLY: 'YEAR', ANNUAL: 'YEAR', ANNUALLY: 'YEAR', MONTHLY: 'MONTH', WEEKLY: 'WEEK', DAILY: 'DAY', HOURLY: 'HOUR' };
const TOO_HIGH = 2e7; // ₹2 crore a year
const COUNTRY = { IN: 'India', IND: 'India' }; // country codes Glassdoor India uses; others are kept as written

const clean = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\s+/g, ' ').trim();

// "970 Laravel jobs in India" -> 970. No number -> null.
function countFromTitle(text) {
  const m = clean(text).match(/^(\d[\d,]*)\b/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

// Card age: "9h" / "24h" -> today, "3d" -> 3 days, "30d+" -> 30 or more days.
function parseAge(text) {
  const s = clean(text).toLowerCase();
  let m;
  if ((m = s.match(/^(\d{1,3})\s*h$/))) {
    const h = Number(m[1]);
    return { hours: h, daysAgo: h <= 24 ? 0 : Math.floor(h / 24), posted: `${h} hour${h === 1 ? '' : 's'} ago` };
  }
  if (/^<\s*1\s*h$/.test(s)) return { hours: 0, daysAgo: 0, posted: 'Less than an hour ago' };
  if ((m = s.match(/^(\d{1,3})\s*d(\+)?$/))) {
    const d = Number(m[1]);
    return { hours: d * 24, daysAgo: d, posted: m[2] ? `${d}+ days ago` : `${d} day${d === 1 ? '' : 's'} ago`, orMore: !!m[2] };
  }
  return null;
}

// The age from JSON-LD datePosted, when the card did not show one.
function ageFromDate(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t) || t > now + HOUR) return null;
  const hours = Math.max(0, Math.floor((now - t) / HOUR));
  if (hours < 24) return { hours, daysAgo: 0, posted: hours ? `${hours} hour${hours === 1 ? '' : 's'} ago` : 'Less than an hour ago' };
  const d = Math.floor(hours / 24);
  return { hours, daysAgo: d, posted: `${d} day${d === 1 ? '' : 's'} ago` };
}

// Is a job of this age inside the search window? A "1d" job is older than 24 hours, so it is left out
// of a 24-hour search. Unknown ages are kept only when Glassdoor itself applied the date filter.
function inWindow(age, seconds, { siteFiltered }) {
  if (!seconds) return true;
  if (!age) return siteFiltered;
  const windowHours = seconds / 3600;
  if (age.orMore) return false;
  return age.daysAgo === 0 ? age.hours <= windowHours : age.hours < windowHours; // "24h" fits 24 hours, "1d" does not
}

// ---------- salary ----------

const unitOf = (u) => { const s = clean(u).toUpperCase(); return PER_YEAR[s] ? s : UNIT_ALIASES[s] || null; };
const plain = (n) => Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = (cur, n) => (cur === 'INR' ? rupees(n) : cur ? `${cur} ${plain(n)}` : plain(n));
const range = (cur, lo, hi) => (lo != null && hi != null && lo !== hi ? `${money(cur, lo)} - ${money(cur, hi)}` : money(cur, hi ?? lo));

// "₹4L - ₹9L (Employer est.)", "₹25T - ₹30T", "₹25,000 - ₹30,000 /mo" -> amounts, currency, period, who estimated it.
function parseSalaryText(text) {
  const s = clean(text);
  if (!s) return null;
  const amounts = [...s.matchAll(/(₹|INR|\$|USD|€|EUR|£|GBP)?\s*(\d[\d,]*(?:\.\d+)?)\s*(Cr|L|Lakh|T|K)?\b/gi)].map((m) => {
    const unit = (m[3] || '').toLowerCase();
    const n = Number(m[2].replace(/,/g, '')) * (unit === 'cr' ? 1e7 : unit === 'l' || unit === 'lakh' ? 1e5 : unit === 't' || unit === 'k' ? 1e3 : 1);
    return { n, sym: m[1] || '' };
  }).filter((a) => a.n > 0);
  if (!amounts.length) return null;
  const sym = (amounts.find((a) => a.sym) || {}).sym || '';
  const currency = /₹|INR/i.test(sym) ? 'INR' : /\$|USD/i.test(sym) ? 'USD' : /€|EUR/i.test(sym) ? 'EUR' : /£|GBP/i.test(sym) ? 'GBP' : null;
  const unit = /\/\s*hr\b|per hour|an hour|hourly/i.test(s) ? 'HOUR' : /\/\s*mo\b|per month|a month|monthly/i.test(s) ? 'MONTH'
    : /\/\s*(yr|year)\b|per (year|annum)|a year|yearly|annual/i.test(s) ? 'YEAR' : /\/\s*day\b|per day|a day|daily/i.test(s) ? 'DAY' : /per week|a week|weekly/i.test(s) ? 'WEEK' : null;
  return { min: amounts[0].n, max: amounts.length > 1 ? amounts[1].n : null, currency, unit };
}

function salarySource(cardText) {
  const s = clean(cardText);
  if (/employer/i.test(s)) return 'Employer provided';
  if (/glassdoor/i.test(s)) return 'Glassdoor estimate';
  return '';
}

/*
 * baseSalary: JSON-LD MonetaryAmount ({ currency, value: { minValue, maxValue | value, unitText } }), or null.
 * cardText: the search card's salary text, or ''.
 * -> { salary, maxLpa, salaryType, salarySource, salaryFlag }
 */
function salaryFields(baseSalary, cardText = '') {
  const v = (baseSalary && typeof baseSalary === 'object' && (typeof baseSalary.value === 'object' ? baseSalary.value : { value: baseSalary.value })) || null;
  const num = (x) => { const n = Number(String(x ?? '').replace(/,/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
  let pay = null;
  if (v && (num(v.minValue) || num(v.maxValue) || num(v.value))) {
    const lo = num(v.minValue) ?? num(v.value);
    const hi = num(v.maxValue) ?? null;
    pay = { min: lo ?? hi, max: lo != null ? hi : null, currency: clean(baseSalary.currency || v.currency).toUpperCase() || null, unit: unitOf(v.unitText || baseSalary.unitText) };
  } else {
    pay = parseSalaryText(cardText);
  }
  const source = salarySource(cardText);
  if (!pay) return { salary: 'Not shown', maxLpa: null, salaryType: '', salarySource: '', salaryFlag: '' };
  const lo = pay.min; const hi = pay.max != null && pay.max >= pay.min ? pay.max : null;
  const flags = [pay.currency ? pay.currency !== 'INR' && `Not INR (${pay.currency})` : 'Currency not shown', !pay.unit && 'Pay period unknown'].filter(Boolean);
  if (!pay.unit) return { salary: `${range(pay.currency, lo, hi)} (pay period not shown)`, maxLpa: null, salaryType: '', salarySource: source, salaryFlag: flags.join('; ') };
  const k = PER_YEAR[pay.unit];
  const yLo = lo * k; const yHi = hi != null ? hi * k : null;
  if (pay.currency !== 'INR') return { salary: `${range(pay.currency, yLo, yHi)} a year`, maxLpa: null, salaryType: pay.unit, salarySource: source, salaryFlag: flags.join('; ') };
  const top = yHi ?? yLo;
  if (top > TOO_HIGH) {
    return { salary: range('INR', yLo, yHi), maxLpa: null, salaryType: pay.unit, salarySource: source, salaryFlag: `Above ₹2 crore a year when counted per ${pay.unit.toLowerCase()}: the pay period looks wrong` };
  }
  return { salary: range('INR', yLo, yHi), maxLpa: Math.round(top / 1e4) / 10, salaryType: pay.unit, salarySource: source, salaryFlag: '' };
}

// ---------- experience, location, other fields ----------

// The description first. JSON-LD monthsOfExperience is often "0" even for senior jobs, so 0 means unknown.
function experience(description, requirements) {
  const fromText = parseExperience(description);
  if (fromText.min != null) return fromText;
  if (typeof requirements === 'string') return parseExperience(requirements);
  const months = Number((requirements || {}).monthsOfExperience);
  if (Number.isFinite(months) && months > 0) return { min: Math.round((months / 12) * 10) / 10, max: null };
  return { min: null, max: null };
}

const isRemoteType = (t) => [].concat(t || []).some((x) => /telecommute|remote/i.test(String(x)));
function location(jobLocation, jobLocationType, cardLocation) {
  const card = clean(cardLocation);
  if (isRemoteType(jobLocationType) || /^remote$/i.test(card)) return { location: 'Remote', workFromHome: 'Yes' };
  const places = [].concat(jobLocation || []).map((l) => {
    const a = (l && l.address) || {};
    const country = typeof a.addressCountry === 'object' ? clean((a.addressCountry || {}).name) : clean(a.addressCountry);
    const parts = [clean(a.addressLocality), clean(a.addressRegion), COUNTRY[country.toUpperCase()] || country].filter(Boolean);
    return parts.filter((p, i) => parts.findIndex((x) => x.toLowerCase() === p.toLowerCase()) === i).join(', ');
  }).filter(Boolean);
  const unique = [...new Set(places)];
  if (unique.length) return { location: unique.join('; '), workFromHome: unique.some((p) => /^remote\b/i.test(p)) ? 'Yes' : '' };
  return { location: card, workFromHome: '' };
}

const titleCase = (s) => clean(s).replace(/[_-]+/g, ' ').toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const employmentType = (t) => [...new Set([].concat(t || []).map(titleCase).filter(Boolean))].join(', ');

function companyRating(text) {
  const m = clean(text).match(/^(\d(?:\.\d+)?)\b/);
  const n = m ? Number(m[1]) : NaN;
  return n >= 0 && n <= 5 ? n : null;
}

function uniqueList(items) {
  const seen = new Set();
  return items.map(clean).filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()));
}

// JSON-LD descriptions are HTML, sometimes HTML-escaped once more.
function descriptionText(html) {
  let s = String(html || '');
  if (/&lt;\/?[a-z]/i.test(s)) s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
  return htmlToText(s);
}

// The clean job address: the title link's path plus ?jl=<id>. Null for links that go through /partner/.
function jobUrl(href, id, origin) {
  try {
    const u = new URL(href, origin);
    if (u.origin !== new URL(origin).origin || u.pathname.startsWith('/partner/') || !/^\d+$/.test(String(id))) return null;
    return `${u.origin}${u.pathname}?jl=${id}`;
  } catch { return null; }
}

// Card id: data-jobid, else the jl= of its link.
function cardId(card) {
  const id = clean(card.id);
  if (/^\d{1,20}$/.test(id)) return id;
  try { const jl = new URL(card.href).searchParams.get('jl'); return /^\d{1,20}$/.test(jl || '') ? jl : null; } catch { return null; }
}

const matches = (re, ...texts) => re.test(texts.filter(Boolean).join('\n'));

/*
 * card: what the search page showed ({ id, title, href, company, rating, location, salary, age })
 * job:  what the job page showed ({ posting, easyApply, skills }) or null when it was not read
 * -> the record glassdoor-store.js saves (see its validate() for every field)
 */
function toRecord({ card, job = null, url, now = Date.now() }) {
  const p = (job && job.posting) || {};
  const org = typeof p.hiringOrganization === 'object' ? p.hiringOrganization || {} : { name: p.hiringOrganization };
  const title = clean(p.title) ? descriptionText(p.title) : clean(card.title);
  const company = clean(org.name) || clean(card.company);
  const description = descriptionText(p.description);
  const skills = uniqueList([...((job && job.skills) || []), ...[].concat(typeof p.skills === 'string' ? p.skills.split(',') : [])]);
  const age = parseAge(card.age) || ageFromDate(p.datePosted, now);
  const exp = job ? experience(description, p.experienceRequirements) : { min: null, max: null };
  const pay = salaryFields(job ? p.baseSalary : null, card.salary);
  const place = location(p.jobLocation, p.jobLocationType, card.location);
  const tech = classifyTech([title, description, skills.join(', ')].filter(Boolean).join('\n'));
  return {
    glassdoorJobId: cardId(card),
    url,
    title,
    company,
    applyType: job ? (job.easyApply ? 'EASY' : 'EXTERNAL') : '',
    posted: age ? age.posted : '',
    daysAgo: age ? age.daysAgo : null,
    minExp: exp.min,
    maxExp: exp.max,
    frontend: techCell(tech.frontend),
    backend: techCell(tech.backend),
    tools: techCell(tech.tools),
    salary: pay.salary,
    maxLpa: pay.maxLpa,
    salaryType: pay.salaryType,
    salarySource: pay.salarySource,
    salaryFlag: pay.salaryFlag,
    location: place.location,
    workFromHome: place.workFromHome,
    keySkills: skills.join(', '),
    employmentType: employmentType(p.employmentType),
    companyRating: companyRating(card.rating),
    status: job ? 'active' : 'list only',
    scrapedAt: new Date(now).toISOString(),
    description,
  };
}

module.exports = { clean, countFromTitle, parseAge, ageFromDate, inWindow, parseSalaryText, salaryFields, experience, location, employmentType, companyRating, descriptionText, jobUrl, cardId, matches, toRecord, PER_YEAR };
