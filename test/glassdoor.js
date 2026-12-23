// Tests for the Glassdoor source. Offline: a local web server plays Glassdoor with the pages in
// test/fixtures/glassdoor, and a headless Chrome reads them. Glassdoor itself is never contacted.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-glassdoor-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const puppeteer = require('puppeteer');
const db = require('../lib/db');
const sheet = require('../lib/sheet');
const { parseRobots, allowed } = require('../lib/robots');
const G = require('../glassdoor/glassdoor-pages');
const C = require('../glassdoor/glassdoor-clean');
const store = require('../glassdoor/glassdoor-store');
const { runSearch, parseArgs, inPlace } = require('../glassdoor/glassdoor-jobs');
const { parseQuery } = require('../linkedin/linkedin-jobs');

const { startSite, FIX, SEARCH_PATH } = require('./glassdoor-site');
const QUERY = 'laravel jobs in india in last 24 hours';
const MUST = /\b(laravel|php)\b/i;
let passed = 0;
const ok = (name) => { passed++; console.log(`ok - ${name}`); };

const reset = () => db.open().exec('DELETE FROM jobs; DELETE FROM job_raw; DELETE FROM skipped_jobs; DELETE FROM site_pauses;');
const row = (id) => db.open().prepare('SELECT * FROM jobs WHERE glassdoor_job_id = ?').get(id);
const jobPages = (requests) => requests.filter((r) => r.startsWith('/job-listing/')).map((r) => new URL(r, 'http://x').searchParams.get('jl'));

(async () => {
  // ================= pure parts =================

  // robots.txt: the real rules decide these addresses (glassdoor.co.in/robots.txt, 22 Dec 2026)
  const robots = parseRobots(fs.readFileSync(path.join(FIX, 'robots.txt'), 'utf8') + G.ALWAYS_OFF);
  assert.ok(allowed(robots, `${SEARCH_PATH}`));
  assert.ok(allowed(robots, `${SEARCH_PATH}?fromAge=1`));
  assert.ok(allowed(robots, '/job-listing/laravel-developer-acme-JV_IC2940587_KO0,17_KE18,22.htm?jl=1009876543210'));
  assert.ok(!allowed(robots, '/partner/jobListing.htm?pos=101'));
  assert.ok(!allowed(robots, '/Job/india-laravel-jobs-SRCH_IL.0,5_IN115_KO6,13_IP2.htm'));
  assert.ok(!allowed(robots, '/graph'));
  assert.ok(allowed(robots, '/profile/login_input.htm') && !allowed(robots, '/profile/settings'));
  assert.ok(!allowed(robots, '/job-listing/x.htm?hostSite=1'));
  assert.ok(!allowed(parseRobots(G.ALWAYS_OFF), '/Job/x_IP3.htm'), 'later result pages stay off even without robots.txt');
  ok('robots.txt rules');

  // addresses
  assert.strictEqual(G.searchUrl(parseQuery(QUERY)), `https://www.glassdoor.co.in${SEARCH_PATH}?fromAge=1`);
  assert.strictEqual(G.searchUrl(parseQuery('laravel jobs in india'), { filtered: true }), `https://www.glassdoor.co.in${SEARCH_PATH}`);
  assert.strictEqual(G.searchUrl(parseQuery('php developer jobs in india in last 5 days')), 'https://www.glassdoor.co.in/Job/india-php-developer-jobs-SRCH_IL.0,5_IN115_KO6,19.htm?fromAge=7');
  const o = 'https://www.glassdoor.co.in';
  assert.strictEqual(C.jobUrl(`${o}/job-listing/laravel-dev-acme-JV_KO0,11.htm?jl=1001&cs=1_7d&s=58&pos=101&guid=x`, '1001', o), `${o}/job-listing/laravel-dev-acme-JV_KO0,11.htm?jl=1001`);
  assert.strictEqual(C.jobUrl(`${o}/partner/jobListing.htm?pos=101`, '1001', o), null);
  assert.strictEqual(C.jobUrl('https://evil.example/job-listing/x.htm', '1001', o), null);
  assert.strictEqual(C.cardId({ id: '', href: `${o}/job-listing/x.htm?jl=77` }), '77');
  assert.strictEqual(C.cardId({ id: 'abc', href: 'nope' }), null);
  ok('search and job addresses');

  // age, count, place
  assert.deepStrictEqual(C.parseAge('24h'), { hours: 24, daysAgo: 0, posted: '24 hours ago' });
  assert.deepStrictEqual(C.parseAge('9h'), { hours: 9, daysAgo: 0, posted: '9 hours ago' });
  assert.deepStrictEqual(C.parseAge('1h').posted, '1 hour ago');
  assert.deepStrictEqual(C.parseAge('3d'), { hours: 72, daysAgo: 3, posted: '3 days ago', orMore: false });
  assert.deepStrictEqual(C.parseAge('30d+'), { hours: 720, daysAgo: 30, posted: '30+ days ago', orMore: true });
  assert.strictEqual(C.parseAge('soon'), null);
  const day = 86400;
  assert.ok(C.inWindow(C.parseAge('24h'), day, {}) && C.inWindow(C.parseAge('5h'), day, {}));
  assert.ok(!C.inWindow(C.parseAge('1d'), day, {}) && !C.inWindow(C.parseAge('30d+'), 30 * day, {}) && C.inWindow(C.parseAge('6d'), 7 * day, {}));
  assert.ok(C.inWindow(null, day, { siteFiltered: true }) && !C.inWindow(null, day, { siteFiltered: false }));
  assert.strictEqual(C.countFromTitle('970 Laravel jobs in India'), 970);
  assert.strictEqual(C.countFromTitle('1,234 PHP jobs'), 1234);
  assert.strictEqual(C.countFromTitle('Laravel jobs'), null);
  assert.ok(inPlace('Bengaluru', 'bangalore') && inPlace('Pune', 'india') && inPlace('Remote', 'remote') && !inPlace('Pune', 'mumbai') && inPlace('Rājkot', 'rajkot'));
  assert.ok(store.sameCity('Rājkot, Gujarat', 'Rajkot'));
  ok('age, result count and place');

  // salaries
  const pay = (min, max, unitText, currency = 'INR') => ({ currency, value: { minValue: min, maxValue: max, unitText } });
  assert.deepStrictEqual(C.salaryFields(pay(480000, 960000, 'YEAR'), '₹4L - ₹9.6L (Employer est.)'),
    { salary: '₹480,000.00 - ₹960,000.00', maxLpa: 9.6, salaryType: 'YEAR', salarySource: 'Employer provided', salaryFlag: '' });
  assert.deepStrictEqual(C.salaryFields(pay(40000, 80000, 'MONTH'), ''),
    { salary: '₹480,000.00 - ₹960,000.00', maxLpa: 9.6, salaryType: 'MONTH', salarySource: '', salaryFlag: '' });
  assert.strictEqual(C.salaryFields(pay(10000, 20000, 'WEEK')).salary, '₹520,000.00 - ₹1,040,000.00');
  assert.strictEqual(C.salaryFields(pay(2000, null, 'DAY')).salary, '₹520,000.00');
  const hourly = C.salaryFields(pay(25000, 30000, 'HOUR'), '₹25T - ₹30T (Glassdoor est.)');
  assert.deepStrictEqual([hourly.salary, hourly.maxLpa, hourly.salaryType, hourly.salarySource], ['₹52,000,000.00 - ₹62,400,000.00', null, 'HOUR', 'Glassdoor estimate']);
  assert.ok(/^Above ₹2 crore a year/.test(hourly.salaryFlag));
  assert.deepStrictEqual(C.salaryFields(pay(500, 1000, 'HOUR')), { salary: '₹1,040,000.00 - ₹2,080,000.00', maxLpa: 20.8, salaryType: 'HOUR', salarySource: '', salaryFlag: '' });
  assert.deepStrictEqual(C.salaryFields(pay(30000, 45000, 'YEAR', 'USD')), { salary: 'USD 30,000.00 - USD 45,000.00 a year', maxLpa: null, salaryType: 'YEAR', salarySource: '', salaryFlag: 'Not INR (USD)' });
  assert.deepStrictEqual(C.salaryFields(null, ''), { salary: 'Not shown', maxLpa: null, salaryType: '', salarySource: '', salaryFlag: '' });
  assert.deepStrictEqual(C.salaryFields({ currency: 'INR', value: { minValue: 0 } }, '').salary, 'Not shown');
  assert.deepStrictEqual(C.salaryFields(null, '₹4L - ₹9L (Employer est.)'), { salary: '₹400,000.00 - ₹900,000.00 (pay period not shown)', maxLpa: null, salaryType: '', salarySource: 'Employer provided', salaryFlag: 'Pay period unknown' });
  assert.deepStrictEqual(C.salaryFields(pay(40000, 50000, 'FORTNIGHT')).salaryFlag, 'Pay period unknown');
  assert.strictEqual(C.salaryFields({ value: { minValue: 400000, maxValue: 600000, unitText: 'YEAR' } }).salaryFlag, 'Currency not shown');
  assert.strictEqual(C.salaryFields(pay(400000, 300000, 'YEAR')).salary, '₹400,000.00', 'a maximum below the minimum is dropped');
  ok('salaries: yearly, monthly, weekly, daily, implausible, non-INR, missing, period unknown');

  // experience: the description first; monthsOfExperience 0 means unknown
  assert.deepStrictEqual(C.experience('You need 3-5 years of experience', { monthsOfExperience: '0' }), { min: 3, max: 5 });
  assert.deepStrictEqual(C.experience('Laravel role', { monthsOfExperience: '0' }), { min: null, max: null });
  assert.deepStrictEqual(C.experience('Laravel role', { monthsOfExperience: 0 }), { min: null, max: null });
  assert.deepStrictEqual(C.experience('Laravel role', { monthsOfExperience: '24' }), { min: 2, max: null });
  assert.deepStrictEqual(C.experience('Laravel role', { monthsOfExperience: 18 }), { min: 1.5, max: null });
  assert.deepStrictEqual(C.experience('Senior role, 8+ years', { monthsOfExperience: '0' }), { min: 8, max: null });
  assert.deepStrictEqual(C.experience('We are 12 years old. Experience: 2 to 4 years', null), { min: 2, max: 4 });
  assert.deepStrictEqual(C.experience('', '3 years'), { min: 3, max: null });
  assert.deepStrictEqual(C.experience('Freshers: 0-1 years', { monthsOfExperience: '0' }), { min: 0, max: 1 });
  ok('experience');

  // other fields
  assert.deepStrictEqual(C.location([{ address: { addressLocality: 'Pune', addressRegion: 'Maharashtra', addressCountry: 'IN' } }], null, 'Pune'), { location: 'Pune, Maharashtra, India', workFromHome: '' });
  assert.deepStrictEqual(C.location(null, 'TELECOMMUTE', 'Pune'), { location: 'Remote', workFromHome: 'Yes' });
  assert.deepStrictEqual(C.location(null, null, 'Remote'), { location: 'Remote', workFromHome: 'Yes' });
  assert.deepStrictEqual(C.location(null, null, ' Jaipur '), { location: 'Jaipur', workFromHome: '' });
  assert.strictEqual(C.location([{ address: { addressLocality: 'Delhi', addressCountry: { name: 'India' } } }]).location, 'Delhi, India');
  assert.strictEqual(C.employmentType(['FULL_TIME', 'CONTRACTOR', 'full-time']), 'Full Time, Contractor');
  assert.deepStrictEqual(['4.1', '4.1 ★', '9.9', '', 'new'].map(C.companyRating), [4.1, 4.1, null, null, null]);
  assert.strictEqual(C.descriptionText('&lt;p&gt;A &amp;amp; B&lt;/p&gt;'), 'A & B');
  ok('location, employment type, rating, description');

  // checking records (also what POST /api/glassdoor/jobs accepts)
  const good = { glassdoorJobId: '42', url: 'https://www.glassdoor.co.in/job-listing/x.htm?jl=42', title: 'Laravel Developer', company: 'Acme', status: 'active', scrapedAt: '2026-12-22T10:00:00Z' };
  assert.deepStrictEqual(store.validate(good).errors, []);
  for (const [bad, msg] of [
    [{ glassdoorJobId: '4x' }, 'glassdoorJobId'], [{ url: 'https://www.glassdoor.co.in/job-listing/x.htm?jl=43' }, 'url'], [{ url: 'http://www.glassdoor.co.in/job-listing/x.htm?jl=42' }, 'url'],
    [{ url: 'https://www.glassdoor.co.in/partner/jobListing.htm?jl=42' }, 'url'], [{ url: 'https://evil.example/x?jl=42' }, 'url'], [{ title: '  ' }, 'title'],
    [{ applyType: 'MAYBE' }, 'applyType'], [{ companyRating: 7 }, 'companyRating'], [{ daysAgo: 1.5 }, 'daysAgo'], [{ minExp: 5, maxExp: 2 }, 'maxExp'],
    [{ title: 'x'.repeat(301) }, 'title'], [{ status: 'closed' }, 'status'], [{ scrapedAt: 'yesterday' }, 'scrapedAt'], [{ company: 5 }, 'company'],
  ]) assert.ok(store.validate({ ...good, ...bad }).errors.some((e) => e.startsWith(msg)), msg);
  assert.strictEqual(store.validate({ ...good, title: ' Laravel\n Developer ' }).record.title, 'Laravel Developer');
  assert.throws(() => store.importJobs({ jobs: [good, { ...good, glassdoorJobId: '43' }] }), (e) => e.status === 400 && e.fields[1].length > 0);
  assert.strictEqual(db.listJobs().length, 0, 'nothing saved when one job is wrong');
  assert.throws(() => store.importJobs({ jobs: [] }), /at least one/);
  assert.throws(() => store.importJobs({ jobs: [good, good] }), /twice/);
  assert.deepStrictEqual(store.importJobs({ jobs: [good], list: 'api' }), { ok: true, inserted: 1, updated: 0, merged: 0, unchanged: 0 });
  assert.deepStrictEqual(store.importJobs({ jobs: [good] }), { ok: true, inserted: 0, updated: 1, merged: 0, unchanged: 0 });
  assert.strictEqual(db.listJobs().length, 1);
  assert.throws(() => db.open().prepare("INSERT INTO jobs (key, glassdoor_job_id) VALUES ('other', '42')").run(), /UNIQUE/, 'unique index on the Glassdoor job ID');
  reset();
  ok('record checks, import endpoint and unique index');

  assert.deepStrictEqual(parseArgs(['laravel', 'jobs', '--max', '100', '--load-more', '2'], { maxJobPages: 25, loadMore: 0 }).max, 25);
  assert.deepStrictEqual(parseArgs(['x', '--max', '5'], { maxJobPages: 25, loadMore: 0 }).max, 5);
  assert.throws(() => parseArgs(['x', '--load-more', '-1'], { maxJobPages: 25, loadMore: 0 }), /whole number/);
  assert.ok(parseArgs(['--login'], { maxJobPages: 25, loadMore: 0 }).login);
  ok('command options');

  // ================= in a browser, against the pretend site =================
  const site = await startSite();
  const browser = await puppeteer.launch({ headless: true, args: ['--disk-cache-size=1'] });
  const q = parseQuery(QUERY);
  const run = async (scenario, { max = 25, loadMore = 0, list = '' } = {}) => {
    site.use(scenario);
    const page = await browser.newPage();
    const lines = []; const sleeps = []; let turns = 0;
    const ctx = G.context(page, { origin: site.origin, turn: async () => { turns++; }, sleep: async (ms) => { sleeps.push(ms); }, readyMs: 800, navTimeoutMs: 2500, log: (l) => lines.push(l) });
    const code = await runSearch(ctx, q, { query: QUERY, list, max, loadMore }, { mustMatch: MUST, allowLocal: true });
    await page.close();
    return { code, lines, sleeps, turns, requests: [...site.requests], text: lines.join('\n') };
  };
  const url = (id, slugPart) => `${site.origin}/job-listing/${slugPart}-JV_IC2940587_KO0,17_KE18,30.htm?jl=${id}`;

  try {
    // ---- load more: 30 more cards on the same page, the job-alert dialog closed with Escape ----
    {
      site.use({ search: 'search.html' });
      const page = await browser.newPage();
      const ctx = G.context(page, { origin: site.origin, readyMs: 800, navTimeoutMs: 2500, log: () => {} });
      ctx.robots = await G.loadRobots(ctx);
      const found = await G.collect(ctx, q, { loadMore: 1 });
      assert.deepStrictEqual(found.cards.map((c) => c.id), ['1001', '1002', '1003', '1004', '1005', '1006', '1007', '1008', '1009']);
      assert.strictEqual(await page.$eval('#job-alert', (d) => d.hidden), true, 'dialog closed');
      assert.ok(site.requests.includes('/more-jobs?fromAge=1'));
      // a "Load more" that asks for a path robots.txt disallows is cancelled
      site.use({ search: 'search.html', moreSrc: '/graph' });
      const lines = [];
      const ctx2 = G.context(page, { origin: site.origin, readyMs: 800, navTimeoutMs: 2500, log: (l) => lines.push(l), robots: ctx.robots });
      const found2 = await G.collect(ctx2, q, { loadMore: 1 });
      assert.strictEqual(found2.cards.length, 8);
      assert.ok(!site.requests.some((r) => r.startsWith('/graph')), '/graph never reached the site');
      assert.ok(lines.some((l) => /robots\.txt does not allow/.test(l) || /stopped: it asks for \/graph/.test(l)), lines.join('\n'));
      await page.close();
      ok('load more, job-alert dialog, disallowed load-more request cancelled');
    }

    // ---- a full run: extraction, cleaning, skipping, matching another site's row ----
    {
      reset();
      // known before the run: never opened
      store.save(store.validate({ ...good, glassdoorJobId: '1007', url: `${site.origin}/job-listing/x.htm?jl=1007`, title: 'PHP Programmer', company: 'Eta Global' }, { allowLocal: true }).record);
      // the same job from Naukri: only its blank fields are filled; Source, Applied and Notes stay
      db.saveJob({ url: 'https://www.naukri.com/job-listings-backend-developer-theta-apps-chennai-221225000111', title: 'Backend Developer', company: 'Theta Apps Pvt Ltd', posted: '1 day ago', minExp: 2, frontend: '—', backend: 'PHP', tools: '—', salary: 'Not disclosed', location: 'Chennai', maxLpa: null, daysAgo: 1, notes: 'naukri.com' },
        { key: 'naukri:221225000111', source: 'naukri', list: 'batch7', applyType: 'naukri', applyUrl: 'https://www.naukri.com/x', details: { naukri_job_id: '221225000111' } });
      db.setApplied('naukri:221225000111', true);
      db.open().prepare("UPDATE jobs SET notes = 'my note' WHERE key = 'naukri:221225000111'").run();

      const r = await run({ search: 'search.html' }, { loadMore: 1 });
      assert.strictEqual(r.code, 0, r.text);
      assert.deepStrictEqual(r.requests.slice(0, 3), ['/robots.txt', `${SEARCH_PATH}?fromAge=1`, '/more-jobs?fromAge=1']);
      assert.deepStrictEqual(jobPages(r.requests), ['1001', '1002', '1006', '1009', '1003', '1008'], 'title matches first; 1004 partner, 1005 too old, 1007 known: never opened');
      assert.ok(!r.requests.some((x) => x.startsWith('/partner/')));
      assert.strictEqual(r.turns, r.requests.length, 'every visit waited for its turn');

      const a = row('1001');
      assert.deepStrictEqual({
        key: a.key, url: a.url, title: a.title, company: a.company, apply_type: a.apply_type, apply_url: a.apply_url, posted: a.posted, min_exp: a.min_exp, max_exp: a.max_exp,
        frontend: a.frontend, backend: a.backend, tools: a.tools, salary: a.salary, max_lpa: a.max_lpa, salary_type: a.salary_type, salary_source: a.salary_source, salary_flag: a.salary_flag,
        location: a.location, work_from_home: a.work_from_home, key_skills: a.key_skills, employment_type: a.employment_type, company_rating: a.company_rating,
        notes: a.notes, source: a.source, list: a.list, status: a.status, glassdoor_url: a.glassdoor_url,
      }, {
        key: 'glassdoor:1001', url: url('1001', 'laravel-developer-acme-technologies'), title: 'Laravel Developer', company: 'Acme Technologies', apply_type: 'easy', apply_url: url('1001', 'laravel-developer-acme-technologies'),
        posted: '9 hours ago', min_exp: '3', max_exp: 5, frontend: 'Vue', backend: 'Laravel, REST APIs, PHP', tools: 'Docker, AWS, MySQL',
        salary: '₹480,000.00 - ₹960,000.00', max_lpa: 9.6, salary_type: 'YEAR', salary_source: 'Employer provided', salary_flag: null,
        location: 'Ahmedabad, Gujarat, India', work_from_home: null, key_skills: 'Laravel, PHP, MySQL', employment_type: 'Full Time', company_rating: 4.1,
        notes: 'glassdoor.co.in', source: 'glassdoor', list: QUERY, status: 'active', glassdoor_url: url('1001', 'laravel-developer-acme-technologies'),
      });
      assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(a.scraped_at), 'Scraped At in UTC');
      const listed = db.listJobs().find((j) => j.key === 'glassdoor:1001');
      assert.strictEqual(listed.days_ago, 0);

      const b = row('1002');
      assert.deepStrictEqual([b.salary, b.max_lpa, b.salary_type, b.salary_source, b.min_exp, b.max_exp, b.apply_type, b.employment_type, b.posted, b.company_rating],
        ['₹480,000.00 - ₹960,000.00', 9.6, 'MONTH', null, '2', null, 'external', 'Full Time, Contractor', '24 hours ago', 3.8]);
      assert.ok(/\bJavaScript\b/.test(b.frontend) && !/\bJava\b/.test(b.backend), 'Java does not match JavaScript');
      const z = row('1006');
      assert.deepStrictEqual([z.salary, z.max_lpa, z.salary_type, z.salary_source, z.min_exp, z.location], ['₹52,000,000.00 - ₹62,400,000.00', null, 'HOUR', 'Glassdoor estimate', '6', 'Bengaluru, Karnataka, India']);
      assert.ok(/^Above ₹2 crore/.test(z.salary_flag) && /\bJava\b/.test(z.backend));
      const m = row('1009');
      assert.deepStrictEqual([m.min_exp, m.max_exp, m.posted, m.location], ['1', 3, '1 hour ago', 'Jaipur, Rajasthan, India'], 'the job from "Load more"');
      assert.strictEqual(row('1003'), undefined, 'not about Laravel or PHP: left out');
      assert.ok(db.open().prepare("SELECT 1 FROM unmatched_jobs WHERE key = 'glassdoor:1003'").get(), 'remembered as left out for this skill list');
      assert.ok(!db.open().prepare("SELECT 1 FROM skipped_jobs WHERE key = 'glassdoor:1003'").get(), 'not skipped for ever: another search may want it');
      const n = db.open().prepare("SELECT * FROM jobs WHERE key = 'naukri:221225000111'").get();
      assert.deepStrictEqual([n.source, n.title, n.applied, n.notes, n.list, n.glassdoor_job_id, n.key_skills, n.employment_type, n.salary, n.apply_type, n.naukri_job_id],
        ['naukri', 'Backend Developer', 1, 'my note', 'batch7', '1008', 'Symfony', 'Full Time', 'Not disclosed', 'naukri', '221225000111']);
      assert.strictEqual(db.listJobs().length, 6, 'rows: 1001, 1002, 1006, 1007, 1009 and the Naukri one');
      assert.ok(/\[6\/6\] matched naukri:221225000111/.test(r.text) || /matched naukri:221225000111/.test(r.text), r.text);
      ok('full run: extraction, cleaning, known jobs skipped without a request, cross-site match');

      // ---- export: the 48 columns, Glassdoor URL and Glassdoor Job ID, then the three skill-check columns ----
      const HEADERS = ['Job (click to open)', 'Apply link', 'Posted', 'Min Exp (yrs)', 'Frontend Tech', 'Backend Tech', 'Major Tech / Tools', 'Salary Range', 'Location (Remote / City)', 'Max Salary (LPA)', 'Days Ago', 'Applied', 'Notes', 'List', 'Source', 'Apply Type', 'Naukri URL', 'External Apply URL', 'Naukri Job ID', 'Max Exp', 'Openings', 'Applicants', 'Key Skills', 'Role', 'Role Category', 'Department', 'Industry', 'Employment Type', 'Education', 'External Page Title', 'External Location', 'External Experience', 'External Salary', 'External Scrape Status', 'Scraped At', 'Indeed URL', 'Indeed Job Key', 'Job Type', 'Salary Type', 'Salary Source', 'Salary Flag', 'Company Rating', 'Sponsored', 'Hirist URL', 'Hirist Job ID', 'Recruiter Actions', 'Work From Home', 'Crawled', 'Glassdoor URL', 'Glassdoor Job ID', 'Skill Match %', 'Matched Skills', 'Missing Skills'];
      assert.deepStrictEqual(sheet.COLUMNS.map((c) => c.header), HEADERS);
      const jobs = db.listJobs();
      const value = (j, h) => { const c = sheet.COLUMNS.find((x) => x.header === h); return c.value ? c.value(j) : j[c.key]; };
      const ga = jobs.find((j) => j.key === 'glassdoor:1001');
      const gb = jobs.find((j) => j.key === 'glassdoor:1002');
      assert.deepStrictEqual(['Job (click to open)', 'Apply link', 'Source', 'Apply Type', 'Days Ago', 'Glassdoor Job ID'].map((h) => value(ga, h)), ['Laravel Developer – Acme Technologies', 'Easy Apply', 'Glassdoor', 'EASY', 0, '1001']);
      assert.deepStrictEqual([value(gb, 'Apply link'), value(gb, 'Apply Type'), sheet.COLUMNS[1].link(gb)], ['Company Site', 'EXTERNAL', gb.glassdoor_url]);
      const csv = sheet.toCsv(sheet.prepare(jobs));
      assert.ok(csv.split('\r\n')[0].endsWith('"Work From Home","Crawled","Glassdoor URL","Glassdoor Job ID","Skill Match %","Matched Skills","Missing Skills"'));
      assert.ok(sheet.toXlsx(sheet.prepare(jobs), 'Jobs').length > 1000);
      ok('Excel and CSV columns');

      // ---- the same search again: no duplicates, no job page opened ----
      const again = await run({ search: 'search.html' }, { loadMore: 1 });
      assert.strictEqual(again.code, 0);
      assert.deepStrictEqual(jobPages(again.requests), []);
      assert.strictEqual(db.listJobs().length, 6);
      assert.ok(/All \d+ jobs found are already in the table|No new jobs/.test(again.text), again.text);
      ok('second run: no duplicates, known jobs not opened');

      // ---- an update keeps Applied and Notes ----
      db.setApplied('glassdoor:1001', true);
      db.open().prepare("UPDATE jobs SET notes = 'call HR' WHERE key = 'glassdoor:1001'").run();
      const changed = { ...store.validate({ ...good, glassdoorJobId: '1001', url: a.url, title: 'Laravel Developer', company: 'Acme Technologies', salary: '₹600,000.00', maxLpa: 6 }, { allowLocal: true }).record };
      assert.strictEqual(store.save(changed).action, 'updated');
      const a2 = row('1001');
      assert.deepStrictEqual([a2.applied, a2.notes, a2.salary, a2.list, a2.source], [1, 'call HR', '₹600,000.00', QUERY, 'glassdoor']);
      // a list-only save does not make a fully read job poorer
      store.save({ ...changed, status: 'list only', salary: 'Not shown', maxLpa: null, keySkills: '' });
      assert.deepStrictEqual([row('1001').salary, row('1001').status], ['₹600,000.00', 'active']);
      ok('update keeps Applied and Notes');
    }

    // ---- "9 jobs" but no cards: tried 3 times, then the search without the date filter ----
    {
      reset();
      const r = await run({ search: 'search-count-no-cards.html', unfiltered: 'search-unfiltered.html' });
      assert.strictEqual(r.code, 0, r.text);
      assert.strictEqual(r.requests.filter((x) => x === `${SEARCH_PATH}?fromAge=1`).length, 3);
      assert.ok(r.requests.includes(SEARCH_PATH));
      assert.deepStrictEqual(r.sleeps, [10000, 20000], 'waits of 10 s then 20 s');
      assert.deepStrictEqual(jobPages(r.requests), ['2001'], '2d, 30d+ and 1d jobs left out by age');
      assert.strictEqual(row('2001').title, 'Laravel Developer');
      ok('result count shown with 0 cards: retried, then unfiltered search with ages checked here');
    }

    // ---- a real zero-result search ----
    {
      reset();
      const r = await run({ search: 'search-zero.html', unfiltered: 'search-unfiltered.html' });
      assert.strictEqual(r.code, 0);
      assert.deepStrictEqual(r.requests, ['/robots.txt', `${SEARCH_PATH}?fromAge=1`], 'no retry, no unfiltered search');
      assert.ok(/No jobs found/.test(r.text));
      assert.strictEqual(db.listJobs().length, 0);
      ok('real zero-result search');
    }

    // ---- HTTP 403 stops at once; jobs found so far are kept ----
    {
      reset();
      const r = await run({ search: 'search.html', jobs: { 1002: { status: 403, file: null } } });
      assert.strictEqual(r.code, 2, r.text);
      assert.deepStrictEqual(jobPages(r.requests), ['1001', '1002'], 'nothing opened after the 403, and the 403 is not retried');
      assert.strictEqual(r.requests[r.requests.length - 1].includes('jl=1002'), true);
      assert.strictEqual(row('1001').status, 'active');
      for (const id of ['1002', '1006', '1007']) assert.strictEqual(row(id).status, 'list only', `${id} kept from the search page`);
      assert.deepStrictEqual([row('1006').salary, row('1006').salary_flag, row('1006').salary_source, row('1006').apply_type], ['₹25,000.00 - ₹30,000.00 (pay period not shown)', 'Pay period unknown', 'Glassdoor estimate', null]);
      assert.strictEqual(row('1003'), undefined, 'a card whose title does not match is not saved unread');
      assert.ok(/Stopped: Glassdoor refused the page \(HTTP 403\)/.test(r.text));
      // job pages are now paused: the next runs read only the search page, and finish normally
      assert.ok(store.paused('jobPages') && !store.paused('site'));
      assert.match(r.text, /Until .*Glassdoor searches read only the search page/);
      const cardsOnly = await run({ search: 'search.html' });
      assert.strictEqual(cardsOnly.code, 0, cardsOnly.text);
      assert.deepStrictEqual(cardsOnly.requests, ['/robots.txt', `${SEARCH_PATH}?fromAge=1`], 'no job page while they are paused');
      assert.match(cardsOnly.text, /Job pages are paused until/);
      assert.strictEqual(row('1002').status, 'list only');
      // "Read job pages again" on the Settings page: the next run reads the list-only jobs and completes them
      store.resume('jobPages');
      const next = await run({ search: 'search.html' });
      assert.strictEqual(next.code, 0, next.text);
      assert.ok(jobPages(next.requests).includes('1002') && !jobPages(next.requests).includes('1001'));
      assert.deepStrictEqual([row('1002').status, row('1006').salary_type, row('1007').salary_flag], ['active', 'HOUR', 'Not INR (USD)']);
      ok('HTTP 403 on a job page: run stops and keeps the jobs; later runs read only the search page until job pages are resumed');
    }

    // ---- verification page and 429 stop the run too ----
    {
      reset();
      const r = await run({ search: 'search.html', jobs: { 1001: 'verify.html' } });
      assert.strictEqual(r.code, 2);
      assert.ok(/verification page/.test(r.text));
      assert.deepStrictEqual(jobPages(r.requests), ['1001']);
      const s = await run({ search: { status: 429, file: 'search.html' } });
      assert.strictEqual(s.code, 2);
      assert.strictEqual(s.requests.filter((x) => x.startsWith(SEARCH_PATH)).length, 1);
      assert.ok(store.paused('site'), 'a refused search page pauses the whole site');
      const t = await run({ search: 'search.html' });
      assert.strictEqual(t.code, 2);
      assert.deepStrictEqual(t.requests, [], 'while paused, Glassdoor is not contacted at all');
      assert.match(t.text, /Not started\. At .*: Glassdoor refused the page \(HTTP 429\)\. Glassdoor searches start again after/);
      ok('verification page and HTTP 429 stop at once; a refused search page pauses Glassdoor searches');
    }

    // ---- timeouts, 5xx and half-loaded pages are tried 3 times; one bad job does not stop the run ----
    {
      reset();
      const r = await run({ search: 'search.html', jobs: {
        1001: [{ status: 503, file: 'job-half.html' }, 'job-1001.html'],
        1002: ['job-half.html', 'job-half.html', 'job-1002.html'],
        1006: [{ delay: 4000, file: 'job-1006.html' }, 'job-1006.html'],
        1007: 'job-half.html',
      } });
      assert.strictEqual(r.code, 0, r.text);
      assert.deepStrictEqual(['1001', '1002', '1006'].map((id) => row(id).status), ['active', 'active', 'active']);
      assert.strictEqual(row('1007').status, 'list only', 'failed 3 times: kept from the search page, tried again next run');
      assert.strictEqual(jobPages(r.requests).filter((id) => id === '1007').length, 3);
      assert.deepStrictEqual(r.sleeps, [10000, 10000, 20000, 10000, 10000, 20000], '1001: once; 1002: twice; 1006: once; 1007: twice');
      assert.ok(/could not read .*jl=1007/.test(r.text));
      ok('retries: 5xx, half-loaded page, timeout; a failed job does not stop the run');
    }

    // ---- robots.txt that disallows job pages: none are opened, cards are kept ----
    {
      reset();
      fs.writeFileSync(path.join(FIX, 'robots-strict.tmp.txt'), 'User-agent: *\nDisallow: /job-listing/\n');
      try {
        const r = await run({ search: 'search.html', robots: 'robots-strict.tmp.txt' });
        assert.strictEqual(r.code, 0, r.text);
        assert.deepStrictEqual(jobPages(r.requests), []);
        assert.strictEqual(row('1001').status, 'list only');
      } finally { fs.rmSync(path.join(FIX, 'robots-strict.tmp.txt'), { force: true }); }
      ok('robots.txt is followed for job pages');
    }
  } finally {
    await browser.close();
    site.server.close();
  }

  console.log(`All Glassdoor tests passed (${passed})`);
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
