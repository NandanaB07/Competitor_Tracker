// ONE-TIME SETUP: load real past prices from the Wayback Machine (archive.org),
// at most one copy per month. Pages are kept in data/archive, and saved pages are
// always used first. archive.org limits downloads: when it says "too many requests"
// this stops downloading and works with what it has. Run it again another day to
// fill in more months; it carries on from where it left off.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openDb, saveSnapshot, ROOT } from './db.js';
import { fetchText, sleep } from './fetch.js';
import { parsers } from './parsers.js';
import { rebuildChanges } from './changes.js';
import { writeReport } from './report.js';

const FROM_YEAR = 2021;
const CACHE = `${ROOT}data/archive`;
mkdirSync(CACHE, { recursive: true });
const config = JSON.parse(readFileSync(`${ROOT}/config.json`, 'utf8'));
const db = openDb();
const stored = db.prepare('SELECT 1 FROM snapshots WHERE company = ? AND source = ? AND captured_at = ?');
const isoTime = (t) => t.replace(/(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)/, '$1-$2-$3T$4:$5:$6.000Z');
let canDownload = !process.argv.includes('--saved-only');

async function download(url) {
  if (!canDownload) return null;
  try {
    const text = await fetchText(url, { tries: 2, timeoutMs: 60000, waitMs: 15000 });
    await sleep(10000); // be polite to archive.org
    return text;
  } catch (err) {
    if (/429|fetch failed/.test(err.message)) {
      canDownload = false;
      console.log('archive.org asked us to slow down. Using saved pages only for the rest of this run.');
    }
    return null;
  }
}

for (const company of config.companies) {
  for (const source of company.sources.filter((s) => s.archive)) {
    const prefix = `${company.id}_${source.id}_`;
    const saved = readdirSync(CACHE).filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length, -'.html'.length));
    const index = await download(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(source.url)}&output=json&fl=timestamp&filter=statuscode:200&collapse=timestamp:6&from=${FROM_YEAR}`);
    const savedMonths = new Set(saved.map((t) => t.slice(0, 6)));
    const listed = index ? JSON.parse(index).slice(1).map(([t]) => t).filter((t) => !savedMonths.has(t.slice(0, 6))) : [];
    let used = 0;
    for (const t of [...saved, ...listed].sort()) {
      const file = `${CACHE}/${prefix}${t}.html`;
      if (!existsSync(file)) {
        const html = await download(`https://web.archive.org/web/${t}id_/${source.url}`);
        if (html == null) continue;
        writeFileSync(file, html);
      }
      used++;
      const capturedAt = isoTime(t);
      if (stored.get(company.id, source.id, capturedAt)) continue;
      let result;
      try { result = parsers[source.parser](readFileSync(file, 'utf8')); } catch (err) { result = err; }
      saveSnapshot(db, { company: company.id, source: source.id, capturedAt, origin: 'archive', url: `https://web.archive.org/web/${t}/${source.url}` }, result);
      console.log(`  ${capturedAt.slice(0, 10)}  ${result instanceof Error ? `skipped: ${result.message}`
        : result.facts.filter((f) => f.attribute === 'monthly_price').map((f) => `${f.entity} ₹${f.value}`).join(', ') || 'no monthly prices listed'}`);
    }
    console.log(`${company.name}: ${used} archived pages loaded${listed.length ? `, out of ${saved.length + listed.length} available` : ''}`);
  }
}
rebuildChanges(db);
console.log('Dashboard updated:', writeReport(db, config));
