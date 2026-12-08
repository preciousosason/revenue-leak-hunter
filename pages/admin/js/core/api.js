let expiredSessionHandler = null;

export function setExpiredSessionHandler(handler) {
    expiredSessionHandler =
        typeof handler === 'function' ? handler : null;
}

// Compatibility exports. No bearer credentials are returned.
export function getAuthHeaders() {
    return {};
}

export function getJSONHeaders() {
    return {
        'Content-Type': 'application/json'
    };
}

export async function api(endpoint, options = {}) {
    const headers = {
        ...(options.headers || {})
    };

    if (
        options.body &&
        typeof options.body === 'string' &&
        !headers['Content-Type'] &&
        !headers['content-type']
    ) {
        headers['Content-Type'] = 'application/json';
    }

    const response = await fetch(endpoint, {
        ...options,
        headers,
        credentials: 'same-origin',
        cache: options.cache || 'no-store'
    });

    let data;

    try {
        data = await response.json();
    } catch {
        if (response.status === 401) {
            expiredSessionHandler?.();
            throw new Error('Your admin session has expired.');
        }

        if (!response.ok) {
            throw new Error(
                `The server returned an invalid response (${response.status}).`
            );
        }

        throw new Error('The server returned an invalid response.');
    }

    if (response.status === 401) {
        expiredSessionHandler?.();
        throw new Error('Your admin session has expired.');
    }

    if (!response.ok || data?.success === false) {
        throw new Error(data?.error || 'Something went wrong.');
    }

    return data || {};
}