// New search panel: the text it builds from Tech stack, Location and Posted within must be read by the
// sites' parser (parseQuery in linkedin/linkedin-jobs.js) exactly as the panel means it. No network.
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { parseQuery } = require('../linkedin/linkedin-jobs');
const { jobAge } = require('../naukri/naukri-pages');

(async () => {
  const Q = await import(pathToFileURL(path.join(__dirname, '../public/js/query.js')).href);
  const DAY = 86400;

  // 1. The panel reads any text exactly like the sites do.
  const texts = [
    'laravel jobs in india in last 24 hours', 'laravel jobs posted in last week in india', 'php developer jobs in ahmedabad',
    'react jobs today', 'node.js jobs in remote posted in the past 3 days', 'full stack developer', 'vue.js laravel jobs in new delhi posted in last 30 days',
    'jobs in india', '  laravel   php  ', 'ruby on rails jobs within last 2 weeks in pune', 'java jobs in last month',
  ];
  for (const t of texts) assert.deepStrictEqual(Q.readQuery(t), parseQuery(t), t);
  console.log(`ok - panel reads ${texts.length} search texts the same way as the sites`);

  // 2. Every choice the panel can make comes back the same from the sites' parser.
  let n = 0;
  for (const keywords of ['laravel', 'laravel PHP Vue.js', 'Node.js React', 'full stack developer', 'C++ C#']) {
    for (const location of ['', 'india', 'New Delhi', 'Remote']) {
      for (const w of Q.WINDOWS) {
        const want = { keywords, location, seconds: w.seconds || null };
        const text = Q.writeQuery(want);
        assert.deepStrictEqual(parseQuery(text), want, text);
        n++;
      }
    }
  }
  console.log(`ok - ${n} panel choices give text the sites read back unchanged`);
  assert.strictEqual(Q.writeQuery({ keywords: 'laravel php', location: 'india', seconds: DAY }), 'laravel php jobs in india posted in last 24 hours');
  console.log('ok - example: laravel php jobs in india posted in last 24 hours');

  // 3. Every "Posted within" choice is one Naukri offers (it only has 1, 3, 7, 15 and 30 days).
  for (const w of Q.WINDOWS.filter((x) => x.seconds)) assert.strictEqual(jobAge(w.seconds) * DAY, w.seconds, w.label);
  console.log('ok - every Posted within choice matches a Naukri filter exactly');

  // 4. Tech pills add and remove whole words only, case does not matter.
  assert.strictEqual(Q.addTerm('laravel', 'PHP'), 'laravel PHP');
  assert.strictEqual(Q.addTerm('laravel php', 'PHP'), 'laravel php');
  assert.strictEqual(Q.hasTerm('laravel phpunit', 'php'), false);
  assert.strictEqual(Q.dropTerm('Laravel php vue.js', 'laravel'), 'php vue.js');
  assert.strictEqual(Q.dropTerm('node.js react', 'Node.js'), 'react');
  assert.strictEqual(Q.hasTerm('c++ react', 'C++'), true);
  assert.strictEqual(Q.dropTerm('ruby on rails php', 'Ruby on Rails'), 'php');
  console.log('ok - tech pills add and remove whole words, any case');

  // 5. Words that would change how the text is read are refused as skills.
  for (const t of ['in india', 'jobs', 'last week', 'posted', 'today', '-x', 'Ruby in Rails']) assert.ok(Q.badTerm(t), t);
  for (const t of ['Laravel', 'Node.js', 'Ruby on Rails', 'C#', 'Joomla']) assert.ok(!Q.badTerm(t), t);
  console.log('ok - "in", "jobs", "last" and similar are refused as a skill');
})().catch((e) => { console.error(e); process.exit(1); });
