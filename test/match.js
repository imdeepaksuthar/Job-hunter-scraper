// The skill check (lib/match.js): which skills a search names, which jobs are kept, and a whole run of the
// shared Indeed / Hirist runner against a pretend site. Opens no browser and no web page.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-match-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');
const { skillsIn, mentions } = require('../lib/tech');
const M = require('../lib/match');

let passed = 0;
const ok = (name) => { passed++; console.log(`ok - ${name}`); };

(async () => {
  // ---- the skills in the search text ----
  assert.deepStrictEqual(skillsIn('Laravel PHP CSS'), ['Laravel', 'PHP', 'CSS']);
  assert.deepStrictEqual(skillsIn('php laravel mysql'), ['PHP', 'Laravel', 'MySQL']);
  assert.deepStrictEqual(skillsIn('node js developer'), ['Node.js'], 'the longer name wins: not also JavaScript');
  assert.deepStrictEqual(skillsIn('reactjs and java script'), ['React', 'JavaScript']);
  assert.deepStrictEqual(skillsIn('React Native'), ['React Native']);
  assert.deepStrictEqual(skillsIn('full stack developer'), [], 'no technology named');
  ok('the skills are read from the search text, in the order typed');

  // ---- does a job text name a skill ----
  assert.ok(mentions('PHP', 'Strong PHP 8 and MySQL'));
  assert.ok(!mentions('PHP', 'CakePHP and phpunit'), 'part of another word is not PHP');
  assert.ok(mentions('CSS', 'HTML5, SCSS and Tailwind'), 'SCSS counts as CSS');
  assert.ok(!mentions('Java', 'JavaScript and TypeScript'), 'Java is not JavaScript');
  assert.ok(mentions('JavaScript', 'java script'), 'written as two words');
  assert.ok(!mentions('React', 'React Native apps'), 'React Native is not React');
  assert.ok(mentions('React', 'React and React Native'));
  ok('job texts are checked with the same rules as the tech columns');

  // ---- which jobs are kept ----
  const most = M.matcher('Laravel PHP CSS');
  assert.strictEqual(most.mode, 'most');
  const check = (m, title, text) => m.check(title, text);
  assert.deepStrictEqual(check(most, 'Backend Engineer', 'Laravel, PHP, MySQL'), { keep: true, found: ['Laravel', 'PHP'], missing: ['CSS'], score: 67 });
  assert.strictEqual(check(most, 'Frontend Developer', 'React, HTML, CSS').keep, false, '1 of 3, not in the title');
  assert.strictEqual(check(most, 'PHP Developer', 'Symfony').keep, true, 'one of them in the title');
  assert.strictEqual(check(most, 'Python Developer', 'Django, Flask').score, 0);
  assert.match(most.describe(), /at least 2 of Laravel, PHP, CSS, or one of them in the title/);
  const any = M.matcher('Laravel PHP CSS', 'any');
  assert.strictEqual(check(any, 'Frontend Developer', 'React, HTML, CSS').keep, true);
  const all = M.matcher('Laravel PHP CSS', 'all');
  assert.strictEqual(check(all, 'Laravel Developer', 'Laravel, PHP').keep, false, 'all: the title does not count');
  assert.strictEqual(check(all, 'Developer', 'Laravel, PHP, CSS3').keep, true);
  const off = M.matcher('Laravel PHP CSS', 'off');
  assert.deepStrictEqual([off.active, check(off, 'Python', 'Django').keep, off.columns(check(off, 'x', ''))], [false, true, {}]);
  const none = M.matcher('full stack developer');
  assert.deepStrictEqual([none.active, check(none, 'Python', '').keep], [false, true]);
  assert.match(none.describe(), /no known skill/);
  assert.strictEqual(M.matcher('laravel').describe(), 'Skill check: keeping jobs that name Laravel.');
  assert.throws(() => M.matcher('php', 'some'), /--match needs one of: most, any, all, off/);
  assert.notStrictEqual(M.matcher('php laravel', 'most').rule, M.matcher('php laravel', 'all').rule, 'a left-out job is remembered per rule');
  assert.deepStrictEqual([M.readCap(10, most), M.readCap(10, off)], [20, 10]);
  ok('most / any / all / off keep the right jobs; a search with no known skill keeps everything');

  // ---- --match reaches every site ----
  const { searchArgs } = require('../lib/start-search');
  const { plan } = require('../search-jobs');
  const args = searchArgs({ query: 'laravel php jobs', naukri: true, glassdoor: true, match: 'all' });
  assert.deepStrictEqual(args, ['laravel php jobs', '--naukri', '--glassdoor', '--match', 'all']);
  assert.throws(() => searchArgs({ query: 'php', naukri: true, match: 'rm -rf' }), (e) => e.status === 400);
  assert.deepStrictEqual(plan(args).map((p) => p.args), [['laravel php jobs', '--match', 'all'], ['laravel php jobs', '--match', 'all']]);
  assert.strictEqual(require('../naukri/naukri-jobs').parseArgs(['php', '--match', 'any']).match, 'any');
  assert.strictEqual(require('../glassdoor/glassdoor-jobs').parseArgs(['php', '--match', 'off'], require('../config').glassdoor).match, 'off');
  assert.strictEqual(require('../lib/search-run').parseArgs(['php'], require('../config').indeed).match, 'most');
  assert.throws(() => require('../lib/search-run').parseArgs(['php', '--match', 'x'], require('../config').indeed), /--match/);
  ok('New search passes --match to every site, and a wrong value is refused');

  // ---- a whole run (shared by Indeed and Hirist) against a pretend site ----
  const puppeteer = require('puppeteer');
  puppeteer.launch = async () => ({ connected: true, process: () => null, close: async () => {} });
  const { run } = require('../lib/search-run');
  const JOBS = {
    1: { title: 'Laravel Developer', text: 'Laravel, PHP, MySQL, CSS' },
    2: { title: 'Python Developer', text: 'Django, Flask' },
    3: { title: 'Software Engineer', text: 'PHP, CSS, jQuery' },
    4: { title: 'Backend Engineer', text: 'Java, Spring Boot' },
    5: { title: 'Web Developer', text: 'HTML, CSS, React' },
  };
  const job = (id, status = 'active') => ({
    row: { url: `https://example.test/${id}`, title: JOBS[id].title, company: `Co ${id}`, posted: 'today', minExp: 1, frontend: '—', backend: '—', tools: '—', salary: 'Not shown', location: 'Pune', daysAgo: 0, notes: '', closed: false },
    details: { status }, raw: null, applyType: 'indeed', applyUrl: null, text: JOBS[id].text,
  });
  const asked = { max: [], read: [] };
  const site = {
    id: 'indeed',
    config: { ...require('../config').indeed, maxJobs: 2 },
    async collect(browser, q, opts, isKnown) {
      asked.max.push(opts.max);
      // Job 3's list entry already names PHP and CSS; job 2's names Python only.
      const cards = [2, 4, 1, 3, 5].filter((id) => !isKnown(`indeed:${id}`)).map((id) => ({ key: `indeed:${id}`, url: `https://example.test/${id}`, title: JOBS[id].title, listJob: id === 2 || id === 3 ? { ...job(id, 'list only'), text: JOBS[id].text } : undefined }));
      return { total: cards.length, cards: cards.slice(0, opts.max) };
    },
    async read(browser, card) { asked.read.push(card.key); return job(Number(card.key.split(':')[1])); },
  };
  const quiet = console.log;
  const said = [];
  console.log = (...a) => said.push(a.join(' '));
  try { await run(site, ['laravel php css jobs', '--max', '2']); } finally { console.log = quiet; }
  assert.deepStrictEqual(asked.max, [4], 'twice --max is looked at: 2, 4, 1 and 3, not 5');
  // Title and list entry first: 1 (Laravel in the title), 3 (its list entry names PHP and CSS); then the site's order.
  assert.deepStrictEqual(asked.read, ['indeed:1', 'indeed:3'], 'stops at 2 matching jobs');
  let rows = db.listJobs().map((j) => [j.key, j.status, j.match_score, j.matched_skills, j.missing_skills]).sort();
  assert.deepStrictEqual(rows, [['indeed:1', 'active', 100, 'Laravel, PHP, CSS', ''], ['indeed:3', 'active', 67, 'PHP, CSS', 'Laravel']]);
  assert.ok(said.some((l) => /Skill check: keeping jobs that name at least 2 of Laravel, PHP, CSS/.test(l)));
  ok('a run reads the likeliest jobs first and stops at --max matching jobs');

  // The next run reads the rest: 2 and 4 are left out, 5 (CSS only) too, and they are remembered.
  said.length = 0; asked.read.length = 0;
  console.log = (...a) => said.push(a.join(' '));
  try { await run(site, ['laravel php css jobs', '--max', '2']); } finally { console.log = quiet; }
  assert.deepStrictEqual(asked.read, ['indeed:2', 'indeed:4', 'indeed:5']);
  assert.deepStrictEqual(db.listJobs().map((j) => j.key).sort(), ['indeed:1', 'indeed:3'], 'nothing left out is saved, not even from the list');
  assert.ok(said.some((l) => /left out, names none of Laravel, PHP, CSS: Python Developer/.test(l)));
  assert.ok(said.some((l) => /left out, names only CSS: Web Developer/.test(l)));
  const w = db.listWorkers().find((x) => x.kind === 'indeed search' && x.status === 'finished' && /left out/.test(x.message || ''));
  assert.match(w.message, /3 left out by the skill check/);
  ok('jobs naming too few skills are left out and the run says how many');

  // A third run of the same search opens none of them again; a search for other skills does.
  asked.read.length = 0;
  console.log = () => {};
  try {
    await run(site, ['laravel php css jobs', '--max', '2']);
    assert.deepStrictEqual(asked.read, [], 'the same search does not read them again');
    await run(site, ['python jobs', '--max', '5']);
    assert.deepStrictEqual(asked.read, ['indeed:2', 'indeed:4', 'indeed:5'], 'another search reads them');
  } finally { console.log = quiet; }
  rows = db.listJobs().map((j) => [j.key, j.match_score]).sort();
  assert.deepStrictEqual(rows, [['indeed:1', 100], ['indeed:2', 100], ['indeed:3', 67]]);
  ok('a left-out job is skipped by the same search only');

  // ---- the export carries the three skill-check columns ----
  const sheet = require('../lib/sheet');
  const csv = sheet.toCsv(sheet.prepare(db.listJobs(), {}));
  assert.ok(csv.split('\r\n')[0].endsWith('"Skill Match %","Matched Skills","Missing Skills"'));
  assert.ok(csv.includes('"67","PHP, CSS","Laravel"\r\n'), 'job 3: 67%, names PHP and CSS, misses Laravel');
  ok('Excel and CSV exports have Skill Match %, Matched Skills and Missing Skills');

  console.log(`All skill-check tests passed (${passed})`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
