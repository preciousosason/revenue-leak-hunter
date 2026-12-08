import { Resend } from 'resend';

function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
}

export async function sendOperationalAlertEmail(env, { email, subject, message, notificationId }) {
    if (!env?.RESEND_API_KEY) throw new Error('RESEND_API_KEY is not configured.');
    const recipient = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) throw new Error('Admin notification recipient is invalid.');
    const safeSubject = String(subject || 'Leakendia operational alert').slice(0, 180);
    const safeMessage = String(message || '').slice(0, 5000);
    const html = `<!doctype html><html><body style="margin:0;background:#101116;color:#f5f5f5;font:15px Arial,sans-serif;padding:32px"><main style="max-width:620px;margin:auto;background:#191b23;border:1px solid #30333d;border-radius:14px;padding:28px"><p style="color:#ff5148;font-weight:bold;letter-spacing:2px">LEAKENDIA / OPERATIONS</p><h1 style="font-size:24px">${escapeHTML(safeSubject)}</h1><p style="line-height:1.7;white-space:pre-wrap">${escapeHTML(safeMessage)}</p><p><a href="https://leakendia.com/pages/admin/index.html" style="display:inline-block;background:#ff3b30;color:white;padding:12px 18px;border-radius:8px;text-decoration:none">Open admin workspace</a></p></main></body></html>`;
    const resend = new Resend(env.RESEND_API_KEY);
    const { data, error } = await resend.emails.send({
        from: String(env.EMAIL_FROM || 'Leakendia <notifications@leakendia.com>'),
        to: recipient,
        replyTo: String(env.EMAIL_REPLY_TO || 'precious@leakendia.com'),
        subject: safeSubject,
        html,
        text: `${safeSubject}\n\n${safeMessage}\n\nOpen admin workspace: https://leakendia.com/pages/admin/index.html`
    }, { idempotencyKey: `operational-alert/${notificationId}` });
    if (error) throw new Error(error.message || 'Resend rejected the operational alert.');
    return data;
}
