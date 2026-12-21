// React app without a build step: React and htm load from esm.sh (needs internet the first time).
import React, { useEffect, useMemo, useState, useCallback } from 'https://esm.sh/react@18.3.1';
import { createRoot } from 'https://esm.sh/react-dom@18.3.1/client';
import htm from 'https://esm.sh/htm@3.1.1';

const html = htm.bind(React.createElement);
const api = (url, body) => fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}).then((r) => r.json());
const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };
const LS = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const COLS = [
  ['job', 'Job (click to open)'], ['apply', 'Apply'], ['posted', 'Posted'], ['min_exp', 'Min Exp'],
  ['frontend', 'Frontend Tech'], ['backend', 'Backend Tech'], ['tools', 'Major Tech / Tools'], ['salary', 'Salary Range'],
  ['location', 'Location'], ['max_lpa', 'Max LPA'], ['days_ago', 'Days Ago'], ['applied', 'Applied'], ['notes', 'Notes'], ['list', 'List'],
];
// Shown with "More columns". Each site fills the ones it has; LinkedIn fills few.
const MORE_COLS = [
  ['source', 'Source'], ['apply_type', 'Apply Type'], ['naukri_url', 'Naukri URL'], ['external_apply_url', 'External Apply URL'], ['naukri_job_id', 'Naukri Job ID'],
  ['max_exp', 'Max Exp'], ['openings', 'Openings'], ['applicants', 'Applicants'], ['key_skills', 'Key Skills'], ['role', 'Role'], ['role_category', 'Role Category'],
  ['department', 'Department'], ['industry', 'Industry'], ['employment_type', 'Employment Type'], ['education', 'Education'], ['external_title', 'External Page Title'],
  ['external_location', 'External Location'], ['external_experience', 'External Experience'], ['external_salary', 'External Salary'], ['external_status', 'External Scrape Status'], ['scraped_at', 'Scraped At'],
  ['indeed_url', 'Indeed URL'], ['indeed_job_key', 'Indeed Job Key'], ['job_type', 'Job Type'], ['salary_type', 'Salary Type'], ['salary_source', 'Salary Source'], ['salary_flag', 'Salary Flag'],
  ['company_rating', 'Company Rating'], ['sponsored', 'Sponsored'], ['hirist_url', 'Hirist URL'], ['hirist_job_id', 'Hirist Job ID'], ['recruiter_actions', 'Recruiter Actions'],
  ['work_from_home', 'Work From Home'], ['crawled', 'Crawled'],
];
const SITES = [['linkedin', 'LinkedIn'], ['naukri', 'Naukri'], ['indeed', 'Indeed'], ['hirist', 'Hirist']];
const moreCell = (j, k) => {
  const v = j[k];
  if (v == null || v === '') return '';
  if (k === 'source') return (SITES.find(([s]) => v.replace(/^in\./, '').startsWith(s)) || [0, v])[1];
  if (k === 'apply_type') return v.toUpperCase();
  if (/_url$/.test(k)) return html`<a href=${v} target="_blank" rel="noopener">${new URL(v).hostname} ↗</a>`;
  if (k === 'scraped_at') return new Date(v).toLocaleString();
  return v;
};
const applyLabel = (j) => {
  const site = SITES.find(([s]) => s === j.source && s !== 'linkedin');
  return !site ? 'Apply ↗' : j.apply_type === 'external' ? 'Company Site ↗' : `${site[1]} Apply ↗`;
};

function NewSearch({ lists }) {
  const [f, setF] = useState(LS.get('search', { query: '', linkedin: true, naukri: true, list: '', max: '10' }));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); LS.set('search', n); };
  const start = async (e) => {
    e.preventDefault();
    setBusy(true); setNote(null);
    const r = await api('/api/search/start', f).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    setNote(r.ok ? { text: 'Started in a new terminal window. Progress appears below in a few seconds.' } : { bad: true, text: r.error === 'not found' ? 'Restart the web page first: Ctrl+C in its terminal, then npm run web.' : r.error || 'Could not start the search.' });
  };
  return html`<form class="card" onSubmit=${start}>
    <h2>New search</h2>
    <input type="text" class="wide" aria-label="Search text" value=${f.query} onInput=${(e) => set('query', e.target.value)} placeholder="laravel jobs posted in last week in india" />
    <div class="row" style=${{ marginTop: 8 }}>
      ${SITES.map(([s, name]) => html`<label key=${s}><input type="checkbox" checked=${!!f[s]} onChange=${(e) => set(s, e.target.checked)} /> ${name}</label>`)}
      <label>List <input type="text" list="search-lists" value=${f.list} onInput=${(e) => set('list', e.target.value)} placeholder="batch8" /></label>
      <datalist id="search-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist>
      <label>Max jobs per site <input type="number" min="1" max="1000" style=${{ width: 80 }} value=${f.max} onInput=${(e) => set('max', e.target.value)} placeholder="all" /></label>
      <button class="primary" type="submit" disabled=${busy || !f.query.trim() || !SITES.some(([s]) => f[s])}>${busy ? 'Starting…' : 'Start search'}</button>
      ${note ? html`<span class=${note.bad ? 'error' : 'small'} role="status">${note.text}</span>` : null}
    </div>
    <div class="row" style=${{ marginTop: 10 }}>
      <span>Or search yourself in your browser:</span>
      ${SITES.map(([s, name]) => html`<a key=${s} class="btn small" href=${f.query.trim() || s === 'hirist' ? `/open/${s}?q=${encodeURIComponent(f.query)}` : null} aria-disabled=${!f.query.trim() && s !== 'hirist'} target="_blank" rel="noopener noreferrer">${name} ↗</a>`)}
    </div>
  </form>`;
}

function Workers({ workers, queue, onClear, onRetry, onStop }) {
  const active = workers.filter((w) => !['finished', 'stopped', 'error'].includes(w.status));
  return html`<section class="card">
    <div class="row"><h2 class="grow">Terminals (${active.length} running)</h2>
      <span class="small">Queue: ${queue.queued || 0} waiting · ${queue.claimed || 0} reading · ${queue.done || 0} done · ${queue.failed || 0} failed</span>
      ${queue.failed ? html`<button onClick=${onRetry}>Retry failed</button>` : null}
      <button onClick=${onClear}>Clear finished</button></div>
    ${workers.length === 0 ? html`<p class="small">Nothing is running. Start a search above, or run <code>node worker.js</code> to read links you added.</p>` : null}
    <div class="workers">${workers.map((w) => html`<div class="worker" key=${w.name}>
      <div class="top"><span class="name">${w.name}</span><span class=${'badge ' + String(w.status).replace(/\W+/g, '-')}>${w.status}</span></div>
      <div class="small">${w.kind}${w.query ? ` · “${w.query}”` : ''}</div>
      ${w.total ? html`<div class="bar"><div style=${{ width: `${(100 * w.done) / w.total}%` }}></div></div><div class="small">${w.done} / ${w.total}</div>` : null}
      <div class="small">${w.message || ''}</div>
      ${w.current ? html`<div class="small"><a href=${w.current} target="_blank" rel="noopener">${w.current}</a></div>` : null}
      <div class="row"><span class="small grow">updated ${ago(w.updated_at)}</span>
        ${w.alive && /search$/.test(w.kind || '') && active.includes(w) && w.status !== 'blocked' ? html`<button class="danger" disabled=${w.stopping} onClick=${() => onStop(w.name)}>${w.stopping ? 'Stopping…' : 'Stop'}</button>` : null}</div>
    </div>`)}</div>
  </section>`;
}

function AddLinks({ lists, onAdded }) {
  const [text, setText] = useState('');
  const [list, setList] = useState(LS.get('list', 'batch6-1'));
  const [result, setResult] = useState(null);
  const add = async () => {
    LS.set('list', list);
    const r = await api('/api/links', { links: text, list });
    setResult(r); if (r.added && r.added.length) setText(''); onAdded();
  };
  return html`<section class="card">
    <h2>Add job links (any site)</h2>
    <textarea value=${text} onInput=${(e) => setText(e.target.value)} placeholder="Paste Naukri / Indeed / LinkedIn / company links, one per line. Run node worker.js in one or more terminals to read them."></textarea>
    <div class="row" style=${{ marginTop: 8 }}>
      <label>List <input type="text" list="lists" value=${list} onInput=${(e) => setList(e.target.value)} /></label>
      <datalist id="lists">${Object.keys(lists).map((l) => html`<option value=${l} />`)}</datalist>
      <button class="primary" onClick=${add} disabled=${!text.trim()}>Add to queue</button>
      ${result ? html`<span class="small">Added ${result.added.length}, skipped ${result.skipped.length}${result.skipped.length ? ' (' + [...new Set(result.skipped.map((s) => s.why))].join(', ') + ')' : ''}</span>` : null}
    </div>
  </section>`;
}

// For jobs you found yourself: nothing is read from the site, only what you paste here is saved.
function AddJob({ lists, onAdded }) {
  const empty = { url: '', title: '', company: '', location: '', posted: '', salary: '', description: '' };
  const [f, setF] = useState(empty);
  const [list, setList] = useState(LS.get('list', ''));
  const [note, setNote] = useState(null);
  const field = (k, label, type = 'text', width = 200) => html`<label key=${k}>${label} <input type=${type} style=${{ width }} value=${f[k]} onInput=${(e) => setF({ ...f, [k]: e.target.value })} /></label>`;
  const save = async (e) => {
    e.preventDefault();
    LS.set('list', list);
    const r = await api('/api/add-job', { ...f, list }).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    if (r.ok) { setF(empty); onAdded(); }
    setNote(r.ok ? { text: 'Saved.' } : { bad: true, text: r.error === 'not found' ? 'Restart the web page first: Ctrl+C in its terminal, then npm run web.' : r.error });
  };
  return html`<form class="card" onSubmit=${save}>
    <h2>Add a job yourself</h2>
    <div class="row">${field('url', 'Job link', 'text', 320)}${field('title', 'Title')}${field('company', 'Company')}${field('location', 'Location', 'text', 140)}${field('posted', 'Posted', 'date', 150)}${field('salary', 'Salary', 'text', 130)}</div>
    <textarea style=${{ marginTop: 8 }} aria-label="Job description" value=${f.description} onInput=${(e) => setF({ ...f, description: e.target.value })} placeholder="Copy the job description from the site and paste it here. Technologies and years of experience are found in it."></textarea>
    <div class="row" style=${{ marginTop: 8 }}>
      <label>List <input type="text" list="hand-lists" value=${list} onInput=${(e) => setList(e.target.value)} /></label>
      <datalist id="hand-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist>
      <button class="primary" type="submit" disabled=${!f.url.trim() || !f.title.trim()}>Save job</button>
      ${note ? html`<span class=${note.bad ? 'error' : 'small'} role="status">${note.text}</span>` : null}
    </div>
  </form>`;
}

function ClearAll({ count, applied, onCleared }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => { setOpen(false); setError(''); };
  const clear = async () => {
    setBusy(true); setError('');
    const r = await api('/api/clear-all', {}).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (!r.ok) return setError(r.error || 'Could not clear the records.');
    close(); onCleared();
  };
  if (!open) return html`<button class="danger" onClick=${() => setOpen(true)}>Clear all records</button>`;
  return html`<div class="confirm" role="alertdialog" aria-label="Clear all records">
    <span class="grow">Delete <b>all ${count} jobs</b>${applied ? html` (${applied} marked applied)` : null} in every list, plus the link queue and saved LinkedIn links? This cannot be undone.</span>
    <button onClick=${close} disabled=${busy} autoFocus>Cancel</button>
    <button class="danger solid" onClick=${clear} disabled=${busy}>${busy ? 'Deleting…' : 'Yes, delete everything'}</button>
    ${error ? html`<div class="error" role="alert">${error}</div>` : null}
  </div>`;
}

function Jobs({ jobs, lists, reload, onCleared }) {
  const [f, setF] = useState(LS.get('filters', { q: '', list: '', maxDays: '', loc: '', hideClosed: true, hideApplied: false, dedupe: true }));
  const [sort, setSort] = useState(LS.get('sort', { key: 'days_ago', desc: false }));
  const cols = f.more ? [...COLS, ...MORE_COLS] : COLS;
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); LS.set('filters', n); };
  const seen = useMemo(() => new Set(LS.get('seen', [])), []);
  useEffect(() => { // jobs on screen when you leave count as seen; later ones get a NEW badge
    const save = () => LS.set('seen', jobs.map((j) => j.key));
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, [jobs]);

  const rows = useMemo(() => {
    let r = jobs.filter((j) => {
      if (f.list && (j.list || '(no list)') !== f.list) return false;
      if (f.hideClosed && j.closed) return false;
      if (f.hideApplied && j.applied) return false;
      if (f.maxDays !== '' && (j.days_ago == null || j.days_ago > Number(f.maxDays))) return false;
      if (f.loc && !new RegExp(f.loc, 'i').test(j.location || '')) return false;
      if (f.q && !Object.values(j).join(' ').toLowerCase().includes(f.q.toLowerCase())) return false;
      return true;
    });
    if (f.dedupe) { // same company + title from two sites: keep the newest
      const best = new Map();
      r.forEach((j) => { const b = best.get(j.same_key); if (!b || (j.days_ago ?? 9999) < (b.days_ago ?? 9999)) best.set(j.same_key, j); });
      r = r.filter((j) => best.get(j.same_key) === j);
    }
    const val = (j) => { const k = sort.key; const v = k === 'job' ? `${j.title} ${j.company}` : k === 'min_exp' ? Number(j.min_exp) : j[k]; return v == null || v === '' || Number.isNaN(v) ? null : typeof v === 'string' ? v.toLowerCase() : Number(v); };
    return r.sort((a, b) => { const x = val(a), y = val(b); if (x === y) return 0; if (x == null) return 1; if (y == null) return -1; return (x < y ? -1 : 1) * (sort.desc ? -1 : 1); });
  }, [jobs, f, sort]);

  const toggleApplied = async (j) => { await api('/api/applied', { key: j.key, applied: !j.applied }); reload(); };
  const qs = new URLSearchParams({ ...(f.list ? { list: f.list } : {}), ...(f.maxDays !== '' ? { maxDays: f.maxDays } : {}), ...(f.dedupe ? {} : { keepDuplicates: '1' }) }).toString();
  const head = (k, label) => html`<th key=${k} class=${sort.key === k ? 'sorted' + (sort.desc ? ' desc' : '') : ''} onClick=${() => { const n = { key: k, desc: sort.key === k ? !sort.desc : false }; setSort(n); LS.set('sort', n); }}>${label}</th>`;

  return html`<section class="card">
    <div class="row">
      <h2 class="grow" style=${{ margin: 0 }}>Jobs</h2>
      <a class="btn primary" href=${'/api/export.xlsx?' + qs}>Download Excel (Batch 6 layout)</a>
      <a class="btn" href=${'/api/export.csv?' + qs}>Download CSV</a>
      <${ClearAll} count=${jobs.length} applied=${jobs.filter((j) => j.applied).length} onCleared=${onCleared} />
    </div>
    <div class="row" style=${{ margin: '10px 0' }}>
      <input type="search" placeholder="Search title, company, tech, location…" value=${f.q} onInput=${(e) => set('q', e.target.value)} style=${{ minWidth: 260 }} />
      <select value=${f.list} onChange=${(e) => set('list', e.target.value)}><option value="">All lists</option>${Object.entries(lists).map(([l, n]) => html`<option value=${l}>${l} (${n})</option>`)}</select>
      <label>Max days <input type="number" min="0" style=${{ width: 70 }} value=${f.maxDays} onInput=${(e) => set('maxDays', e.target.value)} placeholder="any" /></label>
      <select value=${f.loc} onChange=${(e) => set('loc', e.target.value)}><option value="">Any location</option><option value="remote">Remote</option><option value="ahmedabad">Ahmedabad</option><option value="remote|ahmedabad">Remote or Ahmedabad</option></select>
      <label><input type="checkbox" checked=${f.hideClosed} onChange=${(e) => set('hideClosed', e.target.checked)} /> Hide closed</label>
      <label><input type="checkbox" checked=${f.hideApplied} onChange=${(e) => set('hideApplied', e.target.checked)} /> Hide applied</label>
      <label><input type="checkbox" checked=${f.dedupe} onChange=${(e) => set('dedupe', e.target.checked)} /> One row per job</label>
      <label><input type="checkbox" checked=${!!f.more} onChange=${(e) => set('more', e.target.checked)} /> More columns</label>
      <span class="small">Showing ${rows.length} of ${jobs.length}</span>
    </div>
    <div class="tablewrap"><table>
      <thead><tr>${cols.map(([k, l]) => head(k, l))}</tr></thead>
      <tbody>${rows.length === 0 ? html`<tr><td colspan=${cols.length} class="empty">No jobs match these filters.</td></tr>` : rows.map((j) => html`<tr key=${j.key} class=${[j.closed && 'closed', j.applied && 'applied', !seen.has(j.key) && seen.size && 'fresh'].filter(Boolean).join(' ')}>
        <td class="job"><a href=${j.url} target="_blank" rel="noopener">${j.title}${j.company ? ' – ' + j.company : ''}</a></td>
        <td>${j.apply_url ? html`<a class="btn small primary" href=${j.apply_url} target="_blank" rel="noopener">${applyLabel(j)}</a>` : html`<a class="btn small" href=${j.url} target="_blank" rel="noopener">${j.apply_type === 'easy' ? 'Easy Apply ↗' : 'Open ↗'}</a>`}</td>
        <td>${j.posted}</td><td class="num">${j.min_exp}</td><td>${j.frontend}</td><td>${j.backend}</td><td>${j.tools}</td>
        <td>${j.salary}</td><td>${j.location}</td><td class="num">${j.max_lpa ?? ''}</td><td class="num">${j.days_ago ?? ''}</td>
        <td><input type="checkbox" checked=${j.applied} onChange=${() => toggleApplied(j)} title=${j.applied_at ? 'Applied ' + new Date(j.applied_at).toLocaleString() : 'Mark as applied'} /></td>
        <td class="notes">${j.notes}</td><td class="small">${j.list || ''}</td>
        ${f.more ? MORE_COLS.map(([k]) => html`<td key=${k} class="more">${moreCell(j, k)}</td>`) : null}
      </tr>`)}</tbody>
    </table></div>
  </section>`;
}

function App() {
  const [state, setState] = useState({ workers: [], queue: {}, lists: {}, count: 0, applied: 0, updated: 0 });
  const [jobs, setJobs] = useState([]);
  const [clears, setClears] = useState(0);
  const loadJobs = useCallback(() => api('/api/jobs').then(setJobs), []);
  useEffect(() => {
    let last = -1;
    const tick = async () => {
      const s = await api('/api/state').catch(() => null);
      if (!s) return;
      setState(s);
      if (s.updated !== last) { last = s.updated; loadJobs(); } // only reload the table when something changed
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, [loadJobs]);

  const onCleared = () => { // forget the old list filter and seen jobs, or new jobs could stay hidden
    LS.set('seen', []);
    const filters = LS.get('filters', null);
    if (filters) LS.set('filters', { ...filters, list: '' });
    setJobs([]); setClears((n) => n + 1); loadJobs();
  };

  return html`
    <header><h1>Job Hunter</h1>
      <span class="stat"><b>${state.count}</b> jobs</span>
      <span class="stat"><b>${state.applied}</b> applied</span>
      <span class="stat"><b>${state.workers.filter((w) => /running|waiting/.test(w.status)).length}</b> terminals working</span>
    </header>
    <main>
      <${NewSearch} lists=${state.lists} />
      <${Workers} onStop=${(name) => api('/api/search/stop', { name })} workers=${state.workers} queue=${state.queue} onClear=${() => api('/api/clear-workers', {})} onRetry=${() => api('/api/retry-failed', {})} />
      <${AddJob} lists=${state.lists} onAdded=${loadJobs} />
      <${AddLinks} lists=${state.lists} onAdded=${loadJobs} />
      <${Jobs} key=${clears} jobs=${jobs} lists=${state.lists} reload=${loadJobs} onCleared=${onCleared} />
    </main>`;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
