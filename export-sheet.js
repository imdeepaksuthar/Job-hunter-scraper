#!/usr/bin/env node
// Writes the Batch-6 style sheet from jobs.db.
//   node export-sheet.js                         all jobs -> jobs.xlsx
//   node export-sheet.js --list batch6-1         one list -> batch6-1.xlsx
//   node export-sheet.js --max-days 15 --csv     only jobs up to 15 days old, also a .csv
const fs = require('fs');
const db = require('./lib/db');
const sheet = require('./lib/sheet');

const args = process.argv.slice(2);
const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const list = opt('--list');
const maxDays = opt('--max-days') != null ? Number(opt('--max-days')) : undefined;
const rows = sheet.prepare(db.listJobs(), { list, maxDays, keepDuplicates: args.includes('--keep-duplicates') });
const base = opt('--out') || list || 'jobs';
fs.writeFileSync(`${base}.xlsx`, sheet.toXlsx(rows, list || 'Jobs'));
if (args.includes('--csv')) fs.writeFileSync(`${base}.csv`, sheet.toCsv(rows));
console.log(`Wrote ${rows.length} jobs to ${base}.xlsx${args.includes('--csv') ? ` and ${base}.csv` : ''}`);
