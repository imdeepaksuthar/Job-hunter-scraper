#!/usr/bin/env node
// Loads rows from an earlier table (for example batch6-export.json) into jobs.db.
//   node import-json.js batch6-export.json --list batch6
const fs = require('fs');
const db = require('./lib/db');

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const list = args.includes('--list') ? args[args.indexOf('--list') + 1] : 'imported';
if (!file) { console.log('Usage: node import-json.js file.json [--list batch6]'); process.exit(1); }

const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
// Days Ago in an old export is relative to the day it was read; take that day from --as-of (default: today).
const asOf = args.includes('--as-of') ? new Date(args[args.indexOf('--as-of') + 1]) : new Date();
const shift = Math.round((Date.now() - asOf.getTime()) / 86400000);
let added = 0, skipped = 0;
for (const r of rows) {
  const key = require('./lib/parse').jobKey(r.url);
  if (db.hasJob(key)) { skipped++; continue; }
  db.saveJob({ ...r, daysAgo: r.daysAgo == null ? null : r.daysAgo + shift }, { key, source: 'import', list });
  added++;
}
console.log(`Imported ${added} jobs into list "${list}", skipped ${skipped} already in the table`);
