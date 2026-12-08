import { authenticateAdmin } from '../utils/auth.js';
import {
    generateSecureToken,
    sha256,
    secureCompare
} from '../auth/crypto.js';

import {
    readAdminCookie,
    adminSessionCookie,
    clearAdminSessionCookie
} from '../auth/admin-cookies.js';

import {
    assertSameOrigin
} from '../auth/security.js';

import {
    createRateKey,
    consumeRateLimit,
    rateLimitResponse
} from '../auth/rate-limit.js';

const json = (data, status = 200, cookie = null) => {
    const headers = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Pragma': 'no-cache',
        'Vary': 'Cookie, Origin'
    });

    if (cookie) headers.append('Set-Cookie', cookie);

    return new Response(JSON.stringify(data), {
        status,
        headers
    });
};

export async function handleAdminLogin(request, env) {
    try {
        assertSameOrigin(request, env);

        if (!env.ADMIN_PASSWORD || typeof env.ADMIN_PASSWORD !== 'string') {
            return json({
                success: false,
                error: 'Admin authentication is not configured.'
            }, 503);
        }

        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

        const rateKey = await createRateKey(
            env.AUTH_SECRET,
            'admin-login-ip',
            ip
        );

        const limit = await consumeRateLimit(
            env.DB,
            rateKey,
            {
                limit: 5,
                windowSeconds: 900
            }
        );

        if (!limit.allowed) {
            return rateLimitResponse(limit);
        }

        const type = (
            request.headers.get('Content-Type') || ''
        ).split(';')[0].trim().toLowerCase();

        if (type !== 'application/json') {
            return json({
                success: false,
                error: 'Content-Type must be application/json.'
            }, 415);
        }

        const length = Number(
            request.headers.get('Content-Length') || 0
        );

        if (length > 4096) {
            return json({
                success: false,
                error: 'Request too large.'
            }, 413);
        }

        const body = await request.json().catch(() => null);

        if (
            !body ||
            typeof body.password !== 'string' ||
            body.password.length < 1 ||
            body.password.length > 1024
        ) {
            return json({
                success: false,
                error: 'Please enter your admin password.'
            }, 400);
        }

        if (!secureCompare(body.password, env.ADMIN_PASSWORD)) {
            return json({
                success: false,
                error: 'Invalid admin credentials.'
            }, 401);
        }

        const token = generateSecureToken(32);
        const tokenHash = await sha256(token);

        const expiresAt = new Date(
            Date.now() + 8 * 60 * 60 * 1000
        ).toISOString();

        await env.DB.prepare(`
            INSERT INTO admin_sessions (id, expires_at)
            VALUES (?, ?)
        `).bind(tokenHash, expiresAt).run();

        return json({
            success: true,
            expiresAt
        }, 200, adminSessionCookie(request, token, 8 * 60 * 60));

    } catch (error) {
        if (error?.status) {
            return json({
                success: false,
                error: error.message
            }, error.status);
        }

        console.error('Admin login failed:', error);

        return json({
            success: false,
            error: 'Unable to sign you in.'
        }, 500);
    }
}

export async function handleAdminMe(request, env) {
    try {
        const session = await authenticateAdmin(request, env);

        if (!session) {
            return json({
                success: false,
                error: 'Admin authentication required.'
            }, 401);
        }

        return json({
            success: true,
            expiresAt: session.expires_at
        });

    } catch (error) {
        if (error?.status) {
            return json({
                success: false,
                error: error.message
            }, error.status);
        }

        return json({
            success: false,
            error: 'Unable to verify admin session.'
        }, 500);
    }
}

export async function handleAdminLogout(request, env) {
    try {
        assertSameOrigin(request, env);

        const token = readAdminCookie(request);

        if (token) {
            const tokenHash = await sha256(token);

            await env.DB.prepare(`
                DELETE FROM admin_sessions
                WHERE id = ?
            `).bind(tokenHash).run();
        }

        return json({
            success: true
        }, 200, clearAdminSessionCookie(request));

    } catch (error) {
        if (error?.status) {
            return json({
                success: false,
                error: error.message
            }, error.status, clearAdminSessionCookie(request));
        }

        return json({
            success: false,
            error: 'Unable to sign out.'
        }, 500, clearAdminSessionCookie(request));
    }
}
