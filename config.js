// Settings you may want to change. Keywords, location and age come from the search text itself.
// The waits and page limits below are the defaults and the fastest allowed: Settings → Search speed on the
// web page can make a site wait longer or open fewer pages (never faster). Searches read both when they start.
module.exports = {
  linkedin: {
    delayMs: [8000, 15000], // random wait between two LinkedIn pages, shared by all terminals
  },
  naukri: {
    maxJobs: 100, // new jobs read per run when --max is not given
    maxPages: 25, // result pages opened per run (20 jobs each)
    followExternal: true, // also read the company page of external jobs (--no-external turns it off)
    delayMs: [3000, 7000], // random wait between two Naukri pages, shared by all terminals
  },
  indeed: {
    maxJobs: 30, // new jobs per run when --max is not given
    maxPages: 1, // result pages opened per run (about 15 jobs each)
    followExternal: true,
    delayMs: [4000, 9000],
  },
  hirist: {
    maxJobs: 100,
    maxPages: 5, // result pages per search word (20 jobs each)
    days: 30, // job age when the search text does not say one
    keywords: [], // also search these words every time, for example ['php', 'codeigniter']
    followExternal: true,
    delayMs: [10000, 15000], // hirist.tech/robots.txt asks for at least 10 seconds
  },
  glassdoor: {
    maxJobPages: 25, // job pages opened per run (--max can lower it)
    loadMore: 0, // "Load more" clicks on the search page, 30 more jobs each (--load-more N)
    mustMatch: /\b(laravel|php)\b/i, // only for a search that names no known skill: then kept only when title, description or skills match
    delayMs: [6000, 12000], // random wait between two Glassdoor pages, shared by all terminals
    retryWaitsMs: [10000, 20000], // waits before the 2nd and 3rd try of a page that failed to load
    profileDir: 'glassdoor-profile', // your own browser profile for Glassdoor (npm run glassdoor:login)
    jobPagePauseHours: 24, // after Glassdoor refuses a job page, searches save only what the search page shows for this long
    sitePauseMinutes: 60, // after it refuses robots.txt or the search page, Glassdoor searches do not start for this long
  },
  // The skill check: the sites also return loosely related jobs, so each job's title, skills and description are
  // checked against the technologies in the search text ("Laravel PHP CSS" -> Laravel, PHP, CSS).
  match: {
    mode: 'most', // most: at least half of them, or one in the job title | any: one of them | all: every one | off: keep all
    readFactor: 2, // to save --max matching jobs, look at up to this many times as many (Glassdoor keeps its own page limit)
  },
  // Extra technologies for the Naukri, Indeed, Hirist and Glassdoor columns, and for every site's skill check: { 'Name in the table': ['text to find', ...] }.
  // Text with a capital letter is matched exactly as written; the rest in any case.
  extraTech: { frontend: {}, backend: {}, tools: {} },
};

// Your Search speed from Settings (stored in jobs.db), applied on top of the values above.
require('./lib/speed').apply(module.exports);
