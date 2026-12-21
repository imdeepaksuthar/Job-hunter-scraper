// Tests for the Naukri source that need no browser and no internet.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-naukri-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');

// a jobs.db made before Naukri was added, with one job in it
const before = new DatabaseSync(process.env.JOBS_DB);
before.exec(`CREATE TABLE jobs (key TEXT PRIMARY KEY, url TEXT, apply_url TEXT, apply_type TEXT, title TEXT, company TEXT, posted TEXT, posted_date TEXT,
  min_exp TEXT, frontend TEXT, backend TEXT, tools TEXT, salary TEXT, location TEXT, max_lpa REAL, notes TEXT, closed INTEGER DEFAULT 0, source TEXT, query TEXT, list TEXT,
  same_key TEXT, applied INTEGER DEFAULT 0, applied_at TEXT, created_at TEXT, updated_at TEXT);
  INSERT INTO jobs (key, url, title, company, source, list, same_key, applied) VALUES ('linkedin:1', 'https://www.linkedin.com/jobs/view/1/', 'Old job', 'Old Co', 'linkedin', 'batch6', 'old', 1);`);
before.close();

const db = require('../lib/db');
const N = require('../naukri/naukri-pages');
const sheet = require('../lib/sheet');
const { classifyTech } = require('../lib/tech');
const { parseQuery } = require('../linkedin/linkedin-jobs');
const { plan } = require('../search-jobs');

const URL1 = 'https://www.naukri.com/job-listings-laravel-developer-websenor-bengaluru-0-to-3-years-121126500163';
const job = (over = {}) => ({ jobDetails: {
  title: 'Laravel Developer', jobId: '121126500163', staticUrl: `${URL1}?src=x`, mode: 'jp', companyDetail: { name: 'Websenor' },
  minimumExperience: 0, maximumExperience: 3, experienceText: '0-3 Yrs', vacancy: 3, applyCount: 120, createdDate: '2026-12-11 16:05:18', wfhType: '0',
  salaryDetail: { minimumSalary: 400000, maximumSalary: 600000, hideSalary: false, currency: 'INR', salaryText: '4-6 Lacs P.A.' },
  locations: [{ label: 'Bengaluru', localities: [] }, { label: 'Pune', localities: ['Baner'] }],
  keySkills: { preferred: [{ label: 'Laravel' }], other: [{ label: 'PHP' }, { label: 'laravel' }, { label: 'MySQL' }] },
  education: { ug: ['Any Graduate'], pg: ['MCA'] }, jobRole: 'Full Stack Developer', description: '<p>Build REST APIs &amp; Vue.js pages.</p><ul><li>Git</li></ul>', ...over,
} });
const NOW = Date.parse('2026-12-21T16:00:00+05:30');

(async () => {
  // addresses
  assert.strictEqual(N.getJobId(`${URL1}?a=1`), '121126500163');
  assert.strictEqual(N.getJobId('https://www.naukri.com/laravel-jobs'), null);
  assert.strictEqual(N.isExternalUrl('https://websenor.com/careers/laravel-developer-12/'), true);
  for (const u of ['https://www.naukri.com/cloudgateway-apply/x', 'https://naukri.com', 'javascript:alert(1)', 'http://localhost:3000/', 'http://192.168.1.1/', '', undefined]) assert.strictEqual(N.isExternalUrl(u), false, String(u));

  // search text -> Naukri address
  const first = N.searchUrl(parseQuery('laravel developer jobs posted in last week in india'));
  assert.strictEqual(first, 'https://www.naukri.com/laravel-developer-jobs-in-india?k=laravel%20developer&l=india&jobAge=7');
  assert.ok(N.searchUrl(parseQuery('vue.js jobs in pune')).startsWith('https://www.naukri.com/vue-dot-js-jobs-in-pune?k=vue.js&l=pune'));
  assert.deepStrictEqual([3600, 86400, 5 * 86400, 30 * 86400, 90 * 86400, null].map(N.jobAge), [1, 1, 7, 30, null, null]);

  // salary, dates
  assert.deepStrictEqual(N.salaryOf(job().jobDetails.salaryDetail), { salary: '₹400,000.00 - ₹600,000.00', maxLpa: 6 });
  assert.deepStrictEqual(N.salaryOf({ minimumSalary: 0, maximumSalary: 0, hideSalary: true }), { salary: 'Not shown', maxLpa: null });
  assert.deepStrictEqual(N.salaryOf(undefined, '4-6 Lacs P.A.'), { salary: '4-6 Lacs P.A.', maxLpa: 6 });
  assert.strictEqual(N.daysSince('2026-12-11 16:05:18', NOW), 9); // 5 minutes short of 10 days, Indian time
  assert.strictEqual(N.daysSince('2026-12-21 18:00:00', NOW), 0);
  assert.strictEqual(N.daysSince(undefined), null);
  for (const [text, days] of [['Few hours ago', 0], ['Just now', 0], ['Today', 0], ['4 days ago', 4], ['1 week ago', 7], ['3+ weeks ago', 21], ['30+ days ago', 30]]) {
    const r = N.toNaukriRow({ url: URL1, api: null, dom: { title: 'X', posted: text }, now: NOW }).row;
    assert.strictEqual(r.daysAgo, days, text); assert.ok(r.notes.includes('approximate'));
  }

  // technologies
  assert.deepStrictEqual(classifyTech('JavaScript developer').backend, []);
  assert.deepStrictEqual(classifyTech('Java Script developer'), { frontend: ['JavaScript'], backend: [], tools: [] });
  assert.deepStrictEqual(classifyTech('Core Java and golang, ready to go').backend, ['Java', 'Go']);
  assert.deepStrictEqual(classifyTech('Work with the rest of the team, express ideas').backend, []);
  assert.deepStrictEqual(classifyTech('REST, Express, C#').backend, ['REST APIs', 'Express', '.NET']);
  assert.deepStrictEqual(classifyTech('SQL, MySQL').tools, ['MySQL']);
  assert.deepStrictEqual(classifyTech('SQL').tools, ['SQL']);
  assert.deepStrictEqual(classifyTech('React Native app').frontend, ['React Native']);
  assert.deepStrictEqual(classifyTech('PHP, Vue.js, React and React Native').frontend, ['Vue', 'React', 'React Native']);

  // labelled lines
  assert.deepStrictEqual(N.extractLabeled('Location: Pune\nExperience\n2 - 4 years\nSalary\nSkills\nKey Skills:\nPHP, SQL\nAbout us'), { location: 'Pune', experience: '2 - 4 years', 'key skills': 'PHP, SQL' });

  // apply on Naukri
  const jp = N.toNaukriRow({ url: URL1, api: job(), apiStatus: 200, dom: { posted: '1 week ago', applicants: '100+', applyButton: true }, now: NOW });
  assert.strictEqual(jp.applyType, 'naukri'); assert.strictEqual(jp.applyUrl, URL1);
  assert.strictEqual(jp.row.location, 'Bengaluru, Pune (Baner)'); assert.strictEqual(jp.row.minExp, 0); assert.strictEqual(jp.row.posted, '1 week ago');
  assert.strictEqual(jp.row.frontend, 'Vue'); assert.strictEqual(jp.row.backend, 'Laravel, PHP, REST APIs'); assert.strictEqual(jp.row.tools, 'MySQL, Git');
  assert.strictEqual(jp.details.key_skills, 'Laravel, PHP, MySQL'); assert.strictEqual(jp.details.applicants, '100+'); assert.strictEqual(jp.details.max_exp, 3);

  // apply on the company site; its salary is used only when the page is about this job
  const hidden = { mode: 'crawled', applyRedirectUrl: 'https://websenor.com/careers/laravel-developer-12/', salaryDetail: { hideSalary: true } };
  const page = (h1) => ({ httpStatus: 200, h1, title: h1, docTitle: 'Websenor', posting: null, text: 'Location\nUdaipur\nSalary: 3-5 LPA' });
  const ext = N.toNaukriRow({ url: URL1, api: job(hidden), apiStatus: 200, dom: { applyButton: true }, external: page('Laravel Developer'), now: NOW });
  assert.strictEqual(ext.applyType, 'external'); assert.strictEqual(ext.applyUrl, hidden.applyRedirectUrl);
  assert.strictEqual(ext.row.salary, '3-5 LPA'); assert.strictEqual(ext.row.maxLpa, 5); assert.strictEqual(ext.row.location, 'Bengaluru, Pune (Baner)');
  assert.strictEqual(ext.details.external_location, 'Udaipur'); assert.strictEqual(ext.details.external_status, 'Read');
  const vague = N.toNaukriRow({ url: URL1, api: job(hidden), apiStatus: 200, external: { ...page('Laravel Developer'), text: 'Salary: Competitive' }, now: NOW });
  assert.strictEqual(vague.row.salary, 'Not shown'); assert.strictEqual(vague.details.external_salary, 'Competitive');
  const general = N.toNaukriRow({ url: URL1, api: job(hidden), apiStatus: 200, external: page('Careers'), now: NOW });
  assert.strictEqual(general.row.salary, 'Not shown'); assert.ok(general.details.external_status.includes('general page'));
  const failed = N.toNaukriRow({ url: URL1, api: job(hidden), apiStatus: 200, external: { error: 'net::ERR_NAME_NOT_RESOLVED' }, now: NOW });
  assert.strictEqual(failed.row.title, 'Laravel Developer'); assert.ok(failed.details.external_status.startsWith('Failed'));

  // a job that is gone
  const gone = N.toNaukriRow({ url: URL1, api: null, apiStatus: 404, card: { title: 'PHP Dev', company: 'X' } });
  assert.strictEqual(gone.details.status, 'unavailable'); assert.strictEqual(gone.row.closed, true); assert.strictEqual(gone.row.title, 'PHP Dev');

  // database: the old jobs.db is upgraded and keeps its rows
  const key = 'naukri:121126500163';
  assert.strictEqual(db.listJobs()[0].applied, true);
  db.saveJob(gone.row, { key, source: 'naukri', list: 'batch7', applyType: gone.applyType, details: gone.details, raw: gone.raw });
  assert.ok(db.hasJob(key) && !db.hasReadableJob(key), 'an unavailable job is tried again next time');
  db.saveJob(ext.row, { key, source: 'naukri', list: 'batch7', applyType: ext.applyType, applyUrl: ext.applyUrl, details: ext.details, raw: ext.raw });
  assert.ok(db.hasReadableJob(key));
  const saved = db.listJobs().find((j) => j.key === key);
  assert.strictEqual(saved.closed, false); assert.strictEqual(saved.min_exp, '0'); assert.strictEqual(saved.openings, 3); assert.strictEqual(saved.naukri_job_id, '121126500163');
  assert.strictEqual(JSON.parse(db.open().prepare('SELECT raw FROM job_raw WHERE key = ?').get(key).raw).api.jobDetails.mode, 'crawled');

  // export: the new columns come after the old ones
  const csv = sheet.toCsv(sheet.prepare(db.listJobs(), { list: 'batch7' }));
  assert.ok(csv.split('\r\n')[0].includes('"Notes","List","Source","Apply Type","Naukri URL","External Apply URL","Naukri Job ID","Max Exp","Openings","Applicants","Key Skills","Role","Role Category","Department","Industry","Employment Type","Education","External Page Title","External Location","External Experience","External Salary","External Scrape Status","Scraped At"'));
  assert.ok(csv.includes('"Naukri","EXTERNAL"'));
  assert.ok(sheet.toXlsx(sheet.prepare(db.listJobs()), 'x').length > 1000);

  // clearing removes the site's own data too
  db.clearAll();
  assert.strictEqual(db.open().prepare('SELECT COUNT(*) n FROM job_raw').get().n, 0);

  // site flags
  assert.deepStrictEqual(plan(['laravel jobs', '--naukri', '--max', '5']), [{ name: 'Naukri', script: 'naukri/naukri-jobs.js', args: ['laravel jobs', '--max', '5'] }]);
  assert.deepStrictEqual(plan(['q', '--linkdin', '--naukari', '--out', 'a.txt', '--no-external', '--list', 'b']).map((p) => [p.script, p.args]),
    [['linkedin/linkedin-jobs.js', ['q', '--out', 'a.txt', '--list', 'b']], ['naukri/naukri-jobs.js', ['q', '--no-external', '--list', 'b']]]);
  assert.deepStrictEqual(plan(['q']), []);

  console.log('All Naukri tests passed');
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
