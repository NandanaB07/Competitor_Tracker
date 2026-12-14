// STEP 2 - PARSE: turn a messy web page into tidy facts.
//
// Every parser returns { layout, facts, news }
//   facts: [{ entity: 'Standard', attribute: 'monthly_price', value: '139' }, ...]
//   news:  [{ url, title, date, category }, ...]
// A parser THROWS when the page does not look right. That matters: an error page
// must be recorded as "failed", never as "the company removed all its plans".

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

const tidy = (s) => decode(s).replace(/[\s\u200b]+/g, ' ').trim();

// Reads a page as lines of visible text. Wording survives redesigns far better
// than CSS class names such as "sc-4f98817-4", which change on every release.
export function toLines(html) {
  return html
    .replace(/<(script|style|svg|noscript)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(p|div|li|h\d|tr|section|br|td|th|ul|table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .split('\n').map(tidy).filter(Boolean);
}

const toNumber = (s) => Number(s.replace(/,/g, ''));

function checkPlans(facts, company) {
  const prices = facts.filter((f) => f.attribute === 'monthly_price');
  const plans = new Set(facts.map((f) => f.entity));
  if (plans.size < 2) throw new Error(`${company}: found ${plans.size} plan(s), expected at least 2 - page broken or redesigned`);
  for (const p of prices) {
    if (!(p.value >= 10 && p.value <= 5000)) throw new Error(`${company}: unlikely price ${p.value} for ${p.entity}`);
  }
}

// ---------- Spotify pricing ----------
const OLD_PLAN = /^(Mini|Individual|Duo|Family|Student)$/;
const MONTHLY = /₹\s?([\d,]+)\s*(?:\/|per)\s*month/i;
const OFFER = /^(?:(?:₹\s?[\d,]+|Free) for|1 month free)\b/i;
const CARD_END = /^(Try |Get |View |Cancel anytime|Subscribe or|Discount for|Terms |Savings )/i;

export function spotifyPricing(html) {
  const lines = toLines(html);
  if (!lines.some((l) => l.includes('₹'))) throw new Error('Spotify: no rupee prices on the page');
  const modern = lines.some((l, i) => l === 'Premium' && /^[A-Z]\w+$/.test(lines[i + 1] ?? '') && /₹/.test(`${lines[i + 2]} ${lines[i + 3]}`));
  const found = new Map();
  const add = (entity, attribute, value) => {
    const key = `${entity}|${attribute}`;
    if (!found.has(key)) found.set(key, { entity, attribute, value: String(value) });
  };

  for (let i = 0; i < lines.length; i++) {
    // Modern cards read "Premium" / "Standard" / price, so a brand-new plan name
    // is picked up automatically. Older cards (before 2024) only had the plan name.
    const isPlan = modern ? lines[i - 1] === 'Premium' && /^[A-Z]\w+$/.test(lines[i]) : OLD_PLAN.test(lines[i]);
    if (!isPlan) continue;
    const plan = lines[i];
    const next = lines.slice(i + 1, i + 4);

    if (/^Pay once/.test(next[0] ?? '')) {
      for (const l of lines.slice(i + 2, i + 12)) {
        if (/^Continue/.test(l)) break;
        const m = l.match(/^₹\s?([\d,]+) for (\d+) (month|year)s?/);
        if (m) add(plan, `prepaid_${m[2]}_${m[3]}`, toNumber(m[1]));
      }
      continue;
    }

    const priceAt = next.slice(0, 2).findIndex((l) => MONTHLY.test(l));
    if (priceAt >= 0) {
      add(plan, 'monthly_price', toNumber(next[priceAt].match(MONTHLY)[1]));
      const offer = next.slice(0, priceAt).find((l) => OFFER.test(l))
        ?? (modern ? null : lines.slice(i - 2, i).find((l) => OFFER.test(l)));
      add(plan, 'intro_offer', offer ?? 'None');
      if (modern) {
        const features = [];
        for (const l of lines.slice(i + 2 + priceAt, i + 14)) {
          if (CARD_END.test(l)) break;
          features.push(l);
        }
        if (features.length) add(plan, 'features', features.join(' | '));
      }
    } else if (/₹/.test(next[0] ?? '')) {
      add(plan, 'one_time_price', next[0].replace(/\. .*$/, ''));
    }
  }
  const facts = [...found.values()];
  checkPlans(facts, 'Spotify');
  return { layout: modern ? 'cards' : 'classic', facts, news: [] };
}

// ---------- Netflix pricing ----------
export function netflixPricing(html) {
  const lines = toLines(html);
  if (!lines.some((l) => /Indian Rupee/i.test(l))) throw new Error('Netflix: page is not showing India prices');
  const facts = [];
  for (const l of lines) {
    const m = l.match(/^([A-Z][\w ]{2,30}?)\s*:\s*₹\s?([\d,]+)\s*INR\s*\/\s*month/);
    if (m) facts.push({ entity: m[1], attribute: 'monthly_price', value: String(toNumber(m[2])) });
  }
  let layout = 'list';
  if (!facts.length) {
    // Before 2023 this was a table: a row of plan names, then a row of prices.
    layout = 'table';
    const at = lines.findIndex((l) => /^Monthly cost/i.test(l));
    const prices = [];
    for (let i = at + 1; at >= 0 && /^₹/.test(lines[i] ?? ''); i++) prices.push(toNumber(lines[i].match(/[\d,]+/)[0]));
    const names = prices.length ? lines.slice(at - prices.length, at) : [];
    names.forEach((n, i) => facts.push({ entity: n, attribute: 'monthly_price', value: String(prices[i]) }));
  } else {
    const names = new Set(facts.map((f) => f.entity));
    let plan = null, features = [];
    const flush = () => { if (plan && features.length) facts.push({ entity: plan, attribute: 'features', value: features.join(' | ') }); features = []; };
    const start = lines.indexOf('Features');
    for (const l of start < 0 ? [] : lines.slice(start + 1)) {
      if (/^(Note:|Pricing)/.test(l)) break;
      if (names.has(l)) { flush(); plan = l; } else if (plan) features.push(l);
    }
    flush();
  }
  checkPlans(facts, 'Netflix');
  return { layout, facts, news: [] };
}

// ---------- App stores ----------
export function appStore(text) {
  const app = JSON.parse(text).results?.[0];
  if (!app?.version) throw new Error('App Store: app not found');
  const facts = [
    ['version', app.version],
    ['released', app.currentVersionReleaseDate?.slice(0, 10)],
    ['rating', app.averageUserRating?.toFixed(1)],
    ['rating_count', app.userRatingCount],
    ['release_notes', app.releaseNotes && tidy(app.releaseNotes)],
  ].filter(([, v]) => v !== undefined && v !== '').map(([attribute, v]) => ({ entity: 'iOS app', attribute, value: String(v) }));
  return { layout: 'api', facts, news: [] };
}

export function googlePlay(html) {
  const rating = html.match(/"ratingValue":"([\d.]+)","ratingCount":"(\d+)"/);
  const updated = html.match(/Updated on<\/div><div[^>]*>([^<]+)</);
  if (!rating && !updated) throw new Error('Google Play: rating and update date not found');
  const facts = [];
  const add = (attribute, value) => facts.push({ entity: 'Android app', attribute, value: String(value) });
  if (updated) add('released', isoDate(updated[1]));
  if (rating) { add('rating', Number(rating[1]).toFixed(1)); add('rating_count', rating[2]); }
  return { layout: 'web', facts, news: [] };
}

function isoDate(s) {
  const d = new Date(`${s} UTC`);
  return Number.isNaN(+d) ? s : d.toISOString().slice(0, 10);
}

// ---------- Newsrooms ----------
// Simple visible rules, checked top to bottom; first match wins.
const NEWS_RULES = [
  ['Company', /\b(organi[sz]ational|earnings|quarter(ly)?|ceo|cfo|board of directors|investors?|layoffs?)\b/i],
  ['Pricing & plans', /\b(pric(e|es|ing)|subscriptions?|premium (plans?|lite|standard|platinum|tier)|ad-supported|free tier)\b/i],
  ['Partnerships', /\b(partner(s|ed|ing|ship)?|teams? up|collaborat\w+|acqui(re|res|red|sition))\b/i],
  ['Product', /\b(features?|launch(es|ing)? (a |an |the )?(new )?(app|tool|experience)|app|AI|playlists?|lossless|rolling out|introducing|redesign\w*|new way|beta|wrapped)\b/i],
];
export function categorise(title, fallback = 'Content & other') {
  return NEWS_RULES.find(([, re]) => re.test(title))?.[0] ?? fallback;
}

export function rssNews(xml) {
  const tag = (s, t) => tidy((s.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, ''));
  const news = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => ({
    url: tag(item, 'link'), title: tag(item, 'title'),
    date: new Date(tag(item, 'pubDate')).toISOString().slice(0, 10), category: categorise(tag(item, 'title')),
  })).filter((n) => /^https:\/\//.test(n.url) && n.title);
  if (!news.length) throw new Error('News feed: no articles found');
  return { layout: 'rss', facts: [], news };
}

export function netflixNews(html) {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!json) throw new Error('Netflix newsroom: article data not found');
  const found = new Map();
  (function walk(o) {
    if (!o || typeof o !== 'object') return;
    if (o.slug && o.title && o.rawPublishedDate) {
      const own = (o.categories ?? []).map((c) => c.value);
      const url = `https://about.netflix.com/en/news/${encodeURIComponent(o.slug)}`;
      found.set(url, {
        url, title: tidy(o.title), date: o.rawPublishedDate.slice(0, 10),
        // Netflix labels its own articles; trust its "product" label first.
        category: own.includes('product') ? 'Product' : own.includes('entertainment') ? 'Content & other' : categorise(o.title),
      });
    }
    Object.values(o).forEach(walk);
  })(JSON.parse(json));
  if (!found.size) throw new Error('Netflix newsroom: no articles found');
  return { layout: 'next', facts: [], news: [...found.values()] };
}

export const parsers = { spotifyPricing, netflixPricing, appStore, googlePlay, rssNews, netflixNews };
