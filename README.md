# Job Hunter

Searches LinkedIn, Naukri, Indeed, Hirist and Glassdoor and reads each job's details.
It saves everything into one shared database, shows live progress and the job table
on a React page, and exports a Batch-6 style Excel sheet.

```
search-jobs.js  ─► starts one search per site flag: --linkedin --naukri --indeed --hirist --glassdoor

linkedin-jobs.js  ─┐  (search; reads details on the job page it already opens)
naukri-jobs.js    ─┤  (search; reads the Naukri job page and the company page)
indeed-jobs.js    ─┤  (search; reads the results list, then job pages if Indeed allows it)
hirist-jobs.js    ─┤  (search; reads Hirist's job details)
glassdoor-jobs.js ─┤  (search; reads Glassdoor job pages in one tab, signed in with your own profile)
worker.js  ×N     ─┼──►  jobs.db  ──►  server.js  ──►  React page (localhost:3000)
add-links.js      ─┘     (shared)                       └► Excel / CSV in the Batch 6 layout
```

## Setup (once)

1. Install **Node.js 22.13 or newer**. The shared database uses Node's built-in SQLite, so no database to install. Check your version with `node -v`.
2. In this folder, run:

   ```
   npm install
   ```

## Daily use

**Terminal 1: the web page**

```
npm run web
```

Open http://localhost:3000. Keep it open; it updates every 2 seconds.

**Start a search from the page**

Press **New search** (top right, on every page), type for example `laravel jobs posted in last week in india`, tick one or more sites (LinkedIn, Naukri, Indeed, Hirist, Glassdoor), give the list a name and press **Start search**. A new terminal window opens and runs the search. Its progress appears on the **Searches** page, where **Stop** ends it (it finishes the page it is on first). Closing the terminal window also stops the search. Starting and stopping only works on the computer that runs the web page.

Instead of typing it all, you can build the search text in the same panel: click skills under **Tech stack** (the list you keep in **Settings → Tech stack**, in your order; **Manage in Settings** takes you there; picked skills are written as a comma list: `CSS, PHP, Laravel jobs…`), type a **Location**, and choose **Posted within** (any time, or the last 24 hours, 3, 7, 15 or 30 days: the periods Naukri offers, so every site uses the same one). The search text updates as you click and is exactly what is searched; you can still edit it by hand.

**Skill check (more accurate results).** The sites also show loosely related jobs: a "Laravel" search on Naukri gave 50 jobs, of which only 20 named Laravel (the rest were Python, Angular, Java…). So every site checks each job's title, skills and description against the technologies in your search text ("Laravel PHP CSS" → Laravel, PHP, CSS) before saving it. Choose what to keep under **Keep jobs that name** in **New search** (`--match` in the terminal):

| Choice | `--match` | Kept |
|---|---|---|
| Most of the skills, or one in the job title (default) | `most` | at least half of them (2 of 3), or any of them in the title |
| Any one of the skills | `any` | at least one |
| Every skill | `all` | all of them (the title alone does not count) |
| Anything | `off` | every job the site shows, as before |

- The panel shows which skills it found in the text. A search with no known technology ("full stack developer") keeps every job; add your own names in `extraTech` in `config.js`.
- **Max jobs per site** counts matching jobs. To find them, up to twice as many jobs are opened (`match.readFactor` in `config.js`), with the jobs whose title or list entry already names a skill first. Glassdoor keeps its own limit of 25 job pages.
- Jobs that are left out are not saved, and the same search does not open them again; a search for other skills still does. The terminal says why: `left out, names only CSS: Web Developer – …`, and the Searches page shows how many.
- The Jobs page has a **Skill match** column (100% = names every skill; hover for the missing ones), and the job drawer and the Excel / CSV exports have **Skill Match %**, **Matched Skills** and **Missing Skills**. Jobs saved before this was added show "—".
- The sites themselves still search for every word you type. Indeed asks for all of them, so fewer skills there find more jobs.

**Without automatic reading**

In the **New search** panel, type the search text and press **LinkedIn / Naukri / Indeed / Hirist / Glassdoor ↗** under "Or search yourself". The site's own search opens in your browser (Hirist opens its home page). When you like a job, press **Add jobs** on the Jobs page and copy its details into **Enter manually**. The app finds the technologies and years of experience in the text you paste.

**Or type the command yourself** in a second terminal:

```
node search-jobs.js "laravel jobs posted in last week in india" --linkedin --list batch7
node search-jobs.js "laravel jobs posted in last week in india" --naukri --list batch7
node search-jobs.js "laravel jobs posted in last week in india" --indeed --list batch7
node search-jobs.js "laravel jobs posted in last week in india" --hirist --list batch7
node search-jobs.js "laravel jobs posted in last week in india" --linkedin --naukri --indeed --hirist --list batch7
```

`--max 20` stops after 20 matching jobs **per site**. `--match most|any|all|off` sets the skill check (above). `--headless` hides the Chrome window for LinkedIn and Hirist. Naukri refuses a hidden window.

**Several terminals:** run the command again in another terminal with another search. See **Speed and limits** below.

**Or start the LinkedIn script directly:**

```
node linkedin/linkedin-jobs.js "vue.js jobs posted in last week in india" --list batch6-1
node linkedin/linkedin-jobs.js "laravel developer jobs posted in last 3 days in ahmedabad" --list batch6-1
node linkedin/linkedin-jobs.js "mern stack jobs posted in last week in india" --list batch6-1 --max 50
```

Each job page is opened once, as before. On that same visit the script now also reads:

- title, company, location, posted date
- experience, salary
- tech, split into frontend / backend / tools

It saves the details to `jobs.db` first, then writes your `linkedin-links.txt` as before. It never signs in to LinkedIn, so for company-site jobs you get the LinkedIn job link: open it in your own browser and click Apply.

**Optional, for links from other sites** (Naukri, Indeed, Glassdoor, company pages):

- paste them on the web page under **Jobs → Add jobs → Paste links**, or run `node add-links.js links.txt --list batch6-1`
- then start one or more readers:

  ```
  node worker.js
  node worker.js      (in another terminal: they share the queue)
  ```

  Workers never take the same link. They also share the wait time per site:

  | Site | Wait between pages |
  |---|---|
  | Glassdoor | 25 s |
  | LinkedIn | 6 s |
  | Indeed | 5 s |
  | others | 3 s |

To also read the company-site pages your search script found:

```
node add-links.js linkedin-links.txt --external --watch
```

## Naukri

`naukri/naukri-jobs.js` (started by `--naukri`) opens each job on Naukri and saves the usual columns plus openings, applicants, key skills, role, industry, education and more.

- **Where you apply:** **Naukri Apply ↗** opens the job on Naukri. **Company Site ↗** opens the company's own page.
- **Company pages** are opened too, only to read them. What they say goes into the "External ..." columns. A salary or experience missing on Naukri is filled in from there only when the page is clearly about the same job. `--no-external` skips company pages.
- **Repeat searches** skip jobs already in the table and read only new ones.
- **Job age:** Naukri only offers 1, 3, 7, 15 and 30 days, so "last 5 days" becomes 7.
- **If Naukri refuses or shows a security check**, the run stops and keeps what it saved. Wait before trying again.
- Settings (jobs per run, waiting time, extra technologies) are in `config.js`.

## Indeed

`indeed/indeed-jobs.js` (started by `--indeed`) searches in.indeed.com.

- **Expect it to be refused often.** Indeed detects automated browsers and shows a security check or a sign-in page. The run then stops and keeps what it saved. It does not try to get around the check. Wait a good while before trying again.
- **Jobs from the results list are saved first:** title, company, city, pay, date and whether it is an Indeed Apply job. If Indeed then refuses the job pages, these rows stay, with the note "From the results list only". The next run tries to read them in full.
- **Pay:** Indeed sometimes labels monthly pay as yearly. Such rows get "suspect: likely monthly" under **Salary Flag** and no Max LPA.
- About 15 jobs per run (one results page). `maxPages` in `config.js` raises it, but reading further pages has not been confirmed to work.

## Hirist

`hirist/hirist-jobs.js` (started by `--hirist`) searches hirist.tech, a job board for IT jobs.

- **Fewer jobs than Naukri:** a search for one technology often finds 5 to 25.
- **"developer" and "programmer" are left out of the search** when another word remains, because Hirist would otherwise return every developer job.
- **Place** is checked by this script. A search in Ahmedabad also keeps jobs marked "Anywhere in India".
- **Age:** 30 days when your search text does not give one (`days` in `config.js`).
- **More words:** `keywords: ['php', 'codeigniter']` in `config.js` are searched every time as well.
- You apply on Hirist itself. If a job ever has a company link, it shows **Company Site ↗** and that page is read too.

## Glassdoor

`glassdoor/glassdoor-jobs.js` (started by `--glassdoor`, or `npm run glassdoor`) searches glassdoor.co.in.

```
npm run glassdoor:login                                    # once: sign in by hand in the window, then close it
npm run glassdoor -- "laravel jobs in india in last 24 hours" --list batch7
npm run glassdoor -- "laravel jobs in india in last 24 hours" --max 10 --load-more 1
```

- **Sign-in:** **Settings → Glassdoor sign-in → Sign in to Glassdoor** (or `npm run glassdoor:login`) opens Glassdoor's sign-in page in a normal window that uses the browser profile `glassdoor-profile/`. You type your details there; the script never sees, stores or logs them. Every search uses the same profile. The folder is in `.gitignore`. Delete it to sign out.
- **One tab, one page at a time**, 6–12 s apart (Settings → Search speed). At most **25 job pages per run** (`maxJobPages` in `config.js`; `--max` lowers it). Jobs that did not fit are saved from the search page and read on the next run.
- **Search:** always all of India (Glassdoor needs its own ID for each city). A city in your search text, or "remote", is checked on each job.
- **Posted within:** Glassdoor's own filter (1, 3, 7, 14 or 30 days). When that page shows a job count but no jobs, it is tried 3 times, then the search without the filter is read and each job's age is checked here.
- **Load more:** off by default (`loadMore` in `config.js`, or `--load-more 1`). Each click adds 30 jobs. Any request the click makes to an address robots.txt disallows (for example `/graph`) is cancelled, and loading more stops.
- **robots.txt** is read at the start of every run and checked before every page. `/partner/` links and later result pages (`_IP2`…) are never opened.
- **Only Laravel / PHP jobs** are kept (`mustMatch` in `config.js`): the title, description or skills must say "laravel" or "php". Other jobs are remembered and not opened again.
- **Already saved jobs are not opened again.** The same job already in the table from another site (same title, company and city) gets only its empty fields filled and keeps its Source. Applied and Notes are never changed.
- **Salary** is turned into a yearly figure (month ×12, week ×52, day ×260, hour ×2080). A figure above ₹2 crore a year, a currency other than INR or an unknown pay period gets a **Salary Flag** and no Max LPA.
- **Stops at once** on HTTP 401, 403 or 429, a verification page or a sign-in request (exit code 2), and keeps what it found. Timeouts, server errors and half-loaded pages are tried 3 times (10 s, then 20 s).
- **After a refusal Glassdoor is left alone for a while** (`config.js`):
  - a refused **job page** pauses job pages for 24 hours. Searches still run, read only the search page (one page per run) and save title, company, place, salary and age with the job link, which you open yourself.
  - a refused **search page or robots.txt** pauses Glassdoor searches for 60 minutes; they do not contact Glassdoor at all until then.
  - **Settings → Glassdoor** shows any pause. **Read job pages again on the next search** ends a job-page pause early. `--cards-only` always skips job pages.
- **Another program** on this computer (for example a licensed job API) can save Glassdoor jobs with `POST /api/glassdoor/jobs` (`{ "jobs": [...] }`, the fields of `validate()` in `glassdoor/glassdoor-store.js`). All jobs are checked first; nothing is saved if one is wrong.

**After an update, restart the web page** (Ctrl+C, then `npm run web`). A server started before an update does not know new parts, such as a new site; the page then shows a red "Restart the web page" bar, and New search says which ticked site did not start.

## Speed and limits

All terminals share **one waiting time per site**. With 5 terminals open, LinkedIn still gets one page every 8–15 seconds in total, not five. More terminals means more searches side by side, not faster reading.

| Site | Wait between pages, all terminals together | About |
|---|---|---|
| LinkedIn | 8–15 s | 300 pages an hour |
| Naukri | 3–7 s | 700 pages an hour |
| Indeed | 4–9 s | stops itself when refused |
| Hirist | 10–15 s | 290 requests an hour |
| Glassdoor | 6–12 s | 25 job pages a run |

- Each site has its own wait, so searching several at once slows none of them down.
- When LinkedIn says "too many requests", **every** terminal pauses for 1 minute, then 2. After the third time that search stops.
- The sites do not publish their limits, so no waiting time is a guarantee. If you are still blocked, make the site slower in **Settings → Search speed** (or raise `delayMs` in `config.js`) and start the search again.
- The web page only reads `jobs.db`. Keeping it open, or open in several tabs, sends nothing to the job sites.

## On a Linux cloud server

```
npm install
npx puppeteer browsers install chrome
node linkedin/linkedin-jobs.js "vue.js jobs posted in last week in india" --max 30
```

- Without a screen, the search script runs Chrome without a window by itself. `worker.js` needs `--headless`.
- Chrome needs some system libraries. If it reports a missing `.so` file, see https://pptr.dev/troubleshooting.
- Run it as a normal user, not root. If Chrome still reports a sandbox error, add `--no-sandbox` (less secure).
- Do not upload `linkedin-profile` or `chrome-profiles`: they can hold signed-in sessions.
- The web page has no password, so do not open port 3000 to the internet. From your PC, run `ssh -L 3000:localhost:3000 user@server`, then open http://localhost:3000.
- LinkedIn may limit a server's address sooner than a home one. If the script says it is blocked, wait.

## The web page

A sidebar leads to six pages; each has its own address, so refresh and Back work. The top bar on every page has a job search, the live search status and **New search**. The moon / sun button switches dark and light. Below 1024 px wide the sidebar opens from the menu button.

- **Overview**: totals (each opens the matching jobs), **Apply next** (the 5 newest open jobs you have not applied to), **Needs attention** (blocked or failed searches, with the reason) and the last 5 searches.
- **Jobs**:
  - Quick tabs: All, Not applied, Applied, Remote, Ahmedabad.
  - Filters: search, list, max days, location, hide closed, hide applied, **one row per job** (the same company and title from two sites shows once). Active filters show as chips; they are kept in the address.
  - **Columns** picks the columns. Besides the default ones there are the full tech lists, Max LPA, Days Ago, Notes, List and every extra Naukri / Indeed / Hirist detail.
  - Click a row for its details on the right: technologies by group, notes, links, **Apply** and **Applied**.
  - **Apply** keeps the kind of link: Easy Apply, Naukri / Indeed / Hirist Apply or Company Site. After you open it the page asks "Did you apply?"; nothing is marked by itself.
  - Salaries show as "₹7–15 LPA" only when the site gives a yearly amount; otherwise as the site wrote them. The saved value is never changed.
  - Tick rows to mark them applied or not applied, or to export them as CSV.
  - **Export**: a CSV of exactly the jobs shown, or the Excel file (which uses the list, max days and one-row-per-job options only).
  - **Add jobs**: **Paste links** (queued for `node worker.js`) or **Enter manually** (link, title, company, location, date, salary, description).
  - Rows added since your last visit show **New**.
  - **Delete** a job with the bin button on its row, **Delete selected** for ticked rows, or **Delete** in its details. A box asks first. A later search can save the job again if the site still lists it.
  - Skills from your Settings keywords are shown first and highlighted in each job's tags.
- **Searches**: one row per site search with status, progress, jobs added (with **Review jobs**) and last update. Running searches come first, then blocked or failed ones, then finished ones (older ones are folded away). Open a row for the full message and the terminal ID. A blocked search offers **Open in browser** and **Paste job links**; the app never tries to get around a block. Also the link queue (waiting, reading, done, failed), **Retry failed** and **Clear finished**.

  If a site shows a security check, the terminal gives up that link and leaves the site alone for an hour. Open such a job yourself.
- **Lists**: every list with its jobs, applied count and latest activity. Click one to see its jobs.
- **Data & export**: **Download Excel (Batch 6 layout)** gives an `.xlsx` with clickable job and apply links, a frozen header and filter buttons; closed rows are grey and applied rows green. **Download CSV** gives the same as CSV. Both use the list, max days and one-row-per-job options on that page. **Clear all records** (danger zone) deletes every job in every list (including Applied marks), the link queue and `linkedin-links.txt` / `.json` after you type DELETE. It cannot be undone, so download a copy first. Stop running searches before using it. Files made with `--out` are kept, and so are your Settings.
- **Settings**: your own details, kept for when you apply by hand:
  - **Personal details**: name, email, phone, city, current title and company, experience, notice period, current and expected CTC, LinkedIn and GitHub links, a short summary. **Save changes** (or Ctrl+S) saves them; **Discard** goes back.
  - **Job keywords**: your **Tech stack** (add, with known names suggested as you type: ↑ ↓ and Enter or a click, and "nodejs" saved as Node.js; rename by clicking a skill, delete with ×; after **Save changes** it is the list of skills in **New search** and is highlighted on the Jobs page), saved searches (one-click choices in **New search**), preferred locations (suggested for Location in **New search**), work mode, and **Sites in New search**: New search shows only these sites, all ticked each time it opens (untick one for a single search; none chosen shows all).
  - **Search speed**: for each site, the wait between two pages (picked at random between your two numbers) and how many result pages one run opens. Empty boxes use `config.js`, which is also the fastest allowed: you can make a site slower or open fewer pages, never faster. Searches started after **Save changes** use it, and each one prints its speed first (for example `Naukri speed: waits 10–20 s between pages, at most 5 result pages per run (from Settings)`). **Use defaults** goes back to `config.js`.
  - **Resume**: a PDF or Word file up to 5 MB, saved as soon as you upload it. View, download, replace or remove it.

  All of it stays in `jobs.db` on your computer (not uploaded to GitHub). Nothing is sent to a job site; searches read only your Search speed. Only this computer can open it, through http://localhost. After updating, restart the web page once (Ctrl+C, then `npm run web`) so the server has the new Settings addresses.

## Final sheet from the terminal

```
node export-sheet.js --list batch6-1              -> batch6-1.xlsx
node export-sheet.js --list batch6-1 --max-days 15 --csv
```

## Your earlier Batch 6 list

```
node import-json.js batch6-export.json --list batch6 --as-of 2026-12-07
```

This loads the 305 jobs from the Batch 6 sheet. `--as-of` tells it the day those "Days Ago" numbers were counted, so ages stay right today.

After that, new searches skip jobs that are already there. Choose **All lists** with **One row per job** on the page, or run `node export-sheet.js` without `--list`, to get Batch 6 and the new jobs combined with duplicates removed (your "batch6-1").

## What changed in linkedin-jobs.js

Everything else works as before (same text file, same lock file):

- `readApplyType` became `readApplyTypeAndDetails`: the same page visit now also reads the job details.
- Details are saved to `jobs.db` before the text file.
- Jobs saved by the old version get their details read on the next run.
- New options `--list name` and `--no-sandbox`.
- `--login` was removed: the script reads only public pages.
- Progress is reported to the web page.

Your original script is kept as `linkedin/linkedin-jobs.original.js`.

## Files

```
search-jobs.js       one command: --linkedin --naukri --indeed --hirist --glassdoor
linkedin/
  linkedin-jobs.js           your search script + details
  linkedin-jobs.original.js  your script before the changes
  slow-down.js               slows down LinkedIn searches that are already running
naukri/
  naukri-jobs.js             Naukri search + details
  naukri-pages.js            reads Naukri pages
indeed/
  indeed-jobs.js             Indeed search
  indeed-pages.js            reads Indeed pages
hirist/
  hirist-jobs.js             Hirist search
  hirist-api.js              reads Hirist's job data
glassdoor/
  glassdoor-jobs.js          Glassdoor search and --login
  glassdoor-pages.js         one tab: robots.txt, search page, Load more, job pages, retries
  glassdoor-clean.js         page facts -> one clean record (salary, experience, age, place)
  glassdoor-store.js         saves records (also for POST /api/glassdoor/jobs)
lib/robots.js        reads robots.txt rules
lib/match.js         the skill check: which searched skills a job names, and whether it is kept
config.js            settings: waiting times, jobs per run, extra technologies
worker.js            reads queued links from any site (run several)
add-links.js         adds links to the queue (also: require('./add-links').addLinks(urls, list))
server.js            web page + API (no extra packages)
lib/profile.js       your Settings and resume (stored in jobs.db)
lib/speed.js         Search speed from Settings, applied on top of config.js (never faster)
public/              the web page: app.js (shell) and js/ (one file per page; React loads from esm.sh, so the browser needs internet)
export-sheet.js      Batch-6 Excel / CSV
import-json.js       loads an earlier table
lib/                 shared: database, waiting times, technologies, company pages, parsing, Excel writer
test/                npm test (offline; test/glassdoor.js uses a headless Chrome and the pages in test/fixtures/glassdoor)
```

## Limits

- Tech, experience and salary are found by scanning the page text. Add names to `lib/parse.js` if something you care about is missed.
- LinkedIn, Glassdoor and Indeed limit fast reading. Keep the waits.
- The web page opens only on the computer that runs it, not from other devices on the network.

## Rules of the job sites (checked 22 December 2026, not legal advice)

Automatic searching (the check boxes, `search-jobs.js` and `worker.js` on these sites) goes against the sites' own rules, also for personal use:

- **LinkedIn**: user agreement 8.2 and robots.txt forbid all automated access without permission.
- **Naukri**: its terms list automated crawling and scraping as not allowed.
- **Indeed**: needs written permission; robots.txt also closes the job pages (`/viewjob`) and `/applystart`.
- **Hirist**: its terms say robots are kept out and copying needs permission; robots.txt asks for 10 seconds between pages.
- **Glassdoor**: its terms forbid scraping and automated collection without its written permission. Its robots.txt allows the search and job pages for general robots, but closes `/partner/`, later result pages, `/graph`, `/api/` and `/profile/` (except the sign-in page).

Searching yourself in your browser and **Add a job yourself** do not read these sites automatically. Job alert emails from the sites are another good way. Do not sell, publish or share the saved data.
