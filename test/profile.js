// Settings: personal details, job keywords and the resume. Saved only in the local database. No internet needed.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-profile-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');
const { clean } = require('../lib/profile');

const PORT = 3995;
const base = `http://127.0.0.1:${PORT}`;
const json = async (r) => ({ status: r.status, body: await r.json() });
const save = (body, type = 'application/json') => fetch(`${base}/api/profile`, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body) }).then(json);
const upload = (name, bytes, headers = {}) => fetch(`${base}/api/resume`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', ...(name == null ? {} : { 'X-File-Name': encodeURIComponent(name) }), ...headers }, body: bytes }).then(json);
// fetch cannot change the Host header, so this one uses http directly
const withHost = (host) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: '/api/profile', headers: { Host: host } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
});
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2000, 0x20), Buffer.from('\n%%EOF\n')]);

(async () => {
  const srv = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT: String(PORT) } });
  try {
    await new Promise((r) => srv.stdout.once('data', r));

    // empty at first
    let r = await fetch(`${base}/api/profile`).then(json);
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.profile.fullName, ''); assert.deepStrictEqual(r.body.profile.keywords, []); assert.strictEqual(r.body.resume, null);

    // save and read back; lists are trimmed and repeats removed
    const me = {
      fullName: '  Test Person ', email: 'test@example.com', phone: '+91 98765 43210', city: 'Ahmedabad', currentTitle: 'PHP Developer',
      experienceYears: '4.5', currentCtc: '6', expectedCtc: 9, noticePeriod: '30 days', linkedinUrl: 'https://www.linkedin.com/in/example',
      keywords: ['Laravel', 'laravel', ' PHP ', '', 'Vue.js'], searches: ['laravel jobs in india'], locations: ['Remote', 'Ahmedabad'],
      workModes: ['remote', 'moon'], sites: ['naukri', 'linkedin', 'other'], unknownField: 'dropped',
    };
    r = await save(me);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    r = await fetch(`${base}/api/profile`).then(json);
    const p = r.body.profile;
    assert.strictEqual(p.fullName, 'Test Person'); assert.strictEqual(p.experienceYears, 4.5); assert.strictEqual(p.expectedCtc, 9);
    assert.deepStrictEqual(p.keywords, ['Laravel', 'PHP', 'Vue.js']);
    assert.deepStrictEqual(p.workModes, ['remote']); assert.deepStrictEqual(p.sites, ['linkedin', 'naukri']);
    assert.ok(!('unknownField' in p)); assert.ok(r.body.updatedAt);

    // wrong values: 400 with a message per field, and nothing is changed
    r = await save({ ...me, email: 'not-an-email', linkedinUrl: 'javascript:alert(1)', experienceYears: -2, noticePeriod: 'forever', phone: 'abc' });
    assert.strictEqual(r.status, 400);
    assert.deepStrictEqual(Object.keys(r.body.fields).sort(), ['email', 'experienceYears', 'linkedinUrl', 'noticePeriod', 'phone']);
    assert.strictEqual((await fetch(`${base}/api/profile`).then(json)).body.profile.email, 'test@example.com');
    assert.throws(() => clean({ keywords: Array.from({ length: 51 }, (_, i) => `k${i}`) }), (e) => e.status === 400 && /at most 50/.test(e.fields.keywords));

    // other websites: a plain form post is refused, and so is any address other than localhost
    assert.strictEqual((await save(me, 'text/plain')).status, 415);
    assert.strictEqual(await withHost('evil.example:3995'), 403);
    assert.strictEqual(await withHost(`localhost:${PORT}`), 200);

    // resume: a real PDF is kept; it comes back the same, byte for byte
    r = await upload('My Résumé.pdf', pdf);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    assert.strictEqual(r.body.resume.name, 'My Résumé.pdf'); assert.strictEqual(r.body.resume.size, pdf.length); assert.strictEqual(r.body.resume.mime, 'application/pdf');
    let f = await fetch(`${base}/api/resume`);
    assert.strictEqual(f.status, 200); assert.strictEqual(f.headers.get('content-type'), 'application/pdf');
    assert.ok(/^inline;/.test(f.headers.get('content-disposition'))); assert.strictEqual(f.headers.get('x-content-type-options'), 'nosniff');
    assert.ok(Buffer.from(await f.arrayBuffer()).equals(pdf));
    f = await fetch(`${base}/api/resume?download=1`); assert.ok(/^attachment;/.test(f.headers.get('content-disposition'))); await f.arrayBuffer();

    // refused: no file name header, a text file renamed to .pdf, a PDF named .docx, an empty file, over 5 MB
    assert.strictEqual((await upload(null, pdf)).status, 400);
    assert.strictEqual((await upload('cv.pdf', Buffer.from('hello, not a pdf'))).status, 415);
    assert.strictEqual((await upload('cv.docx', pdf)).status, 415);
    assert.strictEqual((await upload('cv.pdf', Buffer.alloc(0))).status, 400);
    const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5 * 1024 * 1024)]);
    r = await upload('big.pdf', big); assert.strictEqual(r.status, 413); assert.ok(/5 MB/.test(r.body.error));
    assert.strictEqual((await fetch(`${base}/api/profile`).then(json)).body.resume.name, 'My Résumé.pdf', 'refused uploads keep the old resume');

    // a Word file is accepted and always downloads
    const docx = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(500)]);
    r = await upload('cv.docx', docx); assert.strictEqual(r.status, 200);
    f = await fetch(`${base}/api/resume`); assert.ok(/^attachment;/.test(f.headers.get('content-disposition'))); await f.arrayBuffer();

    // "Clear all records" keeps your settings and resume
    db.addLinks(['https://www.linkedin.com/jobs/view/123'], null);
    r = await fetch(`${base}/api/clear-all`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(json);
    assert.strictEqual(r.body.queue, 1);
    r = await fetch(`${base}/api/profile`).then(json);
    assert.strictEqual(r.body.profile.fullName, 'Test Person'); assert.strictEqual(r.body.resume.name, 'cv.docx');

    // remove the resume
    assert.strictEqual((await fetch(`${base}/api/resume/delete`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
    r = await fetch(`${base}/api/resume/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).then(json);
    assert.strictEqual(r.body.deleted, 1);
    assert.strictEqual((await fetch(`${base}/api/resume`)).status, 404);
    assert.strictEqual((await fetch(`${base}/api/profile`).then(json)).body.resume, null);

    console.log('Settings tests passed');
  } finally {
    srv.kill();
  }
})().catch((e) => { console.error(e); process.exit(1); });
