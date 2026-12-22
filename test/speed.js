// Search speed in Settings: checked, saved in the local database, and used by searches started afterwards.
// Never faster than config.js. No internet, no browser.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-speed-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const config = require('../config');
const speed = require('../lib/speed');
const profile = require('../lib/profile');
const ROOT = path.join(__dirname, '..');

// What a new search process sees: config.js as loaded in a fresh Node, with this test database.
const fresh = () => JSON.parse(execFileSync(process.execPath, ['-e', `
  const c = require('./config'); const s = require('./lib/speed');
  console.log(JSON.stringify({ linkedin: c.linkedin.delayMs, naukri: [c.naukri.delayMs, c.naukri.maxPages], indeed: [c.indeed.delayMs, c.indeed.maxPages], hirist: [c.hirist.delayMs, c.hirist.maxPages],
    line: s.describe('naukri'), lineLi: s.describe('linkedin'), pages: require('./naukri/naukri-pages').jobAge ? 'loaded' : '' }));`], { cwd: ROOT, env: { ...process.env, JOBS_DB: process.env.JOBS_DB }, stdio: ['ignore', 'pipe', 'ignore'] }).toString());
const fields = (input) => { try { profile.clean({ speed: input }); return {}; } catch (e) { return e.fields || { error: e.message }; } };

try {
  const d = speed.defaults();
  assert.deepStrictEqual(d.naukri, { waitMin: config.naukri.delayMs[0] / 1000, waitMax: config.naukri.delayMs[1] / 1000, maxPages: config.naukri.maxPages });
  assert.deepStrictEqual(Object.keys(d.linkedin), ['waitMin', 'waitMax']);
  console.log('ok - defaults are the values in config.js');

  // nothing saved: a search uses config.js as it is
  let f = fresh();
  assert.deepStrictEqual(f.naukri, [[d.naukri.waitMin * 1000, d.naukri.waitMax * 1000], d.naukri.maxPages]);
  assert.match(f.line, /\(defaults\)$/);
  console.log(`ok - nothing saved: ${f.line}`);

  // checks
  assert.deepStrictEqual(fields({}), {});
  assert.deepStrictEqual(fields({ naukri: { waitMin: '', waitMax: null } }), {});
  assert.match(fields({ naukri: { waitMin: d.naukri.waitMin - 1 } })['speed-naukri-waitMin'], /^Naukri: the shortest wait must be a whole number from 3 to 600/);
  assert.match(fields({ linkedin: { waitMax: d.linkedin.waitMax - 1 } })['speed-linkedin-waitMax'], /from 15 to 600/);
  assert.match(fields({ hirist: { waitMin: 9 } })['speed-hirist-waitMin'], /from 10 to 600/); // robots.txt: at least 10 s
  assert.match(fields({ naukri: { waitMin: 30, waitMax: 20 } })['speed-naukri-waitMax'], /from 30 to 600/);
  assert.match(fields({ naukri: { waitMin: 30 } })['speed-naukri-waitMax'], /at least the shortest \(30 seconds\)/);
  assert.match(fields({ naukri: { waitMin: 4.5 } })['speed-naukri-waitMin'], /whole number/);
  assert.match(fields({ naukri: { waitMin: 'fast' } })['speed-naukri-waitMin'], /whole number/);
  assert.match(fields({ naukri: { waitMin: 601 } })['speed-naukri-waitMin'], /to 600/);
  assert.match(fields({ naukri: { maxPages: d.naukri.maxPages + 1 } })['speed-naukri-maxPages'], /from 1 to 25/);
  assert.match(fields({ naukri: { maxPages: 0 } })['speed-naukri-maxPages'], /from 1 to 25/);
  assert.deepStrictEqual(profile.clean({ speed: { linkedin: { maxPages: 99 }, other: { waitMin: 1 } } }).speed, {}, 'unknown sites and fields are dropped');
  console.log('ok - faster than config.js, below 1 page, above 600 s, fractions and text are refused with a message per box');

  // save through the profile (as the Settings page does) and start a "search"
  const saved = profile.saveProfile({ fullName: 'Test', speed: { naukri: { waitMin: '10', waitMax: '20', maxPages: '5' }, linkedin: { waitMin: 30, waitMax: 40 }, hirist: { maxPages: 2 } } });
  assert.deepStrictEqual(saved.profile.speed, { linkedin: { waitMin: 30, waitMax: 40 }, naukri: { waitMin: 10, waitMax: 20, maxPages: 5 }, hirist: { maxPages: 2 } });
  assert.strictEqual(profile.getProfile().profile.fullName, 'Test');
  assert.deepStrictEqual(profile.getProfile().speedDefaults, d);
  f = fresh();
  assert.deepStrictEqual(f.naukri, [[10000, 20000], 5]);
  assert.deepStrictEqual(f.linkedin, [30000, 40000]);
  assert.deepStrictEqual(f.hirist, [[d.hirist.waitMin * 1000, d.hirist.waitMax * 1000], 2]);
  assert.deepStrictEqual(f.indeed, [[d.indeed.waitMin * 1000, d.indeed.waitMax * 1000], d.indeed.maxPages]);
  assert.strictEqual(f.line, 'Naukri speed: waits 10–20 s between pages, at most 5 result pages per run (from Settings)');
  assert.strictEqual(f.lineLi, 'LinkedIn speed: waits 30–40 s between pages (from Settings)');
  console.log(`ok - saved, and a new search uses it: ${f.line}`);

  // a bad save changes nothing
  assert.throws(() => profile.saveProfile({ speed: { naukri: { waitMin: 1 } } }), (e) => e.status === 400 && !!e.fields['speed-naukri-waitMin']);
  assert.deepStrictEqual(fresh().naukri, [[10000, 20000], 5]);
  console.log('ok - a refused save keeps the speed that was saved');

  // something faster written straight into the database is still not used
  const raw = require('../lib/db').open();
  raw.prepare('UPDATE profile SET data = ? WHERE id = 1').run(JSON.stringify({ speed: { naukri: { waitMin: 0, waitMax: 1, maxPages: 999 }, linkedin: 'x' } }));
  f = fresh();
  assert.deepStrictEqual(f.naukri, [[d.naukri.waitMin * 1000, d.naukri.waitMax * 1000], d.naukri.maxPages]);
  assert.deepStrictEqual(f.linkedin, [d.linkedin.waitMin * 1000, d.linkedin.waitMax * 1000]);
  raw.prepare('UPDATE profile SET data = ? WHERE id = 1').run('not json');
  assert.deepStrictEqual(fresh().naukri, [[d.naukri.waitMin * 1000, d.naukri.waitMax * 1000], d.naukri.maxPages]);
  console.log('ok - values faster than config.js, or a broken record, fall back to config.js');

  // if config.js later becomes slower than what was saved, config.js wins
  assert.deepStrictEqual(speed.merge({ waitMin: 12, waitMax: 20, maxPages: 3 }, { waitMin: 10, waitMax: 15, maxPages: 5 }), { waitMin: 12, waitMax: 20, maxPages: 3 });
  console.log('ok - a slower config.js wins over older Settings');

  // Clear all records keeps it
  profile.saveProfile({ speed: { naukri: { waitMin: 10, waitMax: 12 } } });
  require('../lib/db').clearAll();
  assert.deepStrictEqual(profile.getProfile().profile.speed, { naukri: { waitMin: 10, waitMax: 12 } });
  console.log('ok - Clear all records keeps the speed settings');
} finally {
  try { require('../lib/db').open().close(); } catch { /* already closed */ }
}
