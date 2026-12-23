// Hirist (hirist.tech): job lists and job details from the site's own public data address,
// asked for from inside a normally opened hirist.tech page. Never signs in, applies or posts anything.
const { classifyTech } = require('../lib/tech');
const { Blocked, isExternalUrl, htmlToText, rupees, techCell, readExternal, externalFacts } = require('../lib/shared');
const { waitTurn } = require('../lib/pace');
const config = require('../config').hirist;

const API = 'https://gladiator.hirist.com';
const SITE = 'https://www.hirist.tech';
const HIRIST = /(^|\.)hirist\.(tech|com)$/i;
const DAY = 86400000;
const myTurn = () => waitTurn('hirist.tech', config.delayMs); // before every request; shared by all terminals

// ---------- reading ----------

async function openSession(browser) {
  await myTurn();
  const page = await browser.newPage();
  const res = await page.goto(`${SITE}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  if (res && res.status() >= 400) throw new Blocked(`Hirist refused its home page (HTTP ${res.status()}).`);
  return page;
}

async function ask(page, address) {
  for (let attempt = 1; ; attempt++) {
    await myTurn();
    let res;
    try {
      res = await page.evaluate(async (url) => {
        const r = await fetch(url, { credentials: 'omit', headers: { accept: 'application/json' } });
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* a web page instead of data */ }
        return { status: r.status, json };
      }, API + address);
    } catch (e) {
      if (attempt === 1) continue; // one retry when the connection fails
      throw new Blocked(`Hirist did not answer (${String(e.message).split('\n')[0]}).`);
    }
    if ([401, 403, 429].includes(res.status)) throw new Blocked(`Hirist refused the request (HTTP ${res.status}).`);
    if (!res.json) throw new Blocked(`Hirist sent something other than job data (HTTP ${res.status}), perhaps a security check.`);
    return res;
  }
}

// Hirist matches any single word: "laravel developer" returns every developer job.
// "developer" and "programmer" are therefore left out when another word remains.
function searchWords(keywords) {
  const short = keywords.replace(/,/g, ' ').replace(/\b(developers?|programmers?)\b/gi, ' ').replace(/\s+/g, ' ').trim(); // "PHP, Laravel" is searched as before: PHP Laravel
  return short || keywords;
}

const placeName = (s) => String(s || '').toLowerCase().replace(/bengaluru/g, 'bangalore').replace(/gurugram/g, 'gurgaon').replace(/bombay/g, 'mumbai').trim();
function placesOf(d) {
  const names = [...(d.locations || []).map((l) => l && l.name), ...String(d.otherLocation || '').split(',')].map((s) => String(s || '').trim()).filter(Boolean);
  return [...new Set(names)];
}
// The place is checked here, because Hirist's search has no known option for it.
function inPlace(d, location) {
  const want = placeName(location);
  if (!want || want === 'india') return true;
  const have = placesOf(d).map(placeName);
  if (/^(remote|work from home|wfh)$/.test(want)) return d.workFromHome === 1 || have.some((p) => /remote|work from home/.test(p));
  return have.some((p) => p.includes(want) || /anywhere in india/.test(p));
}

// request(address) -> { status, json }. Reads result pages until Hirist says there are no more.
async function searchAll(request, { words, days, maxPages, wanted = () => true, enough = Infinity }) {
  const found = new Map();
  for (const query of words) {
    for (let page = 0; page < maxPages; page++) {
      const { status, json } = await request(`/job/search?${new URLSearchParams({ query, page: String(page), posting: String(days), industry: '', size: '20' })}`);
      if (status !== 200) throw new Blocked(`Hirist could not run the search (HTTP ${status}).`);
      const items = json.data || [];
      for (const it of items) if (it && it.id && !found.has(String(it.id))) found.set(String(it.id), it);
      const useful = [...found.values()].filter(wanted).length;
      console.log(`  "${query}" page ${page + 1}: ${found.size} jobs found, ${useful} new and in the right place`);
      if (!json.hasMore || !items.length || useful >= enough) break;
    }
  }
  return [...found.values()];
}

async function collect(browser, q, opts, isKnown) {
  const page = await openSession(browser);
  const words = [...new Set([searchWords(q.keywords), ...(config.keywords || [])])];
  const days = q.seconds ? Math.ceil(q.seconds / 86400) : config.days;
  console.log(`Hirist: searching ${words.map((w) => `"${w}"`).join(', ')}, last ${days} day(s)`);
  const fits = (d) => inPlace(d, q.location);
  const isNew = (d) => !isKnown(`hirist:${d.id}`);
  const all = await searchAll((address) => ask(page, address), { words, days, maxPages: config.maxPages, enough: opts.max, wanted: (d) => fits(d) && isNew(d) });
  const right = all.filter(fits);
  const cards = right.filter(isNew).slice(0, opts.max).map((d) => ({ key: `hirist:${d.id}`, id: String(d.id), url: hiristUrl(d), item: d,
    title: String(d.title || d.jobdesignation || ''), text: (d.tags || []).map((t) => t.name).filter(Boolean).join(', ') }));
  return { total: right.length, cards, session: page };
}

async function read(browser, card, { followExternal = true }, page) {
  const { status, json } = await ask(page, `/job/detail?jobcode=${encodeURIComponent(card.id)}`);
  const d = json.data && json.data.id ? json.data : null;
  const link = d && d.applyUrl;
  if (link) console.log(`  note: Hirist gives an apply link for ${card.id}: ${link}`);
  const external = followExternal && isExternalUrl(link, HIRIST) ? await readExternal(browser, link) : null;
  return toHiristRow({ d, item: card.item, status, external });
}

// ---------- one table row ----------

function hiristUrl(d) {
  try { return SITE + new URL(d.jobDetailUrl).pathname; } catch { return `${SITE}/j/${d.id}`; }
}

// d: the job's details. item: the same job in the results list, used when the details could not be read.
function toHiristRow({ d, item, status, external = null, now = Date.now() }) {
  const gone = !d && status >= 400 && status < 500;
  const j = d || item || {};
  const url = hiristUrl(j);
  const externalUrl = isExternalUrl(j.applyUrl, HIRIST) ? j.applyUrl : null;
  const title = String(j.title || j.jobdesignation || '(title not found)').trim();
  const ext = externalFacts(external, title, { headingLast: true });
  const sameJob = ext && ext.same ? ext : {};

  const hidden = j.hideSal === 1 || (!j.minSal && !j.maxSal);
  const salary = hidden ? 'Not shown' : [j.minSal, j.maxSal].filter(Boolean).map((lpa) => rupees(Math.round(lpa * 100000))).join(' - ');
  const tags = [...(j.tags || [])].sort((a, b) => (b.isMandatory === true) - (a.isMandatory === true));
  const skills = [...new Set(tags.map((t) => t.name).filter(Boolean))];
  const description = htmlToText(j.introText || j.jobJdContent);
  const tech = classifyTech([title, skills.join(', '), description, sameJob.description].filter(Boolean).join('\n'));
  const created = Number(j.createdTimeMs) || null;
  const closed = gone || j.hasExpired === true || (j.active !== undefined && j.active !== 1) || (j.status !== undefined && j.status !== 1);
  const wfh = j.workFromHome === 1;
  const places = placesOf(j).join(', ') || sameJob.location || 'Not stated';

  return {
    applyType: externalUrl ? 'external' : 'hirist',
    applyUrl: externalUrl || url,
    row: {
      url, title, company: (j.companyData || {}).companyName || '',
      posted: created ? new Date(created).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : 'Not shown',
      minExp: j.min ?? 'Not stated',
      frontend: techCell(tech.frontend), backend: techCell(tech.backend), tools: techCell(tech.tools),
      salary, maxLpa: hidden ? null : j.maxSal || null,
      location: wfh && !/remote|work from home/i.test(places) ? `${places} (Remote)` : places,
      daysAgo: created ? Math.max(0, Math.floor((now - created) / DAY)) : null,
      notes: [gone ? 'UNAVAILABLE' : closed && 'CLOSED', !d && !gone && 'Full details not read yet', 'hirist.tech'].filter(Boolean).join('. '),
      closed,
    },
    details: { // the extra columns
      status: gone ? 'unavailable' : !d ? 'list only' : closed ? 'closed' : 'active',
      hirist_url: url, external_apply_url: externalUrl, hirist_job_id: String(j.id ?? ''), max_exp: j.max ?? null,
      applicants: typeof j.applicationCount === 'number' ? String(j.applicationCount) : '', // applyCount is "*****" when signed out
      recruiter_actions: typeof j.recruiterActionCount === 'number' ? j.recruiterActionCount : null,
      key_skills: skills.join(', '), work_from_home: wfh ? 'Yes' : 'No', company_rating: j.minRatingAb || null,
      crawled: [j.crawled && 'crawled', j.ats && 'ats'].filter(Boolean).join(', '), industry: sameJob.industry || '',
      external_title: (ext && ext.title) || '', external_location: (ext && ext.location) || '',
      external_experience: (ext && ext.experience) || '', external_salary: (ext && ext.salary) || '',
      external_status: ext ? ext.status : externalUrl ? 'Not read' : '',
      scraped_at: new Date(now).toISOString(),
    },
    raw: { api: d || null, item: item || null, external },
    text: [skills.join(', '), description, sameJob.description].filter(Boolean).join('\n'), // for the skill check
  };
}

module.exports = { HIRIST, searchWords, inPlace, placesOf, searchAll, ask, collect, read, hiristUrl, toHiristRow };
