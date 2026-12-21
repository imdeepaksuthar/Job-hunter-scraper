// Starting and stopping searches from the web page. Opens no window and no browser.
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-start-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');
const { searchArgs } = require('../lib/start-search');
const { closeBrowser } = require('../lib/close-browser');
const { plan } = require('../search-jobs');

const PORT = 3998;
const post = (url, body, headers = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
    let o = ''; res.on('data', (d) => (o += d)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(o) }));
  });
  req.on('error', reject); req.end(JSON.stringify(body));
});

(async () => {
  // the form gives the same options as the typed command
  const form = { query: ' laravel jobs posted in last week in india ', linkedin: true, naukri: true, list: 'batch8', max: '10' };
  const args = searchArgs(form);
  assert.deepStrictEqual(args, ['laravel jobs posted in last week in india', '--linkedin', '--naukri', '--list', 'batch8', '--max', '10']);
  assert.deepStrictEqual(plan(args).map((p) => p.name), ['LinkedIn', 'Naukri']);
  assert.deepStrictEqual(searchArgs({ query: 'php', naukri: true, list: '', max: '' }), ['php', '--naukri']);
  assert.deepStrictEqual(searchArgs({ query: 'c# & "x" | calc %PATH%', naukri: true })[0], 'c# & "x" | calc %PATH%'); // plain text, never a command
  for (const bad of [{ ...form, query: '' }, { ...form, linkedin: false, naukri: false }, { ...form, query: '--out x' }, { ...form, list: '--out' }, { ...form, list: 'a\nb' }, { ...form, max: '0' }, { ...form, max: '2.5' }, { ...form, max: 'x' }, { ...form, query: 'a'.repeat(201) }]) {
    assert.throws(() => searchArgs(bad), (e) => e.status === 400, JSON.stringify(bad).slice(0, 80));
  }

  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) } });
  await new Promise((r) => srv.stdout.once('data', r));

  // refused: other websites, other addresses, wrong input
  assert.strictEqual((await post('/api/search/start', form, { 'Content-Type': 'text/plain' })).status, 415);
  assert.strictEqual((await post('/api/search/start', form, { Host: 'evil.example' })).status, 403);
  assert.strictEqual((await post('/api/search/stop', { name: 'x' }, { Host: 'evil.example' })).status, 403);
  assert.strictEqual((await post('/api/search/start', { ...form, query: '' })).status, 400);
  assert.strictEqual((await post('/api/search/stop', { name: 'nobody' })).status, 404);

  // Stop reaches the right search, and only that one
  const fake = (name) => {
    const code = `const db = require(${JSON.stringify(path.join(__dirname, '../lib/db'))}); const { waitTurn } = require(${JSON.stringify(path.join(__dirname, '../lib/pace'))});
      db.heartbeat('${name}', { kind: 'naukri search', query: '${name}', status: 'running' });
      (async () => { try { for (;;) await waitTurn('${name}.example', [100, 100]); } catch (e) { db.heartbeat('${name}', { status: e.stopped ? 'stopped' : 'error' }); } })();`;
    const p = spawn(process.execPath, ['-e', code]);
    p.ended = new Promise((r) => p.on('close', r));
    return p;
  };
  const one = fake('one'); const two = fake('two');
  while (db.listWorkers().length < 2) await new Promise((r) => setTimeout(r, 100));
  assert.strictEqual((await post('/api/search/start', { query: 'one', naukri: true })).status, 409, 'the same search is not started twice');
  assert.strictEqual((await post('/api/search/stop', { name: 'one' })).status, 200);
  await one.ended;
  const status = (n) => db.listWorkers().find((w) => w.name === n).status;
  assert.strictEqual(status('one'), 'stopped'); assert.strictEqual(status('two'), 'running');
  assert.strictEqual((await post('/api/search/stop', { name: 'one' })).status, 404, 'already ended');
  two.kill(); await two.ended; srv.kill();

  // a Chrome that does not close in time is ended; one that closes normally is left alone
  const closing = (close, exitCode) => { const b = { killed: false, close, process: () => ({ exitCode, signalCode: null, kill: () => { b.killed = true; } }) }; return b; };
  const stuck = closing(() => new Promise(() => {}), null); const fine = closing(async () => {}, 0);
  const t = Date.now(); await closeBrowser(stuck, 200); await closeBrowser(fine, 200);
  assert.ok(stuck.killed && !fine.killed && Date.now() - t < 1500);

  console.log('All start/stop tests passed');
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
