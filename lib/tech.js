// Sorts the technologies named in a job text into the Frontend / Backend / Tools columns,
// in the order they first appear. Used for Naukri, Indeed and Hirist jobs. Add your own names in config.js.
const { extraTech } = require('../config');

// Text with a capital letter is matched exactly as written, because the plain word is
// also normal English: "the rest of the team", "express interest".
const TECH = {
  frontend: {
    'React': ['react', 'react.js', 'reactjs', 'react js'], 'Next.js': ['next.js', 'nextjs', 'next js'],
    'Angular': ['angular', 'angularjs', 'angular.js', 'angular js'], 'Vue': ['vue', 'vue.js', 'vuejs', 'vue js'], 'Nuxt': ['nuxt', 'nuxt.js', 'nuxtjs'],
    'Svelte': ['svelte'], 'JavaScript': ['javascript', 'js', 'es6'], 'TypeScript': ['typescript'],
    'jQuery': ['jquery'], 'HTML': ['html', 'html5'], 'CSS': ['css', 'css3', 'scss', 'sass'],
    'Tailwind': ['tailwind', 'tailwindcss'], 'Bootstrap': ['bootstrap'], 'Redux': ['redux'],
    'Livewire': ['livewire'], 'Inertia': ['inertia.js', 'inertiajs', 'Inertia'], 'Alpine.js': ['alpine.js', 'alpinejs'],
    'Blade': ['Blade'], 'React Native': ['react native'], 'Flutter': ['flutter'],
  },
  backend: {
    'PHP': ['php'], 'Laravel': ['laravel'], 'Symfony': ['symfony'], 'CodeIgniter': ['codeigniter', 'code igniter'],
    'CakePHP': ['cakephp', 'cake php'], 'Yii': ['yii', 'yii2'], 'Lumen': ['lumen'], 'WordPress': ['wordpress'],
    'Node.js': ['node.js', 'nodejs', 'node js'], 'Express': ['express.js', 'expressjs', 'express js', 'Express'], 'NestJS': ['nestjs', 'nest.js', 'nest js'],
    'Python': ['python'], 'Django': ['django'], 'Flask': ['flask'], 'FastAPI': ['fastapi'],
    'Ruby on Rails': ['ruby on rails', 'rails', 'ror'], 'Java': ['java'], 'Spring Boot': ['spring boot', 'springboot'],
    '.NET': ['.net', 'asp.net', 'dotnet', 'dot net', 'c#'], 'Go': ['golang'],
    'REST APIs': ['REST', 'rest api', 'rest apis', 'restful'], 'GraphQL': ['graphql'], 'Microservices': ['microservices'],
  },
  tools: {
    'MySQL': ['mysql'], 'PostgreSQL': ['postgresql', 'postgres'], 'MongoDB': ['mongodb', 'mongo'],
    'SQL': ['sql'], 'Redis': ['redis'], 'Elasticsearch': ['elasticsearch'], 'AWS': ['aws', 'amazon web services'],
    'Azure': ['azure'], 'GCP': ['gcp', 'google cloud'], 'Docker': ['docker'], 'Kubernetes': ['kubernetes', 'k8s'],
    'CI/CD': ['ci/cd', 'cicd', 'ci cd'], 'Jenkins': ['jenkins'], 'GitHub Actions': ['github actions'],
    'Git': ['git', 'github', 'gitlab', 'bitbucket'], 'Linux': ['linux'], 'Nginx': ['nginx'], 'Apache': ['apache'],
    'RabbitMQ': ['rabbitmq'], 'Kafka': ['kafka'], 'LLM': ['llm', 'llms', 'genai', 'generative ai', 'openai', 'chatgpt'],
    'AI/ML': ['machine learning', 'ai/ml', 'artificial intelligence'], 'Jira': ['jira'], 'Postman': ['postman'],
  },
};

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A version written straight after the name counts too: PHP8, Laravel10, Vue3, Angular2+, Python3.11.
const VERSION = '(?:\\d+(?:\\.\\d+)*\\+?)?';
const finder = (alias) => new RegExp(`(^|[^A-Za-z0-9+#.])${esc(alias)}${VERSION}(?![A-Za-z0-9+#])`, /[A-Z]/.test(alias) ? '' : 'i');
const FINDERS = Object.entries(TECH).flatMap(([bucket, map]) =>
  Object.entries({ ...map, ...(extraTech || {})[bucket] }).map(([name, aliases]) => ({ bucket, name, res: aliases.map(finder) })));

function classifyTech(text) {
  const src = String(text || '').replace(/\bjava\s+script\b/gi, 'JavaScript'); // often written as two words
  const hits = [];
  for (const { bucket, name, res } of FINDERS) {
    const at = res.map((re) => src.search(re)).filter((i) => i >= 0);
    if (at.length) hits.push({ bucket, name, pos: Math.min(...at) });
  }
  const has = (n) => hits.some((h) => h.name === n);
  const out = { frontend: [], backend: [], tools: [] };
  for (const { bucket, name } of hits.sort((a, b) => a.pos - b.pos)) {
    if (name === 'SQL' && (has('MySQL') || has('PostgreSQL'))) continue;
    if (name === 'React' && has('React Native') && !/\breact(\.js|js)?(\d+(\.\d+)*)?\b(?!\s*native)/i.test(src)) continue;
    out[bucket].push(name);
  }
  return out;
}

// The technologies a search names, in the order typed: "Laravel PHP CSS" -> Laravel, PHP, CSS.
// Any case counts here (you typed them on purpose). Where two overlap, the longer wins: "node js" is Node.js only.
function skillsIn(text) {
  const src = String(text || '').replace(/\bjava\s+script\b/gi, 'JavaScript');
  const hits = [];
  for (const { name, aliases } of NAMES) {
    for (const a of aliases) {
      const re = new RegExp(finder(a).source, 'gi');
      for (const m of src.matchAll(re)) {
        const start = m.index + m[1].length;
        hits.push({ name, start, end: start + a.length });
      }
    }
  }
  const kept = [];
  for (const h of hits.sort((a, b) => (b.end - b.start) - (a.end - a.start))) {
    if (!kept.some((k) => h.start < k.end && k.start < h.end)) kept.push(h);
  }
  return [...new Set(kept.sort((a, b) => a.start - b.start).map((h) => h.name))];
}

// Does the job text name this technology? Uses the same rules as the Frontend / Backend / Tools columns.
function mentions(name, text) {
  const f = FINDERS.find((x) => x.name === name);
  if (!f) return false;
  const src = String(text || '').replace(/\bjava\s+script\b/gi, 'JavaScript');
  if (name === 'React') return /(^|[^A-Za-z0-9+#.])react(\.js|js)?(\d+(\.\d+)*)?(?![A-Za-z0-9+#])(?!\s*native)/i.test(src);
  return f.res.some((re) => re.test(src));
}

const NAMES = Object.values(TECH).flatMap((map, i) => Object.entries({ ...map, ...(extraTech || {})[Object.keys(TECH)[i]] }).map(([name, aliases]) => ({ name, aliases })));

// Every known technology with the spellings that find it, for the Tech stack suggestions in Settings.
function techNames() {
  const seen = new Map();
  for (const { name, aliases } of NAMES) {
    const s = seen.get(name) || new Set();
    aliases.forEach((a) => { if (a.toLowerCase() !== name.toLowerCase()) s.add(a.toLowerCase()); });
    seen.set(name, s);
  }
  return [...seen].map(([name, s]) => ({ name, aliases: [...s] })).sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { classifyTech, skillsIn, mentions, techNames };
