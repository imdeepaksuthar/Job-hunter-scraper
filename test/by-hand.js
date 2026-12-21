// Opening a search yourself, adding a job yourself, and who can reach the web page. No internet needed.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-hand-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');
const { readJob } = require('../lib/reader');

const PORT = 3997;
const base = `http://127.0.0.1:${PORT}`;
const add = (body, type = 'application/json') => fetch(`${base}/api/add-job`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }));
const reachable = (host) => new Promise((resolve) => { const s = net.connect({ host, port: PORT, timeout: 2000 }, () => { s.destroy(); resolve(true); }); const no = () => { s.destroy(); resolve(false); }; s.on('error', no); s.on('timeout', no); });

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) } });
  try {
    await new Promise((r) => srv.stdout.once('data', r));

    // the page opens the site's own search in your browser
    const go = async (site, q) => { const r = await fetch(`${base}/open/${site}?q=${encodeURIComponent(q)}`, { redirect: 'manual' }); return [r.status, r.headers.get('location')]; };
    const q = 'laravel jobs posted in last week in india';
    assert.deepStrictEqual(await go('linkedin', q), [302, 'https://www.linkedin.com/jobs/search?keywords=laravel&location=india&f_TPR=r604800']);
    assert.deepStrictEqual(await go('naukri', q), [302, 'https://www.naukri.com/laravel-jobs-in-india?k=laravel&l=india&jobAge=7']);
    assert.deepStrictEqual(await go('indeed', q), [302, 'https://in.indeed.com/jobs?q=laravel&l=india&fromage=7']);
    assert.deepStrictEqual(await go('hirist', q), [302, 'https://www.hirist.tech/']);
    assert.strictEqual((await go('evil.example', q))[0], 404);

    // a job typed in by hand becomes a normal row
    const job = { url: 'https://www.linkedin.com/jobs/view/4502860596/?trk=x', title: 'Laravel Developer', company: 'Acme', location: 'Pune', posted: new Date().toISOString().slice(0, 10), salary: '₹6 - 9 LPA', description: 'We need 3+ years of experience with Laravel, Vue.js and MySQL.', list: 'mine' };
    assert.strictEqual((await add(job)).status, 200);
    const row = db.listJobs()[0];
    assert.deepStrictEqual([row.key, row.min_exp, row.list, row.max_lpa, row.location], ['linkedin:4502860596', '3', 'mine', 9, 'Pune']);
    assert.ok(/Laravel/.test(row.backend) && /Vue/.test(row.frontend), `${row.backend} | ${row.frontend}`);
    assert.strictEqual((await add(job)).status, 409, 'an existing job is never overwritten');
    assert.strictEqual((await add({ ...job, url: 'https://www.hirist.tech/j/laravel-developer-1689797' })).body.key, 'hirist:1689797');
    for (const bad of [{ ...job, url: 'javascript:alert(1)' }, { ...job, url: 'x' }, { ...job, url: 'https://x.example/1', title: ' ' }]) assert.strictEqual((await add(bad)).status, 400);
    assert.strictEqual((await add(job, 'text/plain')).status, 415, 'other websites cannot add jobs');

    // other devices on the network cannot open the page
    assert.ok(await reachable('127.0.0.1'));
    const lan = Object.values(os.networkInterfaces()).flat().filter((a) => a.family === 'IPv4' && !a.internal).map((a) => a.address);
    for (const a of lan) assert.strictEqual(await reachable(a), false, `reachable from the network on ${a}`);

    // a security check ends the visit at once
    const page = { goto: async () => {}, evaluate: async () => true, url: () => 'https://x.example/' };
    await assert.rejects(readJob(page, 'https://x.example/'), (e) => e.securityCheck === true);
    console.log(`All by-hand tests passed (${lan.length} network addresses checked)`);
  } finally { srv.kill(); }
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
