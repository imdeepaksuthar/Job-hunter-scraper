// Tests that need no browser: parsing, shared queue across processes, database, Excel file, web API.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const root = path.join(__dirname, '..');
const db = require('../lib/db');
const P = require('../lib/parse');
const { toRow } = require('../lib/rows');
const sheet = require('../lib/sheet');

(async () => {
  // parse helpers
  assert.strictEqual(P.daysAgo('2 weeks ago', new Date('2026-12-20')), 14);
  assert.strictEqual(P.maxLpa('6-16 Lacs P.A.'), 16);
  assert.strictEqual(P.jobKey('https://www.linkedin.com/jobs/view/4494209232/'), 'linkedin:4494209232');

  // a row read from a page
  const row = toRow('https://www.linkedin.com/jobs/view/4494209111/', {
    title: 'Senior Laravel + Vue Developer', company: 'Acme', location: 'Ahmedabad', posted: '3 days ago',
    salary: '₹50,000 - ₹70,000 a month', experience: '', description: 'Need 4+ years with Laravel, PHP, Vue.js, MySQL, AWS. Remote friendly.', skills: '', remote: true, closed: false, source: 'linkedin.com',
  });
  assert.strictEqual(row.minExp, 4); assert.strictEqual(row.daysAgo, 3); assert.strictEqual(row.maxLpa, 8.4);
  assert.ok(row.frontend.includes('Vue') && row.backend.includes('Laravel'));
  db.saveJob(row, { key: 'linkedin:4494209111', source: 'linkedin', list: 'batch6-1', applyType: 'external' });
  db.setApplyLink('linkedin:4494209111', 'https://acme.example/apply', 'external');
  db.setApplied('linkedin:4494209111', true);
  db.saveJob({ ...row, title: 'Senior Laravel + Vue Developer' }, { key: 'linkedin:4494209111', list: 'other' }); // read again later
  let j = db.listJobs().find((x) => x.key === 'linkedin:4494209111');
  assert.strictEqual(j.applied, true, 'applied survives a re-read');
  assert.strictEqual(j.apply_url, 'https://acme.example/apply', 'apply link survives a re-read');
  assert.strictEqual(j.list, 'batch6-1', 'list stays the first one');
  assert.strictEqual(j.days_ago, 3);

  // queue: repeats and known jobs are skipped
  const r = db.addLinks([
    'https://jobs.lever.co/entrata/7e36/apply?source=LinkedIn', 'https://jobs.lever.co/entrata/7e36/apply?lever-source=LinkedIn',
    'https://www.linkedin.com/jobs/view/4494209111/', 'https://in.indeed.com/viewjob?jk=aaa', 'https://in.indeed.com/viewjob?jk=bbb', 'https://www.naukri.com/job-listings-x-071226001300',
  ], 'batch6-1');
  assert.strictEqual(r.added.length, 4); assert.strictEqual(r.skipped.length, 2);

  // queue: 3 processes claim at the same time; every link goes to exactly one of them
  const claimer = `process.env.JOBS_DB=${JSON.stringify(process.env.JOBS_DB)};const db=require(${JSON.stringify(path.join(root, 'lib/db'))});const got=[];const end=Date.now()+4000;while(Date.now()<end){const j=db.claimNext('w'+process.pid,()=>0);if(!j)break;if(j.wait)continue;got.push(j.key);db.finishLink(j.key);}console.log(JSON.stringify(got));`;
  const outs = await Promise.all([1, 2, 3].map(() => new Promise((res) => { let o = ''; const p = spawn(process.execPath, ['-e', claimer]); p.stdout.on('data', (d) => (o += d)); p.on('close', () => res(JSON.parse(o.trim().split('\n').pop()))); })));
  const all = outs.flat();
  assert.strictEqual(all.length, 4, 'all links claimed'); assert.strictEqual(new Set(all).size, 4, 'no link claimed twice');
  assert.strictEqual(db.queueStats().done, 4);

  // per-site wait shared across terminals
  db.addLinks(['https://in.indeed.com/viewjob?jk=c1', 'https://in.indeed.com/viewjob?jk=c2']);
  const a = db.claimNext('t1', () => 60000); const b = db.claimNext('t2', () => 60000);
  assert.ok(a && a.key && b && b.wait, 'second Indeed link waits for the site pause');

  // progress of terminals
  db.heartbeat('search-1', { kind: 'linkedin search', status: 'running', done: 3, total: 10 });
  assert.strictEqual(db.listWorkers()[0].done, 3);

  // import an older table
  fs.writeFileSync(path.join(tmp, 'old.json'), JSON.stringify([{ url: 'https://example.com/job/1', title: 'PHP Dev', company: 'X', posted: '2 days ago', minExp: 2, frontend: '—', backend: 'PHP', tools: '—', salary: 'Not shown', location: 'Remote', maxLpa: null, daysAgo: 2, notes: '', closed: false }]));
  execFileSync(process.execPath, [path.join(root, 'import-json.js'), path.join(tmp, 'old.json'), '--list', 'batch6', '--as-of', '2026-12-07'], { env: process.env });
  const imp = db.listJobs().find((x) => x.url === 'https://example.com/job/1');
  assert.ok(imp && imp.list === 'batch6' && imp.days_ago >= 2);

  // Excel file in the Batch-6 layout
  const rows = sheet.prepare(db.listJobs(), {});
  const xlsx = path.join(tmp, 'out.xlsx');
  fs.writeFileSync(xlsx, sheet.toXlsx(rows, 'batch6-1'));
  const check = execFileSync('python3', ['-c', `
import openpyxl,sys
wb=openpyxl.load_workbook(sys.argv[1]); ws=wb.active
print(ws.title, ws.max_row, ws['A1'].value, ws['A2'].hyperlink.target if ws['A2'].hyperlink else None, ws.freeze_panes)`, xlsx]).toString().trim();
  assert.ok(check.startsWith('batch6-1 3 Job (click to open)'), check);
  assert.ok(/http/.test(check) && check.endsWith('B2'), check);

  // web API
  const port = 3999;
  const srv = spawn(process.execPath, [path.join(root, 'server.js')], { env: { ...process.env, PORT: String(port) } });
  await new Promise((res) => srv.stdout.on('data', res));
  const get = (u) => fetch(`http://localhost:${port}${u}`);
  const state = await (await get('/api/state')).json();
  assert.strictEqual(state.count, 2); assert.ok(state.lists['batch6-1'] === 1);
  const jobs = await (await get('/api/jobs')).json();
  assert.strictEqual(jobs.length, 2);
  await fetch(`http://localhost:${port}/api/applied`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: 'linkedin:4494209111', applied: false }) });
  assert.strictEqual((await (await get('/api/jobs')).json()).find((x) => x.key === 'linkedin:4494209111').applied, false);
  const added = await (await fetch(`http://localhost:${port}/api/links`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ links: 'https://x.example/job/9\nhttps://x.example/job/9', list: 'batch6-1' }) })).json();
  assert.strictEqual(added.added.length, 1);
  const x = await get('/api/export.xlsx?list=batch6-1');
  assert.strictEqual(x.headers.get('content-type').includes('spreadsheetml'), true);
  const csv = await (await get('/api/export.csv')).text();
  assert.ok(csv.includes('Senior Laravel + Vue Developer'));
  assert.strictEqual((await get('/')).status, 200);
  assert.strictEqual((await get('/app.js')).status, 200);

  // "Clear all records": refused for other websites and while a search is running; then removes everything
  const clearAll = (type = 'application/json') => fetch(`http://localhost:${port}/api/clear-all`, { method: 'POST', headers: { 'Content-Type': type }, body: '{}' });
  const linkFiles = ['linkedin-links.txt', 'linkedin-links.json'].map((f) => path.join(tmp, f));
  linkFiles.forEach((f) => fs.writeFileSync(f, '{}'));
  db.heartbeat('search-1', { kind: 'linkedin search', status: 'finished' });
  assert.strictEqual((await clearAll('text/plain')).status, 415);
  db.heartbeat('search-2', { kind: 'linkedin search', status: 'running' });
  assert.strictEqual((await clearAll()).status, 409);
  assert.strictEqual(db.listJobs().length, 2, 'nothing is deleted while a search runs');
  assert.ok(linkFiles.every((f) => fs.existsSync(f)));
  db.heartbeat('search-2', { status: 'finished' });
  const cleared = await (await clearAll()).json();
  assert.ok(cleared.ok && cleared.jobs === 2, JSON.stringify(cleared));
  assert.strictEqual(db.listJobs().length, 0); assert.deepStrictEqual(db.queueStats(), {}); assert.strictEqual(db.listWorkers().length, 0);
  assert.ok(linkFiles.every((f) => !fs.existsSync(f)), 'saved link files are removed');
  assert.strictEqual(db.addLinks(['https://x.example/job/9']).added.length, 1, 'a cleared link can be added again');
  srv.kill();

  console.log('All tests passed');
  db.open().close(); // Windows cannot delete a database that is still open
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
