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
  // Extra technologies for Naukri, Indeed and Hirist jobs: { 'Name in the table': ['text to find', ...] }.
  // Text with a capital letter is matched exactly as written; the rest in any case.
  extraTech: { frontend: {}, backend: {}, tools: {} },
};

// Your Search speed from Settings (stored in jobs.db), applied on top of the values above.
require('./lib/speed').apply(module.exports);
