// One waiting line per site for every terminal (searches and worker.js), kept in jobs.db.
// Starting more terminals therefore does not make them read a site faster.
const db = require('./db');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves when this terminal may open a page. The next one may follow after min..max ms.
async function waitTurn(site, [min, max]) {
  for (;;) {
    if (db.stopRequested()) throw Object.assign(new Error('Stopped from the web page.'), { stopped: true });
    const left = db.takeTurn(site, min + Math.random() * (max - min));
    if (!left) return;
    db.touch();
    await sleep(Math.min(left, 5000) + Math.random() * 300); // look again: another terminal may have been first
  }
}

module.exports = { waitTurn, slowDown: db.holdSite };
