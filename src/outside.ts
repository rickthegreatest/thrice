/** Everything that leaves the building: Slack and email. Both optional. */
import { config } from './config.ts';
import { one, type Row } from './db.ts';

const post = (url: string, init: RequestInit) => fetch(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), ...init });

export const isSlackUrl = (u: string) => /^https:\/\/hooks\.slack\.com\/(services|workflows|triggers)\/[\w/-]+$/.test(u);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function slackMessage(a: Row) {
  return {
    text: esc(a.question),
    blocks: [
      { type: 'section', text: { type: 'mrkdwn', text: `*${esc(a.question)}*\n${esc(a.project)} · ${esc(a.topic)}` },
        accessory: { type: 'button', text: { type: 'plain_text', text: 'Answer' }, url: `${config.baseUrl}/app#${a.id}` } },
    ],
  };
}
export async function tellSlack(a: Row) {
  const url = one(`SELECT slack_url FROM workspaces WHERE id=?`, a.ws)?.slack_url;
  if (!url) return;
  try {
    const r = await post(url, { headers: { 'content-type': 'application/json' }, body: JSON.stringify(slackMessage(a)) });
    if (!r.ok) console.warn('Slack said', r.status);
  } catch (e) { console.warn('Slack unreachable:', (e as Error).message); }
}

export async function sendMail(to: string, subject: string, text: string) {
  if (!config.mail.key) { console.log(`[mail not set up] to ${to}: ${subject}\n${text}`); return; }
  const r = await post(config.mail.url, {
    headers: { 'content-type': 'application/json', authorization: `Bearer ${config.mail.key}` },
    body: JSON.stringify({ from: config.mail.from, to, subject, text }),
  });
  if (!r.ok) console.error('Mail failed', r.status);
}
