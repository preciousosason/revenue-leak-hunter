
import Auth from '/global/auth/auth-state.js';

const key = 'leakendia.guest-cart.v1';
const endpoint = '/api/marketplace/cart';

function guest() {
    try {
        const items = JSON.parse(localStorage.getItem(key) || '[]');

        return Array.isArray(items)
            ? items.filter(item =>
                item &&
                typeof item.offer_id === 'string' &&
                Number.isInteger(item.quantity) &&
                item.quantity > 0 &&
                item.quantity <= 20
            ).slice(0, 50)
            : [];
    } catch {
        return [];
    }
}

function save(items) {
    localStorage.setItem(key, JSON.stringify(items));
}

async function api(body) {
    const response = await fetch(endpoint, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...(body ? {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body)
        } : {})
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error(result.error || 'Cart unavailable');
    }

    return result.items;
}

export async function getAuthState() {
    await Auth.init();

    const auth = Auth.getState();

    if (auth.error) {
        throw new Error('Unable to verify sign-in');
    }

    return auth;
}

async function sync() {
    const pending = guest();

    if (pending.length) {
        const items = await api({
            mode: 'merge',
            items: pending.map(({ offer_id, quantity }) => ({
                offer_id,
                quantity
            }))
        });

        save([]);

        return items;
    }

    return api();
}

export async function getCartItems() {
    const auth = await getAuthState();

    return auth.authenticated
        ? await sync()
        : guest();
}

export function notifyCartUpdated() {
    window.dispatchEvent(
        new CustomEvent('leakendia:cart-updated')
    );
}

export async function addOffer(service, offer, go = false) {
    const auth = await getAuthState();

    if (auth.authenticated) {
        await sync();

        await api({
            mode: 'merge',
            items: [{
                offer_id: offer.id,
                quantity: 1
            }]
        });
    } else {
        const items = guest();

        if (!items.some(item => item.offer_id === offer.id)) {
            if (items.length >= 50) {
                throw new Error('Cart is full');
            }

            items.push({
                offer_id: offer.id,
                quantity: 1,
                title: service.title,
                name: offer.name
            });

            save(items);
        }
    }

    notifyCartUpdated();

    if (go) {
        location.assign('/marketplace/cart');
    }
}
