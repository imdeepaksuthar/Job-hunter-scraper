// Runs inside the terminal window opened by the web page (see start-search.js).
const path = require('path');
const { spawn } = require('child_process');

const args = JSON.parse(process.env.JOB_SEARCH || '[]');
const shown = args.map((a) => (/^--|^\d+$/.test(a) ? a : `"${a}"`)).join(' ');
console.log(`node search-jobs.js ${shown}\n\nStop it with the Stop button on the web page, or press Ctrl+C here.\n`);

process.on('SIGINT', () => {}); // Ctrl+C also reaches the search; wait until it has closed Chrome
const child = spawn(process.execPath, [path.join(__dirname, '..', 'search-jobs.js'), ...args], { stdio: 'inherit' });
child.on('error', (e) => console.error(e.message));
child.on('close', (code) => {
  if (!process.stdin.isTTY) process.exit(code ?? 1);
  console.log('\nThis search has ended. Press Enter to close this window.');
  process.stdin.once('data', () => process.exit(code ?? 1));
});
