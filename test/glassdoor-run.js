// New search → Glassdoor, end to end and offline: the form's options, the server's answer, search-jobs.js,
// glassdoor-jobs.js in a real headless Chrome, jobs.db and the Searches page status. The "Glassdoor" here is
// the pretend site on this computer (test/glassdoor-site.js); the real one is never contacted.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const cp = require('child_process');
const { DatabaseSync } = require('node:sqlite');
const { startSite } = require('./glassdoor-site');

process.removeAllListeners('warning');
const ROOT = path.join(__dirname, '..');
const QUERY = 'laravel jobs in india in last 24 hours';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-gd-run-'));
process.env.JOBS_DB = path.join(tmp, 'form.db');
let passed = 0;
const ok = (name) => { passed++; console.log(`ok - ${name}`); };

// The web page's Start search, without opening a terminal window: spawn is replaced while it runs.
async function startFromForm(form) {
  const real = cp.spawn;
  const calls = [];
  cp.spawn = (cmd, args, options) => {
    calls.push({ cmd, args, env: options.env });
    const fake = new (require('events'))();
    fake.unref = () => {};
    setImmediate(() => fake.emit('spawn'));
    return fake;
  };
  try {
    delete require.cache[require.resolve('../lib/start-search')];
    const { startSearch } = require('../lib/start-search');
    const answer = await startSearch(form, []);
    return { answer, args: JSON.parse(calls[0].env.JOB_SEARCH) };
  } finally {
    cp.spawn = real;
  }
}

// One search run as the terminal window runs it: node search-jobs.js <args> (plus --headless: no window).
function runSearch(args, { db, origin, profile }) {
  return new Promise((resolve) => {
    const child = cp.spawn(process.execPath, [path.join(ROOT, 'search-jobs.js'), ...args, '--headless'], {
      cwd: ROOT, env: { ...process.env, JOBS_DB: db, GLASSDOOR_TEST_ORIGIN: origin, GLASSDOOR_TEST_PROFILE: profile },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 180000); // a slow machine with three Chromes at once needs more than 90 s
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}
const read = (file) => {
  const d = new DatabaseSync(file, { readOnly: true });
  try {
    return { jobs: d.prepare('SELECT key, status, list, source, title, salary, match_score, matched_skills FROM jobs ORDER BY key').all(), workers: d.prepare("SELECT kind, status, message, query FROM workers WHERE kind = 'glassdoor search'").all() };
  } finally { d.close(); }
};
const get = (port, p) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port, path: p }, (res) => { let o = ''; res.on('data', (x) => (o += x)); res.on('end', () => resolve(JSON.parse(o))); }).on('error', reject));

(async () => {
  // ---- the form: Glassdoor is passed on, and the answer names every site that was started ----
  const { answer, args } = await startFromForm({ query: QUERY, linkedin: true, glassdoor: true, list: 'e2e', max: '1' });
  assert.deepStrictEqual(answer, { ok: true, sites: ['linkedin', 'glassdoor'] });
  assert.deepStrictEqual(args, [QUERY, '--linkedin', '--glassdoor', '--list', 'e2e', '--max', '1']);
  const { plan } = require('../search-jobs');
  assert.deepStrictEqual(plan(args).map((p) => [p.name, p.script]), [['LinkedIn', 'linkedin/linkedin-jobs.js'], ['Glassdoor', 'glassdoor/glassdoor-jobs.js']]);
  ok('New search form: Glassdoor is started and reported back');

  // ---- the server tells the page which sites it knows, and whether it is older than the code ----
  const port = 3996;
  const srv = cp.spawn(process.execPath, [path.join(ROOT, 'server.js')], { env: { ...process.env, PORT: String(port) } });
  await new Promise((r) => srv.stdout.once('data', r));
  try {
    const state = await get(port, '/api/state');
    assert.deepStrictEqual(state.server, { stale: false, sites: ['linkedin', 'naukri', 'indeed', 'hirist', 'glassdoor'] });
    const signin = await get(port, '/api/glassdoor/signin');
    assert.deepStrictEqual(Object.keys(signin).sort(), ['lastUsed', 'paused', 'profileSaved', 'searchRunning', 'windowOpen']);
    assert.deepStrictEqual(signin.paused, { jobPages: null, site: null });
    assert.strictEqual(signin.windowOpen, false);
  } finally { srv.kill(); }
  ok('server reports its sites, its age and the Glassdoor sign-in state');

  // ---- three runs side by side, each with its own database and pretend site ----
  const only = [QUERY, '--glassdoor', '--list', 'e2e', '--max', '1'];
  const setup = async (name, scenario) => {
    const site = await startSite();
    site.use(scenario);
    return { site, db: path.join(tmp, `${name}.db`), profile: path.join(tmp, `${name}-profile`) };
  };
  const good = await setup('good', { search: 'search.html' });
  const refused = await setup('refused', { search: 'search.html', jobs: { 1001: { status: 403, file: null } } });
  const locked = await setup('locked', { search: 'search.html' });
  // a Chrome already using the profile, so the run cannot start its own
  const puppeteer = require('puppeteer');
  const holder = await puppeteer.launch({ headless: true, userDataDir: locked.profile });
  let results;
  try {
    results = await Promise.all([good, refused, locked].map((s) => runSearch(only, { db: s.db, origin: s.site.origin, profile: s.profile })));
  } finally {
    await holder.close().catch(() => {});
    [good, refused, locked].forEach((s) => s.site.server.close());
  }
  const [g, r, l] = results;

  assert.strictEqual(g.code, 0, g.out);
  const gd = read(good.db);
  // The search names Laravel, so the skill check leaves out the PHP-only cards (1002 PHP Developer, 1007 PHP Programmer).
  assert.deepStrictEqual(gd.jobs.map((j) => [j.key, j.status, j.match_score, j.matched_skills]), [['glassdoor:1001', 'active', 100, 'Laravel'], ['glassdoor:1006', 'list only', 100, 'Laravel']]);
  assert.ok(gd.jobs.every((j) => j.list === 'e2e' && j.source === 'glassdoor'));
  assert.deepStrictEqual(gd.workers.map((w) => [w.status, w.query]), [['finished', QUERY]]);
  assert.match(gd.workers[0].message, /1 saved with full details, 1 saved from the search page only/);
  assert.match(g.out, /Skill check: keeping jobs that name Laravel\./);
  assert.deepStrictEqual(good.site.requests.filter((x) => x.startsWith('/job-listing/')).length, 1, '--max 1: one job page');
  assert.match(g.out, /Glassdoor speed: waits 6–12 s between pages/);
  ok('a Glassdoor search started like the web page does: jobs saved, Searches page shows "finished"');

  assert.strictEqual(r.code, 2, r.out);
  const rd = read(refused.db);
  assert.deepStrictEqual(rd.workers.map((w) => w.status), ['blocked']);
  assert.match(rd.workers[0].message, /HTTP 403.*Glassdoor searches read only the search page/);
  assert.deepStrictEqual(rd.jobs.map((j) => [j.key, j.status]), [['glassdoor:1001', 'list only'], ['glassdoor:1006', 'list only']], 'the Laravel cards are kept');
  ok('a refused run ends with exit code 2 and shows "blocked" with the reason');

  assert.notStrictEqual(l.code, 0, l.out);
  const ld = read(locked.db);
  assert.deepStrictEqual(ld.workers.map((w) => w.status), ['error'], l.out);
  assert.ok(ld.workers[0].message.length > 0);
  assert.deepStrictEqual(locked.site.requests, [], 'nothing was opened');
  ok('Chrome that cannot start shows as "failed" on the Searches page, not as nothing');

  console.log(`All Glassdoor run tests passed (${passed})`);
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
})().catch((e) => { console.error(e); process.exit(1); });
