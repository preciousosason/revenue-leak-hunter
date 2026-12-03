
import Auth from '/global/auth/auth-state.js';

import {
    getAuthState,
    getCartItems,
    notifyCartUpdated
} from './cart.js';

const $ = id => document.getElementById(id);

const root = $('cart-items');
const status = $('cart-status');
const submitButton = $('cart-next');
const requirements = $('request-requirements');

const REQUIREMENTS_KEY = 'leakendia.cart-requirements';
const REQUEST_KEY = 'leakendia.request-submission-key';
const REQUEST_ENDPOINT = '/api/marketplace/requests';

let signedIn = false;
let busy = false;
let currentItems = [];

function setStatus(message, error = false) {
    status.textContent = message || '';
    status.classList.toggle('is-error', error);
}

function money(amount, currency = 'USD') {
    if (amount == null) return 'Custom quotation';

    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency
    }).format(amount / 100);
}

function calculateTotals(items) {
    const totals = {
        quantity: 0,
        oneTime: 0,
        weekly: 0,
        custom: false,
        unavailable: false
    };

    for (const item of items) {
        const quantity = Number(item.quantity || 0);

        totals.quantity += quantity;

        if (signedIn && item.available === 0) {
            totals.unavailable = true;
            continue;
        }

        if (!signedIn || item.price_minor == null) {
            totals.custom = true;
            continue;
        }

        const amount = Number(item.price_minor) * quantity;

        if (item.model === 'weekly') {
            totals.weekly += amount;
        } else {
            totals.oneTime += amount;
        }
    }

    return totals;
}

function renderSummary(items) {
    const totals = calculateTotals(items);

    $('cart-item-count').textContent = totals.quantity;
    $('summary-quantity').textContent = totals.quantity;

    $('summary-one-time').textContent = signedIn
        ? money(totals.oneTime)
        : 'Verified after sign-in';

    $('summary-weekly').textContent = signedIn && totals.weekly
        ? money(totals.weekly) + ' / week'
        : '—';

    if (!signedIn) {
        $('summary-total').textContent = 'To be confirmed';
    } else if (totals.oneTime || totals.weekly) {
        const parts = [];

        if (totals.oneTime) {
            parts.push(money(totals.oneTime));
        }

        if (totals.weekly) {
            parts.push(money(totals.weekly) + ' / week');
        }

        $('summary-total').textContent =
            (totals.custom ? 'From ' : '') + parts.join(' + ');
    } else {
        $('summary-total').textContent =
            totals.custom ? 'Custom quotation' : 'To be confirmed';
    }

    return totals;
}

function emptyState() {
    const box = document.createElement('div');
    box.className = 'cart-empty';

    const mark = document.createElement('span');
    mark.className = 'cart-empty-mark';
    mark.textContent = 'L.';

    const heading = document.createElement('h3');
    heading.textContent = 'Your cart is empty.';

    const description = document.createElement('p');
    description.textContent =
        'Explore the Marketplace and add the services your business needs.';

    const link = document.createElement('a');
    link.href = '/marketplace';
    link.textContent = 'Explore services';

    box.append(mark, heading, description, link);

    return box;
}

function createItem(item) {
    const row = document.createElement('article');
    row.className = 'cart-row';

    const main = document.createElement('div');
    main.className = 'cart-row-main';

    const kicker = document.createElement('p');
    kicker.className = 'cart-row-kicker';
    kicker.textContent = 'SELECTED SERVICE';

    const title = document.createElement('h3');
    title.className = 'cart-row-title';
    title.textContent = item.title || 'Leakendia service';

    const offer = document.createElement('p');
    offer.className = 'cart-row-offer';
    offer.textContent = item.name || 'Selected package';

    const price = document.createElement('div');
    price.className = 'cart-row-price';

    const unavailable = signedIn && item.available === 0;

    if (!signedIn) {
        price.textContent = 'Price verified after sign-in';
    } else if (unavailable) {
        price.textContent = 'This offer is unavailable';
    } else {
        price.textContent = money(
            item.price_minor,
            item.currency || 'USD'
        );

        const detail = document.createElement('small');

        detail.textContent = item.model === 'weekly'
            ? 'Per week, subject to final agreement'
            : item.price_minor == null
                ? 'Pricing confirmed after consultation'
                : 'Indicative package price';

        price.append(detail);
    }

    main.append(kicker, title, offer, price);

    if (unavailable) {
        const warning = document.createElement('span');
        warning.className = 'cart-unavailable';
        warning.textContent = 'No longer available';
        main.append(warning);
    }

    const controls = document.createElement('div');
    controls.className = 'cart-row-controls';

    const quantity = document.createElement('div');
    quantity.className = 'cart-quantity';

    const decrease = document.createElement('button');
    decrease.type = 'button';
    decrease.textContent = '−';
    decrease.setAttribute('aria-label', 'Decrease quantity');
    decrease.disabled = busy || unavailable || item.quantity <= 1;

    const value = document.createElement('output');
    value.textContent = item.quantity;

    const increase = document.createElement('button');
    increase.type = 'button';
    increase.textContent = '+';
    increase.setAttribute('aria-label', 'Increase quantity');
    increase.disabled = busy || unavailable || item.quantity >= 20;

    decrease.onclick = () =>
        changeQuantity(item, item.quantity - 1);

    increase.onclick = () =>
        changeQuantity(item, item.quantity + 1);

    quantity.append(decrease, value, increase);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'cart-remove';
    remove.textContent = 'Remove';
    remove.disabled = busy;

    remove.onclick = () => changeQuantity(item, 0);

    controls.append(quantity, remove);
    row.append(main, controls);

    return row;
}

async function updateServerCart(item, quantity) {
    const response = await fetch('/api/marketplace/cart', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            mode: 'set',
            items: [{
                offer_id: item.offer_id,
                quantity
            }]
        })
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error(result.error || 'Unable to update cart.');
    }
}



async function changeQuantity(item, quantity) {
    if (busy || quantity < 0 || quantity > 20) return;

    busy = true;
    submitButton.disabled = true;

    try {
        if (signedIn) {
            await updateServerCart(item, quantity);
        } else {
            let rows = [];

            try {
                rows = JSON.parse(
                    localStorage.getItem('leakendia.guest-cart.v1') || '[]'
                );
            } catch {
                rows = [];
            }

            if (quantity === 0) {
                rows = rows.filter(
                    row => row.offer_id !== item.offer_id
                );
            } else {
                rows = rows.map(row =>
                    row.offer_id === item.offer_id
                        ? { ...row, quantity }
                        : row
                );
            }

            localStorage.setItem(
                'leakendia.guest-cart.v1',
                JSON.stringify(rows)
            );
        }

        // The event listener will ignore this event while busy.
        notifyCartUpdated();

        // Release the lock BEFORE rendering the replacement controls.
        busy = false;

        await render();

    } catch (error) {
        setStatus(error.message, true);

    } finally {
        busy = false;

        // Preserve the actual submit-button eligibility.
        const totals = calculateTotals(currentItems);

        submitButton.disabled =
            !currentItems.length ||
            (signedIn && totals.unavailable);
    }
}


async function submitRequest() {
    if (busy || !currentItems.length) return;

    if (!signedIn) {
        sessionStorage.setItem(
            REQUIREMENTS_KEY,
            requirements.value
        );

        location.assign(
            Auth.getSignInURL('/marketplace/cart')
        );

        return;
    }

    const totals = calculateTotals(currentItems);

    if (totals.unavailable) {
        setStatus(
            'Remove unavailable offers before submitting your request.',
            true
        );
        return;
    }

    busy = true;
    submitButton.disabled = true;
    submitButton.textContent = 'Submitting request…';

    try {
        let submissionKey = sessionStorage.getItem(REQUEST_KEY);

        if (!submissionKey) {
            submissionKey = crypto.randomUUID();
            sessionStorage.setItem(REQUEST_KEY, submissionKey);
        }

        const response = await fetch(REQUEST_ENDPOINT, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                submissionKey,
                requirements: requirements.value.trim()
            })
        });

        const result = await response.json();

        if (!response.ok || !result.success) {
            throw new Error(
                result.error || 'Your request could not be submitted.'
            );
        }

        sessionStorage.removeItem(REQUEST_KEY);
        sessionStorage.removeItem(REQUIREMENTS_KEY);

       const requestId = result.request?.id || result.id;

if (!requestId) {
    throw new Error(
        'Your request may have been submitted, but its confirmation ID was not returned. Check My Requests before submitting again.'
    );
}

location.assign(
    '/pages/marketplace/request-confirmation.html?request=' +
    encodeURIComponent(requestId)
);
    } catch (error) {
        setStatus(error.message, true);
        submitButton.textContent = 'Try submitting again →';
        submitButton.disabled = false;
    } finally {
        busy = false;
    }
}

async function render() {
    setStatus('Loading your cart…');

    const auth = await getAuthState();
    signedIn = auth.authenticated;

    const items = await getCartItems();

    currentItems = items;
    root.replaceChildren();

    const totals = renderSummary(items);

    if (!items.length) {
        root.append(emptyState());

        setStatus('');

        submitButton.disabled = true;
        submitButton.textContent = 'Add services to continue';

        $('cart-auth-note').textContent =
            'Your cart is empty. Browse the Marketplace to select services.';

        return;
    }

    for (const item of items) {
        root.append(createItem(item));
    }

    setStatus(
        `${totals.quantity} ${totals.quantity === 1 ? 'item' : 'items'} in your cart.`
    );

    submitButton.disabled = busy || (signedIn && totals.unavailable);

    submitButton.textContent = signedIn
        ? 'Submit service request →'
        : 'Sign in to submit request →';

    $('cart-auth-note').textContent = signedIn
        ? 'Your request will be sent to the Leakendia team. No payment is collected now.'
        : 'Sign in or create an account to submit. Your selected services will be preserved.';
}

function restoreRequirements() {
    const saved = sessionStorage.getItem(REQUIREMENTS_KEY);

    if (saved !== null) {
        requirements.value = saved;
        sessionStorage.removeItem(REQUIREMENTS_KEY);
    }

    $('requirements-count').textContent =
        `${requirements.value.length} / 5000`;
}

requirements.addEventListener('input', () => {
    $('requirements-count').textContent =
        `${requirements.value.length} / 5000`;
});

submitButton.addEventListener('click', submitRequest);

window.addEventListener('leakendia:cart-updated', () => {
    // Local quantity/removal operations already perform their own render.
    if (busy) return;

    render().catch(error => setStatus(error.message, true));
});

window.addEventListener('storage', event => {
    if (event.key === 'leakendia.guest-cart.v1') {
        render().catch(error => setStatus(error.message, true));
    }
});

restoreRequirements();

render().catch(error => {
    setStatus(error.message, true);
    submitButton.disabled = true;
});
