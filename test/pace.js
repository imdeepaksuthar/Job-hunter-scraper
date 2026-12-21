// Several terminals together must not visit a site more often than the wait allows.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-pace-'));
process.env.JOBS_DB = path.join(tmp, 'test.db');
const db = require('../lib/db');

const WAIT = 300;
const terminal = `const { waitTurn } = require(${JSON.stringify(path.join(__dirname, '../lib/pace'))});
  (async () => { const at = []; for (let i = 0; i < 4; i++) { await waitTurn('linkedin.com', [${WAIT}, ${WAIT}]); at.push(Date.now()); } console.log(JSON.stringify(at)); })();`;
const run = () => new Promise((resolve) => { let o = ''; const p = spawn(process.execPath, ['-e', terminal]); p.stdout.on('data', (d) => (o += d)); p.on('close', () => resolve(JSON.parse(o))); });

(async () => {
  db.open();
  const visits = (await Promise.all([run(), run(), run()])).flat().sort((a, b) => a - b);
  assert.strictEqual(visits.length, 12, 'every terminal gets its turns');
  visits.slice(1).forEach((t, i) => assert.ok(t - visits[i] > WAIT - 100, `two visits only ${t - visits[i]} ms apart`));

  db.holdSite('linkedin.com', 60000); // LinkedIn asked to slow down
  assert.ok(db.takeTurn('linkedin.com', 1) > 55000, 'all terminals wait');
  db.holdSite('linkedin.com', 1000);
  assert.ok(db.takeTurn('linkedin.com', 1) > 55000, 'a shorter pause does not cut a longer one');
  assert.strictEqual(db.takeTurn('naukri.com', 1), 0, 'other sites are not held up');
  db.addLinks(['https://www.linkedin.com/jobs/view/4494209999/']);
  assert.ok(db.claimNext('worker-1', () => 6000).wait, 'worker.js respects the same wait');

  console.log('All waiting-time tests passed');
  db.open().close();
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
})().catch((e) => { console.error(e); process.exit(1); });
