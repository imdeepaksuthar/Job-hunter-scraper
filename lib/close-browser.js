// Ends a search's own Chrome. On a busy PC Chrome can take a minute to close; after a few
// seconds it is ended instead, so Stop and "finished" do not leave a window hanging around.
async function closeBrowser(browser, waitMs = 8000) {
  const chrome = browser.process();
  let timer;
  await Promise.race([browser.close().catch(() => {}), new Promise((r) => { timer = setTimeout(r, waitMs); })]);
  clearTimeout(timer);
  if (chrome && chrome.exitCode === null && chrome.signalCode === null) chrome.kill();
  setTimeout(() => process.exit(), 3000).unref(); // only matters if something still keeps this script open
}

module.exports = { closeBrowser };
