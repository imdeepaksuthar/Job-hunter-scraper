// Shared helpers for every page: React, routing, data, formatting, toasts and icons.
import React from 'https://esm.sh/react@18.3.1';
import htm from 'https://esm.sh/htm@3.1.1';

export { React };
export const { useState, useEffect, useMemo, useRef, useCallback, useLayoutEffect, useSyncExternalStore } = React;
export const html = htm.bind(React.createElement);

// ---------- server ----------

// Returns the server's JSON answer (errors come back as { error }). Throws only when the server cannot be reached.
export async function api(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const json = await r.json().catch(() => ({ error: `The server answered with HTTP ${r.status}.` }));
  if (!r.ok && !json.error) json.error = `The server answered with HTTP ${r.status}.`;
  if (json && typeof json === 'object' && !Array.isArray(json)) json.status = r.status;
  return json;
}
export const RESTART = 'Restart the web page first: Ctrl+C in its terminal, then npm run web.';
export const errorText = (r, fallback) => (r.error === 'not found' ? RESTART : r.error || fallback);

// ---------- saved settings ----------

export const LS = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } },
};

// ---------- pages and addresses: #/jobs?list=batch8 ----------

export const PAGES = [
  ['overview', 'Overview'], ['jobs', 'Jobs'], ['searches', 'Searches'], ['lists', 'Lists'], ['data', 'Data & export'], ['settings', 'Settings'],
];
export function parseHash() {
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const params = Object.fromEntries(new URLSearchParams(qs));
  if (path === 'add') return { page: 'jobs', params: { add: params.tab === 'manual' ? 'manual' : 'links' } }; // the old Add jobs page
  const page = PAGES.some(([p]) => p === path) ? path : 'overview';
  return { page, params };
}
export function hashFor(page, params = {}) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false)).toString();
  return `#/${page}${qs ? `?${qs}` : ''}`;
}
// replace: change the address without a new Back step (used while typing in filters).
export function go(page, params = {}, { replace = false } = {}) {
  const h = hashFor(page, params);
  if (h === location.hash) return;
  if (replace) { history.replaceState(history.state, '', h); window.dispatchEvent(new Event('routechange')); } else location.hash = h;
}
export function useRoute() {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const update = () => setRoute(parseHash());
    window.addEventListener('hashchange', update);
    window.addEventListener('routechange', update);
    return () => { window.removeEventListener('hashchange', update); window.removeEventListener('routechange', update); };
  }, []);
  return route;
}

export function useMedia(query) {
  const [hit, setHit] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const m = matchMedia(query);
    const f = () => setHit(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [query]);
  return hit;
}

// ---------- sites, apply buttons, salary ----------

export const SITES = [['linkedin', 'LinkedIn'], ['naukri', 'Naukri'], ['indeed', 'Indeed'], ['hirist', 'Hirist'], ['glassdoor', 'Glassdoor']];
export function siteName(source) {
  if (!source) return '';
  const s = SITES.find(([k]) => source.replace(/^in\./, '').startsWith(k));
  return s ? s[1] : source === 'import' ? 'Imported' : source;
}
const OWN = { naukri: 'Naukri Apply', indeed: 'Indeed Apply', hirist: 'Hirist Apply' };
// Same distinctions as the Excel sheet: Easy Apply, Naukri / Indeed / Hirist Apply, Company Site.
export function applyInfo(j) {
  if (j.apply_type === 'easy') return { label: 'Easy Apply', href: j.apply_url || j.url };
  if (OWN[j.apply_type] && j.apply_url) return { label: OWN[j.apply_type], href: j.apply_url };
  if (j.apply_type === 'external' && j.apply_url) return { label: 'Company Site', href: j.apply_url };
  if (j.apply_url) return { label: 'Apply', href: j.apply_url };
  return { label: 'Open job', href: j.url, plain: true };
}

// "₹7–15 LPA" only when the amount is known to be per year; otherwise the text as saved. The saved value never changes.
export function salaryDisplay(j) {
  const s = String(j.salary || '').trim();
  if (!s || /^not (shown|disclosed|stated)/i.test(s)) return { text: s || '—', converted: false, missing: true };
  const yearly = j.source === 'naukri' || j.source === 'hirist' || (j.source === 'indeed' && j.salary_type === 'YEARLY' && !j.salary_flag) || (j.source === 'glassdoor' && !!j.salary_type && !j.salary_flag);
  if (!yearly || !s.includes('₹') || /month|week|day|hour/i.test(s)) return { text: s, converted: false };
  const n = (s.match(/\d[\d,]*(?:\.\d+)?/g) || []).map((x) => Number(x.replace(/,/g, ''))).filter((x) => x >= 10000);
  if (!n.length || n.length > 2) return { text: s, converted: false };
  const lpa = (x) => String(Math.round(x / 10000) / 10);
  const text = n.length === 2 && n[0] !== n[1] ? `₹${lpa(n[0])}–${lpa(n[1])} LPA` : `₹${lpa(n[n.length - 1])} LPA`;
  return { text, converted: true, original: s };
}

export const techList = (v) => String(v || '').split(',').map((s) => s.trim()).filter((s) => s && s !== '—');
export const allTech = (j) => [...new Set([...techList(j.backend), ...techList(j.frontend), ...techList(j.tools)])];
export const isOpen = (j) => !j.closed;

// ---------- search runs: one source of truth for "running" ----------

// running: working now. attention: blocked, failed or silent. ended: finished or stopped.
export function runGroup(w) {
  if (/^(finished|stopped)$/.test(w.status)) return 'ended';
  if (w.alive && /^(running|waiting)$/.test(w.status)) return 'running';
  return 'attention';
}
export const runSite = (w) => (/ search$/.test(w.kind || '') ? w.kind.replace(/ search$/, '') : null);
export const runSiteName = (w) => (runSite(w) ? siteName(runSite(w)) : 'Link reader');
export const STATUS_LABEL = { running: 'Running', waiting: 'Waiting', finished: 'Finished', stopped: 'Stopped', blocked: 'Blocked', error: 'Failed', 'no update for 2+ min': 'No update for 2+ min', 'waiting for you': 'Waiting for you' };
export const statusTone = (w) => ({ running: 'info', attention: 'warn', ended: w.status === 'finished' ? 'ok' : 'neutral' }[runGroup(w)]);

// Jobs this run added: same site, first saved while it ran. (Runs carry no shared id, so this is by time.)
export function runWindow(w) {
  const site = runSite(w);
  if (!site) return null;
  const from = Date.parse(w.started_at) - 2000;
  const to = runGroup(w) === 'running' ? null : w.updated_at + 15000;
  return { site, from, to };
}
export const inWindow = (j, win) => j.source === win.site && Date.parse(j.created_at) >= win.from && (win.to == null || Date.parse(j.created_at) <= win.to);
export const windowParam = (win) => `${win.site}~${win.from}~${win.to ?? ''}`;
export function parseWindow(p) {
  const [site, from, to] = String(p || '').split('~');
  return site && from ? { site, from: Number(from), to: to ? Number(to) : null } : null;
}

// ---------- time ----------

export function ago(ms) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
export const when = (ms) => (ms ? new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
export const postedText = (j) => (j.days_ago === 0 ? 'Today' : j.days_ago === 1 ? '1 day ago' : j.days_ago != null ? `${j.days_ago} days ago` : j.posted || '—');

// ---------- toasts ----------

let toastItems = [];
let toastId = 0;
const toastListeners = new Set();
const emit = () => toastListeners.forEach((f) => f());
export function toast(t) {
  const id = ++toastId;
  toastItems = [...toastItems.filter((x) => !t.key || x.key !== t.key), { id, tone: 'info', ...t }];
  emit();
  if (t.timeout !== 0) setTimeout(() => dismiss(id), t.timeout || 6000);
  return id;
}
export function dismiss(id) { toastItems = toastItems.filter((t) => t.id !== id); emit(); }
export const useToasts = () => useSyncExternalStore((f) => { toastListeners.add(f); return () => toastListeners.delete(f); }, () => toastItems);

// ---------- CSV of chosen jobs, in exactly the server's CSV format ----------

function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// Asks the server for its CSV (all rows) and keeps only the given jobs, so columns and order stay the same.
export async function downloadCsvOf(jobs, name) {
  const r = await fetch('/api/export.csv?keepDuplicates=1');
  if (!r.ok) throw new Error(`The server answered with HTTP ${r.status}.`);
  const [head, ...rows] = parseCsv((await r.text()).replace(/^\ufeff/, ''));
  const want = new Set(jobs.map((j) => j.url));
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const kept = rows.filter((row) => want.has(row[1]));
  const blob = new Blob(['\ufeff' + [head, ...kept].map((l) => l.map(q).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name.replace(/[^\w.-]+/g, '_')}.csv` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  return kept.length;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const t = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(t); t.select();
    const ok = document.execCommand('copy'); t.remove();
    return ok;
  }
}

// Keeps Tab and Shift+Tab inside a side panel.
export function trapTab(e) {
  if (e.key !== 'Tab') return;
  const items = [...e.currentTarget.querySelectorAll('input, select, button, a[href], textarea, [tabindex="0"]')].filter((x) => !x.disabled && x.offsetParent !== null);
  const [a, z] = [items[0], items[items.length - 1]];
  if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
}

// ---------- icons (1.5px lines, 16px) ----------

const P = {
  overview: 'M3 3h6v8H3zM11 3h6v5h-6zM11 10h6v7h-6zM3 13h6v4H3z',
  jobs: 'M7 5V3.5h6V5M3 5h14v11H3zM3 10h14',
  searches: 'M8.5 14a5.5 5.5 0 1 1 0-11 5.5 5.5 0 0 1 0 11zM12.5 12.5 17 17',
  add: 'M10 4v12M4 10h12',
  lists: 'M7 5h10M7 10h10M7 15h10M3 5h.01M3 10h.01M3 15h.01',
  data: 'M10 3v9M6 8l4 4 4-4M4 15h12',
  menu: 'M3 5h14M3 10h14M3 15h14',
  collapse: 'M12 5l-5 5 5 5',
  expand: 'M8 5l5 5-5 5',
  close: 'M5 5l10 10M15 5 5 15',
  sun: 'M10 13.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM10 2v1.5M10 16.5V18M2 10h1.5M16.5 10H18M4.3 4.3l1 1M14.7 14.7l1 1M4.3 15.7l1-1M14.7 5.3l1-1',
  moon: 'M16 12.5A6.5 6.5 0 0 1 7.5 4a6.5 6.5 0 1 0 8.5 8.5z',
  external: 'M11 3h6v6M17 3l-8 8M14 12v4H4V6h4',
  chevron: 'M6 8l4 4 4-4',
  copy: 'M7 7h9v9H7zM4 13V4h9',
  columns: 'M3 4h14v12H3zM8 4v12M13 4v12',
  settings: 'M3 6h8M15 6h2M3 14h2M9 14h8M13 4v4M7 12v4',
  lock: 'M5 9h10v8H5zM7 9V6.5a3 3 0 0 1 6 0V9',
  check: 'M4.5 10.5l3.5 3.5 7.5-8',
  warn: 'M10 3.5l7.5 13h-15zM10 8.5v3.5M10 14.5v.01',
  trash: 'M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10M8.5 9v4.5M11.5 9v4.5',
};
export const Icon = ({ name, size = 16, label }) => html`<svg className="icon" width=${size} height=${size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden=${label ? undefined : 'true'} role=${label ? 'img' : undefined} aria-label=${label}><path d=${P[name]} /></svg>`;

// A small centred "are you sure?" box. Cancel has focus first; Esc cancels; focus returns to the opener.
export function ConfirmDialog({ title, children, confirmLabel, busyLabel, busy, error, onConfirm, onCancel }) {
  const cancelBtn = useRef(null);
  useEffect(() => {
    const opener = document.activeElement;
    cancelBtn.current && cancelBtn.current.focus();
    return () => { if (opener && document.contains(opener)) opener.focus(); };
  }, []);
  const keys = (e) => { if (e.key === 'Escape') { e.preventDefault(); if (!busy) onCancel(); } else trapTab(e); };
  return html`<div className="overlay center" onMouseDown=${(e) => { if (e.target === e.currentTarget && !busy) onCancel(); }}>
    <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body" onKeyDown=${keys}>
      <h2 id="confirm-title">${title}</h2>
      <div id="confirm-body" className="dialog-body">${children}</div>
      ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
      <div className="dialog-actions">
        <button ref=${cancelBtn} type="button" className="btn" onClick=${onCancel} disabled=${busy}>Cancel</button>
        <button type="button" className="btn btn-danger-solid" onClick=${onConfirm} disabled=${busy}>${busy ? html`<${Spinner} />${busyLabel || 'Working…'}` : confirmLabel}</button>
      </div>
    </div>
  </div>`;
}

// ---------- loaders ----------

// A turning ring in the current text colour. Screen readers hear the text next to it, not the ring.
export const Spinner = ({ size = 14 }) => html`<span className="spinner" style=${{ width: `${size}px`, height: `${size}px` }} aria-hidden="true"></span>`;
// A whole page or card that is still loading.
export const Loading = ({ text = 'Loading…' }) => html`<div className="state loading" role="status"><${Spinner} size=${24} /><p>${text}</p></div>`;
// Button text while it works: "⟳ Saving…".
export const BusyText = ({ busy, label, children }) => (busy ? html`<${Spinner} />${label}` : children);

export const Badge = ({ tone = 'neutral', children }) => html`<span className=${`badge ${tone}`}>${children}</span>`;
