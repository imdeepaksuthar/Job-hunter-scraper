// Starts search-jobs.js from the web page, in a new terminal window.
const path = require('path');
const { spawn } = require('child_process');
const { MODES } = require('./match');

const ROOT = path.join(__dirname, '..');
const SITES = ['linkedin', 'naukri', 'indeed', 'hirist', 'glassdoor'];
const fail = (status, message) => Object.assign(new Error(message), { status });

// What was typed on the page -> the options of search-jobs.js.
function searchArgs(form = {}) {
  const { query, list, max, match } = form;
  const sites = SITES.filter((s) => form[s]);
  const text = (v, name, longest) => {
    const s = String(v ?? '').trim();
    if (s.length > longest) throw fail(400, `${name} is too long (at most ${longest} letters).`);
    if (/[\u0000-\u001f]/.test(s) || s.startsWith('-')) throw fail(400, `${name} cannot start with "-" or contain line breaks.`);
    return s;
  };
  const q = text(query, 'The search text', 200);
  const l = text(list, 'The list name', 60);
  if (!q) throw fail(400, 'Type what to search for, for example: laravel jobs posted in last week in india');
  if (!sites.length) throw fail(400, 'Choose at least one site.');
  const args = [q, ...sites.map((s) => `--${s}`)];
  if (l) args.push('--list', l);
  if (max !== '' && max != null) {
    if (!Number.isInteger(Number(max)) || Number(max) < 1 || Number(max) > 1000) throw fail(400, 'Max jobs must be a whole number from 1 to 1000.');
    args.push('--max', String(Number(max)));
  }
  if (match != null && match !== '') {
    if (!MODES.includes(match)) throw fail(400, `Keep jobs must be one of: ${MODES.join(', ')}.`);
    args.push('--match', match);
  }
  return args;
}

// Only this computer may start or stop searches, and only from this page (not from another website).
function onlyThisComputer(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw fail(415, 'JSON only');
  const from = req.socket.remoteAddress || '';
  if (!/^(127\.|::1$|::ffff:127\.)/.test(from) || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) {
    throw fail(403, 'Searches can only be started and stopped on the computer that runs the web page (http://localhost).');
  }
}

// The search text goes to the new window in an environment variable, never in a command line,
// so nothing typed on the page can be run as a command.
function openWindow(args) {
  const script = path.join(__dirname, 'search-window.js');
  const options = { cwd: ROOT, env: { ...process.env, JOB_SEARCH: JSON.stringify(args) }, stdio: 'ignore' };
  const child = process.platform === 'win32'
    ? spawn(process.env.ComSpec || 'cmd.exe', [`/d /s /c "start "Job search" "${process.execPath}" "${script}""`], { ...options, windowsVerbatimArguments: true, windowsHide: true })
    : spawn(process.execPath, [script], { ...options, detached: true }); // no window: follow it on the web page
  child.unref();
  return new Promise((resolve, reject) => {
    child.on('error', (e) => reject(fail(500, `Could not open a terminal: ${e.message}`)));
    child.on('spawn', resolve);
  });
}

let last = { key: '', at: 0 }; // a double click must not start the same search twice
async function startSearch(body, workers = []) {
  const args = searchArgs(body);
  const kinds = SITES.filter((s) => body[s]).map((s) => `${s} search`);
  const same = workers.find((w) => w.alive && kinds.includes(w.kind) && w.query === args[0] && !/^(finished|stopped|error|blocked)$/.test(w.status));
  const key = JSON.stringify(args);
  if (same || (last.key === key && Date.now() - last.at < 10000)) throw fail(409, 'This search is already running.');
  last = { key, at: Date.now() };
  await openWindow(args);
  return { ok: true, sites: SITES.filter((s) => body[s]) }; // the page checks that every ticked site was started
}

module.exports = { SITES, searchArgs, onlyThisComputer, startSearch };
