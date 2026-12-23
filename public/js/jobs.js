// Jobs page: tabs, filters kept in the address, table with column picker, detail drawer, bulk actions.
import {
  React, html, useState, useEffect, useMemo, useRef, LS, go, api, errorText, toast, applyInfo, salaryDisplay, techList, allTech,
  siteName, postedText, parseWindow, inWindow, when, downloadCsvOf, Icon, Badge, useMedia, ConfirmDialog, Loading,
} from './lib.js';
import { AddJobsPanel } from './add.js';

// ---------- filtering (also used by Overview and Lists) ----------

const LOCATIONS = [['', 'Any location'], ['remote', 'Remote'], ['ahmedabad', 'Ahmedabad'], ['remote|ahmedabad', 'Remote or Ahmedabad']];
const locMatch = (j, loc) => String(loc).toLowerCase().split('|').some((w) => w && String(j.location || '').toLowerCase().includes(w));
export const TABS = [
  ['all', 'All', () => true],
  ['todo', 'Not applied', (j) => !j.applied],
  ['applied', 'Applied', (j) => j.applied],
  ['remote', 'Remote', (j) => locMatch(j, 'remote')],
  ['ahmedabad', 'Ahmedabad', (j) => locMatch(j, 'ahmedabad')],
];

// The same as groupKey() in lib/parse.js: no company (or an old "|title" key) means the row stands alone.
const groupKey = (j) => (j.same_key && !j.same_key.startsWith('|') && !j.same_key.endsWith('|') ? j.same_key : `row:${j.key}`);
function dedupe(rows) { // same company + title from two sites: keep the newest
  const best = new Map();
  rows.forEach((j) => { const k = groupKey(j); const b = best.get(k); if (!b || (j.days_ago ?? 9999) < (b.days_ago ?? 9999)) best.set(k, j); });
  return rows.filter((j) => best.get(groupKey(j)) === j);
}

// p: the address options. Without the tab, for the tab counts.
export function filterJobs(jobs, p, texts) {
  const win = parseWindow(p.added);
  const q = String(p.q || '').toLowerCase().trim();
  const rows = jobs.filter((j) => {
    if (p.list && (j.list || '(no list)') !== p.list) return false;
    if (!p.closed && j.closed) return false;
    if (p.hideApplied && j.applied) return false;
    if (p.days !== undefined && p.days !== '' && (j.days_ago == null || j.days_ago > Number(p.days))) return false;
    if (p.loc && !locMatch(j, p.loc)) return false;
    if (win && !inWindow(j, win)) return false;
    if (q && !(texts.get(j.key) || '').includes(q)) return false;
    return true;
  });
  return p.dupes ? rows : dedupe(rows);
}
export const searchText = (jobs) => new Map(jobs.map((j) => [j.key, Object.values(j).join(' ').toLowerCase()]));

// ---------- columns ----------

const num = (v) => (v === '' || v == null || Number.isNaN(Number(v)) ? null : Number(v));
const MORE = [
  ['source_raw', 'Source (saved)', 'source'], ['apply_type', 'Apply Type'], ['naukri_url', 'Naukri URL'], ['external_apply_url', 'External Apply URL'], ['naukri_job_id', 'Naukri Job ID'],
  ['max_exp', 'Max Exp'], ['openings', 'Openings'], ['applicants', 'Applicants'], ['key_skills', 'Key Skills'], ['role', 'Role'], ['role_category', 'Role Category'],
  ['department', 'Department'], ['industry', 'Industry'], ['employment_type', 'Employment Type'], ['education', 'Education'], ['external_title', 'External Page Title'],
  ['external_location', 'External Location'], ['external_experience', 'External Experience'], ['external_salary', 'External Salary'], ['external_status', 'External Scrape Status'], ['scraped_at', 'Scraped At'],
  ['indeed_url', 'Indeed URL'], ['indeed_job_key', 'Indeed Job Key'], ['job_type', 'Job Type'], ['salary_type', 'Salary Type'], ['salary_source', 'Salary Source'], ['salary_flag', 'Salary Flag'],
  ['company_rating', 'Company Rating'], ['sponsored', 'Sponsored'], ['hirist_url', 'Hirist URL'], ['hirist_job_id', 'Hirist Job ID'], ['recruiter_actions', 'Recruiter Actions'],
  ['work_from_home', 'Work From Home'], ['crawled', 'Crawled'], ['glassdoor_url', 'Glassdoor URL'], ['glassdoor_job_id', 'Glassdoor Job ID'],
  ['matched_skills', 'Matched Skills'], ['missing_skills', 'Missing Skills'],
];
const rawCell = (j, k) => {
  const v = j[k];
  if (v == null || v === '') return html`<span className="muted">—</span>`;
  if (/_url$/.test(k)) { try { return html`<a href=${v} target="_blank" rel="noopener noreferrer">${new URL(v).hostname}</a>`; } catch { return v; } }
  if (k === 'scraped_at') return when(Date.parse(v));
  return String(v);
};

// Extra columns you can turn on with "Columns". The first eight are shown by default.
export const COLUMNS = [
  { id: 'match', label: 'Match details', sort: (j) => num(j.min_exp), cell: (j) => html`<${Match} j=${j} />` },
  { id: 'skill_match', label: 'Skill match', sort: (j) => j.match_score, cell: (j) => html`<${SkillMatch} j=${j} />` },
  { id: 'location', label: 'Location', sort: (j) => j.location, cell: (j) => html`<span className="clip clip-loc" title=${j.location}>${shortLocation(j.location) || '—'}</span>` },
  { id: 'salary', label: 'Salary', sort: (j) => j.max_lpa, cell: (j) => html`<${Salary} j=${j} />` },
  { id: 'posted', label: 'Posted', sort: (j) => j.days_ago, cell: (j) => html`<span className="num">${postedText(j)}</span>` },
  { id: 'source', label: 'Source', sort: (j) => siteName(j.source), cell: (j) => siteName(j.source) },
  { id: 'applied', label: 'Applied', sort: (j) => (j.applied ? 1 : 0), cell: null }, // drawn by the table (needs the toggle)
  { id: 'apply', label: 'Actions', sort: null, cell: null }, // Apply link and Delete
  { id: 'frontend', label: 'Frontend Tech', sort: (j) => j.frontend, cell: (j) => j.frontend, extra: true },
  { id: 'backend', label: 'Backend Tech', sort: (j) => j.backend, cell: (j) => j.backend, extra: true },
  { id: 'tools', label: 'Major Tech / Tools', sort: (j) => j.tools, cell: (j) => j.tools, extra: true },
  { id: 'max_lpa', label: 'Max LPA', sort: (j) => j.max_lpa, cell: (j) => html`<span className="num">${j.max_lpa ?? '—'}</span>`, extra: true },
  { id: 'days_ago', label: 'Days Ago', sort: (j) => j.days_ago, cell: (j) => html`<span className="num">${j.days_ago ?? '—'}</span>`, extra: true },
  { id: 'notes', label: 'Notes', sort: (j) => j.notes, cell: (j) => html`<span className="clip wide muted" title=${j.notes}>${j.notes}</span>`, extra: true },
  { id: 'list', label: 'List', sort: (j) => j.list, cell: (j) => j.list || '—', extra: true },
  ...MORE.map(([id, label, key]) => ({ id, label, sort: (j) => j[key || id], cell: (j) => rawCell(j, key || id), extra: true, more: true })),
];
// The site is shown under the company name, so "Source" is an extra column.
const DEFAULT_COLS = ['match', 'skill_match', 'location', 'salary', 'posted', 'applied', 'apply'];
// Column choices saved before Source moved under the company name: drop Source once, so the site is not shown twice.
function savedColumns() {
  let c = LS.get('columns', DEFAULT_COLS);
  if (LS.get('columns-v', 1) < 2) { c = c.filter((x) => x !== 'source'); LS.set('columns', c); LS.set('columns-v', 2); }
  // Skill match is new: shown once, after Match details; Columns can hide it again.
  if (LS.get('columns-v', 1) < 3) { if (!c.includes('skill_match')) c = c.includes('match') ? c.flatMap((x) => (x === 'match' ? [x, 'skill_match'] : [x])) : ['skill_match', ...c]; LS.set('columns', c); LS.set('columns-v', 3); }
  return c.filter((x) => COLUMNS.some((y) => y.id === x));
}
const shortLocation = (loc) => String(loc || '').replace(/,\s*India\s*$/i, '').trim();

// Your skills from Settings: shown first and highlighted.
const Mine = React.createContext(new Set());
const isMine = (mine, t) => mine.has(String(t).toLowerCase());

function Match({ j }) {
  const mine = React.useContext(Mine);
  const tech = [...allTech(j)].sort((a, b) => isMine(mine, b) - isMine(mine, a));
  const exp = num(j.min_exp) != null ? `${j.min_exp}+ yrs` : null;
  return html`<span className="match"><span className=${`num exp ${exp ? '' : 'muted'}`} title=${exp ? 'Minimum experience' : 'Experience not stated'}>${exp || '—'}</span>
    ${tech.slice(0, 2).map((t, i) => html`<span key=${t} className=${`chip ${i ? 'chip-2' : ''} ${isMine(mine, t) ? 'mine' : ''}`} title=${isMine(mine, t) ? `${t} (in your skills)` : t}>${t}</span>`)}
    ${tech.length > 1 ? html`<span className="muted num more-count more-1" title=${tech.slice(1).join(', ')}>+${tech.length - 1}</span>` : null}${tech.length > 2 ? html`<span className="muted num more-count more-2" title=${tech.slice(2).join(', ')}>+${tech.length - 2}</span>` : null}</span>`;
}
// How many of the searched skills the job names (set by the skill check of the search that saved it).
function SkillMatch({ j }) {
  if (j.match_score == null) return html`<span className="muted" title="Not checked: saved before the skill check, or the search named no known skill">—</span>`;
  const tip = [j.matched_skills && `Names: ${j.matched_skills}`, j.missing_skills && `Missing: ${j.missing_skills}`].filter(Boolean).join('. ');
  return html`<${Badge} tone=${j.match_score >= 100 ? 'ok' : j.match_score >= 50 ? 'info' : 'warn'}><span className="num" title=${tip}>${j.match_score}%</span></${Badge}>`;
}
function Salary({ j }) {
  const s = salaryDisplay(j);
  return html`<span className=${`clip clip-sal ${s.missing ? 'muted' : ''} ${s.converted ? 'num' : ''}`} title=${s.converted ? `Saved as: ${s.original}` : s.text}>${s.text}</span>`;
}
function DeleteButton({ j, onDelete }) {
  return html`<button type="button" className="btn btn-icon btn-sm btn-delete" onClick=${() => onDelete([j])} title="Delete job" aria-label=${`Delete ${j.title}${j.company ? ` at ${j.company}` : ''}`}><${Icon} name="trash" /></button>`;
}

export function ApplyButton({ j, onApply, primary }) {
  const a = applyInfo(j);
  return html`<a className=${`btn btn-sm ${primary ? 'btn-primary' : a.plain ? '' : 'btn-accent'}`} href=${a.href} target="_blank" rel="noopener noreferrer"
    onClick=${() => onApply(j)} aria-label=${`${a.label}: ${j.title}${j.company ? ` at ${j.company}` : ''} (opens a new tab)`}>${a.label} <${Icon} name="external" size=${12} /></a>`;
}
export function AppliedToggle({ j, onToggle, withText }) {
  return html`<label className="toggle" title=${j.applied_at ? `Applied ${when(Date.parse(j.applied_at))}` : 'Mark as applied'}>
    <input type="checkbox" checked=${!!j.applied} onChange=${() => onToggle(j, !j.applied)} aria-label=${withText ? undefined : `Applied: ${j.title}`} />
    ${withText ? html`<span>${j.applied ? 'Applied' : 'Not applied'}</span>` : null}</label>`;
}

// ---------- small popover menu ----------

function Popover({ label, icon, children, align = 'right' }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const out = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') { setOpen(false); box.current.querySelector('button').focus(); } };
    document.addEventListener('mousedown', out); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', out); document.removeEventListener('keydown', esc); };
  }, [open]);
  return html`<div className="popover-wrap" ref=${box}>
    <button type="button" className="btn" aria-expanded=${open} onClick=${() => setOpen(!open)}>${icon ? html`<${Icon} name=${icon} />` : null}${label}<${Icon} name="chevron" size=${12} /></button>
    ${open ? html`<div className=${`popover ${align}`}>${children}</div>` : null}
  </div>`;
}

// ---------- detail drawer ----------

function Drawer({ j, onClose, onToggle, onApply, onDelete }) {
  const mine = React.useContext(Mine);
  const closeBtn = useRef(null);
  useEffect(() => { closeBtn.current && closeBtn.current.focus(); }, [j && j.key]);
  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);
  if (!j) return null;
  const s = salaryDisplay(j);
  const exp = num(j.min_exp) != null ? `${j.min_exp}${j.max_exp != null ? `–${j.max_exp}` : '+'} years` : 'Not stated';
  const groups = [['Frontend', techList(j.frontend)], ['Backend', techList(j.backend)], ['Tools', techList(j.tools)]];
  const links = [['Job page', j.url], ['Naukri page', j.naukri_url], ['Indeed page', j.indeed_url], ['Hirist page', j.hirist_url], ['Glassdoor page', j.glassdoor_url], ['Company apply page', j.external_apply_url]]
    .filter(([, u], i, all) => u && all.findIndex(([, x]) => x === u) === i);
  const extra = MORE.filter(([id, , key]) => !/_url$/.test(id) && !['key_skills', 'apply_type', 'matched_skills', 'missing_skills'].includes(id) && j[key || id] != null && j[key || id] !== '');
  return html`<aside className="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-title">
    <div className="drawer-head">
      <div className="grow">
        <h2 id="drawer-title">${j.title}</h2>
        <div className="muted">${j.company || 'Company not shown'}</div>
      </div>
      <button ref=${closeBtn} type="button" className="btn btn-icon" onClick=${onClose} aria-label="Close details"><${Icon} name="close" /></button>
    </div>
    <div className="drawer-actions">
      <${ApplyButton} j=${j} onApply=${onApply} primary />
      <${AppliedToggle} j=${j} onToggle=${onToggle} withText />
      ${j.closed ? html`<${Badge} tone="neutral">Closed</${Badge}>` : null}
      <button type="button" className="btn btn-sm btn-danger drawer-delete" onClick=${() => onDelete([j])}><${Icon} name="trash" size=${14} />Delete</button>
    </div>
    <div className="drawer-body">
      <dl className="facts">
        <dt>Posted</dt><dd>${postedText(j)}${j.posted && j.posted !== postedText(j) ? html` <span className="muted">(${j.posted})</span>` : null}</dd>
        <dt>Experience</dt><dd className="num">${exp}</dd>
        <dt>Salary</dt><dd>${s.text}${s.converted ? html`<div className="muted small">Saved as ${s.original}</div>` : null}</dd>
        <dt>Location</dt><dd>${j.location || '—'}</dd>
        <dt>Source</dt><dd>${siteName(j.source)}${j.apply_type ? html` <span className="muted">· ${applyInfo(j).label}</span>` : null}</dd>
        <dt>List</dt><dd>${j.list ? html`<a href=${`#/jobs?list=${encodeURIComponent(j.list)}`}>${j.list}</a>` : '—'}</dd>
        ${j.match_score != null ? html`<dt>Skill match</dt><dd><span className="num">${j.match_score}%</span>${j.matched_skills ? html` <span className="muted">· names ${j.matched_skills}</span>` : null}${j.missing_skills ? html`<div className="muted small">Missing: ${j.missing_skills}</div>` : null}</dd>` : null}
      </dl>
      <h3>Technologies</h3>
      ${groups.every(([, t]) => !t.length) ? html`<p className="muted">None found in the job text.</p>` : groups.filter(([, t]) => t.length).map(([g, t]) => html`<div key=${g} className="tech-group"><div className="small muted">${g}</div><div className="chips">${t.map((x) => html`<span key=${x} className=${`chip ${isMine(mine, x) ? 'mine' : ''}`}>${x}</span>`)}</div></div>`)}
      ${j.key_skills ? html`<h3>Key skills</h3><p>${j.key_skills}</p>` : null}
      <h3>Notes</h3><p className=${j.notes ? '' : 'muted'}>${j.notes || 'No notes.'}</p>
      <h3>Links</h3>
      <ul className="links">${links.map(([l, u]) => html`<li key=${l}><a href=${u} target="_blank" rel="noopener noreferrer">${l} <${Icon} name="external" size=${12} /></a> <span className="muted small">${(() => { try { return new URL(u).hostname; } catch { return ''; } })()}</span></li>`)}</ul>
      ${extra.length ? html`<h3>More details</h3><dl className="facts">${extra.map(([id, label, key]) => html`<${React_Fragment} key=${id}><dt>${label}</dt><dd>${rawCell(j, key || id)}</dd></${React_Fragment}>`)}</dl>` : null}
      <p className="small muted">Saved ${when(Date.parse(j.created_at))} · updated ${when(Date.parse(j.updated_at))}</p>
    </div>
  </aside>`;
}
const React_Fragment = ({ children }) => children;

// Grey placeholder rows in the table's shape while the jobs load.
function JobsSkeleton() {
  const w = [[62, 40], [48, 30], [70, 36], [54, 44], [66, 28], [44, 38]];
  return html`<div className="tablewrap skeleton" role="status" aria-busy="true"><span className="sr-only">Loading jobs…</span>
    <table className="jobs" aria-hidden="true"><thead><tr><th className="sticky-col"><span className="sk" style=${{ width: '64px' }}></span></th>${[80, 64, 56, 52, 56, 96].map((x, i) => html`<th key=${i}><span className="sk" style=${{ width: `${x}px` }}></span></th>`)}</tr></thead>
    <tbody>${w.map(([a, b], i) => html`<tr key=${i}><td className="sticky-col"><span className="sk-job"><span className="sk sk-box"></span><span className="sk-lines"><span className="sk" style=${{ width: `${a * 2.6}px` }}></span><span className="sk sk-sm" style=${{ width: `${b * 2.6}px` }}></span></span></span></td>
      <td><span className="sk" style=${{ width: '150px' }}></span></td><td><span className="sk" style=${{ width: `${b + 40}px` }}></span></td><td><span className="sk" style=${{ width: '72px' }}></span></td>
      <td><span className="sk" style=${{ width: '44px' }}></span></td><td className="center"><span className="sk sk-box"></span></td><td><span className="sk sk-btn"></span></td></tr>`)}</tbody></table></div>`;
}

// ---------- page ----------

export function JobsPage({ jobs, loaded, params, lists, seen, onToggle, onApply, onBulk, onNewSearch, onAdded, onDeleted, keywords = [] }) {
  const mine = useMemo(() => new Set(keywords.map((k) => k.toLowerCase())), [keywords.join('\n')]);
  const narrow = useMedia('(max-width: 640px)');
  const [cols, setCols] = useState(savedColumns);
  const [sort, setSort] = useState(LS.get('sort', { key: 'posted', desc: false }));
  const [selected, setSelected] = useState(() => new Set());
  const [toDelete, setToDelete] = useState(null); // jobs waiting for "Delete" in the confirm box
  const [deleting, setDeleting] = useState({ busy: false, error: '' });
  const lastRow = useRef(null);
  const p = params;
  const tab = TABS.some(([t]) => t === p.tab) ? p.tab : 'all';
  const set = (k, v, replace = true) => go('jobs', { ...p, [k]: v }, { replace });

  const texts = useMemo(() => searchText(jobs), [jobs]);
  const base = useMemo(() => filterJobs(jobs, p, texts), [jobs, p, texts]);
  const counts = useMemo(() => Object.fromEntries(TABS.map(([t, , f]) => [t, base.filter(f).length])), [base]);
  const rows = useMemo(() => {
    const f = TABS.find(([t]) => t === tab)[2];
    const col = COLUMNS.find((c) => c.id === sort.key && c.sort) || COLUMNS.find((c) => c.id === 'posted'); // a saved sort on a column that cannot sort falls back to Posted
    const val = sort.key === 'job' ? (j) => `${j.title} ${j.company}`.toLowerCase() : (j) => { const v = col.sort(j); return v == null || v === '' ? null : typeof v === 'string' ? v.toLowerCase() : v; };
    return base.filter(f).map((j) => [j, val(j)]).sort(([, x], [, y]) => (x === y ? 0 : x == null ? 1 : y == null ? -1 : (x < y ? -1 : 1) * (sort.desc ? -1 : 1))).map(([j]) => j);
  }, [base, tab, sort]);

  const open = p.open ? jobs.find((j) => j.key === p.open) : null;
  const openJob = (j, el) => { lastRow.current = el; go('jobs', { ...p, open: j.key }); };
  const closeJob = () => { go('jobs', { ...p, open: undefined }); setTimeout(() => lastRow.current && lastRow.current.focus(), 0); };
  const setColumns = (next) => { setCols(next); LS.set('columns', next); };
  const sortBy = (key) => { const n = { key, desc: sort.key === key ? !sort.desc : false }; setSort(n); LS.set('sort', n); };

  // filter chips
  const win = parseWindow(p.added);
  const chips = [
    p.q && ['q', `Search: “${p.q}”`],
    p.list && ['list', `List: ${p.list}`],
    p.days !== undefined && p.days !== '' && ['days', `Posted within ${p.days} day${p.days === '1' ? '' : 's'}`],
    p.loc && ['loc', `Location: ${(LOCATIONS.find(([v]) => v === p.loc) || [0, p.loc])[1]}`],
    p.closed && ['closed', 'Showing closed jobs'],
    p.hideApplied && ['hideApplied', 'Hiding applied'],
    p.dupes && ['dupes', 'Showing repeats from other sites'],
    win && ['added', `Added by the ${siteName(win.site)} search of ${when(win.from + 2000)}`],
  ].filter(Boolean);
  const clearFilters = () => go('jobs', { tab: p.tab });

  // selection
  const visibleKeys = rows.map((j) => j.key);
  // Bulk actions change only the selected rows you can see; rows hidden by a filter or tab are left alone.
  const chosen = rows.filter((j) => selected.has(j.key));
  const hiddenChosen = selected.size - chosen.length;
  const bulk = async (applied) => { if (await onBulk(chosen, applied)) setSelected(new Set()); };
  const allOn = visibleKeys.length > 0 && visibleKeys.every((k) => selected.has(k));
  const toggleAll = () => setSelected(allOn ? new Set([...selected].filter((k) => !visibleKeys.includes(k))) : new Set([...selected, ...visibleKeys]));
  const toggleOne = (k) => { const n = new Set(selected); if (n.has(k)) n.delete(k); else n.add(k); setSelected(n); };
  useEffect(() => { // forget jobs that no longer exist (for example after "Clear all records")
    const keys = new Set(jobs.map((j) => j.key));
    if ([...selected].some((k) => !keys.has(k))) setSelected(new Set([...selected].filter((k) => keys.has(k))));
  }, [jobs]);

  // delete: always through the confirm box
  const askDelete = (list) => { setDeleting({ busy: false, error: '' }); setToDelete(list); };
  const doDelete = async () => {
    const keys = toDelete.map((j) => j.key);
    setDeleting({ busy: true, error: '' });
    const r = await api('/api/delete', { keys }).catch(() => ({ error: 'The web server did not answer.' }));
    if (r.error) { setDeleting({ busy: false, error: `Nothing was deleted: ${errorText(r, 'unknown error')}` }); return; }
    const n = keys.length;
    const name = n === 1 ? `“${toDelete[0].title}”` : `${n} jobs`;
    setToDelete(null); setDeleting({ busy: false, error: '' });
    setSelected(new Set([...selected].filter((k) => !keys.includes(k))));
    if (p.open && keys.includes(p.open)) go('jobs', { ...p, open: undefined }, { replace: true });
    toast({ tone: 'ok', text: `Deleted ${name}.` });
    onDeleted();
  };

  const exportCsv = async (list, name) => {
    try { const n = await downloadCsvOf(list, name); toast({ tone: 'ok', text: `Downloaded ${n} job${n === 1 ? '' : 's'} as CSV.` }); } catch (e) { toast({ tone: 'bad', text: `Could not download: ${e.message}` }); }
  };
  const excelHref = `/api/export.xlsx?${new URLSearchParams({ ...(p.list ? { list: p.list } : {}), ...(p.days ? { maxDays: p.days } : {}), ...(p.dupes ? { keepDuplicates: '1' } : {}) })}`;
  const shown = COLUMNS.filter((c) => cols.includes(c.id));
  const pinEnd = shown.length > 0 && shown[shown.length - 1].id === 'apply'; // Actions stays in view when the table scrolls sideways

  const head = (id, label, sortable = true, cls = '') => {
    const on = sort.key === id;
    return html`<th key=${id} className=${cls} aria-sort=${on ? (sort.desc ? 'descending' : 'ascending') : undefined} scope="col">
      ${sortable ? html`<button type="button" className="th-sort" onClick=${() => sortBy(id)}>${label}<span className="sort-mark" aria-hidden="true">${on ? (sort.desc ? '▼' : '▲') : ''}</span></button>` : label}</th>`;
  };
  const cell = (c, j) => {
    if (c.id === 'applied') return html`<td key=${c.id} className="center"><${AppliedToggle} j=${j} onToggle=${onToggle} /></td>`;
    if (c.id === 'apply') return html`<td key=${c.id} className=${pinEnd ? 'sticky-end' : ''}><span className="row-actions"><${ApplyButton} j=${j} onApply=${onApply} /><${DeleteButton} j=${j} onDelete=${askDelete} /></span></td>`;
    return html`<td key=${c.id} className=${c.more ? 'more' : ''}>${c.cell(j)}</td>`;
  };
  const isNew = (j) => seen.size > 0 && !seen.has(j.key);
  const rowClick = (e, j) => { if (!e.target.closest('a, button, input, label')) openJob(j, e.currentTarget); };
  const rowKey = (e, j) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); openJob(j, e.currentTarget); } };

  let body;
  if (!loaded) body = narrow ? html`<${Loading} text="Loading jobs…" />` : html`<${JobsSkeleton} />`;
  else if (!jobs.length) body = html`<div className="state"><h3>No jobs yet</h3><p>Start a search, or add a job you found yourself.</p><div className="row center-row"><button type="button" className="btn btn-primary" onClick=${onNewSearch}>New search</button><a className="btn" href="#/jobs?add=manual">Add a job</a></div></div>`;
  else if (!rows.length) body = html`<div className="state"><h3>No jobs match</h3><p>${chips.length ? 'Your filters hide every job.' : 'No job fits this tab.'}</p>${chips.length ? html`<button type="button" className="btn" onClick=${clearFilters}>Clear filters</button>` : null}</div>`;
  else if (narrow) {
    body = html`<ul className="cards">${rows.map((j) => html`<li key=${j.key} className=${`card-job ${j.applied ? 'is-applied' : ''} ${j.closed ? 'is-closed' : ''}`} tabIndex="0" onClick=${(e) => rowClick(e, j)} onKeyDown=${(e) => rowKey(e, j)}>
      <div className="job-title">${isNew(j) ? html`<span className="new">New</span>` : null}${j.title}</div>
      <div className="muted small">${j.company || '—'} · ${siteName(j.source)}</div>
      <div className="card-line"><${Match} j=${j} /></div>
      <div className="card-line small"><span>${j.location || '—'}</span><span><${Salary} j=${j} /></span><span className="num">${postedText(j)}</span></div>
      <div className="card-actions"><${ApplyButton} j=${j} onApply=${onApply} /><span className="row-actions"><${AppliedToggle} j=${j} onToggle=${onToggle} withText /><${DeleteButton} j=${j} onDelete=${askDelete} /></span></div>
    </li>`)}</ul>`;
  } else {
    body = html`<div className="tablewrap" tabIndex="-1"><table className="jobs">
      <caption className="sr-only">Jobs. Select a row to see its details.</caption>
      <thead><tr>
        <th className="sticky-col" scope="col" aria-sort=${sort.key === 'job' ? (sort.desc ? 'descending' : 'ascending') : undefined}>
          <span className="job-head"><input type="checkbox" checked=${allOn} onChange=${toggleAll} aria-label="Select all jobs shown" />
          <button type="button" className="th-sort" onClick=${() => sortBy('job')}>Job<span className="sort-mark" aria-hidden="true">${sort.key === 'job' ? (sort.desc ? '▼' : '▲') : ''}</span></button></span></th>
        ${shown.map((c) => head(c.id, c.label, !!c.sort, c.id === 'applied' ? 'center' : c.id === 'apply' && pinEnd ? 'sticky-end' : ''))}
      </tr></thead>
      <tbody>${rows.map((j) => html`<tr key=${j.key} tabIndex="0" aria-selected=${p.open === j.key} className=${[j.closed && 'is-closed', j.applied && 'is-applied', p.open === j.key && 'is-open', selected.has(j.key) && 'is-selected'].filter(Boolean).join(' ')}
          onClick=${(e) => rowClick(e, j)} onKeyDown=${(e) => rowKey(e, j)}>
        <td className="sticky-col"><span className="job-cell">
          <input type="checkbox" checked=${selected.has(j.key)} onChange=${() => toggleOne(j.key)} aria-label=${`Select ${j.title}`} />
          <span className="job-text"><span className="job-title" title=${j.title}>${isNew(j) ? html`<span className="new">New</span>` : null}${j.title}${j.closed ? html` <span className="muted small">(closed)</span>` : null}</span>
          <span className="job-company muted" title=${`${j.company || 'Company not shown'} · ${siteName(j.source)}`}>${j.company || '—'} · ${siteName(j.source)}</span></span></span></td>
        ${shown.map((c) => cell(c, j))}
      </tr>`)}</tbody>
    </table></div>`;
  }

  return html`<${Mine.Provider} value=${mine}><div className=${`page page-jobs ${open ? 'with-drawer' : ''}`}>
    <h1 className="sr-only">Jobs</h1>
    <div className="tabs-row">
      <div className="tabs" role="tablist" aria-label="Quick views">${TABS.map(([t, label]) => html`<button key=${t} type="button" role="tab" aria-selected=${tab === t} className=${`tab ${tab === t ? 'on' : ''}`} onClick=${() => set('tab', t === 'all' ? undefined : t, false)}>${label} <span className="count num">${loaded ? counts[t] : '–'}</span></button>`)}</div>
      <button type="button" className="btn" onClick=${() => go('jobs', { ...p, add: 'links' })}><${Icon} name="add" size=${14} />Add jobs</button>
    </div>
    <div className="filters" role="search" aria-label="Filter jobs">
      <div className="filters-main">
        <label className="ctl ctl-search"><span className="sr-only">Search jobs</span><${Icon} name="searches" size=${14} /><input type="search" value=${p.q || ''} onInput=${(e) => set('q', e.target.value)} placeholder="Title, company, tech, location…" /></label>
        <label className="ctl"><span className="ctl-label">List</span><select value=${p.list || ''} onChange=${(e) => set('list', e.target.value)} title=${p.list || 'All lists'}><option value="">All lists</option>${Object.entries(lists).map(([l, n]) => html`<option key=${l} value=${l}>${l} (${n})</option>`)}</select></label>
        <label className="ctl"><span className="ctl-label">Max days</span><input type="number" min="0" className="num" value=${p.days ?? ''} onInput=${(e) => set('days', e.target.value)} placeholder="Any" /></label>
        <label className="ctl"><span className="ctl-label">Location</span><select value=${p.loc || ''} onChange=${(e) => set('loc', e.target.value)}>${LOCATIONS.map(([v, l]) => html`<option key=${v} value=${v}>${l}</option>`)}</select></label>
      </div>
      <div className="filters-sub">
      <label className="check"><input type="checkbox" checked=${!p.closed} onChange=${(e) => set('closed', e.target.checked ? undefined : '1')} /> Hide closed</label>
      <label className="check"><input type="checkbox" checked=${!!p.hideApplied} onChange=${(e) => set('hideApplied', e.target.checked ? '1' : undefined)} /> Hide applied</label>
      <label className="check"><input type="checkbox" checked=${!p.dupes} onChange=${(e) => set('dupes', e.target.checked ? undefined : '1')} /> One row per job</label>
      <div className="filters-actions">
      ${loaded && jobs.length ? html`<span className="small muted showing" aria-live="polite">Showing <span className="num">${rows.length}</span> of <span className="num">${jobs.length}</span></span>` : null}
      <${Popover} label="Columns" icon="columns">
        <div className="pop-title">Shown columns</div>
        <div className="pop-list">${COLUMNS.map((c) => html`<label key=${c.id} className="check"><input type="checkbox" checked=${cols.includes(c.id)} onChange=${(e) => setColumns(e.target.checked ? COLUMNS.map((x) => x.id).filter((id) => id === c.id || cols.includes(id)) : cols.filter((x) => x !== c.id))} /> ${c.label}</label>`)}</div>
        <button type="button" className="btn btn-sm" onClick=${() => setColumns(DEFAULT_COLS)}>Reset to default</button>
      </${Popover}>
      <${Popover} label="Export">
        <button type="button" className="menu-item" onClick=${() => exportCsv(rows, p.list || 'jobs')} disabled=${!rows.length}>CSV of the ${rows.length} jobs shown<span className="small muted">All filters and the tab apply</span></button>
        <a className="menu-item" href=${excelHref}>Excel (Batch 6 layout)<span className="small muted">Uses list, max days and one row per job only</span></a>
      </${Popover}>
      </div>
      </div>
    </div>
    ${chips.length ? html`<div className="chips-row" aria-label="Active filters">${chips.map(([k, label]) => html`<span key=${k} className="filter-chip">${label}<button type="button" onClick=${() => set(k, undefined)} aria-label=${`Remove filter: ${label}`}><${Icon} name="close" size=${12} /></button></span>`)}<button type="button" className="btn-text" onClick=${clearFilters}>Clear filters</button></div>` : null}
    ${selected.size ? html`<div className="bulkbar" role="region" aria-label="Selected jobs">
      <span className="num"><b>${chosen.length}</b> selected${hiddenChosen ? html` <span className="muted">(${hiddenChosen} more hidden by the filters: not changed)</span>` : null}</span>
      <button type="button" className="btn btn-sm" disabled=${!chosen.length} onClick=${() => bulk(true)}>Mark applied</button>
      <button type="button" className="btn btn-sm" disabled=${!chosen.length} onClick=${() => bulk(false)}>Mark not applied</button>
      <button type="button" className="btn btn-sm" disabled=${!chosen.length} onClick=${() => exportCsv(chosen, 'selected-jobs')}>Export selected (CSV)</button>
      <button type="button" className="btn-text" onClick=${() => setSelected(new Set())}>Clear selection</button>
      <button type="button" className="btn btn-sm btn-danger bulk-delete" disabled=${!chosen.length} onClick=${() => askDelete(chosen)}><${Icon} name="trash" size=${14} />Delete selected</button>
    </div>` : null}
    ${body}
    ${open ? html`<${Drawer} j=${open} onClose=${closeJob} onToggle=${onToggle} onApply=${onApply} onDelete=${askDelete} />` : null}
    ${toDelete ? html`<${ConfirmDialog} title=${toDelete.length === 1 ? 'Delete this job?' : `Delete ${toDelete.length} jobs?`}
        confirmLabel=${toDelete.length === 1 ? 'Delete job' : `Delete ${toDelete.length} jobs`} busyLabel="Deleting…" busy=${deleting.busy} error=${deleting.error}
        onConfirm=${doDelete} onCancel=${() => setToDelete(null)}>
      ${toDelete.length === 1
        ? html`<p><b>${toDelete[0].title}</b>${toDelete[0].company ? ` at ${toDelete[0].company}` : ''} (${siteName(toDelete[0].source)})</p>`
        : html`<ul className="confirm-list">${toDelete.slice(0, 5).map((j) => html`<li key=${j.key}>${j.title}${j.company ? html` <span className="muted">· ${j.company}</span>` : null}</li>`)}${toDelete.length > 5 ? html`<li className="muted">and ${toDelete.length - 5} more</li>` : null}</ul>`}
      ${toDelete.some((j) => j.applied) ? html`<p className="warn-text">${toDelete.length === 1 ? 'You marked this job applied; that record goes too.' : `${toDelete.filter((j) => j.applied).length} of them are marked applied; those records go too.`}</p>` : null}
      <p className="muted">This removes ${toDelete.length === 1 ? 'it' : 'them'} from your saved jobs and cannot be undone. A later search can save ${toDelete.length === 1 ? 'it' : 'them'} again if the site still lists ${toDelete.length === 1 ? 'it' : 'them'}.</p>
    </${ConfirmDialog}>` : null}
    ${p.add ? html`<${AddJobsPanel} mode=${p.add} lists=${lists} onAdded=${onAdded} onMode=${(m) => go('jobs', { ...p, add: m }, { replace: true })} onClose=${() => go('jobs', { ...p, add: undefined })} />` : null}
  </div></${Mine.Provider}>`;
}

// Bulk and single applied changes, shared with Overview.
export async function setApplied(list, applied, reload) {
  const results = await Promise.all(list.map((j) => api('/api/applied', { key: j.key, applied }).catch(() => ({ error: 'The server did not answer.' }))));
  const bad = results.find((r) => r.error);
  if (bad) toast({ tone: 'bad', text: `Could not save: ${errorText(bad, 'unknown error')}` });
  await reload();
  return !bad;
}
