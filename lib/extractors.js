// Runs INSIDE the job page (via page.evaluate). It must be self-contained:
// no outside variables, no require(). It returns raw facts; parse.js turns them into table columns.
function readJobPage() {
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const q = (sel) => { const e = document.querySelector(sel); return e ? clean(e.innerText || e.textContent) : ''; };
  const host = location.hostname.replace(/^www\./, '');
  const body = clean(document.body ? document.body.innerText : '');
  const out = { title: '', company: '', location: '', posted: '', salary: '', experience: '', description: '', skills: '', remote: false, closed: false, source: host };

  out.closed = /no longer accepting applications|this job (has )?expired|job (is )?(no longer|not) available|position (has been )?filled|job already filled|posting is no longer|job you are looking for is no longer/i.test(body);

  // 1) JSON-LD JobPosting works on most company career sites (Lever, Greenhouse, Workday, Ashby, Glassdoor, ...)
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    let data;
    try { data = JSON.parse(s.textContent); } catch { continue; }
    const items = [].concat(data['@graph'] || data);
    const j = items.find((x) => x && (x['@type'] === 'JobPosting' || [].concat(x['@type']).includes('JobPosting')));
    if (!j) continue;
    out.title = clean(j.title);
    out.company = clean((j.hiringOrganization || {}).name);
    const locs = [].concat(j.jobLocation || []).map((l) => (l.address || {}).addressLocality || (l.address || {}).addressRegion).filter(Boolean);
    out.location = locs.join(' / ');
    if (j.jobLocationType === 'TELECOMMUTE') out.remote = true;
    out.posted = (j.datePosted || '').slice(0, 10);
    const bs = j.baseSalary && j.baseSalary.value;
    if (bs) {
      const cur = j.baseSalary.currency || '';
      const unit = (bs.unitText || j.baseSalary.unitText || '').toLowerCase();
      const fmt = (n) => (n == null ? '' : Number(n).toLocaleString('en-IN'));
      out.salary = [cur, fmt(bs.minValue ?? bs.value), bs.maxValue ? '– ' + fmt(bs.maxValue) : '', unit ? '/ ' + unit : ''].join(' ').trim();
    }
    const d = document.createElement('div');
    d.innerHTML = j.description || '';
    out.description = clean(d.textContent);
    out.skills = clean([].concat(j.skills || []).join(', '));
    if (j.experienceRequirements) out.experience = clean(typeof j.experienceRequirements === 'string' ? j.experienceRequirements : (j.experienceRequirements.monthsOfExperience ? Math.round(j.experienceRequirements.monthsOfExperience / 12) + ' years' : ''));
    break;
  }

  // 2) Site-specific readers fill in or override what JSON-LD missed.
  if (host.endsWith('naukri.com')) {
    out.title = q('[class*="jd-header-title"]') || out.title;
    out.company = (q('[class*="jd-header-comp-name"]') || out.company).replace(/\s[\d.]+\s*\d*\s*Reviews?.*$/i, '');
    out.experience = q('[class*="jhc__exp"]') || out.experience;
    out.salary = q('[class*="jhc__salary"]') || out.salary;
    out.location = q('[class*="jhc__location"]') || out.location;
    const stats = [...document.querySelectorAll('[class*="jhc__stat"]')].map((e) => clean(e.innerText)).join(' ; ');
    const m = stats.match(/Posted:?\s*([^;]*?)(?:Openings|Applicants|;|$)/i);
    if (m) out.posted = clean(m[1]);
    out.description = q('[class*="job-desc-container"]') || q('[class*="dang-inner-html"]') || out.description;
    out.skills = [...document.querySelectorAll('[class*="key-skill"] a, [class*="key-skill"] span')].map((e) => clean(e.innerText)).filter(Boolean).join(', ');
  } else if (host.includes('indeed.')) {
    out.title = q('h1') || out.title;
    out.company = q('[data-testid="inlineHeader-companyName"]') || q('[data-company-name]') || out.company;
    out.location = q('[data-testid="inlineHeader-companyLocation"]') || q('[data-testid="job-location"]') || out.location;
    out.salary = q('#salaryInfoAndJobType span') || out.salary;
    out.description = q('#jobDescriptionText') || out.description;
    const html = document.documentElement.innerHTML;
    const age = html.match(/"hiringInsightsModel":\{[^}]*?"age":"([^"]*)"/);
    if (age) out.posted = age[1];
  } else if (host.includes('linkedin.com')) {
    // Works on the public "guest" job page and on the signed-in job page.
    out.title = q('.top-card-layout__title') || q('.job-details-jobs-unified-top-card__job-title') || q('h1') || out.title;
    out.company = q('.topcard__org-name-link') || q('.job-details-jobs-unified-top-card__company-name') || out.company;
    out.location = q('.topcard__flavor--bullet') || q('.job-details-jobs-unified-top-card__primary-description-container .tvm__text') || out.location;
    out.posted = q('.posted-time-ago__text') || (body.match(/(\d+\s+(?:minute|hour|day|week|month)s?\s+ago)/i) || [])[1] || out.posted;
    out.salary = q('.compensation__salary') || out.salary;
    out.description = q('.show-more-less-html__markup') || q('.jobs-description__content') || q('.feed-shared-update-v2__description') || out.description;
    if (!out.title && /\/posts\//.test(location.pathname)) {
      // A hiring post rather than a job listing.
      out.title = 'Hiring post';
      out.company = q('.update-components-actor__title span[aria-hidden="true"]') || q('.update-components-actor__name') || '';
      out.description = q('.update-components-text') || q('.feed-shared-update-v2__description') || body.slice(0, 4000);
      if (/post not found|was deleted or removed/i.test(body)) out.closed = true;
    }
  }

  // 3) Generic fallback for any other site.
  if (!out.title) out.title = q('h1') || document.title;
  if (!out.description) out.description = (q('main') || body).slice(0, 15000);
  if (!out.posted) {
    const m = body.match(/(?:posted|published|date posted)[:\s]*((?:\d+\+?\s+(?:minute|hour|day|week|month)s?\s+ago)|today|yesterday|\d{4}-\d{2}-\d{2})/i);
    if (m) out.posted = m[1];
  }
  if (!out.salary) {
    const m = body.match(/(?:₹|INR|Rs\.?)\s?[\d,.]+\s*(?:[KLk]|lakhs?|lacs?)?\s*(?:-|–|to)\s*(?:₹|INR|Rs\.?)?\s?[\d,.]+\s*(?:[KLk]|lakhs?|lacs?)?(?:\s*(?:(?:per|\/|a)\s*(?:month|mo|annum|year|yr)\b|monthly\b|p\.\s?m\.?|p\.\s?a\.?|pm\b|lpa\b))?|[\d.]+\s*-\s*[\d.]+\s*(?:Lacs|LPA|Lakhs)/i);
    if (m) out.salary = clean(m[0]);
  }
  if (!out.experience) {
    const m = (out.description + ' ' + body).match(/(?<![\d.])(\d{1,2}(?:\.\d+)?)\s*(?:\+|-|–|to)?\s*(?:\d{1,2}(?:\.\d+)?)?\s*\+?\s*(?:years?|yrs?)\b/i);
    if (m) out.experience = m[0];
  }
  out.remote = out.remote || /\bremote\b|work from home|\bwfh\b/i.test(out.location + ' ' + out.title);
  out.description = out.description.slice(0, 20000);
  return out;
}

// Is the page showing a bot / security check that a human must pass?
function isSecurityCheck() {
  const t = (document.title + ' ' + (document.body ? document.body.innerText.slice(0, 600) : '')).toLowerCase();
  return /just a moment|security check|verify you are human|are you a robot|captcha|unusual traffic|help us protect glassdoor|access denied/.test(t);
}

module.exports = { readJobPage, isSecurityCheck };
