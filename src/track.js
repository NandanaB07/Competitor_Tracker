// THE DAILY JOB: visit every source, save, compare, rebuild the dashboard, alert.
import { readFileSync } from 'node:fs';
import { openDb, saveSnapshot, ROOT } from './db.js';
import { fetchText } from './fetch.js';
import { parsers } from './parsers.js';
import { rebuildChanges } from './changes.js';
import { writeReport } from './report.js';
import { alertText, sendAlert } from './alert.js';

const config = JSON.parse(readFileSync(`${ROOT}/config.json`, 'utf8'));
const db = openDb();
const ids = [];
let failures = 0;

for (const company of config.companies) {
  for (const source of company.sources) {
    const meta = { company: company.id, source: source.id, capturedAt: new Date().toISOString(), origin: 'live', url: source.url };
    const name = `${company.name} / ${source.label}`.padEnd(28);
    let result;
    try {
      result = parsers[source.parser](await fetchText(source.url));
    } catch (err) {
      result = err; // one broken source must not stop the others
      failures++;
    }
    const { id, newArticles } = saveSnapshot(db, meta, result);
    ids.push(id);
    console.log(result instanceof Error ? `FAILED  ${name} ${result.message}`
      : `ok      ${name} ${source.id === 'news' ? `${result.news.length} articles, ${newArticles} new` : `${result.facts.length} facts`}`);
  }
}

rebuildChanges(db);
const fresh = db.prepare(`SELECT * FROM changes WHERE snapshot_id IN (${ids.map(() => '?').join(',')})`).all(...ids);
console.log(fresh.length ? `\n${fresh.length} change(s) since the last check:` : '\nNo changes since the last check.');
for (const c of fresh) console.log(`  [${c.importance}] ${c.company}: ${c.summary}`);

console.log('\nDashboard updated:', writeReport(db, config));
try {
  const names = Object.fromEntries(config.companies.map((c) => [c.id, c.name]));
  if (await sendAlert(alertText(fresh, names))) console.log('Alert sent.');
} catch (err) {
  console.error(err.message);
  failures++;
}
if (failures) process.exitCode = 1; // lets Task Scheduler show that something needs attention
