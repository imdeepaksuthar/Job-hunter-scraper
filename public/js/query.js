// The search text <-> its parts (keywords, place, how recent), for the New search panel.
// readQuery() follows parseQuery() in linkedin/linkedin-jobs.js, which every site's search uses;
// test/query.js checks that both read the same text the same way. No imports, so Node can test it.

const DAY = 86400;

// How recent: the same as readTime() in linkedin/linkedin-jobs.js. -> { seconds, rest }
function readTime(s) {
  const U = '(hours?|hrs?|h|days?|weeks?|wks?|months?)';
  const PRE = '\\s(?:posted\\s+)?(?:(?:in|within|from|during)\\s+)?(?:the\\s+)?';
  const unit = (u) => ({ h: 3600, d: 86400, w: 7 * 86400, m: 30 * 86400 })[u.toLowerCase()[0]];
  const WORDS = { today: 1, yesterday: 2, 'this week': 7, 'this month': 30 };
  const tries = [
    [new RegExp(PRE + '(?:last|past)\\s+(?:(\\d+)\\s*)?' + U + '(?=\\s)', 'i'), (m) => Number(m[1] || 1) * unit(m[2])],
    [new RegExp('\\s(?:posted\\s+(?:(?:in|within|from|during)\\s+)?|(?:in|within|from|during)\\s+)(?:the\\s+)?(\\d+)\\s*' + U + '(?=\\s)', 'i'), (m) => Number(m[1]) * unit(m[2])],
    [new RegExp('\\s(\\d+)\\s*' + U + '\\s*$', 'i'), (m) => Number(m[1]) * unit(m[2])],
    [/\s(?:posted\s+)?(today|yesterday|this\s+week|this\s+month)(?=\s)/i, (m) => WORDS[m[1].toLowerCase().replace(/\s+/, ' ')] * 86400],
  ];
  for (const [re, secs] of tries) {
    const m = s.match(re);
    if (m && secs(m) > 0) return { seconds: secs(m), rest: s.replace(re, ' ') };
  }
  return { seconds: null, rest: s };
}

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
  const time = readTime(` ${text} `);
  const seconds = time.seconds;
  let s = time.rest;
  let location = '';
  const loc = s.match(/^(.*)\sin\s+(.+?)\s*$/i); // the last " in ..." is the place
  if (loc) { s = loc[1]; location = loc[2]; }
  const keywords = s.replace(/\b(jobs?|posted)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return { keywords, location, seconds };
}

// "laravel php jobs in india posted in last 24 hours"
export function writeQuery({ keywords = '', location = '', seconds = null }) {
  const w = WINDOWS.find((x) => x.seconds === seconds && x.words);
  const when = w ? w.words : !seconds ? '' : seconds % DAY === 0 ? `last ${seconds / DAY} days` : `last ${Math.max(1, Math.round(seconds / 3600))} hours`.replace(/^last 1 hours$/, 'last 1 hour');
  return [keywords.trim() && `${keywords.trim()} jobs`, location.trim() && `in ${location.trim()}`, when && `posted in ${when}`].filter(Boolean).join(' ');
}

const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const termRe = (t) => new RegExp(`(^|[\\s,])${esc(t.trim())}(?=[\\s,]|$)`, 'i');
export const hasTerm = (keywords, t) => termRe(t).test(keywords);

// A part made only of picked skills ("PHP Laravel") is split into them; any other part stays as typed.
function splitPills(part, pills) {
  const sorted = [...pills].map((p) => p.trim()).filter(Boolean).sort((a, b) => b.length - a.length);
  const out = [];
  let rest = part;
  while (rest) {
    const p = sorted.find((x) => rest.toLowerCase().startsWith(x.toLowerCase()) && (rest.length === x.length || rest[x.length] === ' '));
    if (!p) return [part];
    out.push(rest.slice(0, p.length));
    rest = rest.slice(p.length).trim();
  }
  return out;
}

// "css,  PHP Laravel" -> "CSS, PHP, Laravel" (when PHP and Laravel are pills): one comma list, no empty parts.
export function skillList(keywords, pills = []) {
  return keywords.split(',').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean).flatMap((x) => splitPills(x, pills)).join(', ');
}
export const addTerm = (keywords, t, pills = []) => skillList(hasTerm(keywords, t) ? keywords : [keywords.trim(), t.trim()].filter(Boolean).join(', '), pills);
export const dropTerm = (keywords, t, pills = []) => skillList(keywords.replace(termRe(t), '$1'), pills);
// Words that would change how the text is read: "in" starts the place, "jobs"/"posted"/"last" are dropped or read as time.
export const badTerm = (t) => /(^|\s)(in|jobs?|posted|last|past|today)(\s|$)/i.test(` ${t} `) || /[\u0000-\u001f]/.test(t) || t.trim().startsWith('-');
