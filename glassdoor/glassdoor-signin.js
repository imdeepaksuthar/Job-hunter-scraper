// "Sign in to Glassdoor" on the Settings page: opens the same window as `npm run glassdoor:login`.
// You type your details in Glassdoor's own page; nothing here reads, stores or sends them.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const fail = (status, message) => Object.assign(new Error(message), { status });
let child = null; // the sign-in window started from the page, while it is open

const profileDir = () => path.resolve(ROOT, require('../config').glassdoor.profileDir);
const searching = (workers) => workers.some((w) => w.alive && w.kind === 'glassdoor search' && /^(running|waiting)$/.test(w.status));

// Whether a browser profile exists. It cannot tell if Glassdoor still counts you as signed in;
// a search that is asked to sign in stops and says so.
function status(workers = []) {
  let lastUsed = null;
  try { lastUsed = fs.statSync(path.join(profileDir(), 'Default')).mtime.toISOString(); } catch { /* no profile yet */ }
  const store = require('./glassdoor-store');
  const when = (p) => (p ? { until: new Date(p.until).toISOString(), at: new Date(p.at).toISOString(), reason: p.reason } : null);
  return { profileSaved: !!lastUsed, lastUsed, windowOpen: !!child, searchRunning: searching(workers), paused: { jobPages: when(store.paused('jobPages')), site: when(store.paused('site')) } };
}

function open(workers = []) {
  if (child) throw fail(409, 'The Glassdoor sign-in window is already open.');
  if (searching(workers)) throw fail(409, 'A Glassdoor search is using the browser profile. Wait until it ends, or stop it, then sign in.');
  child = spawn(process.execPath, [path.join(__dirname, 'glassdoor-jobs.js'), '--login'], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  const done = () => { child = null; };
  child.once('exit', done);
  return new Promise((resolve, reject) => {
    child.once('error', (e) => { done(); reject(fail(500, `Could not open the sign-in window: ${e.message}`)); });
    child.once('spawn', () => resolve({ ok: true }));
  });
}

// "Read job pages again": the next Glassdoor search tries job pages before the pause ends.
function resumeJobPages() { require('./glassdoor-store').resume('jobPages'); return { ok: true }; }

module.exports = { status, open, resumeJobPages };
