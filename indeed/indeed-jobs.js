#!/usr/bin/env node
/*
 * Searches Indeed India and saves the jobs to jobs.db, next to the other sites' jobs.
 *
 *   node indeed/indeed-jobs.js "laravel jobs posted in last week in ahmedabad" --list batch7
 *
 * Options: --max 50, --list name, --no-external, --headless, --no-sandbox (as for Naukri).
 * Settings are in config.js. What the results list says about each job is saved first. Then each
 * job page is read for the full details. Indeed often refuses that: the run then stops, keeps what it
 * saved, and the next run tries those jobs again. Never signs in, never applies, never works around a check.
 */
const { collect, read } = require('./indeed-pages');
const { main } = require('../lib/search-run');

if (require.main === module) main({ id: 'indeed', config: require('../config').indeed, collect, read });
