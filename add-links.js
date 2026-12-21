#!/usr/bin/env node
/*
 * Puts job links in the queue for worker.js. Repeated links and jobs already
 * in the table are skipped.
 *
 *   node add-links.js links.txt [more.txt ...] [--list batch6-1]
 *   node add-links.js linkedin-links.txt --external     only the company-site links from linkedin-jobs.js
 *   node add-links.js --watch linkedin-links.txt        keep adding new links as the file grows
 *
 * From your own script:  require('./add-links').addLinks(['https://...'], 'batch6-1')
 */
const fs = require('fs');
const db = require('./lib/db');

function linksFromText(text, { externalOnly = false } = {}) {
  const out = [];
  let section = '';
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('#')) { section = line; continue; }
    const m = line.match(/https?:\/\/\S+/);
    if (!m) continue;
    // linkedin-jobs.js writes LinkedIn job links (details already read by that script) and company-site links.
    if (externalOnly && !/APPLY ON COMPANY SITE \(external links\)/.test(section)) continue;
    out.push(m[0]);
  }
  return out;
}

function addLinks(urls, list) { return db.addLinks(urls, list); }

function report({ added, skipped }) {
  console.log(`Added ${added.length} links to the queue, skipped ${skipped.length}`);
  const why = {};
  skipped.forEach((s) => { why[s.why] = (why[s.why] || 0) + 1; });
  Object.entries(why).forEach(([w, n]) => console.log(`  ${n} ${w}`));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const list = args.includes('--list') ? args[args.indexOf('--list') + 1] : null;
  const externalOnly = args.includes('--external');
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--list');
  if (!files.length) {
    console.log('Usage: node add-links.js links.txt [--list batch6-1] [--external] [--watch]');
    process.exit(1);
  }
  const addFile = (f) => report(addLinks(linksFromText(fs.readFileSync(f, 'utf8'), { externalOnly }), list));
  files.forEach(addFile);
  if (args.includes('--watch')) {
    console.log('Watching for new links (Ctrl+C to stop)...');
    files.forEach((f) => fs.watchFile(f, { interval: 3000 }, () => { try { addFile(f); } catch (e) { console.log(e.message); } }));
  }
}

module.exports = { addLinks, linksFromText };
