import { sendAdminRequestAlert } from '../email/email.js';

const MAX_ATTEMPTS = 8;
const BATCH_SIZE = 10;

export async function dispatchAdminRequestEmails(env) {
    const db = env.DB;
    const due = await db.prepare(`
        SELECT id
        FROM admin_request_email_outbox
        WHERE attempts < ?
          AND (
            (status IN ('pending', 'failed') AND next_attempt_at <= CURRENT_TIMESTAMP)
            OR (status = 'processing' AND locked_until < CURRENT_TIMESTAMP)
          )
        ORDER BY created_at ASC, id ASC
        LIMIT ?
    `).bind(MAX_ATTEMPTS, BATCH_SIZE).all();

    for (const job of due.results || []) {
        const lock = await db.prepare(`
            UPDATE admin_request_email_outbox
            SET status = 'processing',
                locked_until = datetime('now', '+5 minutes'),
                attempts = attempts + 1
            WHERE id = ?
              AND attempts < ?
              AND (
                (status IN ('pending', 'failed') AND next_attempt_at <= CURRENT_TIMESTAMP)
                OR (status = 'processing' AND locked_until < CURRENT_TIMESTAMP)
              )
        `).bind(job.id, MAX_ATTEMPTS).run();

        if (!(lock.meta?.changes > 0)) continue;

        try {
            const request = await db.prepare(`
                SELECT
                    o.id AS notification_id,
                    o.recipient_email,
                    r.id AS request_id,
                    r.order_reference,
                    r.requirements,
                    r.created_at,
                    c.name AS customer_name,
                    c.email AS customer_email,
                    c.business AS customer_business,
                    c.website AS customer_website
                FROM admin_request_email_outbox o
                JOIN service_requests r ON r.id = o.request_id
                JOIN clients c ON c.id = r.client_id
                WHERE o.id = ?
            `).bind(job.id).first();

            if (!request) throw new Error('Request/customer record not found.');

            const itemResult = await db.prepare(`
                SELECT service_title, offer_name, model, quantity
                FROM service_request_items
                WHERE request_id = ?
                ORDER BY service_title, offer_name
            `).bind(request.request_id).all();

            const result = await sendAdminRequestAlert(env, {
                notificationId: request.notification_id,
                recipientEmail: request.recipient_email,
                orderReference: request.order_reference,
                customerName: request.customer_name,
                customerEmail: request.customer_email,
                business: request.customer_business,
                website: request.customer_website,
                requirements: request.requirements,
                createdAt: request.created_at,
                items: itemResult.results || []
            });

            await db.prepare(`
                UPDATE admin_request_email_outbox
                SET status = 'sent',
                    provider_message_id = ?,
                    sent_at = CURRENT_TIMESTAMP,
                    locked_until = NULL,
                    last_error = NULL
                WHERE id = ? AND status = 'processing'
            `).bind(result?.id || null, job.id).run();
        } catch (error) {
            const current = await db.prepare(`
                SELECT attempts FROM admin_request_email_outbox WHERE id = ?
            `).bind(job.id).first();

            const attempts = Number(current?.attempts || MAX_ATTEMPTS);
            const delayMinutes = Math.min(1440, 5 * (2 ** Math.max(0, attempts - 1)));
            const message = String(error?.message || 'Email delivery failed.').slice(0, 1000);

            await db.prepare(`
                UPDATE admin_request_email_outbox
                SET status = 'failed',
                    next_attempt_at = datetime('now', ?),
                    locked_until = NULL,
                    last_error = ?
                WHERE id = ? AND status = 'processing'
            `).bind(`+${delayMinutes} minutes`, message, job.id).run();

            console.error('Admin request email delivery failed:', job.id, message);
        }
    }
}
