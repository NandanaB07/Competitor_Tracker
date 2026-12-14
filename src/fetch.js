// STEP 1 - COLLECT: download a public page, retrying if the site hiccups.
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  'Accept-Language': 'en-IN,en;q=0.9',
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchText(url, { tries = 3, timeoutMs = 45000, waitMs = 3000 } = {}) {
  let lastError;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      lastError = err;
      if (i < tries) await sleep(waitMs * i);
    }
  }
  throw new Error(`Could not download page after ${tries} tries: ${lastError.message}`);
}
