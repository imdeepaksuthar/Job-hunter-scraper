#!/usr/bin/env node
/*
 * One command for every job site. Pick the site with a flag; use several to search them at once.
 *
 *   node search-jobs.js "laravel jobs posted in last week in india" --linkedin --list batch7
 *   node search-jobs.js "laravel jobs posted in last week in india" --naukri --list batch7
 *   node search-jobs.js "laravel jobs posted in last week in india" --indeed --list batch7
 *   node search-jobs.js "laravel jobs posted in last week in india" --hirist --list batch7
 *   node search-jobs.js "laravel jobs in india in last 24 hours" --glassdoor --list batch7
 *   node search-jobs.js "laravel jobs posted in last week in india" --linkedin --naukri --indeed --hirist --list batch7
 *
 * The other options (--max, --list, --match, --headless, --no-sandbox) go to each site's script.
 * --match most|any|all|off: which jobs to keep, by the skills in the search text (lib/match.js).
 * --out is only for LinkedIn and --no-external only for the other sites.
 */
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');

const SITES = {
  LinkedIn: { flags: ['--linkedin', '--linkdin'], script: 'linkedin/linkedin-jobs.js', without: ['--no-external'] },
  Naukri: { flags: ['--naukri', '--naukari'], script: 'naukri/naukri-jobs.js', without: ['--out'] },
  Indeed: { flags: ['--indeed'], script: 'indeed/indeed-jobs.js', without: ['--out'] },
  Hirist: { flags: ['--hirist'], script: 'hirist/hirist-jobs.js', without: ['--out'] },
  Glassdoor: { flags: ['--glassdoor'], script: 'glassdoor/glassdoor-jobs.js', without: ['--out', '--no-external'] },
};
const TAKES_VALUE = ['--max', '--list', '--out', '--match'];

// ['text', '--naukri', '--max', '5'] -> [{ name: 'Naukri', script: 'naukri/naukri-jobs.js', args: ['text', '--max', '5'] }]
function plan(argv) {
  const groups = []; // each option together with its value
  for (let i = 0; i < argv.length; i++) groups.push(TAKES_VALUE.includes(argv[i]) && i + 1 < argv.length ? [argv[i], argv[++i]] : [argv[i]]);
  const siteFlags = Object.values(SITES).flatMap((s) => s.flags);
  const chosen = Object.entries(SITES).filter(([, s]) => groups.some(([a]) => s.flags.includes(a)));
  return chosen.map(([name, s]) => ({
    name,
    script: s.script,
    args: groups.filter(([a]) => !siteFlags.includes(a) && !(chosen.length > 1 && s.without.includes(a))).flat(),
  }));
}

// With several sites at once, every line starts with the site's name.
function run({ name, script, args }, label) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, script), ...args], { stdio: label ? ['ignore', 'pipe', 'pipe'] : 'inherit' });
    if (label) {
      let last = '';
      for (const input of [child.stdout, child.stderr]) {
        readline.createInterface({ input }).on('line', (l) => { if (l.trim() && l !== last) console.log(`[${name}] ${l}`); last = l; });
      }
    }
    child.on('error', (e) => { console.error(`[${name}] ${e.message}`); resolve(1); });
    child.on('close', (code) => resolve(code ?? 1));
  });
}

async function main() {
  const jobs = plan(process.argv.slice(2));
  if (!jobs.length || !jobs[0].args.length) {
    console.log('Usage: node search-jobs.js "laravel jobs posted in last week in india" --linkedin --naukri --indeed --hirist --glassdoor [--list batch7] [--max 50]\nUse one or more of the site flags.');
    process.exit(1);
  }
  process.on('SIGINT', () => {}); // Ctrl+C also reaches the searches; wait until they have closed Chrome
  process.exitCode = Math.max(...(await Promise.all(jobs.map((j) => run(j, jobs.length > 1)))));
}

if (require.main === module) main();

module.exports = { plan };
