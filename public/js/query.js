// The search text <-> its parts (keywords, place, how recent), for the New search panel.
// readQuery() follows parseQuery() in linkedin/linkedin-jobs.js, which every site's search uses;
// test/query.js checks that both read the same text the same way. No imports, so Node can test it.

const DAY = 86400;
const UNIT = { hour: 3600, day: DAY, week: 7 * DAY, month: 30 * DAY };
const TIME = /\s(?:posted\s+)?(?:(?:in|within|from|during)\s+)?(?:the\s+)?(?:last|past)\s+(?:(\d+)\s+)?(hour|day|week|month)s?(?=\s)/i;
const TODAY = /\s(?:posted\s+)?today(?=\s)/i;

// Choices for "Posted within". Naukri only offers 1, 3, 7, 15 and 30 days, so these fit every site.
export const WINDOWS = [
  { seconds: 0, label: 'Any time', words: '' },
  { seconds: DAY, label: 'Last 24 hours', words: 'last 24 hours' },
  { seconds: 3 * DAY, label: 'Last 3 days', words: 'last 3 days' },
  { seconds: 7 * DAY, label: 'Last 7 days', words: 'last 7 days' },
  { seconds: 15 * DAY, label: 'Last 15 days', words: 'last 15 days' },
  { seconds: 30 * DAY, label: 'Last 30 days', words: 'last 30 days' },
];

export function readQuery(text) {
  let s = ` ${text} `;
  let seconds = null;
  const m = s.match(TIME);
  if (m) { seconds = Number(m[1] || 1) * UNIT[m[2].toLowerCase()]; s = s.replace(TIME, ' '); } else if (TODAY.test(s)) { seconds = DAY; s = s.replace(TODAY, ' '); }
  let location = '';
  const loc = s.match(/^(.*)\sin\s+(.+?)\s*$/i); // the last " in ..." is the place
  if (loc) { s = loc[1]; location = loc[2]; }
  const keywords = s.replace(/\b(jobs?|posted)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return { keywords, location, seconds };
}

// "laravel php jobs in india posted in last 24 hours"
export function writeQuery({ keywords = '', location = '', seconds = null }) {
  const w = WINDOWS.find((x) => x.seconds === seconds && x.words);
  const when = w ? w.words : seconds ? `last ${Math.max(1, Math.round(seconds / DAY))} days` : '';
  return [keywords.trim() && `${keywords.trim()} jobs`, location.trim() && `in ${location.trim()}`, when && `posted in ${when}`].filter(Boolean).join(' ');
}

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRe = (t) => new RegExp(`(^|\\s)${esc(t.trim())}(?=\\s|$)`, 'i');
export const hasTerm = (keywords, t) => termRe(t).test(keywords);
export const addTerm = (keywords, t) => (hasTerm(keywords, t) ? keywords : `${keywords} ${t.trim()}`.trim());
export const dropTerm = (keywords, t) => keywords.replace(termRe(t), ' ').replace(/\s+/g, ' ').trim();
// Words that would change how the text is read: "in" starts the place, "jobs"/"posted"/"last" are dropped or read as time.
export const badTerm = (t) => /(^|\s)(in|jobs?|posted|last|past|today)(\s|$)/i.test(` ${t} `) || /[\u0000-\u001f]/.test(t) || t.trim().startsWith('-');
