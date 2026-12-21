// Searches: the New search panel, the table of runs with live progress, and the link queue.
import {
  html, useState, useEffect, useRef, api, errorText, LS, toast, go, SITES, runGroup, runSite, runSiteName, STATUS_LABEL, statusTone,
  runWindow, inWindow, windowParam, ago, when, Icon, Badge,
} from './lib.js';

// ---------- New search (a panel opened from the top bar on every page) ----------

export function NewSearchPanel({ lists, onClose }) {
  const [f, setF] = useState(() => ({ query: '', linkedin: true, naukri: true, list: '', max: '10', ...LS.get('search', {}) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const first = useRef(null);
  const back = useRef(document.activeElement);
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); LS.set('search', n); };
  const close = () => { onClose(); setTimeout(() => back.current && back.current.focus && back.current.focus(), 0); };
  useEffect(() => { first.current && first.current.focus(); }, []);
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    if (e.key === 'Tab') { // keep the keyboard inside the panel
      const items = [...e.currentTarget.querySelectorAll('input, select, button, a[href], textarea')].filter((x) => !x.disabled);
      const [a, z] = [items[0], items[items.length - 1]];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  };
  const start = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    const r = await api('/api/search/start', f).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (!r.ok) return setError(errorText(r, 'Could not start the search.'));
    toast({ tone: 'ok', text: 'Search started in a new terminal window.', action: { label: 'View progress', href: '#/searches' } });
    close();
    go('searches');
  };
  const noSite = !SITES.some(([s]) => f[s]);
  const q = f.query.trim();
  return html`<div className="overlay" onMouseDown=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <form className="panel" role="dialog" aria-modal="true" aria-labelledby="ns-title" onSubmit=${start} onKeyDown=${onKey}>
      <div className="panel-head"><h2 id="ns-title">New search</h2><button type="button" className="btn btn-icon" onClick=${close} aria-label="Close"><${Icon} name="close" /></button></div>
      <div className="panel-body">
        <div className="field"><label htmlFor="ns-q">Search text</label>
          <input id="ns-q" ref=${first} type="text" value=${f.query} onInput=${(e) => set('query', e.target.value)} placeholder="laravel jobs posted in last week in india" aria-describedby="ns-q-help" />
          <div id="ns-q-help" className="help">Say the job, the place and how recent, for example “in last week in india”.</div></div>
        <fieldset className="field"><legend>Sites</legend>
          <div className="row">${SITES.map(([s, name]) => html`<label key=${s} className="check"><input type="checkbox" checked=${!!f[s]} onChange=${(e) => set(s, e.target.checked)} /> ${name}</label>`)}</div>
          ${noSite ? html`<div className="help warn-text">Choose at least one site.</div>` : null}</fieldset>
        <div className="grid2">
          <div className="field"><label htmlFor="ns-list">List name</label><input id="ns-list" type="text" list="ns-lists" value=${f.list} onInput=${(e) => set('list', e.target.value)} placeholder="batch8" />
            <datalist id="ns-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist></div>
          <div className="field"><label htmlFor="ns-max">Max jobs per site</label><input id="ns-max" type="number" min="1" max="1000" className="num" value=${f.max} onInput=${(e) => set('max', e.target.value)} placeholder="all" /></div>
        </div>
        ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
        <div className="row"><button className="btn btn-primary" type="submit" disabled=${busy || !q || noSite}>${busy ? 'Starting…' : 'Start search'}</button>
          <span className="help">Opens a terminal window on this computer.</span></div>
        <div className="divider"></div>
        <div className="field"><div className="label">Or search yourself in your browser</div>
          <div className="row">${SITES.map(([s, name]) => html`<a key=${s} className="btn btn-sm" href=${q || s === 'hirist' ? `/open/${s}?q=${encodeURIComponent(q)}` : undefined} aria-disabled=${!q && s !== 'hirist'} target="_blank" rel="noopener noreferrer">${name} <${Icon} name="external" size=${12} /></a>`)}</div>
          <div className="help">Found a job there? Add it with <a href="#/jobs?add=manual" onClick=${close}>Jobs → Add jobs</a>.</div></div>
      </div>
    </form>
  </div>`;
}

// ---------- runs ----------

const ORDER = { running: 0, attention: 1, ended: 2 };
export const sortRuns = (workers) => [...workers].sort((a, b) => ORDER[runGroup(a)] - ORDER[runGroup(b)] || (b.updated_at || 0) - (a.updated_at || 0));

export function addedBy(w, jobs) {
  const win = runWindow(w);
  return win ? { win, count: jobs.filter((j) => inWindow(j, win)).length } : null;
}
export const reviewHref = (win) => `#/jobs?added=${encodeURIComponent(windowParam(win))}&closed=1`;

export function StatusBadge({ w }) {
  return html`<${Badge} tone=${statusTone(w)}>${STATUS_LABEL[w.status] || w.status}${w.stopping ? ' · stopping' : ''}</${Badge}>`;
}

function Progress({ w }) {
  if (!w.total) return html`<span className="muted small">${runGroup(w) === 'running' ? 'Starting…' : '—'}</span>`;
  const pct = Math.min(100, Math.round((100 * w.done) / w.total));
  return html`<span className="progress"><span className="bar" role="progressbar" aria-valuemin="0" aria-valuemax=${w.total} aria-valuenow=${w.done} aria-label="Progress"><span style=${{ width: `${pct}%` }}></span></span><span className="num small">${w.done}/${w.total}</span></span>`;
}

function RunRow({ w, jobs, open, onOpen, onStop }) {
  const added = addedBy(w, jobs);
  const g = runGroup(w);
  const site = runSite(w);
  const id = `run-${w.name}`;
  return html`
    <tr className=${`run ${open ? 'is-open' : ''}`}>
      <td><button type="button" className="btn-disclose" aria-expanded=${open} aria-controls=${id} onClick=${onOpen}><${Icon} name=${open ? 'chevron' : 'expand'} size=${14} /><span>${runSiteName(w)}</span></button></td>
      <td className="clip-cell"><span className="clip" title=${w.query}>${w.query || (site ? '—' : 'Queued links')}</span></td>
      <td><${StatusBadge} w=${w} /></td>
      <td><${Progress} w=${w} /></td>
      <td className="num">${added ? html`${added.count}${added.count ? html` · <a href=${reviewHref(added.win)}>Review jobs</a>` : null}` : html`<span className="muted">—</span>`}</td>
      <td className="small muted" title=${when(w.updated_at)}>${ago(w.updated_at)}</td>
      <td className="right">${g === 'running' && site && w.alive ? html`<button type="button" className="btn btn-sm btn-danger" disabled=${w.stopping} onClick=${() => onStop(w)}>${w.stopping ? 'Stopping…' : 'Stop'}</button>` : null}</td>
    </tr>
    ${open ? html`<tr className="run-detail" id=${id}><td colSpan="7">
      ${w.status === 'blocked' ? html`<div className="alert warn"><b>${runSiteName(w)} stopped this search.</b> ${w.message} The app does not try to get around a site's block. Wait a while, or continue by hand:
        <div className="row" style=${{ marginTop: 8 }}><a className="btn btn-sm" href=${`/open/${site}?q=${encodeURIComponent(w.query || '')}`} target="_blank" rel="noopener noreferrer">Open in browser <${Icon} name="external" size=${12} /></a><a className="btn btn-sm" href="#/jobs?add=links">Paste job links</a></div></div>`
      : w.message ? html`<p className=${g === 'attention' ? 'alert bad' : ''}>${w.message}</p>` : null}
      <dl className="facts compact">
        <dt>Terminal ID</dt><dd className="num">${w.name}</dd>
        <dt>Process</dt><dd className="num">${w.pid}${w.alive ? '' : ' (closed)'}</dd>
        <dt>Started</dt><dd>${when(Date.parse(w.started_at))}</dd>
        <dt>Last update</dt><dd>${when(w.updated_at)}</dd>
        ${w.current ? html`<dt>Reading</dt><dd className="clip-cell"><a href=${w.current} target="_blank" rel="noopener noreferrer">${w.current}</a></dd>` : null}
      </dl>
      ${added ? html`<p className="small muted">Jobs added counts ${runSiteName(w)} jobs first saved while this search ran.</p>` : null}
    </td></tr>` : null}`;
}

export function SearchesPage({ workers, queue, jobs, loaded, onStop, onNewSearch, reloadState }) {
  const [open, setOpen] = useState(() => new Set());
  const [showOld, setShowOld] = useState(false);
  const runs = sortRuns(workers);
  const active = runs.filter((w) => runGroup(w) !== 'ended');
  const ended = runs.filter((w) => runGroup(w) === 'ended');
  const visible = [...active, ...(showOld ? ended : ended.slice(0, 5))];
  const toggle = (name) => { const n = new Set(open); if (n.has(name)) n.delete(name); else n.add(name); setOpen(n); };
  const call = async (url, ok) => {
    const r = await api(url, {}).catch(() => ({ error: 'The web server did not answer.' }));
    if (r.error) toast({ tone: 'bad', text: errorText(r, 'That did not work.') }); else if (ok) toast({ tone: 'ok', text: ok });
    reloadState();
  };
  const q = { waiting: queue.queued || 0, reading: queue.claimed || 0, done: queue.done || 0, failed: queue.failed || 0 };

  return html`<div className="page">
    <div className="page-head"><h1>Searches</h1>
      <div className="row"><button type="button" className="btn" onClick=${() => call('/api/clear-workers', 'Finished searches cleared.')} disabled=${!ended.length}>Clear finished</button></div></div>
    <section className="card queue" aria-label="Link queue">
      <div className="row grow-row"><h2>Link queue</h2>
        <span className="stat-inline">Waiting <b className="num">${q.waiting}</b></span><span className="stat-inline">Reading <b className="num">${q.reading}</b></span>
        <span className="stat-inline">Done <b className="num">${q.done}</b></span><span className="stat-inline">Failed <b className="num">${q.failed}</b></span>
        <span className="grow"></span>
        ${q.failed ? html`<button type="button" className="btn btn-sm" onClick=${() => call('/api/retry-failed', 'Failed links are queued again.')}>Retry failed</button>` : null}
        <a className="btn btn-sm" href="#/jobs?add=links">Paste links</a></div>
      ${q.waiting && !workers.some((w) => w.kind === 'detail worker' && runGroup(w) === 'running') ? html`<p className="small muted">Links are waiting. Run <code>node worker.js</code> in the project folder to read them.</p>` : null}
    </section>
    <section className="card flush" aria-label="Search runs">
      ${!loaded ? html`<div className="state" role="status"><p>Loading searches…</p></div>`
      : !runs.length ? html`<div className="state"><h3>No searches yet</h3><p>Start one and its progress shows here.</p><button type="button" className="btn btn-primary" onClick=${onNewSearch}>New search</button></div>`
      : html`<div className="tablewrap"><table className="runs">
        <thead><tr><th scope="col">Site</th><th scope="col">Search text</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Jobs added</th><th scope="col">Last update</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>${visible.map((w) => html`<${RunRow} key=${w.name} w=${w} jobs=${jobs} open=${open.has(w.name)} onOpen=${() => toggle(w.name)} onStop=${onStop} />`)}</tbody>
      </table></div>
      ${ended.length > 5 ? html`<div className="table-foot"><button type="button" className="btn-text" onClick=${() => setShowOld(!showOld)}>${showOld ? 'Hide older finished searches' : `Show ${ended.length - 5} older finished searches`}</button></div>` : null}`}
    </section>
  </div>`;
}
