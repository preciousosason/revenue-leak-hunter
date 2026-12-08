import {
    json
} from "../utils/response.js";

import {
    authenticateAdmin
} from "../utils/auth.js";

export async function handleAdminNotifications(
    request,
    env
) {
    const admin =
        await authenticateAdmin(
            request,
            env
        );

    if (!admin) {
        return json(
            {
                success: false,
                error:
                    "Admin authentication required."
            },
            401
        );
    }

    try {
const [legacyResult, eventResult] = await Promise.all([
    env.DB.prepare(`
        SELECT
            notifications.id,
            notifications.client_id,
            notifications.type,
            notifications.title,
            notifications.message,
            notifications.read,
            notifications.created_at,
            clients.name AS client_name
        FROM notifications
        LEFT JOIN clients
            ON clients.id = notifications.client_id
        ORDER BY notifications.created_at DESC
        LIMIT 100
    `).all(),

    env.DB.prepare(`
        SELECT
            'event:' || e.id AS id,
            e.client_id,
            e.event_type AS type,
            e.title,
            e.detail AS message,
            CASE WHEN e.read_at IS NULL THEN 0 ELSE 1 END AS read,
            e.created_at,
            c.name AS client_name
        FROM admin_event_notifications e
        LEFT JOIN clients c ON c.id = e.client_id
        ORDER BY e.created_at DESC, e.id DESC
        LIMIT 100
    `).all()
]);

const notifications = [
    ...(legacyResult.results || []),
    ...(eventResult.results || [])
]
    .sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at))
    )
    .slice(0, 100);

return json({
    success: true,
    notifications
});
    } catch (error) {
        console.error(
            "Admin notifications error:",
            error
        );

        return json(
            {
                success: false,
                error:
                    "Unable to load notifications."
            },
            500
        );
    }
}

export async function handleAdminMarkNotificationRead(
    request,
    env
) {
    const admin =
        await authenticateAdmin(
            request,
            env
        );

    if (!admin) {
        return json(
            {
                success: false,
                error:
                    "Admin authentication required."
            },
            401
        );
    }

    let data;

    try {
        data =
            await request.json();
    } catch {
        return json(
            {
                success: false,
                error:
                    "Invalid JSON request."
            },
            400
        );
    }

    if (
        !data.notificationId ||
        typeof data.notificationId !==
            "string"
    ) {
        return json(
            {
                success: false,
                error:
                    "Notification ID is required."
            },
            400
        );
    }

try {
    if (data.notificationId.startsWith("event:")) {
        const eventId = Number(data.notificationId.slice(6));

        if (!Number.isSafeInteger(eventId) || eventId < 1) {
            return json({
                success: false,
                error: "Invalid notification ID."
            }, 400);
        }

        await env.DB
            .prepare(`
                UPDATE admin_event_notifications
                SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP)
                WHERE id = ?
            `)
            .bind(eventId)
            .run();

        return json({
            success: true
        });
    }

    await env.DB
        .prepare(`
            UPDATE notifications
            SET read = 1
            WHERE id = ?
        `)
        .bind(data.notificationId)
        .run();

    return json({
        success: true
    });
    } catch (error) {
        console.error(
            "Mark notification error:",
            error
        );

        return json(
            {
                success: false,
                error:
                    "Unable to update notification."
            },
            500
        );
    }
}