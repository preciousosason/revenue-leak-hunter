
import Auth from '/global/auth/auth-state.js';

const GUEST_CART_KEY = 'leakendia.guest-cart.v1';
const CART_ENDPOINT = '/api/marketplace/cart';

function getGuestCount() {
    try {
        const items = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || '[]');

        if (!Array.isArray(items)) return 0;

        return items.reduce((total, item) => {
            if (
                item &&
                typeof item.offer_id === 'string' &&
                Number.isInteger(item.quantity) &&
                item.quantity > 0 &&
                item.quantity <= 20
            ) {
                return total + item.quantity;
            }

            return total;
        }, 0);
    } catch {
        return 0;
    }
}

async function getCartCount() {
    await Auth.init();

    const auth = Auth.getState();

    if (auth.error) {
        return getGuestCount();
    }

    if (!auth.authenticated) {
        return getGuestCount();
    }

    const response = await fetch(CART_ENDPOINT, {
        credentials: 'same-origin',
        cache: 'no-store'
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error('Unable to load cart');
    }

    return (result.items || []).reduce(
        (total, item) => total + Number(item.quantity || 0),
        0
    );
}

export function mountCartAccess() {
    if (document.getElementById('leakendia-cart-access')) return;

    const link = document.createElement('a');

    link.id = 'leakendia-cart-access';
    link.className = 'leakendia-cart-access';
    link.href = '/marketplace/cart';
    link.setAttribute('aria-label', 'View cart, 0 items');

    const icon = document.createElement('span');
    icon.className = 'leakendia-cart-access-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '▣';

    const label = document.createElement('span');
    label.className = 'leakendia-cart-access-label';
    label.textContent = 'View cart';

    const count = document.createElement('span');
    count.className = 'leakendia-cart-access-count';
    count.textContent = '0';

    link.append(icon, label, count);
    document.body.append(link);

    let refreshing = false;

    async function refresh() {
        if (refreshing) return;

        refreshing = true;

        try {
            const total = await getCartCount();

            count.textContent = total > 99 ? '99+' : String(total);
            link.setAttribute(
                'aria-label',
                `View cart, ${total} ${total === 1 ? 'item' : 'items'}`
            );
        } catch {
            // Keep the last known count if the API is temporarily unavailable.
        } finally {
            refreshing = false;
        }
    }

    window.addEventListener('leakendia:cart-updated', refresh);
    window.addEventListener('storage', event => {
        if (event.key === GUEST_CART_KEY) refresh();
    });

    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) refresh();
    });

    window.addEventListener('focus', refresh);

    refresh();
}
