import { config } from './config.js';

// Operational alerts for IT (docs/vps-runbook.md, "Alerts"). Posted as JSON { text } to SYNC_ALERT_WEBHOOK_URL,
// which Slack, Microsoft Teams, Google Chat and most SMS/WhatsApp gateways accept. Without a URL the alert is
// only written to the log. Alerts carry problem codes and counts only, never patient data. Never throws.
export async function sendAlert(text) {
  const line = `[alert] ${text}`;
  console.warn(line);
  const url = config.alerts.webhookUrl;
  if (!url) return false;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `APH patient portal: ${text}` }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) console.warn(`[alert] webhook answered ${res.status}`);
    return res.ok;
  } catch (err) {
    console.warn(`[alert] webhook unreachable: ${err.message}`);
    return false;
  }
}
