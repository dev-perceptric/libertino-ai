import type { Logger } from './logger.js';

export type Email = { to: string; subject: string; text: string; html: string };

export type Mailer = { send(email: Email): Promise<void> };

const RESEND_URL = 'https://api.resend.com/emails';
const FROM = 'Libertino <hello@libertino.chat>';
const SEND_TIMEOUT_MS = 10_000;

// Sends through Resend. A failure logs a status code only: never the address or the email itself.
export const createResendMailer = (apiKey: string, logger: Logger, fetcher: typeof fetch = fetch): Mailer => ({
  async send(email) {
    const res = await fetcher(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!res.ok) {
      logger.error({ msg: 'email not sent', code: 'email_failed', status: res.status });
      throw new Error('email_failed');
    }
  },
});

const HTML_ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

// Matches any one character that HTML gives a meaning to: "<" in "a<b" matches; "a" in "abc" does not.
// Try it: https://regex101.com/?regex=%5B%26%3C%3E%22%5D&testString=a%3Cb%20%26%20%22c%22
const HTML_SPECIAL = /[&<>"]/g;

const escapeHtml = (value: string) => value.replace(HTML_SPECIAL, (char) => HTML_ENTITIES[char] ?? char);

// One plain layout for every account email: a short note and one button.
const layout = (lines: string[], button: { label: string; url: string }, footer: string): string => {
  const url = escapeHtml(button.url);
  const body = lines.map((line) => `<p style="margin:0 0 16px">${escapeHtml(line)}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#fbfaf6;font-family:Inter,Arial,sans-serif;color:#1c1a15">
<div style="max-width:480px;margin:0 auto;padding:40px 24px">
<p style="font:400 26px/1.2 Georgia,serif;margin:0 0 28px">libertino</p>
<div style="font-size:16px;line-height:1.55">${body}</div>
<p style="margin:28px 0"><a href="${url}" style="display:inline-block;background:#2e7396;color:#fff;text-decoration:none;padding:13px 22px;border-radius:999px;font-weight:600">${escapeHtml(button.label)}</a></p>
<p style="font-size:13px;line-height:1.5;color:#56524a;margin:0 0 8px">If the button doesn't work, paste this link into your browser:<br><a href="${url}" style="color:#2e7396;word-break:break-all">${url}</a></p>
<p style="font-size:13px;line-height:1.5;color:#56524a;margin:24px 0 0">${escapeHtml(footer)}</p>
</div></body></html>`;
};

export const verifyEmail = (to: string, name: string, url: string): Email => {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const lines = [hello, 'Thanks for signing up for Libertino. Tap the button below to confirm your email and finish setting up your account.'];
  const footer = "This link works for 24 hours. If you didn't sign up, you can ignore this email.";
  return {
    to,
    subject: 'Confirm your email for Libertino',
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'Confirm my email', url }, footer),
  };
};

export const resetPasswordEmail = (to: string, name: string, url: string): Email => {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const lines = [hello, 'Someone asked to reset the password for your Libertino account. Tap the button below to pick a new one.'];
  const footer = "This link works for 1 hour. If you didn't ask for this, you can ignore this email. Your password stays the same.";
  return {
    to,
    subject: 'Reset your Libertino password',
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'Pick a new password', url }, footer),
  };
};

export const teamInviteEmail = (to: string, ownerName: string, url: string): Email => {
  const who = ownerName || 'A colleague';
  const lines = [
    'Hi,',
    `${who} added you to their Libertino Team plan. That gives you unlimited visit notes.`,
    'Sign up or log in with this email address to start.',
  ];
  const footer = "If you weren't expecting this, you can ignore this email.";
  return {
    to,
    subject: `${who} added you to Libertino`,
    text: `${lines.join('\n\n')}\n\n${url}\n\n${footer}`,
    html: layout(lines, { label: 'Open Libertino', url }, footer),
  };
};
