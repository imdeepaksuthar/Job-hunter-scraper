// Pure helpers: no browser needed, so they can be unit-tested.

const FRONTEND = {
  'react native': 'React Native', 'react': 'React', 'next.js': 'Next.js', 'nextjs': 'Next.js',
  'vue': 'Vue', 'vue.js': 'Vue', 'vuejs': 'Vue', 'nuxt': 'Nuxt', 'angular': 'Angular',
  'typescript': 'TypeScript', 'javascript': 'JavaScript', 'tailwind': 'Tailwind', 'redux': 'Redux',
  'jquery': 'jQuery', 'bootstrap': 'Bootstrap', 'livewire': 'Livewire', 'inertia': 'Inertia',
  'flutter': 'Flutter', 'html': 'HTML/CSS',
};
const BACKEND = {
  'node.js': 'Node.js', 'nodejs': 'Node.js', 'express': 'Express', 'nestjs': 'NestJS',
  'php': 'PHP', 'laravel': 'Laravel', 'codeigniter': 'CodeIgniter', 'yii': 'Yii', 'symfony': 'Symfony',
  'python': 'Python', 'django': 'Django', 'fastapi': 'FastAPI', 'flask': 'Flask',
  'java': 'Java', 'spring': 'Spring', 'spring boot': 'Spring', '.net': '.NET', 'c#': 'C#',
  'golang': 'Go', 'ruby on rails': 'Ruby on Rails', 'graphql': 'GraphQL', 'rest api': 'REST APIs',
  'microservices': 'Microservices',
};
const TOOLS = {
  'mysql': 'MySQL', 'postgresql': 'PostgreSQL', 'postgres': 'PostgreSQL', 'mongodb': 'MongoDB',
  'redis': 'Redis', 'kafka': 'Kafka', 'aws': 'AWS', 'azure': 'Azure', 'gcp': 'GCP',
  'docker': 'Docker', 'kubernetes': 'Kubernetes', 'terraform': 'Terraform', 'ci/cd': 'CI/CD',
  'wordpress': 'WordPress', 'shopify': 'Shopify', 'firebase': 'Firebase', 'elasticsearch': 'Elasticsearch',
  'llm': 'LLM', 'rag': 'RAG', 'langchain': 'LangChain', 'langgraph': 'LangGraph', 'openai': 'OpenAI',
  'mcp': 'MCP', 'pytorch': 'PyTorch', 'tensorflow': 'TensorFlow', 'snowflake': 'Snowflake',
};

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

// Finds known technologies in free text and splits them into the three table columns.
function detectTech(text) {
  const t = ' ' + String(text || '').toLowerCase() + ' ';
  const pick = (map) => {
    const out = [];
    // longer names first so "react native" wins over "react"
    for (const key of Object.keys(map).sort((a, b) => b.length - a.length)) {
      const re = new RegExp('(^|[^a-z0-9.+#])' + escapeRe(key) + '(?:\\d+(?:\\.\\d+)*\\+?)?(?![a-z0-9+#])', 'i'); // PHP8, Vue3 count too
      if (re.test(t) && !out.includes(map[key])) out.push(map[key]);
    }
    return out;
  };
  let fe = pick(FRONTEND);
  if (fe.includes('React Native') && !/\breact(?!\s*native)/i.test(t)) fe = fe.filter((x) => x !== 'React');
  let be = pick(BACKEND);
  // "Java" inside "JavaScript" is excluded by the regex; Spring implies Java.
  return {
    frontend: fe.join(', ') || '—',
    backend: be.join(', ') || '—',
    tools: pick(TOOLS).join(', ') || '—',
  };
}

// "3-5 years", "5+ yrs", "Experience: 4 to 8 Years" -> 3 / 5 / 4
function minExperience(text) {
  const s = String(text || '');
  const m = s.match(/(?<![\d.])(\d{1,2}(?:\.\d+)?)\s*(?:\+|-|–|to)?\s*(?:\d{1,2}(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\b/i);
  return m ? Number(m[1]) : null;
}

// Converts any posted text or ISO date into "days ago" relative to `today`.
function daysAgo(posted, today = new Date()) {
  if (!posted) return null;
  const s = String(posted).toLowerCase().trim();
  const iso = s.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) {
    const d = new Date(iso[1] + 'T00:00:00');
    const base = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.max(0, Math.round((base - d) / 86400000));
  }
  if (/just|today|hour|minute|few/.test(s)) return 0;
  const m = s.match(/(\d+)\+?\s*(day|week|month|d\b|w\b)/);
  if (m) {
    const n = Number(m[1]);
    if (m[2].startsWith('w')) return n * 7;
    if (m[2].startsWith('month')) return n * 30;
    return n;
  }
  if (/a day ago|1 day|yesterday/.test(s)) return 1;
  if (/a week ago|1 week/.test(s)) return 7;
  if (/a month ago/.test(s)) return 30;
  return null;
}

// Top of the salary range in lakhs per annum (LPA), or null if unclear.
function maxLpa(salary) {
  if (!salary) return null;
  const s = String(salary).replace(/,/g, '');
  const lacs = s.match(/([\d.]+)\s*(?:-|–|to)\s*([\d.]+)\s*(?:lacs?|lakhs?|lpa|l\b)/i);
  if (lacs) return Number(lacs[2]);
  const nums = [...s.matchAll(/(?:₹|inr|rs\.?)\s*([\d.]+)\s*(k|l|lakh|cr)?/gi)].map((m) => {
    let v = Number(m[1]);
    const u = (m[2] || '').toLowerCase();
    if (u === 'k') v *= 1000; else if (u === 'l' || u === 'lakh') v *= 100000; else if (u === 'cr') v *= 1e7;
    return v;
  });
  const monthly = /month|\/\s*mo\b|\bp\.?\s?m\b\.?/i.test(s);
  if (!nums.length && monthly) nums.push(...[...s.matchAll(/(?<![\d.])(\d{4,7})(?![\d.])/g)].map((m) => Number(m[1])));
  if (!nums.length) return null;
  let top = Math.max(...nums);
  if (monthly) top *= 12;
  if (/hour/i.test(s)) return null;
  return Math.round((top / 100000) * 10) / 10;
}

function isRemote(text) { return /\bremote\b|work from home|\bwfh\b/i.test(String(text || '')); }

// One key per job, so the same job pasted twice (or from two tracking links) is kept once.
function jobKey(url) {
  let u;
  try { u = new URL(url.trim()); } catch { return url.trim().toLowerCase(); }
  const host = u.hostname.replace(/^www\./, '');
  const jk = u.searchParams.get('jk') || u.searchParams.get('vjk');
  if (host.includes('indeed.') && jk) return 'indeed:' + jk;
  const li = u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/) || (u.searchParams.get('currentJobId') && [0, u.searchParams.get('currentJobId')]);
  if (host.includes('linkedin.com') && li) return 'linkedin:' + li[1];
  const nk = u.pathname.match(/-(\d{12})$/);
  if (host.includes('naukri.com') && nk) return 'naukri:' + nk[1];
  const hi = u.pathname.match(/^\/j\/(?:.*-)?(\d+)(?:\.html)?\/?$/);
  if (/(^|\.)hirist\.(tech|com)$/.test(host) && hi) return 'hirist:' + hi[1];
  const gd = u.searchParams.get('jl');
  if (host.includes('glassdoor') && gd) return 'glassdoor:' + gd;
  for (const p of [...u.searchParams.keys()]) {
    if (/^(utm_|source|src|ref|lever-source|jobsite|from|trk|lang|sourcer_id|applicationsource)/i.test(p)) u.searchParams.delete(p);
  }
  const path = u.pathname.replace(/\/(apply|application)\/?$/, '').replace(/\/+$/, '');
  return (host + path + (u.searchParams.toString() ? '?' + u.searchParams.toString() : '')).toLowerCase();
}

// Same company + same title = same job, even when it came from two different sites.
// No key (null) without a company or a title: "Laravel Developer" at two unknown companies is two jobs.
function sameJobKey(row) {
  const norm = (s) => String(s || '').toLowerCase().replace(/\(.*?\)|pvt|ltd|private|limited|inc\.?|llp|technologies|solutions|services|\s+/g, ' ').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
  const company = norm(row.company);
  const title = norm(row.title);
  return company && title ? company + '|' + title : null;
}
// The key that groups a row with its copies from other sites; a row with no usable key stands alone.
// (Rows saved before that rule may still hold "|title".)
function groupKey(row) {
  const k = row.same_key === undefined ? sameJobKey(row) : row.same_key;
  return k && !k.startsWith('|') && !k.endsWith('|') ? k : 'row:' + row.key;
}

module.exports = { detectTech, minExperience, daysAgo, maxLpa, isRemote, jobKey, sameJobKey, groupKey };
