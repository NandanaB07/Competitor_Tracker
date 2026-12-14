// STEP 5a - PRESENT: build the dashboard (one HTML file) and Excel-friendly CSVs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { openDb, ROOT } from './db.js';

export function collect(db, config, now = new Date().toISOString()) {
  const good = db.prepare('SELECT * FROM snapshots WHERE company = ? AND source = ? AND ok = 1 ORDER BY captured_at DESC LIMIT 1');
  const lastTry = db.prepare("SELECT * FROM snapshots WHERE company = ? AND source = ? AND origin = 'live' ORDER BY captured_at DESC LIMIT 1");
  const facts = db.prepare('SELECT entity, attribute, value FROM facts WHERE snapshot_id = ? ORDER BY rowid');
  const history = db.prepare(`SELECT s.captured_at AS at, s.origin, f.entity AS plan, CAST(f.value AS REAL) AS price
    FROM snapshots s LEFT JOIN facts f ON f.snapshot_id = s.id AND f.attribute = 'monthly_price'
    WHERE s.company = ? AND s.source = 'pricing' AND s.ok = 1 ORDER BY s.captured_at, f.rowid`);

  const companies = config.companies.map((c) => {
    const latest = (source) => {
      const snap = good.get(c.id, source);
      const entities = {};
      if (snap) for (const f of facts.all(snap.id)) (entities[f.entity] ??= {})[f.attribute] = f.value;
      return { at: snap?.captured_at ?? null, entities };
    };
    return {
      id: c.id,
      name: c.name,
      color: /^#[0-9a-f]{6}$/i.test(c.color ?? '') ? c.color : '#5b5bd6',
      pricing: latest('pricing'),
      ios: latest('app_store').entities['iOS app'] ?? null,
      android: latest('google_play').entities['Android app'] ?? null,
      history: history.all(c.id),
      sources: c.sources.map((s) => {
        const t = lastTry.get(c.id, s.id);
        return {
          label: s.label, url: s.url, ok: t ? !!t.ok : null, error: t?.error ?? null,
          checked: t?.captured_at ?? null, lastGood: good.get(c.id, s.id)?.captured_at ?? null,
        };
      }),
    };
  });
  return {
    generatedAt: now,
    companies,
    changes: db.prepare('SELECT * FROM changes ORDER BY detected_at DESC, rowid').all(),
    news: db.prepare('SELECT * FROM news ORDER BY date DESC, title').all(),
  };
}

export function toCsv(rows, columns) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t]/.test(s)) s = `'${s}`; // stop Excel treating website text as a formula
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const table = [columns, ...rows.map((r) => columns.map((c) => r[c]))];
  return '﻿' + table.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

export function renderHtml(data) {
  const template = readFileSync(new URL('./dashboard.html', import.meta.url), 'utf8');
  // Escaping "<" keeps text copied from websites from ever running as code.
  return template.replace('"__DATA__"', () => JSON.stringify(data).replace(/</g, '\\u003c'));
}

export function writeReport(db, config, dir = `${ROOT}output`) {
  mkdirSync(dir, { recursive: true });
  const data = collect(db, config);
  const plans = data.companies.flatMap((c) => Object.entries(c.pricing.entities).map(([plan, a]) => ({
    company: c.name, plan, monthly_price_inr: a.monthly_price, intro_offer: a.intro_offer,
    one_year_prepaid_inr: a.prepaid_1_year, features: a.features, checked_at: c.pricing.at,
  })));
  const history = data.companies.flatMap((c) => c.history.filter((h) => h.plan).map((h) => ({
    company: c.name, date: h.at.slice(0, 10), plan: h.plan, monthly_price_inr: h.price, data_from: h.origin,
  })));
  const files = {
    'dashboard.html': renderHtml(data),
    'index.html': renderHtml(data), // same page, under the name web hosts look for
    'current_plans.csv': toCsv(plans, ['company', 'plan', 'monthly_price_inr', 'intro_offer', 'one_year_prepaid_inr', 'features', 'checked_at']),
    'price_history.csv': toCsv(history, ['company', 'date', 'plan', 'monthly_price_inr', 'data_from']),
    'changes.csv': toCsv(data.changes, ['detected_at', 'last_seen_old', 'company', 'kind', 'importance', 'entity', 'attribute', 'old_value', 'new_value', 'summary']),
    'news.csv': toCsv(data.news, ['date', 'company', 'category', 'title', 'url', 'first_seen']),
  };
  for (const [name, text] of Object.entries(files)) {
    try {
      writeFileSync(`${dir}/${name}`, text);
    } catch (err) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw err;
      console.warn(`Could not update ${name} - is it open in Excel? Close it and run again.`);
    }
  }
  return `${dir}/dashboard.html`.replace(/\\/g, '/');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const config = JSON.parse(readFileSync(`${ROOT}/config.json`, 'utf8'));
  console.log('Dashboard updated:', writeReport(openDb(), config));
}
