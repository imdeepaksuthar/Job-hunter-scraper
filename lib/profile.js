// Your settings: personal details, job keywords, search speed and your resume.
// Kept only in jobs.db on this computer. Nothing here is sent to a job site; searches read only the
// search speed (through lib/speed.js). "Clear all records" does not touch them.
const db = require('./db');
const speed = require('./speed');

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const SITES = ['linkedin', 'naukri', 'indeed', 'hirist', 'glassdoor'];
const WORK_MODES = ['remote', 'hybrid', 'office'];
const NOTICE = ['', 'Immediate', '15 days', '30 days', '45 days', '60 days', '90 days'];
const MAX_RESUME = 5 * 1024 * 1024;
// File types by their first bytes, so a renamed file is not accepted.
const RESUME_TYPES = [
  { ext: 'pdf', mime: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { ext: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b, 0x03, 0x04] }, // zip
  { ext: 'doc', mime: 'application/msword', magic: [0xd0, 0xcf, 0x11, 0xe0] },
];

// Text fields: [name, label, max length]
const TEXT = [
  ['fullName', 'Full name', 100], ['email', 'Email', 200], ['phone', 'Phone', 30], ['city', 'Current city', 100],
  ['currentTitle', 'Current job title', 120], ['currentCompany', 'Current company', 120], ['noticePeriod', 'Notice period', 20],
  ['linkedinUrl', 'LinkedIn profile', 300], ['portfolioUrl', 'GitHub or portfolio', 300], ['summary', 'Short summary', 2000],
];
const NUMBERS = [['experienceYears', 'Total experience', 60], ['currentCtc', 'Current CTC', 1000], ['expectedCtc', 'Expected CTC', 1000]];
const LISTS = [['keywords', 'Tech stack', 50, 60], ['searches', 'Saved searches', 20, 200], ['locations', 'Preferred locations', 20, 80]];

const EMPTY = Object.freeze({
  ...Object.fromEntries(TEXT.map(([k]) => [k, ''])), ...Object.fromEntries(NUMBERS.map(([k]) => [k, null])),
  ...Object.fromEntries(LISTS.map(([k]) => [k, []])), workModes: [], sites: [], speed: {},
});

let ready = false;
function open() {
  const d = db.open();
  if (!ready) {
    d.exec(`CREATE TABLE IF NOT EXISTS profile (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT, updated_at TEXT);
      CREATE TABLE IF NOT EXISTS resume (id INTEGER PRIMARY KEY CHECK (id = 1), name TEXT, mime TEXT, size INTEGER, data BLOB, uploaded_at TEXT);`);
    ready = true;
  }
  return d;
}

// Checks every field; returns the clean values or throws 400 with { fields: { name: message } }.
function clean(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {}; const errors = {};
  for (const [k, label, max] of TEXT) {
    const v = String(src[k] ?? '').trim();
    if (v.length > max) errors[k] = `${label} can be at most ${max} characters.`;
    out[k] = v;
  }
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) errors.email = 'Enter an email like name@example.com.';
  if (out.phone && !/^\+?[\d\s().-]{7,20}$/.test(out.phone)) errors.phone = 'Use digits, spaces and an optional + (7 to 20 characters).';
  for (const k of ['linkedinUrl', 'portfolioUrl']) {
    if (!out[k]) continue;
    let ok = false; try { ok = /^https?:$/.test(new URL(out[k]).protocol); } catch { /* not a link */ }
    if (!ok) errors[k] = 'Enter a full link starting with https://';
  }
  if (!NOTICE.includes(out.noticePeriod)) errors.noticePeriod = 'Choose a notice period from the list.';
  for (const [k, label, max] of NUMBERS) {
    const raw = src[k];
    if (raw === '' || raw == null) { out[k] = null; continue; }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || n > max) { errors[k] = `${label} must be a number from 0 to ${max}.`; out[k] = null; } else out[k] = Math.round(n * 10) / 10;
  }
  for (const [k, label, maxItems, maxLen] of LISTS) {
    const seen = new Set(); const items = [];
    for (const x of Array.isArray(src[k]) ? src[k] : []) {
      const v = String(x ?? '').replace(/\s+/g, ' ').trim();
      if (!v || seen.has(v.toLowerCase())) continue;
      if (v.length > maxLen) { errors[k] = `Each entry in ${label} can be at most ${maxLen} characters.`; continue; }
      seen.add(v.toLowerCase()); items.push(v);
    }
    if (items.length > maxItems) errors[k] = `${label} can have at most ${maxItems} entries.`;
    out[k] = items.slice(0, maxItems);
  }
  out.workModes = WORK_MODES.filter((m) => Array.isArray(src.workModes) && src.workModes.includes(m));
  out.sites = SITES.filter((s) => Array.isArray(src.sites) && src.sites.includes(s));
  out.speed = speed.clean(src.speed, errors);
  if (Object.keys(errors).length) throw fail(400, 'Some fields need fixing.', { fields: errors });
  return out;
}

function resumeInfo() {
  const r = open().prepare('SELECT name, mime, size, uploaded_at FROM resume WHERE id = 1').get();
  return r ? { name: r.name, mime: r.mime, size: r.size, uploadedAt: r.uploaded_at } : null;
}
function getProfile() {
  const r = open().prepare('SELECT data, updated_at FROM profile WHERE id = 1').get();
  let data = {};
  try { data = r ? JSON.parse(r.data) : {}; } catch { data = {}; }
  return { profile: { ...EMPTY, ...data }, updatedAt: r ? r.updated_at : null, resume: resumeInfo(), speedDefaults: speed.defaults() };
}
function saveProfile(input) {
  const data = clean(input);
  const at = new Date().toISOString();
  open().prepare('INSERT OR REPLACE INTO profile (id, data, updated_at) VALUES (1, ?, ?)').run(JSON.stringify(data), at);
  return { ok: true, profile: data, updatedAt: at, speedDefaults: speed.defaults() };
}

// name: the file name the browser sent; bytes: a Buffer
function saveResume(name, bytes) {
  if (!bytes || !bytes.length) throw fail(400, 'The file is empty.');
  if (bytes.length > MAX_RESUME) throw fail(413, 'The file is larger than 5 MB.');
  const type = RESUME_TYPES.find((t) => t.magic.every((b, i) => bytes[i] === b));
  const fileName = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 150);
  const ext = (fileName.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!type || (ext && ext.toLowerCase() !== type.ext)) throw fail(415, 'Upload a PDF or Word file (.pdf, .docx or .doc).');
  const finalName = ext ? fileName : `${fileName || 'resume'}.${type.ext}`;
  const at = new Date().toISOString();
  open().prepare('INSERT OR REPLACE INTO resume (id, name, mime, size, data, uploaded_at) VALUES (1, ?, ?, ?, ?, ?)').run(finalName, type.mime, bytes.length, bytes, at);
  return { ok: true, resume: resumeInfo() };
}
function getResumeFile() {
  const r = open().prepare('SELECT name, mime, data FROM resume WHERE id = 1').get();
  return r ? { name: r.name, mime: r.mime, data: Buffer.from(r.data) } : null;
}
function deleteResume() {
  const n = Number(open().prepare('DELETE FROM resume WHERE id = 1').run().changes);
  return { ok: true, deleted: n };
}

// Only this computer, only through http://localhost (a web page on another address gets 403).
function onlyHere(req) {
  const from = req.socket.remoteAddress || '';
  if (!/^(127\.|::1$|::ffff:127\.)/.test(from) || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '')) {
    throw fail(403, 'Your settings can only be opened on the computer that runs the web page (http://localhost).');
  }
}

module.exports = { getProfile, saveProfile, saveResume, getResumeFile, deleteResume, onlyHere, clean, MAX_RESUME, RESUME_TYPES, NOTICE };
