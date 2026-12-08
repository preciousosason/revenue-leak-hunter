import { authenticateCustomer } from '../auth/sessions.js';
import { authenticateAdmin } from '../utils/auth.js';
import { assertTrustedHost, assertSameOrigin, authJSON, readAuthJSON } from '../auth/security.js';
import { sendClientCustomNotification } from '../email/email.js';
import { sendOperationalAlertEmail } from '../email/operational.js';
import { json } from '../utils/response.js';

const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 20;

export async function handleNotificationEngine(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/marketplace/notification-preferences') {
        try {
            assertTrustedHost(request, env);
            const customer = await authenticateCustomer(request, env);
            if (!customer) return authJSON({ success: false, error: 'Sign in required.' }, 401);
            if (request.method === 'GET') {
                const row = await env.DB.prepare(`SELECT email_enabled,updated_at FROM notification_preferences WHERE client_id=?`).bind(customer.client_id).first();
                return authJSON({ success: true, preferences: { email_enabled: row ? Boolean(row.email_enabled) : true, updated_at: row?.updated_at || null } });
            }
            if (request.method !== 'POST') return authJSON({ success: false, error: 'Method not allowed.' }, 405);
            assertSameOrigin(request, env);
            const body = await readAuthJSON(request);
            if (typeof body.email_enabled !== 'boolean') return authJSON({ success: false, error: 'email_enabled must be true or false.' }, 400);
            await env.DB.prepare(`INSERT INTO notification_preferences(client_id,email_enabled,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(client_id) DO UPDATE SET email_enabled=excluded.email_enabled,updated_at=CURRENT_TIMESTAMP`).bind(customer.client_id, body.email_enabled ? 1 : 0).run();
            return authJSON({ success: true, preferences: { email_enabled: body.email_enabled } });
        } catch (error) {
            return authJSON({ success: false, error: error.status ? error.message : 'Unable to update notification preferences.' }, error.status || 500);
        }
    }

    if (path === '/api/admin/notification-events' || path === '/api/admin/notification-events/read') {
        const admin = await authenticateAdmin(request, env);
        if (!admin) return json({ success: false, error: 'Admin authentication required.' }, 401);
        if (path.endsWith('/read')) {
            if (request.method !== 'POST') return json({ success: false, error: 'Method not allowed.' }, 405);
            let body;
            try { body = await request.json(); } catch { return json({ success: false, error: 'Invalid JSON.' }, 400); }
            const id = Number(body.id);
            if (!Number.isSafeInteger(id) || id < 1) return json({ success: false, error: 'Invalid notification ID.' }, 400);
            await env.DB.prepare('UPDATE admin_event_notifications SET read_at=COALESCE(read_at,CURRENT_TIMESTAMP) WHERE id=?').bind(id).run();
            return json({ success: true });
        }
        if (request.method !== 'GET') return json({ success: false, error: 'Method not allowed.' }, 405);
        const rows = await env.DB.prepare(`SELECT id,event_type AS type,title,detail AS message,related_type,related_id,client_id,created_at,read_at FROM admin_event_notifications ORDER BY created_at DESC,id DESC LIMIT 100`).all();
        const unread = await env.DB.prepare('SELECT COUNT(*) AS count FROM admin_event_notifications WHERE read_at IS NULL').first();
        return json({ success: true, notifications: rows.results || [], unread: Number(unread?.count || 0) });
    }
    return null;
}

export async function dispatchNotificationEmails(env) {
    if (!env?.DB) return;

    // Create one durable alert when the latest customer message has waited more than 30 minutes.
    await env.DB.prepare(`INSERT OR IGNORE INTO admin_event_notifications(event_key,event_type,title,detail,related_type,related_id,client_id)
        SELECT 'conversation-overdue:'||m.id,'overdue_reply','Customer waiting for a reply',c.name||' has been waiting more than 30 minutes for a response','conversation',conv.id,conv.client_id
        FROM messages m JOIN conversations conv ON conv.id=m.conversation_id JOIN clients c ON c.id=conv.client_id
        WHERE m.sender_type IN ('client','customer') AND m.created_at<=datetime('now','-30 minutes')
          AND NOT EXISTS (SELECT 1 FROM messages later WHERE later.conversation_id=m.conversation_id AND later.created_at>m.created_at AND later.sender_type='admin')
          AND NOT EXISTS (SELECT 1 FROM admin_event_notifications e WHERE e.event_key='conversation-overdue:'||m.id)`).run();

    if (!env.RESEND_API_KEY) return;

    // Turn admin events into email jobs using the configured recipient at runtime.
    const adminEmail = String(env.ADMIN_REQUEST_EMAIL || '').trim();
    if (adminEmail) {
        const events = await env.DB.prepare(`SELECT id,event_type,title,detail FROM admin_event_notifications WHERE created_at >= datetime('now','-14 days') AND event_type <> 'new_request' ORDER BY id DESC LIMIT 100`).all();
        for (const event of events.results || []) {
            await env.DB.prepare(`INSERT OR IGNORE INTO notification_email_outbox(id,recipient_email,recipient_name,subject,message,notification_kind,dedupe_key) VALUES(?,?,?,?,?,?,?)`)
                .bind(`mail-admin-event-${event.id}`, adminEmail, 'Leakendia Admin', event.title, event.detail, `admin_${event.event_type}`, `admin-event:${event.id}`).run();
        }
    }

    const due = await env.DB.prepare(`SELECT id FROM notification_email_outbox WHERE attempts < ? AND ((status IN ('pending','failed') AND next_attempt_at<=CURRENT_TIMESTAMP) OR (status='processing' AND locked_until<CURRENT_TIMESTAMP)) ORDER BY created_at,id LIMIT ?`).bind(MAX_ATTEMPTS, BATCH_SIZE).all();

    for (const job of due.results || []) {
        const lock = await env.DB.prepare(`UPDATE notification_email_outbox SET status='processing',locked_until=datetime('now','+5 minutes'),attempts=attempts+1 WHERE id=? AND attempts<? AND ((status IN ('pending','failed') AND next_attempt_at<=CURRENT_TIMESTAMP) OR (status='processing' AND locked_until<CURRENT_TIMESTAMP))`).bind(job.id, MAX_ATTEMPTS).run();
        if (!(lock.meta?.changes > 0)) continue;
        try {
            const row = await env.DB.prepare(`SELECT id,client_id,recipient_email,recipient_name,subject,message FROM notification_email_outbox WHERE id=? AND status='processing'`).bind(job.id).first();
            if (!row) throw new Error('Notification outbox record not found.');
            const result = row.client_id
                ? await sendClientCustomNotification(env, { email: row.recipient_email, name: row.recipient_name || 'Customer', subject: row.subject, message: row.message, notificationId: row.id })
                : await sendOperationalAlertEmail(env, { email: row.recipient_email, subject: row.subject, message: row.message, notificationId: row.id });
            await env.DB.prepare(`UPDATE notification_email_outbox SET status='sent',provider_message_id=?,sent_at=CURRENT_TIMESTAMP,locked_until=NULL,last_error=NULL WHERE id=? AND status='processing'`).bind(result?.id || null, job.id).run();
        } catch (error) {
            const current = await env.DB.prepare('SELECT attempts FROM notification_email_outbox WHERE id=?').bind(job.id).first();
            const attempts = Number(current?.attempts || MAX_ATTEMPTS);
            const delay = Math.min(1440, 5 * (2 ** Math.max(0, attempts - 1)));
            const status = attempts >= MAX_ATTEMPTS ? 'dead' : 'failed';
            await env.DB.prepare(`UPDATE notification_email_outbox SET status=?,next_attempt_at=datetime('now',?),locked_until=NULL,last_error=? WHERE id=? AND status='processing'`).bind(status, `+${delay} minutes`, String(error?.message || 'Email delivery failed.').slice(0,1000), job.id).run();
            console.error('Notification email delivery failed:', job.id, error?.message || error);
        }
    }
}
