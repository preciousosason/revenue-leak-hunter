
import { authenticateCustomer } from '../auth/sessions.js';
import { authenticateAdmin } from '../utils/auth.js';
import {
    assertTrustedHost,
    assertSameOrigin,
    readAuthJSON,
    authJSON
} from '../auth/security.js';
import { json } from '../utils/response.js';

const base = '/api/marketplace/quotations';

const money = value =>
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 100000000000;

async function list(db, where, id) {
    const rows = (
        await db.prepare(`
            SELECT
                q.*,
                q.subtotal_minor - q.discount_minor AS total_minor,
                r.order_reference
            FROM quotations q
            JOIN service_requests r ON r.id = q.request_id
            WHERE ${where} = ?
            ORDER BY q.created_at DESC, q.revision DESC
            LIMIT 100
        `).bind(id).all()
    ).results || [];

    for (const quotation of rows) {
        quotation.items = (
            await db.prepare(`
                SELECT description, quantity, unit_minor
                FROM quotation_items
                WHERE quotation_id = ?
                ORDER BY position
            `).bind(quotation.id).all()
        ).results || [];
    }

    return rows;
}

export async function handleQuotations(request, env) {
    const path = new URL(request.url).pathname;
    const method = request.method;
    const db = env.DB;

    const admin = path.match(
        /^\/api\/admin\/request-quotations\/([\w-]{1,128})$/
    );

    if (
        !admin &&
        path !== base &&
        !path.startsWith(base + '/')
    ) {
        return null;
    }

    const reply = admin ? json : authJSON;

    const fail = (error, status = 400) =>
        reply({ success: false, error }, status);

    try {
        if (admin) {
            if (!await authenticateAdmin(request, env)) {
                return fail('Unauthorized', 401);
            }

            const requestId = admin[1];

            if (method === 'GET') {
                return reply({
                    success: true,
                    quotations: await list(db, 'q.request_id', requestId)
                });
            }

            if (method !== 'POST') {
                return fail('Method not allowed', 405);
            }

            const serviceRequest = await db.prepare(`
                SELECT id, client_id, status, order_reference
                FROM service_requests
                WHERE id = ?
            `).bind(requestId).first();

            if (!serviceRequest) {
                return fail('Request not found', 404);
            }

            if (['closed', 'cancelled'].includes(serviceRequest.status)) {
                return fail('Request is closed', 409);
            }

            if (await db.prepare(`
                SELECT id
                FROM quotations
                WHERE request_id = ?
                AND status = 'accepted'
            `).bind(requestId).first()) {
                return fail('An accepted quotation already exists', 409);
            }

            const body = await readAuthJSON(request);

            const items = body.items;
            const currency = body.currency;
            const terms = body.terms;
            const discount = body.discountMinor;
            const deposit = body.depositMinor;
            const days = body.validDays;

            if (
                !Array.isArray(items) ||
                items.length < 1 ||
                items.length > 30 ||
                !['USD', 'NGN', 'GBP', 'EUR'].includes(currency) ||
                typeof terms !== 'string' ||
                terms.length > 4000 ||
                !money(discount) ||
                !money(deposit) ||
                !Number.isInteger(days) ||
                days < 1 ||
                days > 90
            ) {
                return fail('Invalid quotation fields');
            }

            let subtotal = 0;

            for (const item of items) {
                if (
                    !item ||
                    typeof item.description !== 'string' ||
                    !item.description.trim() ||
                    item.description.length > 300 ||
                    !Number.isInteger(item.quantity) ||
                    item.quantity < 1 ||
                    item.quantity > 100 ||
                    !money(item.unitMinor)
                ) {
                    return fail('Invalid quotation item');
                }

                subtotal += item.quantity * item.unitMinor;

                if (!money(subtotal)) {
                    return fail('Quotation total is too large');
                }
            }

            if (
                discount > subtotal ||
                deposit > subtotal - discount
            ) {
                return fail('Invalid discount or deposit');
            }

            const id = crypto.randomUUID();
            const expiresAt = new Date(
                Date.now() + days * 86400000
            ).toISOString();

            const statements = [
                db.prepare(`
                    UPDATE quotations
                    SET status = 'superseded'
                    WHERE request_id = ?
                    AND status = 'sent'
                `).bind(requestId),

                db.prepare(`
                    INSERT INTO quotations (
                        id,
                        request_id,
                        revision,
                        currency,
                        subtotal_minor,
                        discount_minor,
                        deposit_minor,
                        terms,
                        expires_at
                    )
                    SELECT
                        ?,
                        ?,
                        COALESCE(MAX(revision), 0) + 1,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?
                    FROM quotations
                    WHERE request_id = ?
                `).bind(
                    id,
                    requestId,
                    currency,
                    subtotal,
                    discount,
                    deposit,
                    terms.trim(),
                    expiresAt,
                    requestId
                ),

                ...items.map((item, index) =>
                    db.prepare(`
                        INSERT INTO quotation_items (
                            quotation_id,
                            position,
                            description,
                            quantity,
                            unit_minor
                        )
                        VALUES (?, ?, ?, ?, ?)
                    `).bind(
                        id,
                        index,
                        item.description.trim(),
                        item.quantity,
                        item.unitMinor
                    )
                ),

                db.prepare(`
                    INSERT INTO notifications (
                        id,
                        client_id,
                        type,
                        title,
                        message
                    )
                    SELECT
                        ?,
                        ?,
                        'quotation_issued',
                        'New quotation available',
                        ?
                    WHERE EXISTS (
                        SELECT 1
                        FROM quotations
                        WHERE id = ?
                    )
                `).bind(
                    crypto.randomUUID(),
                    serviceRequest.client_id,
                    `A new quotation is available for request ${serviceRequest.order_reference || requestId}.`,
                    id
                )
            ];

            await db.batch(statements);

            return reply({
                success: true,
                id,
                expiresAt
            }, 201);
        }

        assertTrustedHost(request, env);

        if (method !== 'GET') {
            assertSameOrigin(request, env);
        }

        const customer = await authenticateCustomer(request, env);

        if (!customer) {
            return fail('Sign in required', 401);
        }

        if (path === base && method === 'GET') {
            const response = authJSON({
                success: true,
                quotations: await list(
                    db,
                    'r.client_id',
                    customer.client_id
                )
            });

            response.headers.set('Cache-Control', 'no-store');

            return response;
        }

        const match = path.match(
            /^\/api\/marketplace\/quotations\/([\w-]{1,128})\/respond$/
        );

        if (!match || method !== 'POST') {
            return fail('Not found', 404);
        }

        const body = await readAuthJSON(request);

        if (
            !['accepted', 'declined', 'revision_requested'].includes(body.status) ||
            typeof body.note !== 'string' ||
            body.note.length > 4000
        ) {
            return fail('Invalid response');
        }

        const quotationId = match[1];

        const statements = [
            db.prepare(`
                UPDATE quotations
                SET
                    status = ?,
                    response_note = ?,
                    responded_at = CURRENT_TIMESTAMP
                WHERE id = ?
                AND status = 'sent'
                AND julianday(expires_at) > julianday('now')
                AND EXISTS (
                    SELECT 1
                    FROM service_requests r
                    WHERE r.id = quotations.request_id
                    AND r.client_id = ?
                    AND r.status NOT IN ('closed', 'cancelled')
                )
            `).bind(
                body.status,
                body.note.trim(),
                quotationId,
                customer.client_id
            ),

            db.prepare(`
                INSERT INTO notifications (
                    id,
                    client_id,
                    type,
                    title,
                    message
                )
                SELECT
                    ?,
                    r.client_id,
                    'quotation_response',
                    'Customer responded to quotation',
                    ?
                FROM quotations q
                JOIN service_requests r ON r.id = q.request_id
                WHERE q.id = ?
                AND r.client_id = ?
                AND q.status = ?
            `).bind(
                crypto.randomUUID(),
                `Customer response: ${body.status.replaceAll('_', ' ')}. Request ${quotationId}.`,
                quotationId,
                customer.client_id,
                body.status
            )
        ];

        const result = await db.batch(statements);

        if (!result[0]?.meta?.changes) {
            return fail('Quotation unavailable, already answered or expired', 409);
        }

        return reply({ success: true });

    } catch (error) {
        console.error('Quotation operation failed:', error);

        return fail(
            error.status ? error.message : 'Quotation operation unavailable',
            error.status || 500
        );
    }
}
