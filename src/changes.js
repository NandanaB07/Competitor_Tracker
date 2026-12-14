// STEP 4 - COMPARE: work out what changed between one visit and the next.
import { transaction } from './db.js';

const rupees = (v) => `₹${Number(v).toLocaleString('en-IN')}`;
const LABELS = { intro_offer: 'intro offer', one_time_price: 'one-time price', features: 'features' };
const IGNORE = new Set(['rating_count', 'released', 'release_notes']); // stored, but too noisy to alert on

function describe(entity, attribute, oldV, newV) {
  if (attribute === 'monthly_price' || attribute.startsWith('prepaid_')) {
    const what = attribute === 'monthly_price' ? 'monthly price' : `${attribute.slice(8).replace('_', '-')} prepaid price`;
    const importance = attribute === 'monthly_price' ? 'high' : 'medium';
    if (oldV == null) return { kind: 'Price', importance, summary: `${entity}: ${what} now listed at ${rupees(newV)}` };
    if (newV == null) return { kind: 'Price', importance, summary: `${entity}: ${what} (${rupees(oldV)}) no longer listed` };
    const from = Number(oldV), to = Number(newV); // stored as text, so compare as numbers
    const pct = Math.round(((to - from) / from) * 100);
    const verb = pct === 0 ? 'changed slightly' : to > from ? `up ${pct}%` : `down ${-pct}%`;
    return { kind: 'Price', importance, summary: `${entity}: ${what} ${verb}, ${rupees(oldV)} → ${rupees(newV)}` };
  }
  if (attribute === 'version') return { kind: 'App', importance: 'low', summary: `${entity}: version ${oldV} → ${newV}` };
  if (attribute === 'rating') return { kind: 'App', importance: 'low', summary: `${entity}: store rating ${oldV} → ${newV}` };
  if (attribute === 'features') {
    if (oldV == null || newV == null) return null;
    const a = oldV.split(' | '), b = newV.split(' | ');
    const added = b.filter((x) => !a.includes(x)), gone = a.filter((x) => !b.includes(x));
    if (!added.length && !gone.length) return null; // same list, different order
    const parts = [added.length && `added "${added.join('", "')}"`, gone.length && `removed "${gone.join('", "')}"`].filter(Boolean);
    return { kind: 'Features', importance: 'medium', summary: `${entity}: ${parts.join('; ')}` };
  }
  const kind = attribute === 'intro_offer' ? 'Offer' : 'Price';
  return { kind, importance: 'medium', summary: `${entity}: ${LABELS[attribute] ?? attribute} ${oldV ?? 'not listed'} → ${newV ?? 'not listed'}` };
}

// prev / next: { layout, facts: Map(entity -> Map(attribute -> value)) }
export function diff(prev, next, source = 'pricing') {
  const out = [];
  const push = (entity, attribute, oldV, newV, d) => d && out.push({ entity, attribute, oldV: oldV ?? null, newV: newV ?? null, ...d });
  for (const entity of new Set([...prev.facts.keys(), ...next.facts.keys()])) {
    const a = prev.facts.get(entity), b = next.facts.get(entity);
    if (source === 'pricing' && (!a || !b)) {
      const price = (a ?? b).get('monthly_price');
      const at = price ? ` (${rupees(price)}/month)` : '';
      // If the page was redesigned at the same time, the plan may have existed
      // all along without a visible price, so say so and lower the importance.
      const redesigned = prev.layout !== next.layout;
      const note = redesigned ? ' - page was redesigned too, so this may not be a real change' : '';
      push(entity, 'plan', a && 'listed', b && 'listed', {
        kind: 'Plan', importance: redesigned ? 'medium' : 'high',
        summary: `${b ? 'New plan listed' : 'Plan no longer listed'}: ${entity}${at}${note}`,
      });
      continue;
    }
    if (!a || !b) continue;
    for (const attribute of new Set([...a.keys(), ...b.keys()])) {
      if (IGNORE.has(attribute)) continue;
      const oldV = a.get(attribute), newV = b.get(attribute);
      if (oldV === newV) continue;
      // After a page redesign only the monthly price is safe to compare.
      if (prev.layout !== next.layout && attribute !== 'monthly_price') continue;
      push(entity, attribute, oldV, newV, describe(entity, attribute, oldV, newV));
    }
  }
  return out;
}

// Recomputes the whole change log from stored visits, so it is always consistent
// no matter in which order the history and today's data were loaded.
export function rebuildChanges(db) {
  const factsOf = db.prepare('SELECT entity, attribute, value FROM facts WHERE snapshot_id = ? ORDER BY rowid');
  const insert = db.prepare('INSERT INTO changes VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  transaction(db, () => {
    db.exec('DELETE FROM changes');
    const last = new Map();
    for (const s of db.prepare('SELECT * FROM snapshots WHERE ok = 1 ORDER BY captured_at, id').all()) {
      const facts = new Map();
      for (const f of factsOf.all(s.id)) {
        if (!facts.has(f.entity)) facts.set(f.entity, new Map());
        facts.get(f.entity).set(f.attribute, f.value);
      }
      const key = `${s.company}|${s.source}`, prev = last.get(key), next = { ...s, facts };
      if (prev) {
        for (const c of diff(prev, next, s.source)) {
          insert.run(s.id, s.company, s.source, prev.captured_at, s.captured_at, c.entity, c.attribute, c.kind, c.importance, c.oldV, c.newV, c.summary);
        }
      }
      last.set(key, next);
    }
  });
}
