#!/usr/bin/env node
/*
 * Reads job links waiting in the queue (added with add-links.js or from the web page)
 * and saves their details to jobs.db. Start as many as you like, one per terminal:
 *
 *   node worker.js
 *   node worker.js --headless
 *
 * Workers never take the same link, and they share the wait time per site
 * (Glassdoor 25 s, LinkedIn 6 s, Indeed 5 s, others 3 s) so sites are not hit too fast.
 * If a site shows a security check, that link is given up and the site is left alone for an hour.
 */
const path = require('path');
const puppeteer = require('puppeteer');
const db = require('./lib/db');
const { readJob, delayFor, sleep } = require('./lib/reader');

const headless = process.argv.includes('--headless');
const NAME = `worker-${process.pid}`;
const progress = (f) => { try { db.heartbeat(NAME, { kind: 'detail worker', ...f }); } catch {} };

async function main() {
  // Each worker gets its own Chrome profile folder (Chrome allows one window per profile).
  const slot = process.argv.includes('--slot') ? process.argv[process.argv.indexOf('--slot') + 1] : String(process.pid);
  const browser = await puppeteer.launch({ headless, defaultViewport: null, userDataDir: path.join(__dirname, 'chrome-profiles', `worker-${slot}`) });
  const page = (await browser.pages())[0] || (await browser.newPage());
  let done = 0;
  let stopping = false;
  process.on('SIGINT', () => { stopping = true; console.log('\nStopping after this link...'); });
  console.log(`${NAME} started. Waiting for links (add them with: node add-links.js links.txt)`);
  progress({ status: 'running', message: 'waiting for links', done, total: 0, current: null });

  let idle = 0;
  while (!stopping) {
    const job = db.claimNext(NAME, delayFor);
    if (!job) { // queue empty
      if (++idle === 1) { console.log('Queue is empty. Waiting for more links (Ctrl+C to stop)...'); progress({ status: 'running', message: 'queue empty, waiting', current: null }); }
      await sleep(5000);
      continue;
    }
    if (job.wait) { await sleep(1000); continue; } // links left, but their sites need a pause
    idle = 0;
    const stats = db.queueStats();
    progress({ status: 'running', message: 'reading', current: job.url, done, total: done + (stats.queued || 0) + (stats.claimed || 0) });
    try {
      const row = await readJob(page, job.url);
      db.saveJob(row, { key: job.key, source: job.host, list: job.list });
      db.finishLink(job.key);
      console.log(`OK   ${row.title} – ${row.company} | ${row.posted} | exp ${row.minExp} | ${row.location}`);
    } catch (e) {
      if (e.securityCheck) db.holdSite(job.host, 3600000);
      db.finishLink(job.key, e.message);
      console.log(`FAIL ${job.url}: ${e.message}`);
    }
    done++;
  }
  progress({ status: 'finished', message: `read ${done} links`, current: null });
  await browser.close();
}

main().catch((e) => { progress({ status: 'error', message: e.message }); console.error('Error:', e.message); process.exit(1); });
