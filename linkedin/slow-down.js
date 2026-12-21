#!/usr/bin/env node
/*
 * Slows down linkedin-jobs.js terminals that are already running, without stopping them.
 *
 *   node linkedin/slow-down.js        each terminal reads at most about 1 job per 60 seconds
 *   node linkedin/slow-down.js 120    ... per 120 seconds
 *
 * Every search terminal takes linkedin-links.txt.lock after each job. This script holds
 * that lock and lets go briefly once per cycle, so each terminal saves one job and waits.
 * Ctrl+C returns the terminals to normal speed. It ends by itself when no search is running.
 * Only covers searches using the default --out file.
 */
const fs = require('fs');
const path = require('path');
const db = require('../lib/db');

const LOCK = path.join(__dirname, '..', 'linkedin-links.txt.lock');
const CYCLE = Number(process.argv[2] || 60) * 1000;
const OPEN_MS = 2000; // long enough for every waiting terminal to save once
if (!(CYCLE >= 10000)) { console.error('Use 10 seconds or more.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let held = false;

async function take() {
  while (!held) {
    try { fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' }); held = true; } catch (e) {
      if (!['EEXIST', 'EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await sleep(30);
    }
  }
}
function release() {
  if (held) fs.rmSync(LOCK, { force: true, maxRetries: 5 });
  held = false;
}
process.on('exit', release);
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(0));

const searches = () => db.listWorkers().filter((w) => w.kind === 'linkedin search' && w.alive && !['finished', 'blocked', 'error', 'stopped'].includes(w.status));

(async () => {
  console.log(`Slowing searches to about 1 job per ${CYCLE / 1000}s each. Ctrl+C for normal speed.`);
  for (;;) {
    const active = searches();
    if (!active.length) return console.log('No searches running, done.');
    console.log(`${new Date().toLocaleTimeString()}  ${active.map((w) => `${w.pid}: ${w.done}/${w.total}`).join('  ')}`);
    await take();
    await sleep(CYCLE - OPEN_MS);
    release();
    await sleep(OPEN_MS);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
