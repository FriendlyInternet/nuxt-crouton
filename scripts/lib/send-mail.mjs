/**
 * send-mail.mjs — one Resend mail, shared by key-canary-notify.mjs (#5503) and job-watch.mjs (#5755).
 * Moved here from key-canary-notify.mjs so both scripts send the same way.
 *
 * `env` carries RESEND_API_KEY, EMAIL_FROM and EMAIL_TO (comma-separated).
 */

/** Send the mail. → null when Resend accepted it, else the reason it was not sent. */
export async function sendMail(d, env, fetchFn) {
  const { RESEND_API_KEY: key, EMAIL_FROM: from, EMAIL_TO: to } = env
  if (!key || !from || !to) return 'RESEND_API_KEY / RESEND_FROM / DIGEST_REPORT_EMAIL not set — the alert was not mailed'
  try {
    const res = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: to.split(',').map((s) => s.trim()).filter(Boolean), subject: d.subject, text: d.text }),
    })
    return res?.ok ? null : `mail send answered HTTP ${res?.status}`
  } catch (e) {
    return `mail send failed (${e.message})`
  }
}
