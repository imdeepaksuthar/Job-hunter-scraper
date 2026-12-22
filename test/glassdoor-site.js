// A pretend Glassdoor on this computer, for the offline tests. Serves test/fixtures/glassdoor.
const fs = require('fs');
const path = require('path');
const http = require('http');

const FIX = path.join(__dirname, 'fixtures', 'glassdoor');
const SEARCH_PATH = '/Job/india-laravel-jobs-SRCH_IL.0,5_IN115_KO6,13.htm';

// scenario: { search, unfiltered, moreSrc, jobs: { id: [answer, ...] } }; an answer is a fixture name,
// { status, file } or { delay, file }. Repeated visits get the next answer; the last one repeats.
function startSite() {
  const requests = [];
  const seen = new Map();
  let scenario = {};
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/favicon.ico') { res.writeHead(404); return res.end(); }
    requests.push(u.pathname + u.search);
    const n = seen.get(req.url) || 0;
    seen.set(req.url, n + 1);
    const pick = (a) => { const list = [].concat(a); return list[Math.min(n, list.length - 1)]; };
    let answer;
    if (u.pathname === '/robots.txt') answer = scenario.robots || 'robots.txt';
    else if (u.pathname === SEARCH_PATH) answer = pick(u.search ? scenario.search : scenario.unfiltered || 'search-zero.html');
    else if (u.pathname === '/more-jobs' || u.pathname === '/graph') answer = 'more-jobs.json';
    else if (u.pathname.startsWith('/job-listing/')) { const id = u.searchParams.get('jl'); answer = pick((scenario.jobs || {})[id] || `job-${id}.html`); }
    else answer = { status: 404, file: null };
    const a = typeof answer === 'string' ? { file: answer } : answer;
    const send = () => {
      if (!a.file) { res.writeHead(a.status || 404, { 'Content-Type': 'text/html' }); return res.end(`<!DOCTYPE html><title>${a.status}</title>`); }
      let body = fs.readFileSync(path.join(FIX, a.file), 'utf8').replace('{{MORE_SRC}}', scenario.moreSrc || '/more-jobs');
      const type = a.file.endsWith('.json') ? 'application/json' : a.file.endsWith('.txt') ? 'text/plain' : 'text/html; charset=utf-8';
      res.writeHead(a.status || 200, { 'Content-Type': type });
      res.end(body);
    };
    if (a.delay) setTimeout(send, a.delay); else send();
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({
    origin: `http://127.0.0.1:${server.address().port}`, requests, server,
    use(s) { scenario = s; requests.length = 0; seen.clear(); },
  })));
}

module.exports = { startSite, FIX, SEARCH_PATH };
