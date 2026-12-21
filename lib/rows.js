// Turns the raw facts read from a job page into one Batch-6 style row.
const P = require('./parse');

function toRow(url, raw, today = new Date()) {
  const text = [raw.title, raw.skills, raw.description].join(' ');
  const tech = P.detectTech(text);
  const days = P.daysAgo(raw.posted, today);
  const exp = P.minExperience(raw.experience) ?? P.minExperience(raw.description);
  let location = raw.location || 'Not stated';
  if (raw.remote && !/remote/i.test(location)) location = location === 'Not stated' ? 'Remote' : `${location} (remote mentioned)`;
  const notes = [raw.source].filter(Boolean);
  if (raw.closed) notes.unshift('CLOSED');
  return {
    url,
    title: raw.title || '(title not found)',
    company: raw.company || '',
    posted: raw.posted ? (days != null && /^\d{4}-\d\d-\d\d$/.test(raw.posted) ? `${raw.posted}` : raw.posted) : 'Not shown',
    minExp: exp ?? 'Not stated',
    frontend: tech.frontend,
    backend: tech.backend,
    tools: tech.tools,
    salary: raw.salary || 'Not shown',
    location,
    maxLpa: P.maxLpa(raw.salary),
    daysAgo: days,
    notes: notes.join('. '),
    closed: !!raw.closed,
  };
}

module.exports = { toRow };
