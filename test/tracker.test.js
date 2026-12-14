// Run with: npm test. Uses saved copies of real pages, so no internet is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { spotifyPricing, netflixPricing, categorise } from '../src/parsers.js';
import { openDb, saveSnapshot } from '../src/db.js';
import { diff, rebuildChanges } from '../src/changes.js';
import { alertText, sendAlert } from '../src/alert.js';
import { renderHtml, toCsv } from '../src/report.js';

const page = (n) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const monthly = (r) => Object.fromEntries(r.facts.filter((f) => f.attribute === 'monthly_price').map((f) => [f.entity, Number(f.value)]));
const visit = (db, company, date, result) => saveSnapshot(db, { company, source: 'pricing', url: 'https://example.com', capturedAt: `${date}T00:00:00.000Z`, origin: 'live' }, result);
const summaries = (db) => db.prepare('SELECT summary FROM changes').all().map((c) => c.summary);
const attempt = (fn) => { try { return fn(); } catch (e) { return e; } };

test('reads Netflix prices from both page designs', () => {
  assert.deepEqual(monthly(netflixPricing(page('netflix-2021-table'))), { Mobile: 199, Basic: 499, Standard: 649, Premium: 799 });
  assert.deepEqual(monthly(netflixPricing(page('netflix-2026-list'))), { Mobile: 149, Basic: 199, Standard: 499, Premium: 649 });
});

test('reads Spotify prices from both page designs', () => {
  assert.deepEqual(monthly(spotifyPricing(page('spotify-2023-classic'))), { Individual: 119, Duo: 149, Family: 179 });
  assert.deepEqual(monthly(spotifyPricing(page('spotify-2025-cards'))), { Lite: 139, Standard: 199, Platinum: 299, Student: 99 });
  const now = spotifyPricing(page('spotify-2026-cards'));
  const standard = (a) => now.facts.find((f) => f.entity === 'Standard' && f.attribute === a).value;
  assert.deepEqual(monthly(now), { Standard: 139, Platinum: 299, Student: 69 });
  assert.equal(standard('intro_offer'), '₹99 for 3 months');
  assert.equal(standard('prepaid_1_year'), '1390');
});

test('detects the real 2021 Netflix price cut', () => {
  const db = openDb(':memory:');
  visit(db, 'netflix', '2021-01-25', netflixPricing(page('netflix-2021-table')));
  visit(db, 'netflix', '2021-12-14', netflixPricing(page('netflix-2021-after-cut')));
  rebuildChanges(db);
  assert.deepEqual(summaries(db), [
    'Mobile: monthly price down 25%, ₹199 → ₹149', 'Basic: monthly price down 60%, ₹499 → ₹199',
    'Standard: monthly price down 23%, ₹649 → ₹499', 'Premium: monthly price down 19%, ₹799 → ₹649']);
});

test('an error page is recorded as a failure, not as plans being removed', () => {
  const db = openDb(':memory:');
  const broken = attempt(() => spotifyPricing(page('spotify-error-page')));
  assert.ok(broken instanceof Error);
  visit(db, 'spotify', '2025-12-02', spotifyPricing(page('spotify-2025-cards')));
  visit(db, 'spotify', '2025-12-03', broken);
  visit(db, 'spotify', '2025-12-04', spotifyPricing(page('spotify-2025-cards')));
  rebuildChanges(db);
  assert.deepEqual(summaries(db), []);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM snapshots WHERE ok = 0').get().n, 1);
});

test('detects removed plans and price moves, without duplicates when re-run', () => {
  const db = openDb(':memory:');
  visit(db, 'spotify', '2025-12-02', spotifyPricing(page('spotify-2025-cards')));
  visit(db, 'spotify', '2026-12-14', spotifyPricing(page('spotify-2026-cards')));
  rebuildChanges(db);
  rebuildChanges(db);
  const s = summaries(db);
  assert.equal(s.filter((x) => x === 'Plan no longer listed: Lite (₹139/month)').length, 1);
  assert.equal(s.filter((x) => x === 'Standard: monthly price down 30%, ₹199 → ₹139').length, 1);
});

test('says up or down correctly when prices have different lengths', () => {
  const at = (v) => ({ layout: 'cards', facts: new Map([['Standard', new Map([['prepaid_1_year', v]])]]) });
  assert.equal(diff(at('1390'), at('799'))[0].summary, 'Standard: 1-year prepaid price down 43%, ₹1,390 → ₹799');
  assert.equal(diff(at('799'), at('1390'))[0].summary, 'Standard: 1-year prepaid price up 74%, ₹799 → ₹1,390');
});

test('labels news by topic', () => {
  assert.equal(categorise('Changes to Premium Subscription Prices'), 'Pricing & plans');
  assert.equal(categorise('An Update on December 2026 Organizational Changes'), 'Company');
  assert.equal(categorise('The 100 Best Songs of 2026'), 'Content & other');
});

test('website text cannot run as code in the dashboard or Excel', () => {
  const html = renderHtml({ companies: [], changes: [], news: [{ title: '</script><script>alert(1)</script>' }] });
  assert.ok(!html.includes('<script>alert(1)'));
  assert.match(toCsv([{ a: '=1+1' }], ['a']), /'=1\+1/);
});

test('alerts skip minor changes and post important ones', async () => {
  const change = { importance: 'high', company: 'spotify', summary: 'Price up' };
  assert.equal(alertText([{ ...change, importance: 'low' }], { spotify: 'Spotify' }), null);
  let body;
  const server = createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; }).on('end', () => { body = JSON.parse(text); res.end('ok'); });
  });
  await new Promise((r) => server.listen(0, r));
  assert.equal(await sendAlert(alertText([change], { spotify: 'Spotify' }), `http://localhost:${server.address().port}`), true);
  server.close();
  assert.match(body.text, /\[Spotify\] Price up/);
});
