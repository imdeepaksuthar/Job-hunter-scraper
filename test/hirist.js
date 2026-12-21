// Tests for the Hirist source that need no browser and no internet.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hirist-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const config = require('../config');
config.hirist.delayMs = [1, 1]; // no waiting in tests
const db = require('../lib/db');
const sheet = require('../lib/sheet');
const H = require('../hirist/hirist-api');
const { Blocked, isExternalUrl } = require('../lib/shared');
const { plan } = require('../search-jobs');
const { searchArgs } = require('../lib/start-search');

const NOW = Date.parse('2026-12-21T16:00:00+05:30');
const job = (over = {}) => ({
  id: 1689797, title: 'Senior PHP/Laravel Developer ', min: 5, max: 7, minSal: 12, maxSal: 24, hideSal: 0, status: 1, active: 1, hasExpired: false,
  locations: [{ id: 2, name: 'Mumbai' }], otherLocation: '', tags: [{ name: 'MySQL', isMandatory: false }, { name: 'PHP', isMandatory: true }, { name: 'Laravel', isMandatory: true }],
  introText: '<p>Build <b>REST APIs</b> with Docker</p>', createdTimeMs: 1797333810495, applicationCount: 180, applyCount: '*****', recruiterActionCount: 14, workFromHome: 0,
  companyData: { companyName: 'Kaam.com' }, minRatingAb: 3.8, crawled: 0, ats: 0, applyUrl: '', jobDetailUrl: 'https://www.hirist.com/j/senior-phplaravel-developer-1689797', ...over,
});
const row = (over, more = {}) => H.toHiristRow({ d: job(over), status: 200, now: NOW, ...more });

(async () => {
  for (const u of ['https://www.hirist.com/j/x', 'https://hirist.tech/a', 'https://gladiator.hirist.com', '', undefined]) assert.strictEqual(isExternalUrl(u, H.HIRIST), false, String(u));
  assert.strictEqual(isExternalUrl('https://careers.example.com/1', H.HIRIST), true);

  // the job from the acceptance list
  const a = row();
  assert.deepStrictEqual([a.row.title, a.row.company, a.row.minExp, a.row.salary, a.row.maxLpa, a.row.location, a.row.posted, a.row.daysAgo],
    ['Senior PHP/Laravel Developer', 'Kaam.com', 5, '₹1,200,000.00 - ₹2,400,000.00', 24, 'Mumbai', '15 Dec 2026', 5]);
  assert.deepStrictEqual([a.applyType, a.applyUrl], ['hirist', 'https://www.hirist.tech/j/senior-phplaravel-developer-1689797']);
  assert.deepStrictEqual([a.row.backend, a.row.tools], ['PHP, Laravel, REST APIs', 'MySQL, Docker']);
  assert.deepStrictEqual([a.details.max_exp, a.details.applicants, a.details.recruiter_actions, a.details.key_skills, a.details.work_from_home, a.details.company_rating, a.details.crawled, a.details.status],
    [7, '180', 14, 'PHP, Laravel, MySQL', 'No', 3.8, '', 'active']);

  // hidden pay, places, apply links, closed jobs
  for (const over of [{ hideSal: 1 }, { minSal: 0, maxSal: 0 }]) assert.deepStrictEqual([row(over).row.salary, row(over).row.maxLpa], ['Not shown', null]);
  assert.strictEqual(row({ otherLocation: 'Pune, Mumbai , ', workFromHome: 1 }).row.location, 'Mumbai, Pune (Remote)');
  assert.strictEqual(row({ crawled: 1, ats: 1 }).applyType, 'hirist'); assert.strictEqual(row({ crawled: 1, ats: 1 }).details.crawled, 'crawled, ats');
  const ext = row({ applyUrl: 'https://careers.example.com/1' }, { external: { httpStatus: 200, h1: 'Senior PHP/Laravel Developer', title: 'x', ogTitle: '', docTitle: 'Job', text: 'City\nPune', posting: null } });
  assert.deepStrictEqual([ext.applyType, ext.applyUrl, ext.details.external_location, ext.details.external_status, ext.row.location], ['external', 'https://careers.example.com/1', 'Pune', 'Read', 'Mumbai']);
  for (const over of [{ hasExpired: true }, { active: 0 }, { status: 2 }]) assert.deepStrictEqual([row(over).row.closed, row(over).details.status], [true, 'closed']);
  const gone = H.toHiristRow({ d: null, item: job(), status: 404 }); assert.deepStrictEqual([gone.details.status, gone.row.closed], ['unavailable', true]);
  const later = H.toHiristRow({ d: null, item: job({ active: undefined }), status: 500 }); assert.deepStrictEqual([later.details.status, later.row.closed], ['list only', false]);

  // search words and place
  assert.deepStrictEqual(['laravel developer', 'full stack developers', 'developer', 'data engineer'].map(H.searchWords), ['laravel', 'full stack', 'developer', 'data engineer']);
  const at = (...names) => ({ locations: names.map((name) => ({ name })) });
  assert.ok(H.inPlace(at('Mumbai'), 'india') && H.inPlace(at('Mumbai'), '') && H.inPlace(at('Bangalore/Karnataka'), 'Bengaluru') && H.inPlace(at('Anywhere in India/Multiple Locations'), 'ahmedabad'));
  assert.ok(!H.inPlace(at('Mumbai'), 'ahmedabad') && !H.inPlace(at('Mumbai'), 'remote') && H.inPlace({ ...at('Mumbai'), workFromHome: 1 }, 'remote'));

  // paging stops when Hirist says there is no more, and at the limits
  const log = console.log; console.log = () => {};
  const pages = (list) => { const asked = []; return [asked, async (address) => { asked.push(address); const i = Number(new URLSearchParams(address.split('?')[1]).get('page')); return { status: 200, json: list[i] }; }]; };
  const three = [{ data: [{ id: 1 }, { id: 2 }], hasMore: true }, { data: [{ id: 2 }, { id: 3 }], hasMore: false }, { data: [{ id: 4 }], hasMore: false }];
  let [asked, request] = pages(three);
  assert.deepStrictEqual((await H.searchAll(request, { words: ['php'], days: 7, maxPages: 5 })).map((d) => d.id), [1, 2, 3]);
  assert.strictEqual(asked.length, 2); assert.ok(asked[0].startsWith('/job/search?query=php&page=0&posting=7'));
  [asked, request] = pages(three); await H.searchAll(request, { words: ['php'], days: 7, maxPages: 5, enough: 2 }); assert.strictEqual(asked.length, 1);
  [asked, request] = pages(three); await H.searchAll(request, { words: ['php'], days: 7, maxPages: 1 }); assert.strictEqual(asked.length, 1);

  // refusals stop the run; a dropped connection is tried once more
  const says = (...answers) => ({ n: 0, evaluate() { const x = answers[this.n++]; return x instanceof Error ? Promise.reject(x) : Promise.resolve(x); } });
  for (const bad of [{ status: 403, json: {} }, { status: 429, json: {} }, { status: 200, json: null }]) await assert.rejects(H.ask(says(bad), '/x'), Blocked);
  const flaky = says(new Error('Failed to fetch'), { status: 200, json: {} }); await H.ask(flaky, '/x'); assert.strictEqual(flaky.n, 2);
  await assert.rejects(H.ask(says(new Error('Failed to fetch'), new Error('Failed to fetch')), '/x'), Blocked);
  assert.strictEqual((await H.ask(says({ status: 404, json: { error: {} } }), '/x')).status, 404);
  console.log = log;

  // table and export
  db.saveJob(a.row, { key: 'hirist:1689797', source: 'hirist', list: 'b', applyType: a.applyType, applyUrl: a.applyUrl, details: a.details, raw: a.raw });
  const saved = db.listJobs()[0];
  assert.ok(db.hasReadableJob('hirist:1689797') && saved.company_rating === 3.8 && saved.recruiter_actions === 14);
  assert.strictEqual(sheet.COLUMNS[1].value(saved), 'Hirist Apply'); assert.ok(sheet.toCsv([saved]).includes('"Hirist","HIRIST"'));
  assert.ok(sheet.toXlsx([saved], 'x').length > 1000);

  // flags and the web form
  assert.deepStrictEqual(plan(['q', '--linkedin', '--naukri', '--indeed', '--hirist', '--max', '5']).map((p) => p.name), ['LinkedIn', 'Naukri', 'Indeed', 'Hirist']);
  assert.deepStrictEqual(plan(['q', '--indeed', '--hirist', '--out', 'x', '--no-external']).map((p) => p.args), [['q', '--no-external'], ['q', '--no-external']]);
  assert.deepStrictEqual(searchArgs({ query: 'q', indeed: true, hirist: true }), ['q', '--indeed', '--hirist']);

  console.log('All Hirist tests passed');
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
