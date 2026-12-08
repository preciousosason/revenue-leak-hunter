
import { authenticateCustomer } from '../auth/sessions.js';
import { readSessionCookie } from '../auth/cookies.js';
import { readAdminCookie } from '../auth/admin-cookies.js';
import {
    assertTrustedHost,
    assertSameOrigin
} from '../auth/security.js';
import { sha256 } from '../auth/crypto.js';

export async function authenticateSession(request, env) {
    if (new URL(request.url).pathname.startsWith('/api/portal/')) {
        if (readSessionCookie(request)) {
            assertTrustedHost(request, env);

            if (!['GET', 'HEAD'].includes(request.method)) {
                assertSameOrigin(request, env);
            }

            const customer = await authenticateCustomer(request, env);

            return customer
                ? { ...customer, id: customer.session_id }
                : null;
        }
    }

    // Legacy customer bearer authentication is retained in Phase 1.
    const authorization = request.headers.get('Authorization');

    if (!authorization?.startsWith('Bearer ')) return null;

    const sessionId = authorization.substring(7).trim();

    if (!sessionId) return null;

    const session = await env.DB.prepare(`
        SELECT
            sessions.id,
            sessions.client_id,
            sessions.expires_at
        FROM sessions
        WHERE sessions.id = ?
          AND NOT EXISTS (
              SELECT 1
              FROM customer_accounts a
              WHERE a.client_id = sessions.client_id
                AND a.status != 'active'
          )
    `).bind(sessionId).first();

    if (!session) return null;

    if (Date.parse(session.expires_at) <= Date.now()) {
        await env.DB.prepare(`
            DELETE FROM sessions WHERE id = ?
        `).bind(sessionId).run();

        return null;
    }

    return session;
}

export async function authenticateAdmin(request, env) {
    const token = readAdminCookie(request);

    if (!token) return null;

    assertTrustedHost(request, env);

    if (!['GET', 'HEAD'].includes(request.method)) {
        assertSameOrigin(request, env);
    }

    const tokenHash = await sha256(token);

    const session = await env.DB.prepare(`
        SELECT id, expires_at
        FROM admin_sessions
        WHERE id = ?
    `).bind(tokenHash).first();

    if (!session) return null;

    if (Date.parse(session.expires_at) <= Date.now()) {
        await env.DB.prepare(`
            DELETE FROM admin_sessions WHERE id = ?
        `).bind(tokenHash).run();

        return null;
    }

    return session;
}
