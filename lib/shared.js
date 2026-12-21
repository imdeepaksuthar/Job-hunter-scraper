// Used by every site that is read with its own pages (Naukri, Indeed, Hirist):
// text helpers and the reader for company pages. Pages are only read; nothing is submitted.
const P = require('./parse');

// The site refused a visit or shows a security check. The run stops; rows already saved are kept.
class Blocked extends Error {}

// A public web address outside the job site itself (not this PC or the home network).
function isExternalUrl(u, jobSite = /(^|\.)naukri\.com$/i) {
  try {
    const x = new URL(u);
    if (!/^https?:$/.test(x.protocol) || jobSite.test(x.hostname)) return false;
    return !/^(localhost$|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[)/i.test(x.hostname);
  } catch { return false; }
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<(br|\/p|\/li|\/div|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&rsquo;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

const rupees = (n) => `₹${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const parseRelativeDays = (text) => P.daysAgo(text); // "30+ days ago" -> 30, "Just posted" -> 0, unknown -> null
const techCell = (list) => list.join(', ') || '—';

// "Location: Pune" on one line, or "Location" with the value on the next line.
const LABELS = ['location', 'job location', 'experience', 'salary', 'ctc', 'job type', 'employment type',
  'qualification', 'education', 'openings', 'vacancies', 'posted', 'key skills', 'skills', 'work mode',
  'date opened', 'work experience', 'city', 'state', 'industry'];
function extractLabeled(text) {
  const out = {};
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const bare = (l) => l.toLowerCase().replace(/\s*:$/, '');
  lines.forEach((line, i) => {
    const m = line.match(/^([A-Za-z ]{3,25}?)\s*[:\-–]\s*(.+)$/);
    const label = m ? m[1].toLowerCase().trim() : bare(line);
    if (!LABELS.includes(label) || out[label]) return;
    const value = m ? m[2] : lines[i + 1];
    if (value && value.length < 200 && !LABELS.includes(bare(value))) out[label] = value;
  });
  return out;
}

// Does the company page show this job, or only a general careers page?
function samePosition(title, pageTitle) {
  const words = (s) => String(s || '').toLowerCase().match(/[a-z0-9+#.]{2,}/g) || [];
  const want = [...new Set(words(title))].filter((w) => !/^(and|for|the|with|in|of|to|years?|yrs?|exp)$/.test(w));
  const have = new Set(words(pageTitle));
  return want.length > 0 && want.filter((w) => have.has(w)).length / want.length >= 0.5;
}

// ---------- company page of an external job (read only) ----------

function readExternalPage() { // runs in the page
  let posting = null;
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const j = JSON.parse(s.textContent);
      posting = posting || [].concat(j['@graph'] || j).find((x) => x && [].concat(x['@type']).includes('JobPosting')) || null;
    } catch { /* broken JSON on the page */ }
  }
  const h1 = document.querySelector('h1');
  const og = document.querySelector('meta[property="og:title"]');
  const heading = h1 ? h1.innerText.trim() : '';
  return { finalUrl: location.href, h1: heading, title: heading || (og && og.content) || document.title, ogTitle: (og && og.content) || '', docTitle: document.title, posting, text: (document.body ? document.body.innerText : '').slice(0, 20000) };
}

async function readExternal(browser, url) {
  const page = await browser.newPage();
  try {
    page.on('dialog', (d) => d.dismiss().catch(() => {}));
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForNetworkIdle({ idleTime: 800, timeout: 10000 }).catch(() => {}); // chat widgets may never go quiet
    return { httpStatus: res ? res.status() : null, ...(await page.evaluate(readExternalPage)) };
  } catch (e) {
    return { error: String(e.message || e).split('\n')[0].slice(0, 120) };
  } finally {
    await page.close().catch(() => {});
  }
}

// Page facts -> the "External ..." columns. JSON-LD first, then labelled lines.
// headingLast: some career pages put something else than the job in their main heading.
function externalFacts(ext, jobTitle, { headingLast = false } = {}) {
  if (!ext) return null;
  if (ext.error) return { status: `Failed: ${ext.error}` };
  if (ext.httpStatus >= 400) return { status: `Failed: HTTP ${ext.httpStatus}` };
  const p = ext.posting || {};
  const l = extractLabeled(ext.text);
  const places = [].concat(p.jobLocation || []).map((x) => ((x || {}).address || {}).addressLocality).filter(Boolean);
  const base = p.baseSalary || {};
  const pay = base.value || {};
  const paid = [pay.minValue ?? pay.value, pay.maxValue].filter(Boolean).join(' - ');
  const months = (p.experienceRequirements || {}).monthsOfExperience;
  const same = samePosition(jobTitle, [p.title, ext.h1, ext.ogTitle, ext.docTitle].filter(Boolean).join(' '));
  return {
    same,
    status: same ? 'Read' : 'Read (general page, may not be this job)',
    title: p.title || (headingLast && (ext.ogTitle || ext.docTitle)) || ext.title || '',
    location: places.join(', ') || l['job location'] || l.location || [l.city, l.state].filter(Boolean).join(', '),
    experience: (typeof p.experienceRequirements === 'string' && p.experienceRequirements) || (months ? `${Math.round(months / 12)} years` : '') || l.experience || l['work experience'] || '',
    salary: (paid && [base.currency, paid, pay.unitText && `/ ${String(pay.unitText).toLowerCase()}`].filter(Boolean).join(' ')) || l.salary || l.ctc || '',
    industry: l.industry || '',
    description: htmlToText(p.description),
    text: ext.text,
  };
}

module.exports = { Blocked, isExternalUrl, htmlToText, rupees, parseRelativeDays, techCell, extractLabeled, samePosition, readExternal, externalFacts };
