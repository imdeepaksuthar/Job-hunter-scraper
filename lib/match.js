// Which of the searched skills a job names, and whether the job is kept.
//
// The sites return loosely related jobs (a "Laravel" search on Naukri also gave Python and Angular jobs),
// so every site checks each job's title, skills and description against the skills in the search text:
//   most (default)  at least half of the skills, or one of them in the job title
//   any             at least one of the skills
//   all             every skill
//   off             keep every job the site shows
// A search with no known technology in it ("full stack developer") keeps every job.
const { skillsIn, mentions } = require('./tech');
const config = require('../config');

const MODES = ['most', 'any', 'all', 'off'];
const DEFAULTS = { mode: 'most', readFactor: 2 };
const settings = () => ({ ...DEFAULTS, ...(config.match || {}) });

function checkMode(mode) {
  if (!MODES.includes(mode)) throw new Error(`--match needs one of: ${MODES.join(', ')}`);
  return mode;
}

function matcher(keywords, mode = settings().mode) {
  checkMode(mode);
  const skills = mode === 'off' ? [] : skillsIn(keywords);
  const n = skills.length;
  const min = mode === 'all' ? n : mode === 'any' ? 1 : Math.ceil(n / 2);
  const rule = `${mode}:${skills.join(',').toLowerCase()}`; // what a left-out job was checked against
  const inTitle = (title) => mode !== 'all' && skills.some((s) => mentions(s, title));

  // title: the job title; texts: skills, description and anything else the job page says.
  function check(title, ...texts) {
    if (!n) return { keep: true, found: [], missing: [], score: null };
    const all = [title, ...texts].filter(Boolean).join('\n');
    const found = skills.filter((s) => mentions(s, all));
    return {
      keep: found.length >= min || inTitle(title || ''),
      found,
      missing: skills.filter((s) => !found.includes(s)),
      score: Math.round((100 * found.length) / n),
    };
  }

  const list = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`);
  return {
    skills,
    mode,
    active: n > 0,
    rule,
    check,
    inTitle,
    // The extra columns of a kept job.
    columns: (r) => (r.score == null ? {} : { match_score: r.score, matched_skills: r.found.join(', '), missing_skills: r.missing.join(', ') }),
    describe() {
      if (mode === 'off') return 'Skill check: off, every job the site shows is kept.';
      if (!n) return 'Skill check: no known skill in the search text, so every job the site shows is kept.';
      if (n === 1) return `Skill check: keeping jobs that name ${skills[0]}.`;
      if (mode === 'all') return `Skill check: keeping jobs that name all of ${skills.join(', ')}.`;
      if (min === 1) return `Skill check: keeping jobs that name ${list(skills)}.`;
      return `Skill check: keeping jobs that name at least ${min} of ${skills.join(', ')}, or one of them in the title.`;
    },
    why: (r) => (r.found.length ? `names only ${r.found.join(', ')}` : `names none of ${skills.join(', ')}`),
  };
}

// How many jobs to look at to find "max" matching ones.
const readCap = (max, m) => (m.active ? Math.ceil(max * settings().readFactor) : max);

module.exports = { MODES, matcher, checkMode, readCap, settings };
