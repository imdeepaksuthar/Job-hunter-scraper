// Settings: personal details, job keywords and the resume. Stored only in jobs.db on this computer.
import { html, useState, useEffect, useRef, api, errorText, toast, when, SITES, Icon, ConfirmDialog, Loading, Spinner, BusyText } from './lib.js';
import { badTerm } from './query.js';

// A tech stack word New search could not use: "in" would start the place, "last" a time, "jobs" is dropped.
const techProblem = (t) => (badTerm(t) ? 'leave out words like “in”, “jobs”, “posted”, “last” or “today”; New search would read them as a place or a time.' : '');
const techFlag = (t) => (badTerm(t) ? 'Not shown in New search: it has a word like “in”, “jobs” or “last”. Click to rename it.' : '');

const NOTICE = ['', 'Immediate', '15 days', '30 days', '45 days', '60 days', '90 days'];
const MODES = [['remote', 'Remote'], ['hybrid', 'Hybrid'], ['office', 'Office']];
const MAX_RESUME = 5 * 1024 * 1024;
const size = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

// The same checks the server makes, so mistakes show while typing; the server still has the last word.
function check(k, v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (k === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'Enter an email like name@example.com.';
  if (k === 'phone' && !/^\+?[\d\s().-]{7,20}$/.test(s)) return 'Use digits, spaces and an optional + (7 to 20 characters).';
  if (k === 'linkedinUrl' || k === 'portfolioUrl') { try { if (!/^https?:$/.test(new URL(s).protocol)) throw 0; } catch { return 'Enter a full link starting with https://'; } }
  const max = { experienceYears: 60, currentCtc: 1000, expectedCtc: 1000 }[k];
  if (max != null && !(Number(s) >= 0 && Number(s) <= max)) return `Enter a number from 0 to ${max}.`;
  return '';
}

// Known names (from GET /api/tech-names) that fit what is typed, best first: the name or one of its spellings
// typed in full, then names that start with it, then spellings that start with it, then names that contain it.
function suggestFor(text, names, have) {
  const t = text.trim().toLowerCase();
  if (!t || !names) return [];
  const taken = new Set(have.map((x) => x.toLowerCase()));
  const out = [];
  for (const n of names) {
    const name = n.name.toLowerCase();
    if (taken.has(name)) continue;
    const via = n.aliases.find((a) => a.startsWith(t));
    const rank = name === t || n.aliases.includes(t) ? 0 : name.startsWith(t) ? 1 : via ? 2 : name.includes(t) ? 3 : -1;
    if (rank >= 0) out.push({ name: n.name, rank, via: rank === 2 || (rank === 0 && name !== t) ? n.aliases.find((a) => a === t) || via : null });
  }
  return out.sort((a, b) => a.rank - b.rank || a.name.length - b.name.length || a.name.localeCompare(b.name)).slice(0, 8);
}
// A known name typed in full gets its usual spelling: nodejs -> Node.js, laravel -> Laravel.
const usualName = (x, names) => {
  const t = x.toLowerCase();
  const n = names && names.find((k) => k.name.toLowerCase() === t || k.aliases.includes(t));
  return n ? n.name : x;
};

// Words as chips. Enter (or a comma, when allowed) adds; Backspace in the empty box removes the last one.
// Click a chip to rename it (Enter or leaving saves, Esc cancels, empty deletes); × deletes it.
// validate(text) returns why a word cannot be used; flag(text) marks words saved earlier that have a problem.
// suggest: known names [{ name, aliases }]: a list under the box while typing (↑ ↓ to move, Enter or click to pick, Esc to close).
function TagInput({ id, value, onChange, placeholder, commas = true, describedBy, invalid, validate, flag, editable, suggest }) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(null); // highlighted suggestion; null = the default one
  const [listOpen, setListOpen] = useState(true);
  const [problem, setProblem] = useState('');
  const [editing, setEditing] = useState(-1);
  const [draft, setDraft] = useState('');
  const box = useRef(null);
  const editBox = useRef(null);
  useEffect(() => { if (editing >= 0 && editBox.current) { editBox.current.focus(); editBox.current.select(); } }, [editing]);
  const tidy = (x) => x.replace(/\s+/g, ' ').trim();
  const why = (x) => (validate ? validate(x) : '');
  const add = (raw) => {
    const parts = String(raw).split(commas ? /[,\n]/ : /\n/).map(tidy).filter(Boolean).map((x) => usualName(x, suggest));
    if (!parts.length) return true;
    const bad = parts.map((x) => [x, why(x)]).find(([, w]) => w);
    if (bad) { setProblem(`“${bad[0]}”: ${bad[1]}`); return false; }
    const have = new Set(value.map((x) => x.toLowerCase()));
    const next = [...value]; parts.forEach((x) => { if (!have.has(x.toLowerCase())) { have.add(x.toLowerCase()); next.push(x); } });
    onChange(next); setProblem('');
    return true;
  };
  const list = listOpen && editing < 0 ? suggestFor(text, suggest, value) : [];
  // The best match is picked by Enter, unless it only contains what was typed (then Enter adds the text as typed).
  const current = active ?? (list.length && list[0].rank <= 2 ? 0 : -1);
  const pick = (name) => { if (add(name)) { setText(''); setActive(null); } box.current && box.current.focus(); };
  const typed = (v) => { setText(v); setProblem(''); setActive(null); setListOpen(true); };
  const key = (e) => {
    if (list.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); const n = list.length; setActive(((current < 0 ? (e.key === 'ArrowDown' ? -1 : 0) : current) + (e.key === 'ArrowDown' ? 1 : n - 1)) % n); }
    else if (list.length && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setListOpen(false); }
    else if (e.key === 'Enter' && list.length && current >= 0) { e.preventDefault(); pick(list[current].name); }
    else if (e.key === 'Enter' || (commas && e.key === ',')) { e.preventDefault(); if (add(text)) { setText(''); setActive(null); } }
    else if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
  };
  const paste = (e) => { const t = e.clipboardData.getData('text'); if (/[,\n]/.test(t)) { e.preventDefault(); add(t); } };
  const startEdit = (i) => { setEditing(i); setDraft(value[i]); setProblem(''); };
  const stopEdit = (focusChip) => { const i = editing; setEditing(-1); if (focusChip) setTimeout(() => { const el = document.getElementById(`${id}-chip-${i}`) || box.current; if (el) el.focus(); }, 0); };
  const commit = (focusChip) => {
    if (editing < 0) return;
    const x = tidy(draft);
    if (!x) { onChange(value.filter((_, j) => j !== editing)); setProblem(''); setEditing(-1); if (focusChip) setTimeout(() => box.current && box.current.focus(), 0); return; }
    if (value.some((y, j) => j !== editing && y.toLowerCase() === x.toLowerCase())) { setProblem(`“${x}” is already in the list.`); return; }
    const w = why(x);
    if (w) { setProblem(`“${x}”: ${w}`); return; }
    if (x !== value[editing]) onChange(value.map((y, j) => (j === editing ? x : y)));
    setProblem(''); stopEdit(focusChip);
  };
  const editKey = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setProblem(''); stopEdit(true); }
  };
  const errId = `${id}-problem`;
  const listId = `${id}-suggest`;
  return html`<div className="tags-wrap"><div className="tags-box"><div className=${`tags ${invalid || problem ? 'is-invalid' : ''}`} onMouseDown=${(e) => { if (e.target === e.currentTarget) { e.preventDefault(); box.current.focus(); } }}>
    ${value.map((t, i) => {
      if (i === editing) {
        return html`<span key=${`edit-${i}`} className="tag tag-editing"><label htmlFor=${`${id}-edit`} className="sr-only">Rename ${t}</label>
          <input ref=${editBox} id=${`${id}-edit`} type="text" value=${draft} maxLength="60" size=${Math.max(4, draft.length + 1)} onInput=${(e) => { setDraft(e.target.value); setProblem(''); }} onKeyDown=${editKey} onBlur=${() => commit(false)} aria-describedby=${problem ? errId : undefined} aria-invalid=${problem ? 'true' : undefined} /></span>`;
      }
      const note = flag ? flag(t) : '';
      return html`<span key=${t} className=${`tag ${note ? 'warn' : ''}`} title=${note || undefined}>
        ${editable ? html`<button type="button" id=${`${id}-chip-${i}`} className="tag-text" onClick=${() => startEdit(i)} aria-label=${`Rename ${t}${note ? `. ${note}` : ''}`}>${note ? html`<${Icon} name="warn" size=${12} />` : null}${t}</button>` : t}
        <button type="button" className="tag-x" onClick=${() => onChange(value.filter((x) => x !== t))} aria-label=${`Delete ${t}`}><${Icon} name="close" size=${12} /></button></span>`;
    })}
    <input ref=${box} id=${id} type="text" value=${text} onInput=${(e) => typed(e.target.value)} onKeyDown=${key} onPaste=${paste} onBlur=${() => { if (add(text)) setText(''); setActive(null); }}
      placeholder=${value.length ? '' : placeholder} aria-describedby=${[describedBy, problem ? errId : ''].filter(Boolean).join(' ') || undefined} aria-invalid=${invalid || problem ? 'true' : undefined}
      autoComplete="off" ...${suggest ? { role: 'combobox', 'aria-autocomplete': 'list', 'aria-expanded': list.length > 0, 'aria-controls': listId, 'aria-activedescendant': list.length && current >= 0 ? `${listId}-${current}` : undefined } : {}} />
  </div>
  ${list.length ? html`<ul id=${listId} className="suggest" role="listbox" aria-label="Suggestions">${list.map((s, i) => html`<li key=${s.name} id=${`${listId}-${i}`} role="option" aria-selected=${i === current}
      onMouseDown=${(e) => { e.preventDefault(); pick(s.name); }} onMouseEnter=${() => setActive(i)}><span>${s.name}</span>${s.via ? html`<span className="muted small">${s.via}</span>` : null}</li>`)}</ul>` : null}
  </div>
  ${problem ? html`<div id=${errId} className="field-error" role="alert">${problem}</div>` : null}</div>`;
}

// ---------- search speed ----------
const SPEED_SITES = [['linkedin', 'LinkedIn'], ['naukri', 'Naukri'], ['indeed', 'Indeed'], ['hirist', 'Hirist'], ['glassdoor', 'Glassdoor']];
// Sites without a result-page limit to set here.
const NO_PAGES = { linkedin: 'No page limit', glassdoor: '1 search page; job pages in config.js' };
const MAX_WAIT = 600;
// The same rules as lib/speed.js: empty is the default; never faster than the defaults (config.js).
function speedProblems(speed = {}, defs) {
  const errs = {};
  if (!defs) return errs;
  for (const [site, name] of SPEED_SITES) {
    const s = speed[site] || {}; const d = defs[site];
    if (!d) continue; // a server from before this site was added
    const num = (k) => (s[k] === '' || s[k] == null ? null : Number(s[k]));
    const whole = (n) => Number.isInteger(n);
    const wMin = num('waitMin'); const wMax = num('waitMax');
    const okMin = wMin === null || (whole(wMin) && wMin >= d.waitMin && wMin <= MAX_WAIT);
    if (!okMin) errs[`speed-${site}-waitMin`] = `${name}: the shortest wait must be a whole number from ${d.waitMin} to ${MAX_WAIT} seconds.`;
    const low = Math.max(d.waitMax, okMin && wMin !== null ? wMin : d.waitMin);
    if (wMax !== null && !(whole(wMax) && wMax >= low && wMax <= MAX_WAIT)) errs[`speed-${site}-waitMax`] = `${name}: the longest wait must be a whole number from ${low} to ${MAX_WAIT} seconds.`;
    else if (wMax === null && okMin && wMin !== null && wMin > d.waitMax) errs[`speed-${site}-waitMax`] = `${name}: the longest wait must be at least the shortest (${wMin} seconds).`;
    if (d.maxPages !== undefined) { const p = num('maxPages'); if (p !== null && !(whole(p) && p >= 1 && p <= d.maxPages)) errs[`speed-${site}-maxPages`] = `${name}: result pages per run must be a whole number from 1 to ${d.maxPages}.`; }
  }
  return errs;
}

function SpeedCard({ speed = {}, defs, errors, onChange }) {
  if (!defs) return html`<div className="alert warn">Restart the web page to change search speed: Ctrl+C in its terminal, then <code>npm run web</code>.</div>`;
  const val = (site, k) => (speed[site] && speed[site][k] != null ? String(speed[site][k]) : '');
  const eff = (site, k) => { const v = Number(val(site, k)); return val(site, k) !== '' && Number.isFinite(v) ? v : defs[site][k]; };
  const box = (site, name, k, label) => {
    const id = `set-speed-${site}-${k}`; const err = errors[`speed-${site}-${k}`];
    return html`<span className="speed-box"><label htmlFor=${id} className="sr-only">${name}: ${label}</label>
      <input id=${id} type="number" inputMode="numeric" className="num" min=${k === 'maxPages' ? 1 : defs[site][k === 'waitMax' ? 'waitMax' : 'waitMin']} max=${k === 'maxPages' ? defs[site].maxPages : MAX_WAIT} step="1"
        value=${val(site, k)} placeholder=${String(defs[site][k])} onInput=${(e) => onChange(site, k, e.target.value)}
        aria-invalid=${err ? 'true' : undefined} aria-describedby=${err ? `${id}-err` : 'speed-help'} /></span>`;
  };
  const shown = SPEED_SITES.filter(([site]) => defs[site]).flatMap(([site]) => ['waitMin', 'waitMax', 'maxPages'].map((k) => [`speed-${site}-${k}`, errors[`speed-${site}-${k}`]])).filter(([, m]) => m);
  return html`<div className="speed">
    <table className="speed-table">
      <thead><tr><th scope="col">Site</th><th scope="col">Wait between pages</th><th scope="col">Result pages per run</th><th scope="col">At most</th></tr></thead>
      <tbody>${SPEED_SITES.filter(([site]) => defs[site]).map(([site, name]) => {
        const perMin = Math.floor(60 / Math.max(1, eff(site, 'waitMin')));
        const changed = !!speed[site] && Object.keys(speed[site]).length > 0;
        return html`<tr key=${site}><th scope="row">${name}${changed ? html` <span className="badge info">Changed</span>` : null}</th>
          <td data-label="Wait between pages"><span className="speed-wait">${box(site, name, 'waitMin', 'shortest wait in seconds')}<span className="muted">to</span>${box(site, name, 'waitMax', 'longest wait in seconds')}<span className="muted">seconds</span></span></td>
          <td data-label="Result pages per run">${defs[site].maxPages === undefined ? html`<span className="muted small">${NO_PAGES[site] || 'No page limit'}</span>` : defs[site].maxPages <= 1 ? html`<span className="muted small">1 (already the least)</span>` : box(site, name, 'maxPages', 'result pages per run')}</td>
          <td data-label="At most" className="muted small">${perMin} page${perMin === 1 ? '' : 's'} a minute</td></tr>`;
      })}</tbody></table>
    ${shown.map(([k, m]) => html`<div key=${k} id=${`set-${k}-err`} className="field-error">${m}</div>`)}
    <p id="speed-help" className="help">Empty boxes use the default shown in grey (from <code>config.js</code>), which is also the fastest allowed: you can make a site wait longer or open fewer result pages, never go faster. Each wait is picked at random between the two numbers. Searches started after you save use the new values; a running search keeps its own.</p>
  </div>`;
}

// Glassdoor searches use their own browser profile; this opens Glassdoor's sign-in page in it.
function GlassdoorSignIn() {
  const [s, setS] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = async () => { const r = await api('/api/glassdoor/signin').catch(() => null); if (r && !r.error) setS(r); else if (r && r.error) setError(errorText(r, 'Restart the web page to use this.')); };
  useEffect(() => { load(); }, []);
  useEffect(() => { if (!s || !s.windowOpen) return undefined; const t = setInterval(load, 3000); return () => clearInterval(t); }, [s && s.windowOpen]);
  const open = async () => {
    setBusy(true); setError('');
    const r = await api('/api/glassdoor/signin', {}).catch(() => ({ error: 'The web server did not answer.' }));
    setBusy(false);
    if (r.error) return setError(errorText(r, 'Could not open the sign-in window.'));
    toast({ tone: 'ok', text: 'A Chrome window opened. Sign in to Glassdoor there, then close it.' });
    load();
  };
  const resume = async () => {
    setError('');
    const r = await api('/api/glassdoor/resume-job-pages', {}).catch(() => ({ error: 'The web server did not answer.' }));
    if (r.error) return setError(errorText(r, 'That did not work.'));
    toast({ tone: 'ok', text: 'The next Glassdoor search reads job pages again. If Glassdoor refuses again, it stops and pauses them again.' });
    load();
  };
  const pausedJobs = s && s.paused && s.paused.jobPages;
  const pausedSite = s && s.paused && s.paused.site;
  if (!s) return error ? html`<div className="alert warn">${error}</div>` : html`<${Loading} text="Checking…" />`;
  return html`<div className="field">
    <p id="gd-signin-state">${s.windowOpen ? html`<b>The sign-in window is open.</b> Sign in there, then close the window.`
      : s.profileSaved ? html`A Glassdoor browser profile is saved on this computer (last used ${when(Date.parse(s.lastUsed))}). If Glassdoor asks for a sign-in during a search, the search stops and says so: sign in again here.`
      : 'Not signed in yet. Glassdoor searches also work without it, but Glassdoor may ask for a sign-in sooner.'}</p>
    ${pausedSite ? html`<div className="alert warn" id="gd-pause-site"><b>Glassdoor searches are paused until ${when(Date.parse(pausedSite.until))}.</b> At ${when(Date.parse(pausedSite.at))}: ${pausedSite.reason} Glassdoor is left alone for a while.</div>` : null}
    ${pausedJobs ? html`<div className="alert warn" id="gd-pause-jobs"><b>Job pages are paused until ${when(Date.parse(pausedJobs.until))}.</b> At ${when(Date.parse(pausedJobs.at))}, on a job page: ${pausedJobs.reason} Until then Glassdoor searches save what the search page shows: title, company, place, salary and age, with the job link to open yourself.
      <div className="row"><button type="button" className="btn btn-sm" onClick=${resume}>Read job pages again on the next search</button></div></div>` : null}
    ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
    <div className="row"><button type="button" className="btn" onClick=${open} disabled=${busy || s.windowOpen || s.searchRunning} aria-describedby="gd-signin-state gd-signin-help"><${BusyText} busy=${busy} label="Opening…">${s.profileSaved ? 'Sign in again' : 'Sign in to Glassdoor'}</${BusyText}></button>
      ${s.searchRunning ? html`<span className="help">A Glassdoor search is running; sign in after it ends.</span>` : null}</div>
    <p id="gd-signin-help" className="help">Opens Glassdoor's own sign-in page in a separate Chrome window. You type your details there; Job Hunter never sees, saves or sends them. The sign-in stays in the <code>glassdoor-profile</code> folder on this computer.</p>
  </div>`;
}

function Resume({ resume, onChanged }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [over, setOver] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const file = useRef(null);
  const upload = async (f) => {
    setError('');
    if (!f) return;
    if (!/\.(pdf|docx?)$/i.test(f.name)) return setError('Upload a PDF or Word file (.pdf, .docx or .doc).');
    if (f.size > MAX_RESUME) return setError(`This file is ${size(f.size)}. The limit is 5 MB.`);
    if (!f.size) return setError('The file is empty.');
    setBusy('Uploading…');
    const r = await fetch('/api/resume', { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: f })
      .then(async (x) => ({ status: x.status, ...(await x.json().catch(() => ({ error: `The server answered with HTTP ${x.status}.` }))) }))
      .catch(() => ({ error: 'The web server did not answer.' }));
    setBusy('');
    if (file.current) file.current.value = '';
    if (r.error) return setError(errorText(r, 'Could not upload the file.'));
    toast({ tone: 'ok', text: `Resume saved: ${r.resume.name}.` });
    onChanged();
  };
  const remove = async () => {
    setBusy('Removing…');
    const r = await api('/api/resume/delete', {}).catch(() => ({ error: 'The web server did not answer.' }));
    setBusy(''); setConfirm(false);
    if (r.error) return setError(errorText(r, 'Could not remove the resume.'));
    toast({ tone: 'ok', text: 'Resume removed.' });
    onChanged();
  };
  const drop = (e) => { e.preventDefault(); setOver(false); upload(e.dataTransfer.files[0]); };
  const picker = html`<input ref=${file} type="file" id="resume-file" className="sr-only" accept=".pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange=${(e) => upload(e.target.files[0])} />`;
  const ext = resume ? (resume.name.match(/\.(\w+)$/) || [0, 'file'])[1].toUpperCase() : '';
  return html`<div>
    ${resume ? html`<div className="resume-file">
        <span className="format-tag">${ext}</span>
        <div className="grow"><div className="resume-name" title=${resume.name}>${resume.name}</div>
          <div className="small muted"><span className="num">${size(resume.size)}</span> · uploaded ${when(Date.parse(resume.uploadedAt))}</div></div>
        <div className="row">
          ${resume.mime === 'application/pdf' ? html`<a className="btn btn-sm" href="/api/resume" target="_blank" rel="noopener noreferrer">View <${Icon} name="external" size=${12} /></a>` : null}
          <a className="btn btn-sm" href="/api/resume?download=1">Download</a>
          <label className="btn btn-sm" htmlFor="resume-file">Replace</label>
          <button type="button" className="btn btn-sm btn-danger" onClick=${() => setConfirm(true)}>Remove</button>
        </div>${picker}
      </div>`
    : html`<div className=${`dropzone ${over ? 'over' : ''}`} onDragOver=${(e) => { e.preventDefault(); setOver(true); }} onDragLeave=${() => setOver(false)} onDrop=${drop}>
        <div><b>Drop your resume here</b> or <label className="btn-text" htmlFor="resume-file">choose a file</label></div>
        <div className="small muted">PDF or Word (.pdf, .docx, .doc), up to 5 MB</div>${picker}
      </div>`}
    ${busy ? html`<p className="small muted busy-line" role="status"><${Spinner} />${busy}</p>` : null}
    ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
    ${confirm ? html`<${ConfirmDialog} title="Remove your resume?" confirmLabel="Remove resume" busyLabel="Removing…" busy=${!!busy} onConfirm=${remove} onCancel=${() => setConfirm(false)}>
      <p><b>${resume.name}</b> is deleted from this computer's database. You can upload it again at any time.</p></${ConfirmDialog}>` : null}
  </div>`;
}

export function SettingsPage({ me, onSaved }) {
  const [form, setForm] = useState(null);
  const [techNames, setTechNames] = useState(null); // known names, suggested in Tech stack
  useEffect(() => { api('/api/tech-names').then((r) => { if (Array.isArray(r)) setTechNames(r); }).catch(() => {}); }, []);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const page = useRef(null);
  useEffect(() => { if (me && me.profile && !form) setForm(me.profile); }, [me]);
  useEffect(() => { // "Manage in Settings" from New search: go straight to the Tech stack box
    if (!form || !/[?&]focus=keywords\b/.test(location.hash)) return;
    const el = document.getElementById('set-keywords');
    if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); }
  }, [!!form]);
  const dirty = !!(form && me && me.profile && JSON.stringify(form) !== JSON.stringify(me.profile));
  useEffect(() => { // warn before closing the tab with unsaved changes
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!me) return html`<div className="page narrow-page"><h1>Settings</h1><${Loading} text="Loading your settings…" /></div>`;
  if (me.error) return html`<div className="page narrow-page"><h1>Settings</h1><div className="alert bad" role="alert">Could not load your settings: ${errorText(me, 'unknown error')}</div></div>`;
  if (!form) return null;

  const set = (k, v) => { setForm((f) => ({ ...f, [k]: v })); if (errors[k]) setErrors((e) => ({ ...e, [k]: check(k, v) })); };
  const blur = (k) => setErrors((e) => ({ ...e, [k]: check(k, form[k]) }));
  const toggle = (k, v, on) => set(k, on ? [...form[k], v] : form[k].filter((x) => x !== v));
  const setSpeed = (site, k, v) => {
    const sp = { ...(form.speed || {}) }; const one = { ...(sp[site] || {}) };
    if (v === '') delete one[k]; else one[k] = v;
    if (Object.keys(one).length) sp[site] = one; else delete sp[site];
    setForm((f) => ({ ...f, speed: sp }));
    const had = Object.keys(errors).some((x) => x.startsWith('speed-'));
    if (had) setErrors((e) => ({ ...Object.fromEntries(Object.entries(e).filter(([x]) => !x.startsWith('speed-'))), ...speedProblems(sp, me.speedDefaults) }));
  };
  const save = async (e) => {
    if (e) e.preventDefault();
    const local = { ...Object.fromEntries(Object.keys(form).map((k) => [k, check(k, form[k])]).filter(([, m]) => m)), ...speedProblems(form.speed, me.speedDefaults) };
    setProblem('');
    if (Object.keys(local).length) { setErrors(local); focusFirst(local); return; }
    setSaving(true);
    const r = await api('/api/profile', form).catch(() => ({ error: 'The web server did not answer.' }));
    setSaving(false);
    if (r.fields) { setErrors(r.fields); focusFirst(r.fields); return; }
    if (r.error) { setProblem(errorText(r, 'Could not save.')); return; }
    setErrors({}); setForm(r.profile);
    onSaved(); // the save bar then says "All changes saved" (read out too); a toast here would cover the Save button

  };
  const focusFirst = (errs) => setTimeout(() => { const el = page.current && page.current.querySelector(Object.keys(errs).map((k) => `#set-${k}`).join(',')); if (el) el.focus(); }, 0);
  const discard = () => { setForm(me.profile); setErrors({}); setProblem(''); };
  const keys = (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty && !saving) save(); } };

  const field = (k, label, opts = {}) => {
    const err = errors[k];
    const help = opts.help ? `set-${k}-help` : undefined;
    const describedBy = [help, err ? `set-${k}-err` : ''].filter(Boolean).join(' ') || undefined;
    const input = opts.select
      ? html`<select id=${`set-${k}`} value=${form[k] || ''} onChange=${(e) => set(k, e.target.value)}>${opts.select.map((o) => html`<option key=${o} value=${o}>${o || 'Not set'}</option>`)}</select>`
      : opts.area
        ? html`<textarea id=${`set-${k}`} rows="4" maxLength=${opts.max} value=${form[k] || ''} onInput=${(e) => set(k, e.target.value)} aria-describedby=${describedBy} placeholder=${opts.placeholder || ''}></textarea>`
        : html`<input id=${`set-${k}`} type=${opts.type || 'text'} inputMode=${opts.mode} className=${opts.type === 'number' ? 'num' : ''} min=${opts.type === 'number' ? 0 : undefined} step=${opts.step}
            autoComplete=${opts.auto || 'off'} maxLength=${opts.max} value=${form[k] ?? ''} onInput=${(e) => set(k, e.target.value)} onBlur=${() => blur(k)}
            aria-invalid=${err ? 'true' : undefined} aria-describedby=${describedBy} placeholder=${opts.placeholder || ''} />`;
    return html`<div className=${`field ${opts.wide ? 'span2' : ''}`}>
      <label htmlFor=${`set-${k}`}>${label}</label>
      ${opts.unit ? html`<span className="input-suffix">${input}<span className="muted">${opts.unit}</span></span>` : input}
      ${opts.help ? html`<div id=${help} className="help">${opts.help}${opts.area ? html` <span className="num">${(form[k] || '').length}/${opts.max}</span>` : null}</div>` : null}
      ${err ? html`<div id=${`set-${k}-err`} className="field-error">${err}</div>` : null}
    </div>`;
  };
  const tags = (k, label, help, placeholder, commas = true, more = {}) => html`<div className="field">
      <label htmlFor=${`set-${k}`}>${label}</label>
      <${TagInput} id=${`set-${k}`} value=${form[k]} onChange=${(v) => set(k, v)} placeholder=${placeholder} commas=${commas} describedBy=${`set-${k}-help`} invalid=${!!errors[k]} editable ...${more} />
      <div id=${`set-${k}-help`} className="help">${help}</div>
      ${errors[k] ? html`<div className="field-error">${errors[k]}</div>` : null}
    </div>`;

  return html`<div className="page narrow-page settings-page" ref=${page} onKeyDown=${keys}>
    <div className="page-head"><div><h1>Settings</h1><p className="muted page-sub">Your details, job keywords and resume, ready when you apply.</p></div></div>
    <div className="privacy-note"><${Icon} name="lock" size=${16} />
      <p>Saved only on this computer, inside <code>jobs.db</code>. Nothing here is sent to a job site: a search sends only the search text you start it with, it is not uploaded to GitHub, and <b>Clear all records</b> keeps it.</p></div>

    <form onSubmit=${save} noValidate>
      <section className="card settings" aria-labelledby="pd-title">
        <div className="settings-side"><h2 id="pd-title">Personal details</h2><p className="small muted">The answers application forms ask for most, kept in one place.</p></div>
        <div className="settings-main grid2">
          ${field('fullName', 'Full name', { auto: 'name', max: 100 })}
          ${field('email', 'Email', { type: 'email', auto: 'email', max: 200, placeholder: 'name@example.com' })}
          ${field('phone', 'Phone', { type: 'tel', auto: 'tel', max: 30, placeholder: '+91 98765 43210' })}
          ${field('city', 'Current city', { max: 100 })}
          ${field('currentTitle', 'Current job title', { max: 120, placeholder: 'PHP Developer' })}
          ${field('currentCompany', 'Current company', { max: 120 })}
          ${field('experienceYears', 'Total experience', { type: 'number', step: '0.5', mode: 'decimal', unit: 'years' })}
          ${field('noticePeriod', 'Notice period', { select: NOTICE })}
          ${field('currentCtc', 'Current CTC', { type: 'number', step: '0.1', mode: 'decimal', unit: 'LPA' })}
          ${field('expectedCtc', 'Expected CTC', { type: 'number', step: '0.1', mode: 'decimal', unit: 'LPA' })}
          ${field('linkedinUrl', 'LinkedIn profile', { type: 'url', max: 300, placeholder: 'https://www.linkedin.com/in/…' })}
          ${field('portfolioUrl', 'GitHub or portfolio', { type: 'url', max: 300, placeholder: 'https://github.com/…' })}
          ${field('summary', 'Short summary', { area: true, wide: true, max: 2000, help: 'A few lines about you, to paste into “About you” boxes.', placeholder: '' })}
        </div>
      </section>

      <section className="card settings" aria-labelledby="kw-title">
        <div className="settings-side"><h2 id="kw-title">Job keywords</h2><p className="small muted">What you are looking for. Your tech stack is the list of skills in New search and is highlighted on the Jobs page. Saved searches and locations appear in New search too. Changes show there after you save.</p></div>
        <div className="settings-main">
          ${tags('keywords', 'Tech stack', 'Type a skill: known names are suggested (↑ ↓ and Enter, or click). Press Enter or a comma after each one. Click a skill to rename it, × to delete it. Up to 50. New search shows them in this order; the Jobs page highlights them.', 'Laravel, PHP, Vue.js…', true, { validate: techProblem, flag: techFlag, suggest: techNames })}
          ${tags('searches', 'Saved searches', 'Press Enter after each one. They become one-click choices in New search.', 'laravel jobs posted in last week in india', false)}
          ${tags('locations', 'Preferred locations', 'Suggested for Location in New search.', 'Remote, Ahmedabad…')}
          <div className="grid2">
            <fieldset className="field"><legend>Work mode</legend>
              <div className="row">${MODES.map(([v, l]) => html`<label key=${v} className="check"><input type="checkbox" checked=${form.workModes.includes(v)} onChange=${(e) => toggle('workModes', v, e.target.checked)} /> ${l}</label>`)}</div></fieldset>
            <fieldset className="field" aria-describedby="set-sites-help"><legend>Sites in New search</legend>
              <div className="row">${SITES.map(([v, l], i) => html`<label key=${v} className="check"><input type="checkbox" id=${i ? undefined : 'set-sites'} checked=${form.sites.includes(v)} onChange=${(e) => toggle('sites', v, e.target.checked)} /> ${l}</label>`)}</div>
              <div id="set-sites-help" className="help">New search shows only these sites. None ticked: it shows all of them.</div></fieldset>
          </div>
        </div>
      </section>

      <section className="card settings" aria-labelledby="sp-title">
        <div className="settings-side"><h2 id="sp-title">Search speed</h2><p className="small muted">How gently each site is read: the wait between two pages and how many result pages one run opens. Slower is kinder to the sites and less likely to be refused.</p>
          ${form.speed && Object.keys(form.speed).length ? html`<button type="button" className="btn btn-sm" onClick=${() => { setForm((f) => ({ ...f, speed: {} })); setErrors((e) => Object.fromEntries(Object.entries(e).filter(([x]) => !x.startsWith('speed-')))); }}>Use defaults</button>` : null}</div>
        <div className="settings-main"><${SpeedCard} speed=${form.speed} defs=${me.speedDefaults} errors=${errors} onChange=${setSpeed} /></div>
      </section>

      <div className=${`savebar ${dirty ? 'is-dirty' : ''}`} role="region" aria-label="Save settings">
        <span className="small" aria-live="polite">${saving ? 'Saving…' : dirty ? html`<b>Unsaved changes</b>` : me.updatedAt ? html`<span className="muted">All changes saved · ${when(Date.parse(me.updatedAt))}</span>` : html`<span className="muted">Nothing saved yet</span>`}</span>
        ${problem ? html`<span className="field-error" role="alert">${problem}</span>` : null}
        <span className="grow"></span>
        ${dirty ? html`<button type="button" className="btn" onClick=${discard} disabled=${saving}>Discard</button>` : null}
        <button type="submit" className="btn btn-primary" disabled=${!dirty || saving} title="Ctrl+S"><${BusyText} busy=${saving} label="Saving…">Save changes</${BusyText}></button>
      </div>
    </form>

    <section className="card settings" aria-labelledby="cv-title">
      <div className="settings-side"><h2 id="cv-title">Resume</h2><p className="small muted">Saved as soon as you upload it, separate from the button above. Only you can open it, from this computer.</p></div>
      <div className="settings-main"><${Resume} resume=${me.resume} onChanged=${onSaved} /></div>
    </section>

    <section className="card settings" aria-labelledby="gd-title">
      <div className="settings-side"><h2 id="gd-title">Glassdoor</h2><p className="small muted">Sign-in is optional. Glassdoor searches run in their own browser profile, separate from your normal Chrome. After a refusal, Glassdoor is left alone for a while; it shows here.</p></div>
      <div className="settings-main"><${GlassdoorSignIn} /></div>
    </section>
  </div>`;
}
