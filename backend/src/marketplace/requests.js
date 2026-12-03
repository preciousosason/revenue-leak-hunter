
import { authenticateCustomer } from '../auth/sessions.js';
import { authenticateAdmin } from '../utils/auth.js';
import {
    assertTrustedHost,
    assertSameOrigin,
    readAuthJSON,
    authJSON
} from '../auth/security.js';
import { json } from '../utils/response.js';

const base = '/api/marketplace/requests';

const listSQL = `
    SELECT
        id,
        order_reference,
        conversation_id,
        requirements,
        status,
        created_at,
        updated_at
    FROM service_requests
    WHERE client_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 100
`;

async function list(db, clientId) {
    const rows = (
        await db.prepare(listSQL).bind(clientId).all()
    ).results || [];

    for (const row of rows) {
        row.items = (
            await db.prepare(`
                SELECT
                    offer_id,
                    service_title,
                    offer_name,
                    model,
                    price_minor,
                    currency,
                    quantity
                FROM service_request_items
                WHERE request_id = ?
                ORDER BY service_title
            `).bind(row.id).all()
        ).results || [];
    }

    return rows;
}

async function getRequest(db, requestId, clientId) {
    const row = await db.prepare(`
        SELECT
            id,
            order_reference,
            conversation_id,
            requirements,
            status,
            created_at,
            updated_at
        FROM service_requests
        WHERE id = ? AND client_id = ?
    `).bind(requestId, clientId).first();

    if (!row) return null;

    row.items = (
        await db.prepare(`
            SELECT
                offer_id,
                service_title,
                offer_name,
                model,
                price_minor,
                currency,
                quantity
            FROM service_request_items
            WHERE request_id = ?
            ORDER BY service_title
        `).bind(requestId).all()
    ).results || [];

    return row;
}

function makeOrderReference() {
    const date = new Date()
        .toISOString()
        .slice(0, 10)
        .replaceAll('-', '');

    const suffix = crypto.randomUUID()
        .replaceAll('-', '')
        .slice(0, 6)
        .toUpperCase();

    return `LEK-${date}-${suffix}`;
}

async function findSubmission(db, clientId, key) {
    return db.prepare(`
        SELECT id, order_reference, conversation_id, status, created_at
        FROM service_requests
        WHERE client_id = ? AND submission_key = ?
    `).bind(clientId, key).first();
}

async function findAdminRequest(db, requestId) {
    const row = await db.prepare(`
        SELECT
            r.id,
            r.order_reference,
            r.client_id,
            r.conversation_id,
            r.requirements,
            r.status,
            r.created_at,
            r.updated_at,
            c.name AS customer_name,
            c.email AS customer_email,
            c.business AS customer_business,
            c.website AS customer_website
        FROM service_requests r
        JOIN clients c ON c.id = r.client_id
        WHERE r.id = ?
    `).bind(requestId).first();

    if (!row) return null;

    row.items = (
        await db.prepare(`
            SELECT
                offer_id,
                service_title,
                offer_name,
                model,
                price_minor,
                currency,
                quantity
            FROM service_request_items
            WHERE request_id = ?
            ORDER BY service_title
        `).bind(requestId).all()
    ).results || [];

    return row;
}

export async function handleRequests(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    const db = env.DB;

    // Admin: retrieve one request with its customer and item details.
    const adminDetail = path.match(
        /^\/api\/admin\/customer-requests\/([\w-]{1,128})$/
    );

    if (adminDetail) {
        if (!await authenticateAdmin(request, env)) {
            return json({ success: false, error: 'Unauthorized' }, 401);
        }

        if (method !== 'GET') {
            return json({ success: false, error: 'Method not allowed' }, 405);
        }

        try {
            const row = await findAdminRequest(db, adminDetail[1]);

            if (!row) {
                return json({ success: false, error: 'Request not found' }, 404);
            }

            const response = json({ success: true, request: row });
            response.headers.set('Cache-Control', 'no-store');
            return response;
        } catch (error) {
            console.error('Admin request detail error:', error);
            return json({ success: false, error: 'Unable to load request' }, 500);
        }
    }

    if (path !== base && !path.startsWith(base + '/')) {
        return null;
    }

    try {
        assertTrustedHost(request, env);

        if (!['GET', 'HEAD'].includes(method)) {
            assertSameOrigin(request, env);
        }

        const customer = await authenticateCustomer(request, env);

        if (!customer) {
            return authJSON({ success: false, error: 'Sign in required' }, 401);
        }

        const clientId = customer.client_id;

        if (path === base && method === 'GET') {
            const response = authJSON({
                success: true,
                requests: await list(db, clientId)
            });

            response.headers.set('Cache-Control', 'no-store');
            return response;
        }

        // Customer: retrieve one request, scoped to their own account.
        const detailMatch = path.match(
            /^\/api\/marketplace\/requests\/([\w-]{1,128})$/
        );

        if (detailMatch && method === 'GET') {
            const row = await getRequest(db, detailMatch[1], clientId);

            if (!row) {
                return authJSON({ success: false, error: 'Request not found' }, 404);
            }

            const response = authJSON({ success: true, request: row });
            response.headers.set('Cache-Control', 'no-store');
            return response;
        }

        if (path === base && method === 'POST') {
            const body = await readAuthJSON(request);
            const key = body.submissionKey;
            const requirements = typeof body.requirements === 'string'
                ? body.requirements.trim()
                : '';

            if (
                typeof key !== 'string' ||
                !/^[\w-]{16,100}$/.test(key) ||
                requirements.length > 5000
            ) {
                return authJSON({ success: false, error: 'Invalid request' }, 400);
            }

            // Idempotency: return the original confirmation, never create a
            // second request for the same customer and submission key.
            let existing = await findSubmission(db, clientId, key);

            if (existing) {
                return authJSON({
                    success: true,
                    duplicate: true,
                    request: existing
                });
            }

            const requestId = crypto.randomUUID();
            const conversationId = crypto.randomUUID();
            const orderReference = makeOrderReference();

            const validCart = `
                EXISTS(
                    SELECT 1
                    FROM customer_cart_items
                    WHERE client_id = ?
                )
                AND NOT EXISTS(
                    SELECT 1
                    FROM customer_cart_items c
                    LEFT JOIN marketplace_offers o ON o.id = c.offer_id
                    LEFT JOIN marketplace_services s ON s.id = o.service_id
                    WHERE c.client_id = ?
                    AND (
                        o.id IS NULL
                        OR o.active <> 1
                        OR s.status <> 'published'
                    )
                )
                AND (
                    SELECT COUNT(*)
                    FROM customer_cart_items
                    WHERE client_id = ?
                ) <= 50
            `;

            try {
                await db.batch([
                    db.prepare(`
                        INSERT INTO conversations (
                            id, client_id, subject, status
                        )
                        SELECT ?, ?, ?, 'open'
                        WHERE ${validCart}
                    `).bind(
                        conversationId,
                        clientId,
                        `Service request ${orderReference}`,
                        clientId,
                        clientId,
                        clientId
                    ),

                    db.prepare(`
                        INSERT INTO service_requests (
                            id,
                            client_id,
                            conversation_id,
                            submission_key,
                            requirements,
                            order_reference
                        )
                        SELECT ?, ?, ?, ?, ?, ?
                        WHERE EXISTS (
                            SELECT 1 FROM conversations WHERE id = ?
                        )
                    `).bind(
                        requestId,
                        clientId,
                        conversationId,
                        key,
                        requirements,
                        orderReference,
                        conversationId
                    ),

                    db.prepare(`
                        INSERT INTO service_request_items (
                            request_id,
                            offer_id,
                            service_title,
                            offer_name,
                            model,
                            price_minor,
                            currency,
                            quantity
                        )
                        SELECT
                            ?,
                            o.id,
                            s.title,
                            o.name,
                            o.model,
                            o.price_minor,
                            o.currency,
                            c.quantity
                        FROM customer_cart_items c
                        JOIN marketplace_offers o ON o.id = c.offer_id
                        JOIN marketplace_services s ON s.id = o.service_id
                        WHERE c.client_id = ?
                        AND EXISTS (
                            SELECT 1 FROM service_requests WHERE id = ?
                        )
                    `).bind(requestId, clientId, requestId),

                    db.prepare(`
                        INSERT INTO messages (
                            id, conversation_id, sender_type, message
                        )
                        SELECT ?, ?, 'client', ?
                        WHERE EXISTS (
                            SELECT 1 FROM service_requests WHERE id = ?
                        )
                    `).bind(
                        crypto.randomUUID(),
                        conversationId,
                        requirements || 'Service consultation requested.',
                        requestId
                    ),

                    db.prepare(`
                        INSERT INTO notifications (
                            id, client_id, type, title, message
                        )
                        SELECT ?, ?, 'new_message', ?, ?
                        WHERE EXISTS (
                            SELECT 1 FROM service_requests WHERE id = ?
                        )
                    `).bind(
                        crypto.randomUUID(),
                        clientId,
                        'Service request received',
                        `Your request ${orderReference} has been submitted.`,
                        requestId
                    ),
db.prepare(`
    INSERT OR IGNORE INTO admin_request_email_outbox (
        id,
        request_id,
        recipient_email,
        status
    )
    SELECT ?, ?, ?, 'pending'
    WHERE EXISTS (
        SELECT 1 FROM service_requests WHERE id = ?
    )
`).bind(
    crypto.randomUUID(),
    requestId,
    env.ADMIN_REQUEST_EMAIL || 'precious@leakendia.com',
    requestId
),
                    db.prepare(`
                        DELETE FROM customer_cart_items
                        WHERE client_id = ?
                        AND EXISTS (
                            SELECT 1 FROM service_requests WHERE id = ?
                        )
                    `).bind(clientId, requestId)
                ]);
            } catch (error) {
                existing = await findSubmission(db, clientId, key);

                if (existing) {
                    return authJSON({
                        success: true,
                        duplicate: true,
                        request: existing
                    });
                }

                throw error;
            }

            const created = await findSubmission(db, clientId, key);

            if (!created) {
                return authJSON({
                    success: false,
                    error: 'Cart empty or contains unavailable offers. Review cart.'
                }, 409);
            }

            return authJSON({
                success: true,
                duplicate: false,
                request: created
            }, 201);
        }

        // Customer: messages belonging to their own request.
        const messageMatch = path.match(
            /^\/api\/marketplace\/requests\/([\w-]{1,128})\/messages$/
        );

        if (messageMatch) {
            const row = await db.prepare(`
                SELECT conversation_id
                FROM service_requests
                WHERE id = ? AND client_id = ?
            `).bind(messageMatch[1], clientId).first();

            if (!row) {
                return authJSON({ success: false, error: 'Not found' }, 404);
            }

            if (method === 'GET') {
                const messages = (
                    await db.prepare(`
                        SELECT id, sender_type, message, created_at
                        FROM messages
                        WHERE conversation_id = ?
                        ORDER BY created_at DESC, id DESC
                        LIMIT 100
                    `).bind(row.conversation_id).all()
                ).results || [];

                return authJSON({
                    success: true,
                    messages: messages.reverse()
                });
            }

            if (method === 'POST') {
                const body = await readAuthJSON(request);
                const message = typeof body.message === 'string'
                    ? body.message.trim()
                    : '';

                if (!message || message.length > 5000) {
                    return authJSON({ success: false, error: 'Invalid message' }, 400);
                }

                await db.batch([
                    db.prepare(`
                        INSERT INTO messages (
                            id, conversation_id, sender_type, message
                        )
                        VALUES (?, ?, 'client', ?)
                    `).bind(crypto.randomUUID(), row.conversation_id, message),

                    db.prepare(`
                        UPDATE conversations
                        SET updated_at = CURRENT_TIMESTAMP
                        WHERE id = ?
                    `).bind(row.conversation_id),

                    db.prepare(`
                        INSERT INTO notifications (
                            id, client_id, type, title, message
                        )
                        VALUES (?, ?, 'new_message', 'New Client Message', ?)
                    `).bind(
                        crypto.randomUUID(),
                        clientId,
                        `Service request ${messageMatch[1]}`
                    )
                ]);

                return authJSON({ success: true }, 201);
            }
        }

        return authJSON({
            success: false,
            error: 'Not found or method not allowed'
        }, 404);

    } catch (error) {
        console.error('Service request operation failed:', error);

        return authJSON({
            success: false,
            error: error.status
                ? error.message
                : 'Request operation unavailable'
        }, error.status || 500);
    }
}
