import { setAdminSession } from '../core/state.js';

import {
    api,
    setExpiredSessionHandler
} from '../core/api.js';

let stopConversationPollingHandler = null;
let closeSidebarHandler = null;
let closeConversationContextHandler = null;
let showDashboardHandler = null;

export function configureSession({
    stopConversationPolling,
    closeSidebar,
    closeConversationContextPanel,
    showDashboard
} = {}) {
    stopConversationPollingHandler =
        stopConversationPolling || null;

    closeSidebarHandler = closeSidebar || null;

    closeConversationContextHandler =
        closeConversationContextPanel || null;

    showDashboardHandler = showDashboard || null;
}

export function handleExpiredSession() {
    stopConversationPollingHandler?.();

    setAdminSession(null);

    const dashboard = document.getElementById('admin-dashboard');
    const loginScreen = document.getElementById('admin-login');

    if (dashboard) dashboard.hidden = true;
    if (loginScreen) loginScreen.hidden = false;

    closeSidebarHandler?.();
    closeConversationContextHandler?.();
}

setExpiredSessionHandler(handleExpiredSession);

export function logoutLocal() {
    handleExpiredSession();
}

export async function logout() {
    stopConversationPollingHandler?.();

    try {
        await fetch('/api/admin/logout', {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store'
        });
    } catch {
        // Local logout still happens if the network is unavailable.
    }

    logoutLocal();
}

export async function restoreSession() {
    try {
        await api('/api/admin/me', {
            method: 'GET'
        });

        showDashboardHandler?.();

        return true;

    } catch (error) {
        if (error?.message) {
            console.info('No active admin session:', error.message);
        }

        logoutLocal();

        return false;
    }
}