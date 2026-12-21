#!/usr/bin/env node
/*
 * Searches Hirist (hirist.tech) and saves each job's details to jobs.db, next to the other sites' jobs.
 *
 *   node hirist/hirist-jobs.js "laravel jobs posted in last week in india" --list batch7
 *
 * Options: --max 50, --list name, --no-external, --headless, --no-sandbox (as for Naukri).
 * Settings are in config.js. Jobs already in the table are skipped. Never signs in and never applies.
 * If Hirist refuses or shows a security check, the run stops and everything saved so far is kept.
 */
const { collect, read } = require('./hirist-api');
const { main } = require('../lib/search-run');

if (require.main === module) main({ id: 'hirist', config: require('../config').hirist, collect, read });
