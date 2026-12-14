// STEP 3 - ORGANISE: keep every check in a small SQLite database (one file).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function openDb(file = `${ROOT}/data/tracker.db`) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 10000;
    -- one row per page visit, including failed ones
    CREATE TABLE IF NOT EXISTS snapshots (
      id INTEGER PRIMARY KEY, company TEXT NOT NULL, source TEXT NOT NULL,
      captured_at TEXT NOT NULL, origin TEXT NOT NULL CHECK (origin IN ('live','archive')),
      url TEXT NOT NULL, ok INTEGER NOT NULL, error TEXT, layout TEXT,
      UNIQUE (company, source, captured_at));
    -- what the page said on that visit
    CREATE TABLE IF NOT EXISTS facts (
      snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
      entity TEXT NOT NULL, attribute TEXT NOT NULL, value TEXT NOT NULL,
      PRIMARY KEY (snapshot_id, entity, attribute));
    -- differences between consecutive good visits (rebuilt from the two tables above)
    CREATE TABLE IF NOT EXISTS changes (
      snapshot_id INTEGER NOT NULL REFERENCES snapshots(id) ON DELETE CASCADE,
      company TEXT NOT NULL, source TEXT NOT NULL, last_seen_old TEXT NOT NULL, detected_at TEXT NOT NULL,
      entity TEXT NOT NULL, attribute TEXT NOT NULL, kind TEXT NOT NULL, importance TEXT NOT NULL,
      old_value TEXT, new_value TEXT, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS news (
      url TEXT PRIMARY KEY, company TEXT NOT NULL, title TEXT NOT NULL, date TEXT NOT NULL,
      category TEXT NOT NULL, first_seen TEXT NOT NULL);
  `);
  return db;
}

export function transaction(db, fn) {
  db.exec('BEGIN');
  try { const out = fn(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Saves one visit. `result` is a parser's output, or an Error if the visit failed.
export function saveSnapshot(db, { company, source, url, capturedAt, origin }, result) {
  const failed = result instanceof Error;
  return transaction(db, () => {
    const { lastInsertRowid } = db.prepare(
      `INSERT INTO snapshots (company, source, captured_at, origin, url, ok, error, layout) VALUES (?,?,?,?,?,?,?,?)`,
    ).run(company, source, capturedAt, origin, url, failed ? 0 : 1, failed ? result.message : null, failed ? null : result.layout);
    const id = Number(lastInsertRowid);
    let newArticles = 0;
    if (!failed) {
      const fact = db.prepare('INSERT INTO facts VALUES (?,?,?,?)');
      for (const f of result.facts) fact.run(id, f.entity, f.attribute, f.value);
      const news = db.prepare(`INSERT INTO news VALUES (?,?,?,?,?,?)
        ON CONFLICT (url) DO UPDATE SET title = excluded.title, date = excluded.date, category = excluded.category`);
      const known = db.prepare('SELECT 1 FROM news WHERE url = ?');
      for (const n of result.news) {
        if (!known.get(n.url)) newArticles++;
        news.run(n.url, company, n.title, n.date, n.category, capturedAt);
      }
    }
    return { id, newArticles };
  });
}
