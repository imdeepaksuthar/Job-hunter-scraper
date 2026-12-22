// Job hunting without automatic reading: opens a site's own search in your normal browser,
// and saves a job from the details you copied yourself. Nothing here visits a job site.
const db = require('./db');
const P = require('./parse');
const { toRow } = require('./rows');

const fail = (status, message) => Object.assign(new Error(message), { status });

// "laravel jobs posted in last week in india" -> the address of that search on the site.
function searchAddress(site, text) {
  const { parseQuery, searchUrl } = require('../linkedin/linkedin-jobs'); // loaded only when first used, it is slow to load
  const q = parseQuery(String(text || '').slice(0, 200));
  if (site === 'linkedin') return searchUrl(q);
  if (site === 'naukri') return require('../naukri/naukri-pages').searchUrl(q);
  if (site === 'indeed') return require('../indeed/indeed-pages').searchUrl(q);
  if (site === 'hirist') return 'https://www.hirist.tech/'; // Hirist's terms ask to link to its home page only
  if (site === 'glassdoor') return require('../glassdoor/glassdoor-pages').searchUrl(q);
  throw fail(404, 'Unknown site.');
}

function addJob(form = {}) {
  const text = (k, longest) => String(form[k] ?? '').trim().slice(0, longest);
  let host;
  try {
    const u = new URL(text('url', 2000));
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    host = u.hostname.replace(/^www\./, '');
  } catch { throw fail(400, 'Paste the full job link, starting with https://'); }
  const raw = { title: text('title', 300), company: text('company', 200), location: text('location', 200), posted: text('posted', 40), salary: text('salary', 100), description: text('description', 30000), source: host };
  if (!raw.title) throw fail(400, 'Type the job title.');
  raw.remote = P.isRemote(`${raw.title} ${raw.location}`);
  const url = text('url', 2000);
  const key = P.jobKey(url);
  if (db.hasJob(key)) throw fail(409, 'This job is already in the table.');
  db.saveJob(toRow(url, raw), { key, source: host, list: text('list', 60) || null });
  return { ok: true, key };
}

module.exports = { searchAddress, addJob };
