// Job Hunter admin panel. React and htm load from esm.sh (no build step); pages live in /js.
import { createRoot } from 'https://esm.sh/react-dom@18.3.1/client';
import {
  html, useState, useEffect, useRef, useCallback, useMemo, api, LS, PAGES, useRoute, useMedia, go, toast, dismiss, useToasts,
  runGroup, runSiteName, runWindow, inWindow, windowParam, Icon,
} from './js/lib.js';
import { JobsPage, setApplied } from './js/jobs.js';
import { SearchesPage, NewSearchPanel } from './js/searches.js';
import { SettingsPage } from './js/settings.js';
import { OverviewPage, ListsPage, DataPage } from './js/pages.js';

const ICONS = { overview: 'overview', jobs: 'jobs', searches: 'searches', lists: 'lists', data: 'data', settings: 'settings' };

// ---------- theme ----------
function useTheme() {
  const [theme, setTheme] = useState(() => LS.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; LS.set('theme', theme); }, [theme]);
  return [theme, () => setTheme(theme === 'dark' ? 'light' : 'dark')];
}

// ---------- live data ----------
function useData() {
  const [state, setState] = useState({ server: null, workers: [], queue: {}, lists: {}, count: 0, applied: 0, updated: 0 });
  const [jobs, setJobs] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [offline, setOffline] = useState(false);
  const last = useRef(null);
  const loadJobs = useCallback(async () => {
    const j = await api('/api/jobs').catch(() => null);
    if (Array.isArray(j)) { setJobs(j); setLoaded(true); }
  }, []);
  const tick = useCallback(async () => {
    const s = await api('/api/state').catch(() => null);
    if (!s || s.error) { setOffline(true); return; }
    setOffline(false);
    setState(s);
    if (s.updated !== last.current) { last.current = s.updated; await loadJobs(); } // the table reloads only when something changed
  }, [loadJobs]);
  useEffect(() => {
    tick();
    const t = setInterval(tick, 2000);
    return () => clearInterval(t);
  }, [tick]);
  return { state, jobs, loaded, offline, loadJobs, tick };
}

// A search that stops running gets a message: saved jobs with a link, or what went wrong.
function useRunNotices(workers, jobs) {
  const before = useRef(null);
  useEffect(() => {
    const now = new Map(workers.map((w) => [w.name, runGroup(w)]));
    if (before.current) {
      for (const w of workers) {
        if (before.current.get(w.name) !== 'running' || now.get(w.name) === 'running') continue;
        const win = runWindow(w);
        const n = win ? jobs.filter((j) => inWindow(j, win)).length : 0;
        if (now.get(w.name) === 'attention') toast({ tone: 'warn', key: w.name, timeout: 0, text: `${runSiteName(w)} search ${w.status === 'blocked' ? 'was blocked' : 'needs attention'}: ${w.message || w.status}`, action: { label: 'Details', href: '#/searches' } });
        else toast({ tone: 'ok', key: w.name, timeout: 12000, text: `${runSiteName(w)} search finished: ${n} job${n === 1 ? '' : 's'} saved.`, action: n ? { label: 'Review jobs', href: `#/jobs?added=${encodeURIComponent(windowParam(win))}&closed=1` } : null });
      }
    }
    before.current = now;
  }, [workers, jobs]);
}

// ---------- shell ----------
function Sidebar({ page, collapsed, onCollapse, mobile, open, onClose, counts }) {
  const nav = useRef(null);
  useEffect(() => { if (mobile && open && nav.current) nav.current.querySelector('a').focus(); }, [mobile, open]);
  if (mobile && !open) return null;
  const items = html`<nav className=${`sidebar ${collapsed && !mobile ? 'collapsed' : ''} ${mobile ? 'as-drawer' : ''}`} aria-label="Main" ref=${nav}
      onKeyDown=${(e) => { if (mobile && e.key === 'Escape') onClose(); }}>
    <div className="brand"><span className="brand-mark" aria-hidden="true">JH</span><span className="brand-name">Job Hunter</span>
      ${mobile ? html`<button type="button" className="btn btn-icon" onClick=${onClose} aria-label="Close menu"><${Icon} name="close" /></button>` : null}</div>
    <ul>${PAGES.map(([p, label]) => html`<li key=${p}><a href=${`#/${p}`} className=${page === p ? 'on' : ''} aria-current=${page === p ? 'page' : undefined} title=${collapsed && !mobile ? label : undefined} onClick=${mobile ? onClose : undefined}>
      <${Icon} name=${ICONS[p]} size=${18} /><span className="nav-label">${label}</span>${counts[p] ? html`<span className="nav-count num" aria-label=${`, ${counts[p]} need attention`}>${counts[p]}</span>` : null}</a></li>`)}</ul>
    ${mobile ? null : html`<button type="button" className="btn-collapse" onClick=${onCollapse} aria-label=${collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded=${!collapsed}><${Icon} name=${collapsed ? 'expand' : 'collapse'} /><span className="nav-label">Collapse</span></button>`}
  </nav>`;
  return mobile ? html`<div className="overlay nav-overlay" onMouseDown=${(e) => { if (e.target === e.currentTarget) onClose(); }}>${items}</div>` : items;
}

function LiveStatus({ workers }) {
  const running = workers.filter((w) => runGroup(w) === 'running').length;
  const attention = workers.filter((w) => runGroup(w) === 'attention').length;
  return html`<a className="live" href="#/searches" aria-label=${`${running} running, ${attention} need attention. Open Searches.`}>
    <span className=${`dot ${running ? 'on' : ''}`} aria-hidden="true"></span><span className="num">${running}</span><span className="hide-xs"> running</span>
    ${attention ? html`<span className="live-warn"><span className="num">${attention}</span><span className="hide-xs"> need attention</span></span>` : null}</a>`;
}

function Toasts() {
  const items = useToasts();
  return html`<div className="toasts" aria-live="polite" aria-relevant="additions">${items.map((t) => html`<div key=${t.id} className=${`toast ${t.tone}`} role=${t.tone === 'bad' ? 'alert' : 'status'}>
    <div className="grow">${t.text}</div>
    ${t.action ? html`<a className="btn btn-sm" href=${t.action.href} onClick=${() => dismiss(t.id)}>${t.action.label}</a>` : null}
    ${(t.buttons || []).map((b) => html`<button key=${b.label} type="button" className=${`btn btn-sm ${b.primary ? 'btn-primary' : ''}`} onClick=${() => { dismiss(t.id); b.onClick(); }}>${b.label}</button>`)}
    <button type="button" className="btn btn-icon btn-sm" onClick=${() => dismiss(t.id)} aria-label="Dismiss"><${Icon} name="close" size=${12} /></button>
  </div>`)}</div>`;
}

function App() {
  const { page, params } = useRoute();
  const { state, jobs, loaded, offline, loadJobs, tick } = useData();
  // Your settings (details, keywords, resume): loaded once, again after a save.
  const [me, setMe] = useState(null);
  const loadMe = useCallback(async () => setMe(await api('/api/profile').catch(() => ({ error: 'The web server did not answer.' }))), []);
  useEffect(() => { loadMe(); }, [loadMe]);
  const myProfile = me && me.profile ? me.profile : null;
  const [theme, toggleTheme] = useTheme();
  const mobile = useMedia('(max-width: 1023px)');
  const [collapsed, setCollapsed] = useState(LS.get('sidebar', false));
  const [navOpen, setNavOpen] = useState(false);
  const [newSearch, setNewSearch] = useState(false);
  const seen = useMemo(() => new Set(LS.get('seen', [])), []);
  useRunNotices(state.workers, jobs);
  useEffect(() => { // jobs on screen when you leave count as seen; later ones get a "New" badge
    const save = () => LS.set('seen', jobs.map((j) => j.key));
    window.addEventListener('beforeunload', save);
    return () => window.removeEventListener('beforeunload', save);
  }, [jobs]);
  useEffect(() => { document.title = `${(PAGES.find(([p]) => p === page) || [0, 'Overview'])[1]} · Job Hunter`; }, [page]);
  useEffect(() => { if (!mobile) setNavOpen(false); }, [mobile]);

  const toggleApplied = async (j, applied) => {
    const ok = await setApplied([j], applied, loadJobs);
    if (ok) toast({ tone: 'ok', key: `applied-${j.key}`, text: applied ? `Marked “${j.title}” as applied.` : `“${j.title}” is no longer marked applied.`, timeout: 3000 });
  };
  const onBulk = async (list, applied) => {
    const ok = await setApplied(list, applied, loadJobs);
    if (ok) toast({ tone: 'ok', text: `${list.length} job${list.length === 1 ? '' : 's'} marked ${applied ? 'applied' : 'not applied'}.` });
    return ok;
  };
  // Opening an Apply link asks afterwards; nothing is marked by itself.
  const onApply = (j) => {
    if (j.applied) return;
    toast({ key: `ask-${j.key}`, timeout: 0, text: html`Did you apply to <b>${j.title}</b>${j.company ? ` at ${j.company}` : ''}?`, buttons: [{ label: 'Yes', primary: true, onClick: () => toggleApplied(j, true) }, { label: 'Not yet', onClick: () => {} }] });
  };
  const onStop = async (w) => {
    const r = await api('/api/search/stop', { name: w.name }).catch(() => ({ error: 'The web server did not answer.' }));
    if (r.error) toast({ tone: 'bad', text: r.error });
    tick();
  };
  const onCleared = () => { LS.set('seen', []); seen.clear(); loadJobs(); tick(); };

  const counts = { searches: state.workers.filter((w) => runGroup(w) === 'attention').length };
  const running = state.workers.filter((w) => runGroup(w) === 'running').length;
  const title = (PAGES.find(([p]) => p === page) || [0, ''])[1];
  const common = { jobs, loaded, lists: state.lists, onApply, onNewSearch: () => setNewSearch(true) };
  const body = {
    overview: () => html`<${OverviewPage} ...${common} workers=${state.workers} />`,
    jobs: () => html`<${JobsPage} ...${common} keywords=${myProfile ? myProfile.keywords : []} params=${params} seen=${seen} onToggle=${toggleApplied} onBulk=${onBulk} onAdded=${() => { loadJobs(); tick(); }} onDeleted=${() => { loadJobs(); tick(); }} />`,
    searches: () => html`<${SearchesPage} ...${common} workers=${state.workers} queue=${state.queue} onStop=${onStop} reloadState=${tick} />`,
    lists: () => html`<${ListsPage} ...${common} />`,
    settings: () => html`<${SettingsPage} me=${me} onSaved=${loadMe} />`,
    data: () => html`<${DataPage} ...${common} queue=${state.queue} workers=${state.workers} onCleared=${onCleared} />`,
  }[page]();

  const searchValue = page === 'jobs' ? params.q || '' : '';
  const onSearch = (v) => (page === 'jobs' ? go('jobs', { ...params, q: v }, { replace: true }) : go('jobs', { q: v }));

  return html`<div className=${`app ${collapsed && !mobile ? 'nav-collapsed' : ''}`}>
    <a className="skip" href="#main" onClick=${(e) => { e.preventDefault(); document.getElementById('main').focus(); }}>Skip to content</a>
    <${Sidebar} page=${page} collapsed=${collapsed} onCollapse=${() => { setCollapsed(!collapsed); LS.set('sidebar', !collapsed); }} mobile=${mobile} open=${navOpen} onClose=${() => setNavOpen(false)} counts=${counts} />
    <div className="main-col">
      <header className="topbar">
        ${mobile ? html`<button type="button" className="btn btn-icon" onClick=${() => setNavOpen(true)} aria-label="Open menu" aria-expanded=${navOpen}><${Icon} name="menu" /></button>` : null}
        <div className="top-title">${title}</div>
        <label className="top-search"><span className="sr-only">Search jobs</span><${Icon} name="searches" size=${14} />
          <input type="search" value=${searchValue} onInput=${(e) => onSearch(e.target.value)} placeholder="Search jobs" /></label>
        <${LiveStatus} workers=${state.workers} />
        <button type="button" className="btn btn-icon" onClick=${toggleTheme} aria-label=${theme === 'dark' ? 'Use light theme' : 'Use dark theme'}><${Icon} name=${theme === 'dark' ? 'sun' : 'moon'} /></button>
        <button type="button" className="btn btn-accent" onClick=${() => setNewSearch(true)} aria-label="New search"><${Icon} name="add" size=${14} /><span className="hide-xs">New search</span></button>
        ${!loaded || running ? html`<div className=${`top-progress ${loaded ? 'is-running' : ''}`} title=${loaded ? `${running} search${running === 1 ? '' : 'es'} running` : 'Loading'} aria-hidden="true"><span></span></div>` : null}
      </header>
      ${!offline && (state.server === undefined || (state.server && state.server.stale)) ? html`<div className="offline" role="alert"><b>Restart the web page to use the latest version.</b> Its server is older than the files on disk, so new parts (such as a new site) are left out of searches. Press Ctrl+C in its terminal, then run <code>npm run web</code>.</div>` : null}
      ${offline ? html`<div className="offline" role="alert"><b>Can't reach the Job Hunter server.</b> Start it with <code>npm run web</code> in the project folder. This page reconnects by itself and keeps what you typed.</div>` : null}
      <main id="main" tabIndex="-1">${body}</main>
    </div>
    ${newSearch ? html`<${NewSearchPanel} lists=${state.lists} profile=${myProfile} onClose=${() => setNewSearch(false)} />` : null}
    <${Toasts} />
  </div>`;
}

createRoot(document.getElementById('root')).render(html`<${App} />`);
