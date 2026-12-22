// Adding jobs yourself: paste links for the worker, or type one in. Shown as a panel on the Jobs page.
import { html, useState, useRef, useEffect, api, errorText, LS, toast, copyText, trapTab, Icon, BusyText } from './lib.js';

// ---------- Add jobs ----------

const WORKER_CMD = 'node worker.js';

function PasteLinks({ lists, onAdded }) {
  const [text, setText] = useState('');
  const [list, setList] = useState(LS.get('list', ''));
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const links = text.split(/\s+/).filter(Boolean);
  const bad = links.filter((l) => !/^https?:\/\/\S+$/i.test(l));
  const add = async (e) => {
    e.preventDefault();
    if (!links.length) return setError('Paste at least one link.');
    if (bad.length) return setError(`${bad.length} line${bad.length === 1 ? ' is' : 's are'} not a link (they must start with https://): ${bad.slice(0, 3).join(', ')}`);
    setBusy(true); setError(''); LS.set('list', list);
    const r = await api('/api/links', { links: text, list }).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (r.error) return setError(errorText(r, 'Could not add the links.'));
    setResult(r); if (r.added.length) setText(''); onAdded();
  };
  const copy = async () => toast(await copyText(WORKER_CMD) ? { tone: 'ok', text: 'Command copied.' } : { tone: 'bad', text: 'Could not copy. Select the command and copy it yourself.' });
  return html`<form onSubmit=${add} noValidate>
    <div className="field"><label htmlFor="pl-links">Job links, one per line</label>
      <textarea id="pl-links" rows="7" value=${text} onInput=${(e) => { setText(e.target.value); setError(''); }} aria-invalid=${!!error} aria-describedby="pl-help pl-err" placeholder="https://www.naukri.com/job-listings-…"></textarea>
      <div id="pl-help" className="help">Any job site or company page. A worker reads them one by one.</div>
      ${error ? html`<div id="pl-err" className="field-error" role="alert">${error}</div>` : null}</div>
    <div className="grid2"><div className="field"><label htmlFor="pl-list">List name</label><input id="pl-list" type="text" list="pl-lists" value=${list} onInput=${(e) => setList(e.target.value)} placeholder="batch8" />
      <datalist id="pl-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist></div></div>
    <div className="row"><button type="submit" className="btn btn-primary" disabled=${busy}><${BusyText} busy=${busy} label="Adding…">Add to queue</${BusyText}></button>${links.length ? html`<span className="help num">${links.length} link${links.length === 1 ? '' : 's'}</span>` : null}</div>
    ${result ? html`<div className="result" role="status">
      <p><b className="num">${result.added.length}</b> queued${result.skipped.length ? html`, <b className="num">${result.skipped.length}</b> skipped (${[...new Set(result.skipped.map((s) => s.why))].join(', ')})` : null}.</p>
      ${result.added.length ? html`<p className="small">Read them by running this in a terminal, in the project folder:</p>
        <div className="command"><code>${WORKER_CMD}</code><button type="button" className="btn btn-sm" onClick=${copy}><${Icon} name="copy" size=${14} /> Copy</button></div>
        <p className="small muted">Progress shows under <a href="#/searches">Searches</a>.</p>` : null}</div>` : null}
  </form>`;
}

const EMPTY = { url: '', title: '', company: '', location: '', posted: '', salary: '', description: '' };
function checkJob(f) {
  const e = {};
  if (!f.url.trim()) e.url = 'Paste the job link.';
  else if (!/^https?:\/\/\S+$/i.test(f.url.trim())) e.url = 'The link must start with https://';
  if (!f.title.trim()) e.title = 'Type the job title.';
  return e;
}
function EnterManually({ lists, onAdded }) {
  const [f, setF] = useState(EMPTY);
  const [list, setList] = useState(LS.get('list', ''));
  const [errors, setErrors] = useState({});
  const [touched, setTouched] = useState({});
  const [formError, setFormError] = useState('');
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => { const n = { ...f, [k]: v }; setF(n); if (touched[k]) setErrors(checkJob(n)); };
  const blur = (k) => { setTouched((t) => ({ ...t, [k]: true })); setErrors(checkJob(f)); }; // functional: a blur caused by moving focus to an error must not undo it
  const save = async (e) => {
    e.preventDefault();
    const errs = checkJob(f);
    setErrors(errs); setTouched((t) => ({ ...t, url: true, title: true })); setSaved(null);
    if (Object.keys(errs).length) { document.getElementById(`mj-${Object.keys(errs)[0]}`).focus(); return; }
    setBusy(true); setFormError(''); LS.set('list', list);
    const r = await api('/api/add-job', { ...f, list }).catch(() => ({ error: 'The web server did not answer. Is it still running?' }));
    setBusy(false);
    if (!r.ok) return setFormError(errorText(r, 'Could not save the job.')); // what you typed stays
    setSaved({ key: r.key, title: f.title }); setF(EMPTY); setTouched({}); onAdded();
  };
  const input = (k, label, { type = 'text', help, required, wide } = {}) => html`<div className=${`field ${wide ? 'span2' : ''}`}>
    <label htmlFor=${`mj-${k}`}>${label}${required ? html` <span className="req" aria-hidden="true">*</span>` : null}</label>
    <input id=${`mj-${k}`} type=${type} value=${f[k]} required=${required} onInput=${(e) => set(k, e.target.value)} onBlur=${() => blur(k)}
      aria-invalid=${!!(touched[k] && errors[k])} aria-describedby=${[help && `mj-${k}-help`, touched[k] && errors[k] && `mj-${k}-err`].filter(Boolean).join(' ') || undefined} />
    ${help ? html`<div id=${`mj-${k}-help`} className="help">${help}</div>` : null}
    ${touched[k] && errors[k] ? html`<div id=${`mj-${k}-err`} className="field-error">${errors[k]}</div>` : null}</div>`;
  return html`<form onSubmit=${save} noValidate>
    <div className="grid2">
      ${input('url', 'Job link', { type: 'url', required: true, wide: true })}
      ${input('title', 'Title', { required: true })}
      ${input('company', 'Company')}
      ${input('location', 'Location', { help: 'Write “Remote” if it is remote.' })}
      ${input('posted', 'Posted date', { type: 'date' })}
      ${input('salary', 'Salary', { help: 'As the site shows it, for example ₹6 - 9 LPA.' })}
      <div className="field"><label htmlFor="mj-list">List name</label><input id="mj-list" type="text" list="mj-lists" value=${list} onInput=${(e) => setList(e.target.value)} />
        <datalist id="mj-lists">${Object.keys(lists).map((l) => html`<option key=${l} value=${l} />`)}</datalist></div>
      <div className="field span2"><label htmlFor="mj-description">Description</label>
        <textarea id="mj-description" rows="6" value=${f.description} onInput=${(e) => set('description', e.target.value)} aria-describedby="mj-description-help"></textarea>
        <div id="mj-description-help" className="help">Paste the job text. Technologies and years of experience are found in it.</div></div>
    </div>
    ${formError ? html`<div className="alert bad" role="alert">${formError}</div>` : null}
    <div className="row"><button type="submit" className="btn btn-primary" disabled=${busy}><${BusyText} busy=${busy} label="Saving…">Save job</${BusyText}></button><span className="help"><span aria-hidden="true">*</span> required</span></div>
    ${saved ? html`<div className="result" role="status">Saved “${saved.title}”. <a href=${`#/jobs?open=${encodeURIComponent(saved.key)}&closed=1&dupes=1`}>Open it in Jobs</a></div>` : null}
  </form>`;
}

// Opened from the "Add jobs" button on the Jobs page; #/jobs?add=links or ?add=manual.
export function AddJobsPanel({ mode, lists, onAdded, onMode, onClose }) {
  const tab = mode === 'manual' ? 'manual' : 'links';
  const tabs = [['links', 'Paste links'], ['manual', 'Enter manually']];
  const box = useRef(null);
  const back = useRef(document.activeElement);
  const close = () => { onClose(); setTimeout(() => back.current && back.current.focus && back.current.focus(), 0); };
  useEffect(() => { const t = box.current && box.current.querySelector('[role=tab][aria-selected=true]'); if (t) t.focus(); }, []);
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } else trapTab(e); };
  const keyNav = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const t = tab === 'links' ? 'manual' : 'links';
    onMode(t); setTimeout(() => document.getElementById(`tab-${t}`).focus(), 0);
  };
  return html`<div className="overlay" onMouseDown=${(e) => { if (e.target === e.currentTarget) close(); }}>
    <div className="panel panel-wide" role="dialog" aria-modal="true" aria-labelledby="aj-title" ref=${box} onKeyDown=${onKey}>
      <div className="panel-head"><h2 id="aj-title">Add jobs</h2><button type="button" className="btn btn-icon" onClick=${close} aria-label="Close"><${Icon} name="close" /></button></div>
      <div className="panel-body">
        <div className="tabs" role="tablist" aria-label="How to add" onKeyDown=${keyNav}>${tabs.map(([t, label]) => html`<button key=${t} id=${`tab-${t}`} type="button" role="tab" aria-selected=${tab === t} aria-controls=${`panel-${t}`} tabIndex=${tab === t ? 0 : -1} className=${`tab ${tab === t ? 'on' : ''}`} onClick=${() => onMode(t)}>${label}</button>`)}</div>
        <div className="panel-tab" role="tabpanel" id=${`panel-${tab}`} aria-labelledby=${`tab-${tab}`}>
          ${tab === 'links' ? html`<${PasteLinks} lists=${lists} onAdded=${onAdded} />` : html`<${EnterManually} lists=${lists} onAdded=${onAdded} />`}
        </div>
      </div>
    </div>
  </div>`;
}
