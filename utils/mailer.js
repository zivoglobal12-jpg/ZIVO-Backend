const nodemailer = require('nodemailer');

let transporter = null;

function getTransporter() {
  if (!process.env.SMTP_HOST || !process.env.SMTP_USER) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT, 10) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function wrapShell(title, bodyHtml) {
  return `<!DOCTYPE html>
<html><body style="margin:0;background:#f6f5f2;font-family:Georgia,'Times New Roman',serif;color:#1c1917;">
  <div style="max-width:600px;margin:0 auto;padding:32px 24px;">
    <div style="font-size:13px;letter-spacing:.32em;text-transform:uppercase;color:#a8873c;margin-bottom:20px;">KALIVO</div>
    <h1 style="font-size:24px;line-height:1.3;margin:0 0 16px;">${escapeHtml(title)}</h1>
    <div style="font-size:15px;line-height:1.7;color:#3f3f3e;">${bodyHtml}</div>
    <div style="margin-top:32px;padding-top:16px;border-top:1px solid #e2e0da;font-size:12px;color:#78716c;">
      This message was sent from Kalivo, a curated art marketplace.
    </div>
  </div>
</body></html>`;
}

/**
 * Best-effort notification mail. A mail outage must not fail an order or reject
 * an offer, so failures are logged and reported to the caller instead of
 * throwing; the persisted record remains the source of truth either way.
 */
async function sendMail({ to, subject, title, html, text }) {
  if (!to) return { delivered: false, reason: 'no_recipient' };
  const mail = getTransporter();
  if (!mail) {
    console.warn(`[mailer] SMTP is not configured; skipped "${subject}" to ${to}`);
    return { delivered: false, reason: 'smtp_not_configured' };
  }
  try {
    await mail.sendMail({
      from: process.env.SMTP_FROM || 'Kalivo <no-reply@kalivo.in>',
      to,
      subject,
      html: wrapShell(title || subject, html || text || ''),
      text,
    });
    return { delivered: true };
  } catch (error) {
    console.error(`[mailer] Failed to send "${subject}" to ${to}:`, error.message);
    return { delivered: false, reason: 'send_failed' };
  }
}

module.exports = { escapeHtml, sendMail, wrapShell };
