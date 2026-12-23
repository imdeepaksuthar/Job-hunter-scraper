// The Batch-6 sheet layout, used by the web page's download buttons and by export-sheet.js.
const { buildXlsx } = require('./xlsx');
const P = require('./parse');

const siteName = (s) => (/^linkedin/.test(s || '') ? 'LinkedIn' : /^naukri/.test(s || '') ? 'Naukri' : /^(in\.)?indeed/.test(s || '') ? 'Indeed' : /^hirist/.test(s || '') ? 'Hirist' : /^glassdoor/.test(s || '') ? 'Glassdoor' : s || '');
const OWN_APPLY = { naukri: 'Naukri Apply', indeed: 'Indeed Apply', hirist: 'Hirist Apply', glassdoor: 'Glassdoor Apply' }; // Glassdoor jobs are Easy Apply or Company Site
const applyText = (j) => (j.apply_type === 'easy' ? 'Easy Apply' : !j.apply_url ? '' : !OWN_APPLY[j.source] ? 'Apply' : j.apply_type === 'external' ? 'Company Site' : OWN_APPLY[j.source]);

const COLUMNS = [
  { header: 'Job (click to open)', width: 48, value: (j) => `${j.title}${j.company ? ' – ' + j.company : ''}`, link: (j) => j.url },
  { header: 'Apply link', width: 14, value: (j) => applyText(j), link: (j) => j.apply_url || (j.apply_type === 'easy' ? j.url : null) },
  { header: 'Posted', width: 18, key: 'posted' },
  { header: 'Min Exp (yrs)', width: 9, value: (j) => (j.min_exp !== '' && !isNaN(j.min_exp) ? Number(j.min_exp) : j.min_exp), number: true },
  { header: 'Frontend Tech', width: 30, key: 'frontend' },
  { header: 'Backend Tech', width: 30, key: 'backend' },
  { header: 'Major Tech / Tools', width: 30, key: 'tools' },
  { header: 'Salary Range', width: 22, key: 'salary' },
  { header: 'Location (Remote / City)', width: 24, key: 'location' },
  { header: 'Max Salary (LPA)', width: 10, key: 'max_lpa', number: true },
  { header: 'Days Ago', width: 8, key: 'days_ago', number: true },
  { header: 'Applied', width: 9, value: (j) => (j.applied ? 'Yes' : '') },
  { header: 'Notes', width: 34, key: 'notes' },
  { header: 'List', width: 14, key: 'list' },
  { header: 'Source', width: 10, value: (j) => siteName(j.source) },
  { header: 'Apply Type', width: 12, value: (j) => (j.apply_type || '').toUpperCase() },
  { header: 'Naukri URL', width: 24, key: 'naukri_url', link: (j) => j.naukri_url },
  { header: 'External Apply URL', width: 24, key: 'external_apply_url', link: (j) => j.external_apply_url },
  { header: 'Naukri Job ID', width: 15, key: 'naukri_job_id' },
  { header: 'Max Exp', width: 9, key: 'max_exp', number: true },
  { header: 'Openings', width: 9, key: 'openings', number: true },
  { header: 'Applicants', width: 11, key: 'applicants' },
  { header: 'Key Skills', width: 40, key: 'key_skills' },
  { header: 'Role', width: 24, key: 'role' },
  { header: 'Role Category', width: 22, key: 'role_category' },
  { header: 'Department', width: 24, key: 'department' },
  { header: 'Industry', width: 24, key: 'industry' },
  { header: 'Employment Type', width: 20, key: 'employment_type' },
  { header: 'Education', width: 28, key: 'education' },
  { header: 'External Page Title', width: 28, key: 'external_title' },
  { header: 'External Location', width: 20, key: 'external_location' },
  { header: 'External Experience', width: 18, key: 'external_experience' },
  { header: 'External Salary', width: 20, key: 'external_salary' },
  { header: 'External Scrape Status', width: 24, key: 'external_status' },
  { header: 'Scraped At', width: 24, key: 'scraped_at' },
  { header: 'Indeed URL', width: 24, key: 'indeed_url', link: (j) => j.indeed_url },
  { header: 'Indeed Job Key', width: 18, key: 'indeed_job_key' },
  { header: 'Job Type', width: 14, key: 'job_type' },
  { header: 'Salary Type', width: 11, key: 'salary_type' },
  { header: 'Salary Source', width: 13, key: 'salary_source' },
  { header: 'Salary Flag', width: 22, key: 'salary_flag' },
  { header: 'Company Rating', width: 9, key: 'company_rating', number: true },
  { header: 'Sponsored', width: 10, key: 'sponsored' },
  { header: 'Hirist URL', width: 24, key: 'hirist_url', link: (j) => j.hirist_url },
  { header: 'Hirist Job ID', width: 13, key: 'hirist_job_id' },
  { header: 'Recruiter Actions', width: 10, key: 'recruiter_actions', number: true },
  { header: 'Work From Home', width: 11, key: 'work_from_home' },
  { header: 'Crawled', width: 13, key: 'crawled' },
  { header: 'Glassdoor URL', width: 24, key: 'glassdoor_url', link: (j) => j.glassdoor_url },
  { header: 'Glassdoor Job ID', width: 20, key: 'glassdoor_job_id' },
  { header: 'Skill Match %', width: 9, key: 'match_score', number: true },
  { header: 'Matched Skills', width: 24, key: 'matched_skills' },
  { header: 'Missing Skills', width: 24, key: 'missing_skills' },
];

// Newest first; closed and unreadable rows at the bottom. Same company + title kept once (newest).
function prepare(jobs, { list, maxDays, keepDuplicates } = {}) {
  let rows = jobs.filter((j) => !list || j.list === list);
  if (maxDays != null) rows = rows.filter((j) => j.days_ago == null || j.days_ago <= maxDays);
  if (!keepDuplicates) {
    const best = new Map();
    for (const j of rows) { const k = P.groupKey(j); const b = best.get(k); if (!b || (j.days_ago ?? 9999) < (b.days_ago ?? 9999)) best.set(k, j); }
    rows = [...best.values()];
  }
  return rows.sort((a, b) => (a.closed - b.closed) || ((a.days_ago ?? 9999) - (b.days_ago ?? 9999)));
}

const toXlsx = (rows, sheetName) => buildXlsx({ sheetName, columns: COLUMNS, rows, rowStyle: (j) => (j.closed ? 'grey' : j.applied ? 'applied' : '') });

function toCsv(rows) {
  // Text from job sites that starts with = + - @ would run as a formula in Excel (=HYPERLINK(...)): a ' in front keeps it text.
  const safe = (s) => (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d+(\.\d+)?$/.test(s) ? `'${s}` : s);
  const q = (v) => `"${safe(String(v ?? '')).replace(/"/g, '""')}"`;
  const head = ['Job', 'Job link', 'Apply link', ...COLUMNS.slice(2).map((c) => c.header)];
  const lines = rows.map((j) => [COLUMNS[0].value(j), j.url, j.apply_url || '', ...COLUMNS.slice(2).map((c) => (c.value ? c.value(j) : j[c.key]))]);
  return '\ufeff' + [head, ...lines].map((l) => l.map(q).join(',')).join('\r\n');
}

module.exports = { COLUMNS, prepare, toXlsx, toCsv };
