# Competitor tracker: Spotify and Netflix (India)

This system checks Spotify and Netflix every day, records their India prices and product updates, works out what changed, and shows the result in a dashboard.

**To see it:** open `output/dashboard.html`.

## What it tracks

| Source | What is recorded |
|---|---|
| Official pricing page | Plans, monthly price, intro offers, prepaid prices, features |
| Apple App Store | App version, release date and notes, rating |
| Google Play | Last update date, rating |
| Official newsroom | Headlines, dates, topic |

## How it works

```
 COLLECT        PARSE           ORGANISE        COMPARE          PRESENT
 8 public  -->  turn pages -->  SQLite     -->  today vs the --> dashboard, Excel-ready
 pages          into facts      database        last check       files, optional alert
 fetch.js       parsers.js      db.js           changes.js       report.js, alert.js
```

1. **Collect.** Downloads each public page, retrying if the site is briefly down.
2. **Parse.** Turns each page into small facts, such as `Standard / monthly_price / 139`. It reads the visible wording, not the page's styling codes, because wording changes far less often. On Spotify, a new plan is picked up without changing the code.
3. **Organise.** Saves every check with its date, including failed ones, so the full history is kept.
4. **Compare.** Looks at each check next to the one before it and describes the difference, for example `Standard: monthly price down 30%, ₹199 → ₹139`. Changes are ranked high, medium or low.
5. **Present.** Rebuilds the dashboard and the CSV files in `output/`, and can send an alert.

## Running it

You need [Node.js](https://nodejs.org) 22.13 or newer. There is nothing else to install.

| To do this | Do this |
|---|---|
| Check now and open the dashboard | Double-click `run-tracker.bat`, or run `npm run track` |
| Check every day at 09:00 | `powershell -ExecutionPolicy Bypass -File setup-schedule.ps1` |
| Stop the daily check | Same command with `-Remove` at the end |
| Load past prices (once) | `npm run backfill` |
| Run the tests | `npm test` |

**Alerts (optional).** Set the environment variable `ALERT_WEBHOOK_URL` to a Slack incoming webhook address. High and medium changes are then posted there after each check.

## Design choices

- **Real history from day one.** A new tracker has nothing to compare against. `npm run backfill` loads archived copies of the same pricing pages from the Wayback Machine, back to 2021. No data is made up. archive.org limits downloads, so 28 copies are loaded so far, out of about 81. Running it again another day adds more months.
- **A broken page is never reported as a price change.** If a page has no believable prices, the check is marked as failed, the last good data stays, and the dashboard says so. One of the archived Spotify pages is an error page, and it is used as a test.
- **One failed source does not stop the others.**
- **The tests use saved real pages**, covering old and new page designs from both companies.
- **The dashboard is split into tabs**: Overview, Plans, Price history, Changes, News, Apps and Sources.
- **Only public pages are read**, once a day, with no login.

## Adding another company

Add it to `config.json`, with a colour for the dashboard. The App Store, Google Play and RSS news readers work for any company. A pricing page needs its own short reader in `src/parsers.js`, because every company lays out its prices differently.

## Limits

- Past changes are dated by archived copies, which can be weeks or months apart. The dashboard shows when a change was *first seen*, not the exact day it happened. Daily checks narrow this to one day.
- If a company fully redesigns its pricing page, its reader may need an update. The dashboard will show that source as failed.
- Websites can show different offers to different visitors. This records what a new, logged-out visitor in India sees.
- The daily check runs on this computer. If it is off at 09:00, the check runs when it is next on.
- News topics come from keyword rules, so a few labels may be wrong.
