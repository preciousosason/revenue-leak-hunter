import { Resend } from "resend";

import {
    clientReplyEmailTemplate,
    clientWelcomeEmailTemplate,
    clientCustomEmailTemplate,
    authVerificationEmailTemplate
} from "./templates.js";

const DEFAULT_FROM = "Leakendia <notifications@leakendia.com>";
const DEFAULT_REPLY_TO = "precious@leakendia.com";
const DEFAULT_PORTAL_URL = "https://leakendia.com/pages/portal/portal.html";
const DEFAULT_LOGO_URL = "https://leakendia.com/assets/brand/leakendia-email-mark.jpg";

function cleanEmail(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function isBasicEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function config(env) {
    return {
        portalUrl: String(env.CLIENT_PORTAL_URL || DEFAULT_PORTAL_URL).trim(),
        logoUrl: String(env.EMAIL_LOGO_URL || DEFAULT_LOGO_URL).trim(),
        from: String(env.EMAIL_FROM || DEFAULT_FROM).trim(),
        replyTo: String(env.EMAIL_REPLY_TO || DEFAULT_REPLY_TO).trim()
    };
}

async function deliver(env, { email, subject, html, text, idempotencyKey }) {
    if (!env?.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not configured.");

    const recipient = cleanEmail(email);
    if (!isBasicEmail(recipient)) throw new Error("Client email address is invalid.");

    const resend = new Resend(env.RESEND_API_KEY);
    const { from, replyTo } = config(env);
    const payload = { from, to: recipient, subject, html, text };
    if (replyTo) payload.replyTo = replyTo;

    const { data, error } = await resend.emails.send(
        payload,
        idempotencyKey ? { idempotencyKey } : undefined
    );

    if (error) throw new Error(error.message || "Resend rejected the email.");
    return data;
}

export async function sendClientReplyNotification(env, { email, name = "", notificationId }) {
    const { portalUrl, logoUrl } = config(env);
    const template = clientReplyEmailTemplate({ name, portalUrl, logoUrl });
    return deliver(env, {
        email,
        subject: "Your investigation just moved forward.",
        ...template,
        idempotencyKey: notificationId ? `reply-notification/${notificationId}` : undefined
    });
}

export async function sendClientWelcomeNotification(env, { email, name = "", notificationId }) {
    const { portalUrl, logoUrl } = config(env);
    const template = clientWelcomeEmailTemplate({ name, portalUrl, logoUrl });
    return deliver(env, {
        email,
        subject: "Welcome to Leakendia. Your investigation starts here.",
        ...template,
        idempotencyKey: notificationId ? `welcome-notification/${notificationId}` : undefined
    });
}

export async function sendClientCustomNotification(env, { email, name = "", subject, message, notificationId }) {
    const cleanSubject = String(subject || "").trim();
    const cleanMessage = String(message || "").trim();
    if (!cleanSubject) throw new Error("Email subject is required.");
    if (!cleanMessage) throw new Error("Email message is required.");

    const { portalUrl, logoUrl } = config(env);
    const template = clientCustomEmailTemplate({ name, message: cleanMessage, portalUrl, logoUrl });
    return deliver(env, {
        email,
        subject: cleanSubject,
        ...template,
        idempotencyKey: notificationId ? `custom-notification/${notificationId}` : undefined
    });
}

// ============================================================
// SEND AUTHENTICATION VERIFICATION EMAIL
// ============================================================

export async function sendAuthVerificationEmail(
    env,
    {
        email,
        code,
        challengeId,
        expiresMinutes = 10
    }
) {

    if (!/^\d{6}$/.test(String(code))) {

        throw new Error(
            "Invalid authentication verification code."
        );

    }

    if (!challengeId) {

        throw new Error(
            "Authentication challenge ID is required."
        );

    }

    const { logoUrl } = config(env);

    const template = authVerificationEmailTemplate({

        code,

        expiresMinutes,

        logoUrl

    });

    return deliver(env, {

        email,

        subject: "Your Leakendia verification code",

        ...template,

        idempotencyKey:
            `auth-verification/${challengeId}`

    });

}

function escapeEmailHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[char]);
}

export async function sendAdminRequestAlert(env, {
    notificationId,
    recipientEmail,
    orderReference,
    customerName,
    customerEmail,
    business,
    website,
    requirements,
    items = [],
    createdAt
}) {
    const rows = items.map(item => `
        <tr>
            <td style="padding:12px;border-bottom:1px solid #252a34">
                ${escapeEmailHtml(item.service_title)}
                <br><small>${escapeEmailHtml(item.offer_name)}</small>
            </td>
            <td style="padding:12px;border-bottom:1px solid #252a34">
                ${escapeEmailHtml(item.quantity)}
            </td>
        </tr>
    `).join('');

    const ref = escapeEmailHtml(orderReference);
    const name = escapeEmailHtml(customerName || 'Customer');
    const requirementsText = escapeEmailHtml(
        requirements || 'No additional requirements supplied.'
    );

    const html = `
      <div style="background:#101116;padding:32px;font-family:Arial,sans-serif;color:#f5f5f5">
        <div style="max-width:640px;margin:auto;background:#181a22;padding:28px;border:1px solid #30333d;border-radius:14px">
          <p style="color:#ff5148;font-weight:bold;letter-spacing:2px">LEAKENDIA</p>
          <h1 style="font-size:25px">New service request</h1>
          <p>A customer has submitted a new service request.</p>
          <div style="padding:16px;background:#222530;border-radius:10px;margin:20px 0">
            <p style="color:#aeb4c2;margin:0 0 6px">Request reference</p>
            <strong style="font-size:20px">${ref}</strong>
          </div>
          <h3>Customer</h3>
          <p>${name}<br>${escapeEmailHtml(customerEmail)}</p>
          <p><strong>Business:</strong> ${escapeEmailHtml(business || 'Not provided')}</p>
          <p><strong>Website:</strong> ${escapeEmailHtml(website || 'Not provided')}</p>
          <h3>Selected services</h3>
          <table style="width:100%;border-collapse:collapse">
            ${rows || '<tr><td>No service items found.</td></tr>'}
          </table>
          <h3>Requirements</h3>
          <p style="white-space:pre-wrap;line-height:1.6">${requirementsText}</p>
          <p style="color:#9299a8;font-size:12px">Submitted: ${escapeEmailHtml(createdAt || '')}</p>
          <p style="margin-top:28px">
            <a href="https://leakendia.com/pages/admin/index.html"
               style="background:#ff3b30;color:white;padding:12px 18px;text-decoration:none;border-radius:8px;font-weight:bold">
               Open admin dashboard
            </a>
          </p>
        </div>
      </div>`;

    const text = [
        `New Leakendia service request: ${orderReference}`,
        `Customer: ${customerName || 'Customer'} (${customerEmail || ''})`,
        `Business: ${business || 'Not provided'}`,
        `Website: ${website || 'Not provided'}`,
        `Requirements: ${requirements || 'None supplied'}`,
        ...items.map(item =>
            `${item.service_title} / ${item.offer_name} / Qty ${item.quantity}`
        )
    ].join('\n');

    return deliver(env, {
        email: recipientEmail || env.ADMIN_REQUEST_EMAIL || 'precious@leakendia.com',
        subject: `New service request: ${orderReference}`,
        html,
        text,
        idempotencyKey: `admin-service-request/${notificationId}`
    });
}
