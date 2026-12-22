// Overview, Add jobs, Lists, and Data & export.
import { html, useState, useMemo, api, errorText, LS, go, toast, copyText, runGroup, runSiteName, ago, when, postedText, salaryDisplay, Icon, Loading, BusyText } from './lib.js';
import { ApplyButton } from './jobs.js';
import { StatusBadge, sortRuns, addedBy, reviewHref } from './searches.js';

// ---------- Overview ----------

export function OverviewPage({ jobs, workers, loaded, onApply, onNewSearch }) {
  const running = workers.filter((w) => runGroup(w) === 'running').length;
  const attention = sortRuns(workers).filter((w) => runGroup(w) === 'attention');
  const recent = [...workers].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)).slice(0, 5);
  const next = useMemo(() => jobs.filter((j) => !j.applied && !j.closed)
    .sort((a, b) => (a.days_ago ?? 9999) - (b.days_ago ?? 9999) || Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, 5), [jobs]);
  const stats = [
    ['Total jobs', jobs.length, '#/jobs?closed=1&dupes=1'],
    ['Not applied', jobs.filter((j) => !j.applied).length, '#/jobs?tab=todo&closed=1&dupes=1'],
    ['Applied', jobs.filter((j) => j.applied).length, '#/jobs?tab=applied&closed=1&dupes=1'],
    ['Posted today', jobs.filter((j) => j.days_ago === 0).length, '#/jobs?days=0&closed=1&dupes=1'],
    ['Searches running', running, '#/searches'],
  ];
  if (!loaded) return html`<div className="page"><h1>Overview</h1><${Loading} /></div>`;
  return html`<div className="page">
    <div className="page-head"><h1>Overview</h1></div>
    <div className="stats">${stats.map(([label, n, href]) => html`<a key=${label} className="stat" href=${href}><span className="stat-label">${label}</span><span className="stat-value num">${n}</span></a>`)}</div>
    <div className="overview-grid">
      <section className="card" aria-labelledby="ov-next">
        <div className="card-head"><h2 id="ov-next">Apply next</h2><a href="#/jobs?tab=todo">All not applied</a></div>
        ${!jobs.length ? html`<div className="state small-state"><p>No jobs yet. Start a search to fill this list.</p><button type="button" className="btn btn-primary" onClick=${onNewSearch}>New search</button></div>`
        : !next.length ? html`<p className="muted">Every open job is marked applied.</p>`
        : html`<ul className="list-rows">${next.map((j) => html`<li key=${j.key}>
            <a className="grow job-link" href=${`#/jobs?open=${encodeURIComponent(j.key)}`}><span className="job-title">${j.title}</span><span className="muted small">${j.company || '—'} · ${j.location || '—'} · ${salaryDisplay(j).text} · ${postedText(j)}</span></a>
            <${ApplyButton} j=${j} onApply=${onApply} /></li>`)}</ul>`}
      </section>
      <section className="card" aria-labelledby="ov-att">
        <div className="card-head"><h2 id="ov-att">Needs attention</h2><a href="#/searches">Searches</a></div>
        ${!attention.length ? html`<p className="muted">Nothing needs attention. Blocked or failed searches show here.</p>`
        : html`<ul className="list-rows">${attention.map((w) => html`<li key=${w.name}><div className="grow"><div><b>${runSiteName(w)}</b> <${StatusBadge} w=${w} /></div><div className="small">${w.message || 'No reason given.'}</div><div className="small muted">“${w.query || '—'}” · ${ago(w.updated_at)}</div></div><a className="btn btn-sm" href="#/searches">Details</a></li>`)}</ul>`}
      </section>
      <section className="card span2" aria-labelledby="ov-recent">
        <div className="card-head"><h2 id="ov-recent">Recent searches</h2><a href="#/searches">All searches</a></div>
        ${!recent.length ? html`<p className="muted">No searches yet.</p>`
        : html`<div className="tablewrap"><table className="runs"><thead><tr><th scope="col">Site</th><th scope="col">Search text</th><th scope="col">Status</th><th scope="col">Jobs added</th><th scope="col">Started</th></tr></thead>
          <tbody>${recent.map((w) => { const a = addedBy(w, jobs); return html`<tr key=${w.name}><td>${runSiteName(w)}</td><td className="clip-cell"><span className="clip" title=${w.query}>${w.query || '—'}</span></td><td><${StatusBadge} w=${w} /></td>
            <td className="num">${a ? html`${a.count}${a.count ? html` · <a href=${reviewHref(a.win)}>Review jobs</a>` : null}` : '—'}</td><td className="small muted">${when(Date.parse(w.started_at))}</td></tr>`; })}</tbody></table></div>`}
      </section>
    </div>
  </div>`;
}

// ---------- Lists ----------

export function ListsPage({ jobs, loaded }) {
  const rows = useMemo(() => {
    const m = new Map();
    for (const j of jobs) {
      const k = j.list || '(no list)';
      const r = m.get(k) || { name: k, jobs: 0, applied: 0, last: 0 };
      r.jobs++; if (j.applied) r.applied++;
      r.last = Math.max(r.last, Date.parse(j.updated_at) || 0, Date.parse(j.applied_at) || 0);
      m.set(k, r);
    }
    return [...m.values()].sort((a, b) => b.last - a.last);
  }, [jobs]);
  return html`<div className="page narrow-page">
    <div className="page-head"><h1>Lists</h1></div>
    <section className="card flush">
      ${!loaded ? html`<${Loading} text="Loading lists…" />`
      : !rows.length ? html`<div className="state"><h3>No lists yet</h3><p>Each search or added job goes into a list. Give it a name when you start a search.</p></div>`
      : html`<div className="tablewrap"><table className="lists"><thead><tr><th scope="col">List</th><th scope="col" className="right">Jobs</th><th scope="col" className="right">Applied</th><th scope="col" className="right">Not applied</th><th scope="col">Latest activity</th></tr></thead>
        <tbody>${rows.map((r) => html`<tr key=${r.name} className="clickable" onClick=${() => go('jobs', { list: r.name, closed: '1' })}>
          <td><a href=${`#/jobs?list=${encodeURIComponent(r.name)}&closed=1`} onClick=${(e) => e.stopPropagation()}>${r.name}</a></td>
          <td className="num right">${r.jobs}</td><td className="num right">${r.applied}</td><td className="num right">${r.jobs - r.applied}</td>
          <td className="small muted" title=${when(r.last)}>${r.last ? ago(r.last) : '—'}</td></tr>`)}</tbody></table></div>`}
    </section>
  </div>`;
}

// ---------- Data & export ----------

export function DataPage({ jobs, lists, queue, workers, onCleared }) {
  const [opt, setOpt] = useState({ list: '', maxDays: '', all: false });
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const qs = new URLSearchParams({ ...(opt.list ? { list: opt.list } : {}), ...(opt.maxDays !== '' ? { maxDays: opt.maxDays } : {}), ...(opt.all ? { keepDuplicates: '1' } : {}) }).toString();
  const applied = jobs.filter((j) => j.applied).length;
  const queued = Object.values(queue).reduce((a, b) => a + b, 0);
  const busyRuns = workers.filter((w) => runGroup(w) === 'running');
  const clear = async (e) => {
    e.preventDefault();
    if (typed !== 'DELETE') return;
    setBusy(true); setError('');
    const r = await api('/api/clear-all', {}).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (!r.ok) return setError(errorText(r, 'Could not clear the records.'));
    setTyped('');
    toast({ tone: 'ok', text: `Deleted ${r.jobs} jobs and ${r.queue} queued links.` });
    onCleared();
  };
  const nothing = !jobs.length && !queued;
  const listCount = Object.keys(lists).length;
  return html`<div className="page narrow-page data-page">
    <div className="page-head"><div><h1>Data & export</h1><p className="muted page-sub">Download your saved jobs, or clear everything and start fresh.</p></div></div>

    <section className="card settings" aria-labelledby="dl-title">
      <div className="settings-side">
        <h2 id="dl-title">Download jobs</h2>
        <p className="small muted">Pick what to include, then a file type.</p>
        <p className="small muted">These options are separate from the Jobs page filters. To download exactly what the Jobs page shows, use <a href="#/jobs">Jobs → Export</a>.</p>
      </div>
      <div className="settings-main">
        <div className="dl-options">
          <div className="field dl-list"><label htmlFor="dl-list">List</label><select id="dl-list" value=${opt.list} onChange=${(e) => setOpt({ ...opt, list: e.target.value })}><option value="">All lists${listCount ? ` (${listCount})` : ''}</option>${Object.entries(lists).map(([l, n]) => html`<option key=${l} value=${l}>${l} (${n})</option>`)}</select></div>
          <div className="field dl-days"><label htmlFor="dl-days">Posted within</label><span className="input-suffix"><input id="dl-days" type="number" min="0" className="num" value=${opt.maxDays} onInput=${(e) => setOpt({ ...opt, maxDays: e.target.value })} placeholder="Any" /><span className="muted">days</span></span></div>
          <div className="field dl-repeats"><span className="label">Repeats</span><label className="check"><input type="checkbox" checked=${!opt.all} onChange=${(e) => setOpt({ ...opt, all: !e.target.checked })} /> One row per job</label></div>
        </div>
        <p className="help dl-help">“One row per job” keeps the newest copy when the same job was saved from two sites.</p>
        <div className="formats">
          <div className="format">
            <div className="format-head"><span className="format-tag">XLSX</span><b>Excel</b></div>
            <p className="small muted">Batch 6 layout: clickable job links and a fixed header row.</p>
            <a className="btn btn-primary" href=${`/api/export.xlsx?${qs}`}>Download Excel</a>
          </div>
          <div className="format">
            <div className="format-head"><span className="format-tag">CSV</span><b>CSV</b></div>
            <p className="small muted">Plain table for Google Sheets or any other app.</p>
            <a className="btn" href=${`/api/export.csv?${qs}`}>Download CSV</a>
          </div>
        </div>
      </div>
    </section>

    <section className="card settings danger-zone" aria-labelledby="dz-title">
      <div className="settings-side">
        <h2 id="dz-title">Danger zone</h2>
        <p className="small muted">Removes saved data in every list. This cannot be undone.</p>
      </div>
      <form className="settings-main" onSubmit=${clear}>
        <h3 className="dz-name">Clear all records</h3>
        <ul className="dz-counts" aria-label="What gets deleted">
          <li><b className="num">${jobs.length}</b> jobs${applied ? html` <span className="muted">(${applied} marked applied)</span>` : null}</li>
          <li><b className="num">${queued}</b> queued links</li>
          <li>the saved LinkedIn links</li>
        </ul>
        <p className="small muted">Your <a href="#/settings">Settings</a> (details, keywords and resume) are kept.</p>
        ${nothing ? null : html`<p className="small"><a href="/api/export.csv?keepDuplicates=1">Download a CSV of everything first</a></p>`}
        ${busyRuns.length ? html`<div className="alert warn">Stop the ${busyRuns.length} running search${busyRuns.length === 1 ? '' : 'es'} first (under <a href="#/searches">Searches</a>).</div>` : null}
        ${nothing ? html`<p className="muted">Nothing to clear: there are no saved jobs or queued links.</p>` : html`
        <label htmlFor="dz-type" className="dz-label">Type <code>DELETE</code> to confirm</label>
        <div className="dz-confirm">
          <input id="dz-type" type="text" autoComplete="off" spellCheck="false" value=${typed} onInput=${(e) => { setTyped(e.target.value); setError(''); }} placeholder="DELETE" />
          <button type="submit" className="btn btn-danger-solid" disabled=${typed !== 'DELETE' || busy}><${BusyText} busy=${busy} label="Deleting…">Clear all records</${BusyText}></button>
        </div>`}
        ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
      </form>
    </section>
  </div>`;
}

