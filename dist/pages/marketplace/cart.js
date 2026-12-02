
import Auth from '/global/auth/auth-state.js';

const GUEST_KEY = 'leakendia.guest-cart.v1';
const REQUIREMENTS_KEY = 'leakendia.cart-requirements';
const REQUEST_ENDPOINT = '/api/marketplace/requests';
const CART_ENDPOINT = '/api/marketplace/cart';

const $ = id => document.getElementById(id);

const root = $('cart-items');
const status = $('cart-status');
const next = $('cart-next');
const requirements = $('request-requirements');

let busy = false;
let signedIn = false;
let currentRows = [];

function guest() {
    try {
        const rows = JSON.parse(localStorage.getItem(GUEST_KEY) || '[]');

        if (!Array.isArray(rows)) return [];

        return rows.filter(item =>
            item &&
            typeof item.offer_id === 'string' &&
            Number.isInteger(item.quantity) &&
            item.quantity > 0 &&
            item.quantity <= 20
        ).slice(0, 50);
    } catch {
        return [];
    }
}

function saveGuest(rows) {
    localStorage.setItem(GUEST_KEY, JSON.stringify(rows));
}

function setStatus(message, error = false) {
    status.textContent = message || '';
    status.classList.toggle('is-error', error);
}

function formatMoney(amount, currency = 'USD') {
    if (amount == null) return 'Custom quote';

    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency
        }).format(amount / 100);
    } catch {
        return currency + ' ' + (amount / 100).toFixed(2);
    }
}

async function getAuthState() {
    await Auth.init();

    const state = Auth.getState();

    if (state.error) {
        throw new Error('Unable to verify your sign-in status. Refresh the page and try again.');
    }

    return state;
}

async function cartApi(body) {
    const response = await fetch(CART_ENDPOINT, {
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
        throw new Error(result.error || 'Unable to update your cart.');
    }

    return result.items || [];
}

async function getRows() {
    const auth = await getAuthState();

    signedIn = auth.authenticated;

    if (!signedIn) {
        return guest();
    }

    const pending = guest();

    if (pending.length) {
        const merged = await cartApi({
            mode: 'merge',
            items: pending.map(item => ({
                offer_id: item.offer_id,
                quantity: item.quantity
            }))
        });

        saveGuest([]);
        return merged;
    }

    return cartApi();
}

function getTotals(rows) {
    const result = {
        quantity: 0,
        oneTime: 0,
        weekly: 0,
        custom: false,
        unavailable: false
    };

    for (const row of rows) {
        const quantity = Number(row.quantity || 0);

        result.quantity += quantity;

        if (row.available === 0) {
            result.unavailable = true;
            continue;
        }

        if (row.price_minor == null) {
            result.custom = true;
            continue;
        }

        const lineTotal = Number(row.price_minor) * quantity;

        if (row.model === 'weekly') {
            result.weekly += lineTotal;
        } else {
            result.oneTime += lineTotal;
        }
    }

    return result;
}

function renderSummary(rows) {
    const totals = getTotals(rows);

    $('cart-item-count').textContent = totals.quantity;
    $('summary-quantity').textContent = totals.quantity;

    $('summary-one-time').textContent = signedIn
        ? formatMoney(totals.oneTime)
        : 'After sign-in';

    $('summary-weekly').textContent = signedIn
        ? totals.weekly > 0
            ? formatMoney(totals.weekly) + ' / week'
            : '—'
        : 'After sign-in';

    if (!signedIn) {
        $('summary-total').textContent = 'To be confirmed';
    } else if (totals.oneTime || totals.weekly) {
        $('summary-total').textContent =
            totals.custom ? 'From ' : '' + formatMoney(totals.oneTime);

        if (totals.weekly > 0) {
            $('summary-total').textContent =
                (totals.oneTime ? formatMoney(totals.oneTime) + ' + ' : '') +
                formatMoney(totals.weekly) + ' / week';
        }
    } else {
        $('summary-total').textContent = totals.custom
            ? 'Custom quotation'
            : 'To be confirmed';
    }

    return totals;
}

function createEmptyState() {
    const box = document.createElement('div');
    box.className = 'cart-empty';

    const mark = document.createElement('span');
    mark.className = 'cart-empty-mark';
    mark.textContent = 'L.';

    const heading = document.createElement('h3');
    heading.textContent = 'Your cart is empty.';

    const description = document.createElement('p');
    description.textContent =
        'You have not selected any services yet. Explore the Marketplace and add the services your business needs.';

    const link = document.createElement('a');
    link.href = '/marketplace';
    link.textContent = 'Explore services';

    box.append(mark, heading, description, link);

    return box;
}

function createCartRow(row) {
    const box = document.createElement('article');
    box.className = 'cart-row';

    const main = document.createElement('div');
    main.className = 'cart-row-main';

    const kicker = document.createElement('p');
    kicker.className = 'cart-row-kicker';
    kicker.textContent = 'SELECTED SERVICE';

    const title = document.createElement('h3');
    title.className = 'cart-row-title';
    title.textContent = row.title || 'Service';

    const offer = document.createElement('p');
    offer.className = 'cart-row-offer';
    offer.textContent = row.name || 'Selected package';

    const price = document.createElement('div');
    price.className = 'cart-row-price';

    const unavailable = signedIn && row.available === 0;

    if (!signedIn) {
        price.textContent = 'Price verified after sign-in';
    } else if (unavailable) {
        price.textContent = 'This offer is unavailable';
    } else {
        const amount = formatMoney(row.price_minor, row.currency || 'USD');

        price.textContent = amount;

        const detail = document.createElement('small');

        detail.textContent = row.model === 'weekly'
            ? 'Per week, subject to final agreement'
            : row.price_minor == null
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
    decrease.disabled = busy || unavailable || row.quantity <= 1;

    const value = document.createElement('output');
    value.textContent = row.quantity;
    value.setAttribute('aria-label', 'Quantity');

    const increase = document.createElement('button');
    increase.type = 'button';
    increase.textContent = '+';
    increase.setAttribute('aria-label', 'Increase quantity');
    increase.disabled = busy || unavailable || row.quantity >= 20;

    decrease.onclick = () => changeQuantity(row, row.quantity - 1);
    increase.onclick = () => changeQuantity(row, row.quantity + 1);

    quantity.append(decrease, value, increase);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'cart-remove';
    remove.textContent = 'Remove';
    remove.disabled = busy;
    remove.onclick = () => removeItem(row);

    controls.append(quantity, remove);
    box.append(main, controls);

    return box;
}

async function changeQuantity(row, quantity) {
    if (busy || quantity < 1 || quantity > 20) return;

    busy = true;
    next.disabled = true;

    try {
        if (signedIn) {
            await cartApi({
                mode: 'set',
                items: [{
                    offer_id: row.offer_id,
                    quantity
                }]
            });
        } else {
            const rows = guest().map(item =>
                item.offer_id === row.offer_id
                    ? { ...item, quantity }
                    : item
            );

            saveGuest(rows);
        }

        window.dispatchEvent(
            new CustomEvent('leakendia:cart-updated')
        );

        await render();
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        busy = false;
        next.disabled = false;
    }
}

async function removeItem(row) {
    if (busy) return;

    busy = true;
    next.disabled = true;

    try {
        if (signedIn) {
            await cartApi({
                mode: 'set',
                items: [{
                    offer_id: row.offer_id,
                    quantity: 0
                }]
            });
        } else {
            saveGuest(
                guest().filter(item => item.offer_id !== row.offer_id)
            );
        }

        window.dispatchEvent(
            new CustomEvent('leakendia:cart-updated')
        );

        await render();
    } catch (error) {
        setStatus(error.message, true);
    } finally {
        busy = false;
        next.disabled = false;
    }
}

async function submitRequest() {
    if (busy) return;

    if (!currentRows.length) {
        setStatus('Add at least one service before submitting.', true);
        return;
    }

    if (!signedIn) {
        sessionStorage.setItem(REQUIREMENTS_KEY, requirements.value);

        location.assign(Auth.getSignInURL('/marketplace/cart'));
        return;
    }

    const totals = getTotals(currentRows);

    if (totals.unavailable) {
        setStatus(
            'Your cart contains an unavailable offer. Remove it before submitting.',
            true
        );
        return;
    }

    busy = true;
    next.disabled = true;
    next.textContent = 'Submitting request…';

    try {
        const auth = Auth.getState();
        const customerId = auth.customer?.id;

        if (!customerId) {
            throw new Error('Your account could not be verified. Please sign in again.');
        }

        const storageKey = 'leakendia.request-key.' + customerId;

        let submissionKey = sessionStorage.getItem(storageKey);

        if (!submissionKey) {
            submissionKey = crypto.randomUUID();
            sessionStorage.setItem(storageKey, submissionKey);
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

        sessionStorage.removeItem(storageKey);
        sessionStorage.removeItem(REQUIREMENTS_KEY);

        location.assign('/pages/portal/portal.html#requests');
    } catch (error) {
        setStatus(error.message, true);
        next.disabled = false;
        next.textContent = 'Try submitting again →';
    } finally {
        busy = false;
    }
}

async function render() {
    setStatus('Loading your cart…');

    const rows = await getRows();

    currentRows = rows;

    root.replaceChildren();

    const totals = renderSummary(rows);

    if (!rows.length) {
        root.append(createEmptyState());
        setStatus('');

        next.disabled = true;
        next.textContent = signedIn
            ? 'Add services to continue'
            : 'Sign in to submit request';

        $('cart-auth-note').textContent =
            'Your cart is empty. Browse the Marketplace to select services.';

        return;
    }

    for (const row of rows) {
        root.append(createCartRow(row));
    }

    setStatus(
        `${totals.quantity} ${totals.quantity === 1 ? 'item' : 'items'} in your cart.`
    );

    next.disabled = busy || (signedIn && totals.unavailable);

    next.textContent = signedIn
        ? 'Submit service request →'
        : 'Sign in to submit request →';

    $('cart-auth-note').textContent = signedIn
        ? 'Your request will be sent to the Leakendia team. No payment is collected now.'
        : 'Sign in or create an account to submit. Your selected services and project requirements will be preserved.';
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

next.addEventListener('click', submitRequest);

window.addEventListener('leakendia:cart-updated', () => {
    render().catch(error => setStatus(error.message, true));
});

window.addEventListener('storage', event => {
    if (event.key === GUEST_KEY) {
        render().catch(error => setStatus(error.message, true));
    }
});

restoreRequirements();

render().catch(error => {
    setStatus(error.message, true);
    next.disabled = true;
});
