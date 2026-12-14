// STEP 5b - ALERT: send new high/medium changes to Slack, Teams or similar.
// Off unless the ALERT_WEBHOOK_URL environment variable is set.
export function alertText(changes, names) {
  const important = changes.filter((c) => c.importance !== 'low');
  if (!important.length) return null;
  return [`Competitor update: ${important.length} change${important.length > 1 ? 's' : ''} found`,
    ...important.map((c) => `• [${names[c.company]}] ${c.summary}`)].join('\n');
}

export async function sendAlert(text, webhook = process.env.ALERT_WEBHOOK_URL) {
  if (!text || !webhook) return false;
  const res = await fetch(webhook, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Alert was not accepted: HTTP ${res.status}`);
  return true;
}
