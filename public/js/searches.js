// Searches: the New search panel, the table of runs with live progress, and the link queue.
import {
  html, useState, useEffect, useRef, api, errorText, LS, toast, go, SITES, runGroup, runSite, runSiteName, STATUS_LABEL, statusTone,
  runWindow, inWindow, windowParam, ago, when, Icon, Badge, Loading, BusyText,
} from './lib.js';
import { readQuery, writeQuery, WINDOWS, hasTerm, addTerm, dropTerm, badTerm } from './query.js';

// ---------- New search (a panel opened from the top bar on every page) ----------

export function NewSearchPanel({ lists, onClose, profile }) {
  // Sites: only the ones turned on in Settings (all of them while none is chosen there), each ticked when the panel opens.
  // Untick one for a single search; the next search starts from Settings again.
  const mySites = profile && profile.sites && profile.sites.length ? profile.sites : null;
  const shown = mySites ? SITES.filter(([s]) => mySites.includes(s)) : SITES;
  const ticks = () => Object.fromEntries(SITES.map(([s]) => [s, shown.some(([x]) => x === s)]));
  const withoutSites = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !SITES.some(([s]) => s === k)));
  const [f, setF] = useState(() => ({ query: '', list: '', max: '10', match: 'most', ...withoutSites(LS.get('search', {})), ...ticks() }));
  const siteKey = shown.map(([s]) => s).join(',');
  useEffect(() => { setF((old) => ({ ...old, ...ticks() })); }, [siteKey]); // Settings changed while the panel was open
  const saved = profile && profile.searches ? profile.searches : [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const first = useRef(null);
  const back = useRef(document.activeElement);
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); LS.set('search', withoutSites(n)); };
  const close = () => { onClose(); setTimeout(() => back.current && back.current.focus && back.current.focus(), 0); };
  useEffect(() => { first.current && first.current.focus(); }, []);
  // Esc closes the panel even when focus has left it (for example after Start was disabled while waiting).
  const closeRef = useRef(null);
  closeRef.current = close;
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) closeRef.current(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, []);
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
    const form = e.currentTarget;
    setBusy(true); setError('');
    const r = await api('/api/search/start', f).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (!r.ok) { setTimeout(() => { const btn = form.querySelector('button[type=submit]'); if (btn && !btn.disabled) btn.focus(); }, 0); return setError(errorText(r, 'Could not start the search.')); }
    const ticked = SITES.filter(([s]) => f[s]);
    // A server from before Glassdoor was added does not list what it started; it knew only the first four sites.
    const missed = Array.isArray(r.sites) ? ticked.filter(([s]) => !r.sites.includes(s)) : ticked.filter(([s]) => s === 'glassdoor');
    if (missed.length) {
      // A web server started before an update quietly leaves out the sites it does not know.
      const which = missed.map(([, n]) => n).join(', ');
      const ran = ticked.filter(([s]) => !missed.some(([m]) => m === s)).map(([, n]) => n).join(', ');
      return setError(`${which} did not start: the web server is older than this page. Restart it (Ctrl+C in its terminal, then npm run web), then start the search again.${ran ? ` ${ran} did start.` : ''}`);
    }
    toast({ tone: 'ok', text: `Started: ${ticked.map(([, n]) => n).join(', ')}. Each runs in the new terminal window.`, action: { label: 'View progress', href: '#/searches' } });
    close();
    go('searches');
  };
  const noSite = !shown.some(([s]) => f[s]);
  const q = f.query.trim();
  const keywords = readQuery(q).keywords;
  const noWords = !!q && !keywords; // only a place or a time: the sites need a job or skill
  // What the skill check will look for in each job (read by the server, the same way the searches read it).
  const [check, setCheck] = useState(null);
  useEffect(() => {
    if (!keywords) { setCheck(null); return undefined; }
    let live = true;
    const t = setTimeout(() => api('/api/match/preview', { keywords, mode: f.match }).then((r) => { if (live) setCheck(r.error ? null : r); }).catch(() => live && setCheck(null)), 250);
    return () => { live = false; clearTimeout(t); };
  }, [keywords, f.match]);
  return html`<div className="overlay" onMouseDown=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <form className="panel" role="dialog" aria-modal="true" aria-labelledby="ns-title" onSubmit=${start} onKeyDown=${onKey}>
      <div className="panel-head"><h2 id="ns-title">New search</h2><button type="button" className="btn btn-icon" onClick=${close} aria-label="Close"><${Icon} name="close" /></button></div>
      <div className="panel-body">
        <div className="field"><label htmlFor="ns-q">Search text</label>
          <input id="ns-q" ref=${first} type="text" value=${f.query} onInput=${(e) => set('query', e.target.value)} placeholder="laravel jobs posted in last week in india" aria-describedby="ns-q-help" />
          <div id="ns-q-help" className="help">Say the job, the place and how recent, for example “in last week in india”.</div>
          ${saved.length ? html`<div className="saved-searches" role="group" aria-label="Your saved searches"><span className="small muted">Saved:</span>${saved.map((s) => html`<button key=${s} type="button" className=${`pill ${f.query === s ? 'on' : ''}`} aria-pressed=${f.query === s} onClick=${() => set('query', s)}>${s}</button>`)}</div>`
            : html`<div className="help">Tip: save searches you use often in <a href="#/settings" onClick=${close}>Settings</a>.</div>`}</div>
        <${Refine} query=${f.query} onChange=${(v) => set('query', v)} profile=${profile} onManage=${() => { onClose(); go('settings', { focus: 'keywords' }); setTimeout(() => { const el = document.getElementById('set-keywords'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }, 60); }} />
        <fieldset className="field"><legend>Sites</legend>
          <div className="row">${shown.map(([s, name]) => html`<label key=${s} className="check"><input type="checkbox" checked=${!!f[s]} onChange=${(e) => set(s, e.target.checked)} /> ${name}</label>`)}</div>
          ${noSite ? html`<div className="help warn-text">Choose at least one site.</div>` : null}
          <div className="help">${mySites ? `The ${shown.length === 1 ? 'site' : 'sites'} turned on in Settings.` : 'All sites: choose yours in Settings.'} <a href="#/settings?focus=sites" onClick=${(e) => { e.preventDefault(); onClose(); go('settings', { focus: 'sites' }); setTimeout(() => { const el = document.getElementById('set-sites'); if (el) { el.scrollIntoView({ block: 'center' }); el.focus(); } }, 60); }}>Change sites</a></div></fieldset>
        <div className="field"><label htmlFor="ns-match">Keep jobs that name</label>
          <select id="ns-match" value=${f.match || 'most'} onChange=${(e) => set('match', e.target.value)} aria-describedby="ns-match-help">
            <option value="most">Most of the skills, or one in the job title (recommended)</option>
            <option value="any">Any one of the skills</option>
            <option value="all">Every skill</option>
            <option value="off">Anything: keep every job the site shows</option>
          </select>
          <div id="ns-match-help" className=${`help ${check && !check.skills.length && f.match !== 'off' ? 'warn-text' : ''}`}>${!check ? 'The sites also show loosely related jobs; each job’s title, skills and description are checked against the skills in your search text.'
            : !check.skills.length && f.match !== 'off' ? 'No known skill in the search text, so every job the site shows is kept. Add a skill such as Laravel or PHP.'
            : html`${check.text.charAt(0).toUpperCase()}${check.text.slice(1)}${f.match !== 'off' ? ` Max jobs counts these; up to ${check.readFactor}× as many are opened to find them (Glassdoor keeps its own page limit).` : ''}`}</div></div>
        <div className="grid2">
          <div className="field"><label htmlFor="ns-list">List name</label><input id="ns-list" type="text" list="ns-lists" value=${f.list} onInput=${(e) => set('list', e.target.value)} placeholder="batch8" />
            <datalist id="ns-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist></div>
          <div className="field"><label htmlFor="ns-max">Max jobs per site</label><input id="ns-max" type="number" min="1" max="1000" className="num" value=${f.max} onInput=${(e) => set('max', e.target.value)} placeholder="all" /></div>
        </div>
        ${noWords ? html`<div className="help warn-text">Add a skill or a job title to search for.</div>` : null}
        ${error ? html`<div className="alert bad" role="alert">${error}</div>` : null}
        <div className="row"><button className="btn btn-primary" type="submit" disabled=${busy || !q || noSite || noWords}><${BusyText} busy=${busy} label="Starting…">Start search</${BusyText}></button>
          <span className="help">Opens a terminal window on this computer.</span></div>
        <div className="divider"></div>
        <div className="field"><div className="label">Or search yourself in your browser</div>
          <div className="row">${shown.map(([s, name]) => html`<a key=${s} className="btn btn-sm" href=${q || s === 'hirist' ? `/open/${s}?q=${encodeURIComponent(q)}` : undefined} aria-disabled=${!q && s !== 'hirist'} target="_blank" rel="noopener noreferrer">${name} <${Icon} name="external" size=${12} /></a>`)}</div>
          <div className="help">Found a job there? Add it with <a href="#/jobs?add=manual" onClick=${close}>Jobs → Add jobs</a>.</div></div>
      </div>
    </form>
  </div>`;
}

// Tech stack, place and how recent: they read the search text and write it back, so the text stays what is searched.
function Refine({ query, onChange, profile, onManage }) {
  const parts = readQuery(query);
  const [locDraft, setLocDraft] = useState(null); // what is typed, spaces included, until you leave the box
  const places = [...new Set([...(profile && profile.locations ? profile.locations : []), 'India', 'Remote'])];
  // Your tech stack from Settings, in your order. Words New search cannot use are left out (Settings marks them).
  const seen = new Set();
  const tech = (profile && profile.keywords ? profile.keywords : []).filter((t) => { const k = t.toLowerCase(); if (seen.has(k) || badTerm(t)) return false; seen.add(k); return true; });
  const update = (p) => onChange(writeQuery({ ...parts, ...p }));
  // Picked skills are written as a comma list: "PHP, Laravel, CSS jobs in india…"
  const toggle = (t) => update({ keywords: hasTerm(parts.keywords, t) ? dropTerm(parts.keywords, t, tech) : addTerm(parts.keywords, t, tech) });
  const manage = (e) => { e.preventDefault(); onManage(); };
  const known = WINDOWS.some((w) => w.seconds === (parts.seconds || 0));
  const days = parts.seconds ? Math.ceil(parts.seconds / 86400) : 0;
  return html`<fieldset className="field"><legend>Tech stack</legend>
      ${tech.length ? html`<div className="pills" role="group" aria-describedby="ns-tech-help">${tech.map((t) => { const on = hasTerm(parts.keywords, t); return html`<button key=${t} type="button" className=${`pill ${on ? 'on' : ''}`} aria-pressed=${on} onClick=${() => toggle(t)}>${on ? html`<${Icon} name="check" size=${12} />` : null}${t}</button>`; })}</div>
        <div id="ns-tech-help" className="help">Sites search for every word; jobs that name too few of these skills are left out (see Keep jobs below). <a href="#/settings?focus=keywords" onClick=${manage}>Manage in Settings</a></div>`
      : html`<div className="empty-tech"><span className="muted">No tech stack yet.</span> <a href="#/settings?focus=keywords" onClick=${manage}>Add your skills in Settings</a><span className="muted">; they show here as one-click choices.</span></div>`}</fieldset>
    <div className="grid2">
      <div className="field"><label htmlFor="ns-loc">Location</label><input id="ns-loc" type="text" list="ns-places" value=${locDraft ?? parts.location} placeholder="Any place"
          onInput=${(e) => { setLocDraft(e.target.value); update({ location: e.target.value }); }} onBlur=${() => setLocDraft(null)} />
        <datalist id="ns-places">${places.map((x) => html`<option key=${x} value=${x} />`)}</datalist></div>
      <div className="field"><label htmlFor="ns-when">Posted within</label><select id="ns-when" value=${known ? String(parts.seconds || 0) : 'typed'} onChange=${(e) => update({ seconds: Number(e.target.value) || null })} aria-describedby="ns-when-help">
          ${WINDOWS.map((w) => html`<option key=${w.seconds} value=${String(w.seconds)}>${w.label}</option>`)}
          ${known ? null : html`<option value="typed" disabled>As typed: last ${parts.seconds && parts.seconds < 86400 ? `${Math.round(parts.seconds / 3600) || 1} hour${Math.round(parts.seconds / 3600) > 1 ? 's' : ''}` : `${days} day${days === 1 ? '' : 's'}`}</option>`}</select>
        <div id="ns-when-help" className="help">${!known && days && ![1, 3, 7, 15, 30].includes(days) ? ([1, 3, 7, 15, 30].find((d) => d >= days) ? `Naukri rounds this up to ${[1, 3, 7, 15, 30].find((d) => d >= days)} days.` : 'Naukri cannot go past 30 days, so there it shows jobs of any age.') : 'How long ago the job was posted.'}</div></div>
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
      ${!loaded ? html`<${Loading} text="Loading searches…" />`
      : !runs.length ? html`<div className="state"><h3>No searches yet</h3><p>Start one and its progress shows here.</p><button type="button" className="btn btn-primary" onClick=${onNewSearch}>New search</button></div>`
      : html`<div className="tablewrap"><table className="runs">
        <thead><tr><th scope="col">Site</th><th scope="col">Search text</th><th scope="col">Status</th><th scope="col">Progress</th><th scope="col">Jobs added</th><th scope="col">Last update</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>${visible.map((w) => html`<${RunRow} key=${w.name} w=${w} jobs=${jobs} open=${open.has(w.name)} onOpen=${() => toggle(w.name)} onStop=${onStop} />`)}</tbody>
      </table></div>
      ${ended.length > 5 ? html`<div className="table-foot"><button type="button" className="btn-text" onClick=${() => setShowOld(!showOld)}>${showOld ? 'Hide older finished searches' : `Show ${ended.length - 5} older finished searches`}</button></div>` : null}`}
    </section>
  </div>`;
}
