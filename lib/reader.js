// Opens one job link in a Puppeteer page and returns a Batch-6 row.
const { readJobPage, isSecurityCheck } = require('./extractors');
const { toRow } = require('./rows');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Seconds between two visits to the same site, shared by all terminals.
const SITE_DELAY = { glassdoor: 25, 'linkedin.com': 6, 'indeed.': 5, 'naukri.com': 3 };
const delayFor = (host) => 1000 * ((Object.entries(SITE_DELAY).find(([k]) => (host || '').includes(k)) || [0, 3])[1]);

// LinkedIn job pages need a sign-in; its public job page has the same details.
function readableUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname.includes('linkedin.com')) {
      const id = (u.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{6,})/) || [])[1] || u.searchParams.get('currentJobId');
      if (id) return `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${id}`;
    }
    if (u.hostname.includes('lever.co')) u.pathname = u.pathname.replace(/\/apply\/?$/, '');
    if (u.hostname.includes('ashbyhq.com')) u.pathname = u.pathname.replace(/\/application\/?$/, '');
    return u.toString();
  } catch { return url; }
}

// A security check means the site does not want this visit: the link is given up, never retried around the check.
async function readJob(page, url) {
  await page.goto(readableUrl(url), { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(2500); // client-side sites (Naukri, Workday, Keka) fill the page late
  if (await page.evaluate(isSecurityCheck).catch(() => false)) {
    throw Object.assign(new Error('the site shows a security check; open this job yourself'), { securityCheck: true });
  }
  if (/naukri\.com/.test(page.url())) await page.waitForSelector('[class*="job-desc-container"], [class*="dang-inner-html"]', { timeout: 15000 }).catch(() => {});
  const raw = await page.evaluate(readJobPage);
  return toRow(url, raw);
}

module.exports = { readJob, readableUrl, delayFor, sleep };
