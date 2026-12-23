// Tests for the Indeed source that need no browser and no internet.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-indeed-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');
const sheet = require('../lib/sheet');
const I = require('../indeed/indeed-pages');
const S = require('../lib/shared');
const { parseQuery } = require('../linkedin/linkedin-jobs');

const NOW = Date.parse('2026-12-21T16:00:00+05:30');
const inPage = (globals, fn) => { global.window = globals; try { return fn(); } finally { delete global.window; } };

// shaped like Indeed's own data, see indeed-scraper-master-prompt.md
const result = (over = {}) => ({
  jobkey: '6e11c51dcd12bbba', displayTitle: 'Laravel Developer', company: 'WebOccult Technologies Pvt. Ltd.', companyRating: 0, formattedLocation: 'Ahmedabad, Gujarat', remoteLocation: false,
  salarySnippet: { text: '₹40,000 - ₹50,000 a year', currency: 'INR', source: 'EXTRACTION' }, extractedSalary: { min: 40000, max: 50000, type: 'YEARLY' },
  pubDate: NOW - 5 * 86400000 - 3600000, formattedRelativeTime: '5 days ago', indeedApplyEnabled: true, snippet: '<ul><li>Maintain <b>Laravel</b>, PHP</li></ul>',
  taxonomyAttributes: [{ label: 'job-types', attributes: [{ label: 'Full-time' }] }, { label: 'shifts', attributes: [{ label: 'Day' }] }], sponsored: false, expired: false, ...over,
});
const cardOf = (over) => inPage({ mosaic: { providerData: { 'mosaic-provider-jobcards': { metaData: { mosaicProviderJobCardsModel: { results: [result(over)] } } } } } }, I.readCards)[0];
const detailOf = (over = {}, info = {}) => inPage({ _initialData: { viewJobClientSideModel: {
  jobTitle: 'Laravel Developer', jobInfoWrapperModel: { jobInfoModel: {
    jobInfoHeaderModel: { companyName: 'WebOccult', formattedLocation: 'Ahmedabad, Gujarat', remoteLocation: false },
    sanitizedJobDescription: '<p>A company with 10 years of history.</p><p>Needs 2-4 years of experience in Laravel &amp; Vue.js</p>',
    structuredDataJobSummaryModel: { jobTypeAndShiftSectionApp: { jobType: ['Full-time'] } }, ...info } },
  salaryInfoModel: { salaryMin: 40000, salaryMax: 50000, salaryType: 'YEARLY', salaryText: '₹40,000 - ₹50,000 a year', salarySource: 'EXTRACTION', salaryCurrency: 'INR' },
  jobMetadataFooterModel: { age: '30+ days ago' }, indeedApplyButtonContainer: null, viewJobButtonLinkContainerModel: null, ...over } } }, I.readDetail);

(async () => {
  // address
  assert.strictEqual(I.searchUrl(parseQuery('laravel developer jobs posted in last week in ahmedabad')), 'https://in.indeed.com/jobs?q=laravel+developer&l=ahmedabad&fromage=7');
  assert.strictEqual(I.searchUrl(parseQuery('php jobs'), 10), 'https://in.indeed.com/jobs?q=php&start=10');

  // refusals, including the sign-in page Indeed really sent when this was built
  for (const title of ['Just a moment...', 'Security Check', 'Attention Required! | Cloudflare', 'Verify you are human']) assert.ok(I.refusal({ status: 200, title, url: 'https://in.indeed.com/jobs' }), title);
  assert.ok(I.refusal({ status: 200, title: 'Sign In | Indeed Accounts', url: 'https://secure.indeed.com/auth?from=bot-detection' }));
  assert.ok(I.refusal({ status: 403, title: '', url: 'https://in.indeed.com/jobs' }));
  assert.strictEqual(I.refusal({ status: 200, title: '100 Laravel Developer Jobs', url: 'https://in.indeed.com/jobs' }), null);

  // experience, salary, age
  assert.deepStrictEqual(I.parseExperience('3+ years'), { min: 3, max: null });
  assert.deepStrictEqual(I.parseExperience('2-4 yrs'), { min: 2, max: 4 });
  assert.deepStrictEqual(I.parseExperience('no numbers here'), { min: null, max: null });
  assert.deepStrictEqual(I.parseExperience('We are 12 years old. Serving clients for 8 years. Experience: 3 to 5 years'), { min: 3, max: 5 });
  assert.strictEqual(I.salaryFields({ min: 300000, max: 600000, type: 'YEARLY', text: 't' }).maxLpa, 6);
  assert.deepStrictEqual(I.salaryFields({ min: 40000, max: 50000, type: 'YEARLY', text: 't' }), { salary: 't', maxLpa: null, flag: 'suspect: likely monthly' });
  assert.strictEqual(I.salaryFields({ min: 30000, max: 50000, type: 'MONTHLY', text: 't' }).maxLpa, 6);
  assert.strictEqual(I.salaryFields({ min: 500, max: 800, type: 'HOURLY', text: 't' }).maxLpa, null);
  assert.strictEqual(I.salaryFields({ min: 40000, max: 50000, type: 'YEARLY', currency: 'USD', text: 't' }).flag, '');
  assert.deepStrictEqual(I.salaryFields({}), { salary: 'Not shown', maxLpa: null, flag: '' });
  assert.deepStrictEqual(I.salaryFields(undefined).salary, 'Not shown');
  for (const [text, days] of [['Just posted', 0], ['Today', 0], ['Just now', 0], ['5 hours ago', 0], ['4 days ago', 4], ['Active 3 days ago', 3], ['Posted 6 days ago', 6], ['30+ days ago', 30], ['2 weeks ago', 14], ['3+ weeks ago', 21], ['soon', null]]) assert.strictEqual(S.parseRelativeDays(text), days, text);

  // a job known only from the results list
  const listed = I.toIndeedRow({ card: cardOf(), now: NOW });
  assert.deepStrictEqual([listed.applyType, listed.applyUrl], ['indeed', 'https://in.indeed.com/viewjob?jk=6e11c51dcd12bbba']);
  assert.deepStrictEqual([listed.row.daysAgo, listed.row.backend, listed.row.maxLpa, listed.row.closed], [5, 'Laravel, PHP', null, false]);
  assert.deepStrictEqual([listed.details.status, listed.details.job_type, listed.details.salary_flag, listed.details.company_rating], ['list only', 'Full-time', 'suspect: likely monthly', null]);
  assert.strictEqual(I.toIndeedRow({ card: cardOf({ indeedApplyEnabled: false }) }).applyType, 'unknown', 'the list alone does not prove a company-site job');
  assert.strictEqual(I.toIndeedRow({ card: cardOf({ remoteLocation: true }) }).row.location, 'Ahmedabad, Gujarat (Remote)');

  // apply type from the job page
  const easy = I.toIndeedRow({ card: cardOf(), detail: detailOf({ indeedApplyButtonContainer: {} }), now: NOW });
  assert.deepStrictEqual([easy.applyType, easy.row.minExp, easy.details.max_exp, easy.row.frontend, easy.details.status], ['indeed', 2, 4, 'Vue', 'active']);
  const button = { viewJobButtonLinkContainerModel: { viewJobButtonLinkModel: { contentHtml: 'Apply on company site', href: 'https://in.indeed.com/applystart?jk=1&vjtk=2' } } };
  const noYears = { sanitizedJobDescription: '<p>PHP</p>' };
  const page = { httpStatus: 200, h1: 'Guest', title: 'Guest', ogTitle: 'Laravel Developer', docTitle: 'Careers', posting: null, text: 'Date Opened\n12/01/2026\nIndustry\nIT Services\nWork Experience\n4-5 years\nCity\nAhmedabad' };
  const ext = I.toIndeedRow({ card: cardOf(), detail: detailOf(button, noYears), apply: { url: 'https://jobs.example.com/x', status: 'resolved' }, external: page });
  assert.deepStrictEqual([ext.applyType, ext.applyUrl, ext.row.minExp], ['external', 'https://jobs.example.com/x', 4]);
  assert.deepStrictEqual([ext.details.external_title, ext.details.external_location, ext.details.external_experience, ext.details.industry], ['Laravel Developer', 'Ahmedabad', '4-5 years', 'IT Services']);
  const stuck = I.toIndeedRow({ card: cardOf(), detail: detailOf(button), apply: { url: null, status: 'redirect_not_resolved' } });
  assert.deepStrictEqual([stuck.applyUrl, stuck.details.external_status], ['https://in.indeed.com/applystart?jk=1&vjtk=2', 'redirect_not_resolved']);
  assert.strictEqual(I.toIndeedRow({ card: cardOf(), detail: detailOf() }).applyType, 'unknown');
  assert.strictEqual(I.toIndeedRow({ card: cardOf(), detail: detailOf({}, { showExpiredHeader: true }) }).details.status, 'closed');
  assert.strictEqual(I.toIndeedRow({ card: cardOf(), gone: true }).details.status, 'unavailable');

  // following the redirect to the company page
  const goes = (to) => { let at = ''; return { goto: async () => { at = to; }, url: () => at }; };
  const opts = { waitMs: 50, turn: async () => {} };
  assert.deepStrictEqual(await I.resolveApplyStart(goes('https://jobs.example.com/x'), '/applystart?jk=1', opts), { url: 'https://jobs.example.com/x', status: 'resolved' });
  for (const to of ['https://in.indeed.com/applystart', 'https://secure.indeed.com/auth', 'http://192.168.1.1/']) assert.deepStrictEqual(await I.resolveApplyStart(goes(to), '/applystart?jk=1', opts), { url: null, status: 'redirect_not_resolved' }, to);

  // table: a list-only job is tried again, a fully read one is not
  const key = 'indeed:6e11c51dcd12bbba';
  const save = (j) => db.saveJob(j.row, { key, source: 'indeed', list: 'b', applyType: j.applyType, applyUrl: j.applyUrl, details: j.details, raw: j.raw });
  save(listed);
  assert.ok(db.hasJob(key) && !db.hasReadableJob(key));
  save(ext);
  assert.ok(db.hasReadableJob(key));
  db.addLinks(['https://in.indeed.com/viewjob?jk=6e11c51dcd12bbba']);
  assert.ok(!db.queueStats().queued, 'worker.js knows the same job');
  const csv = sheet.toCsv(db.listJobs());
  assert.ok(csv.split('\r\n')[0].endsWith('"Scraped At","Indeed URL","Indeed Job Key","Job Type","Salary Type","Salary Source","Salary Flag","Company Rating","Sponsored","Hirist URL","Hirist Job ID","Recruiter Actions","Work From Home","Crawled","Glassdoor URL","Glassdoor Job ID","Skill Match %","Matched Skills","Missing Skills"'));
  assert.ok(csv.includes('"Indeed","EXTERNAL"') && csv.includes('"Company Site"') === false);
  const apply = sheet.COLUMNS[1];
  assert.deepStrictEqual([apply.value(db.listJobs()[0]), apply.value({ source: 'indeed', apply_type: 'indeed', apply_url: 'x' }), apply.value({ source: 'in.indeed.com' })], ['Company Site', 'Indeed Apply', '']);

  console.log('All Indeed tests passed');
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
