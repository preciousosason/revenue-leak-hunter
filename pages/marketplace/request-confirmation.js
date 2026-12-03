
import Auth from '/global/auth/auth-state.js';

const $ = id => document.getElementById(id);

const requestId = new URLSearchParams(location.search).get('request');

function addText(parent, tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value ?? '';

    if (className) node.className = className;

    parent.append(node);
    return node;
}

function formatDate(value) {
    if (!value) return 'Not available';

    const date = new Date(value.replace(' ', 'T') + 'Z');

    if (Number.isNaN(date.getTime())) return value;

    return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'long',
        timeStyle: 'short'
    }).format(date);
}

function formatMoney(amount, currency = 'USD') {
    if (amount == null) return 'Custom quotation';

    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency
        }).format(amount / 100);
    } catch {
        return currency + ' ' + (amount / 100).toFixed(2);
    }
}

function displayStatus(value) {
    const labels = {
        submitted: 'Submitted',
        consultation: 'Under consultation',
        closed: 'Closed',
        cancelled: 'Cancelled'
    };

    return labels[value] || 'Under review';
}

function renderItems(items) {
    const root = $('confirmation-items');
    root.replaceChildren();

    if (!items?.length) {
        addText(root, 'p', 'No service items were returned.');
        return;
    }

    for (const item of items) {
        const row = document.createElement('article');
        row.className = 'confirmation-item';

        const details = document.createElement('div');

        addText(details, 'strong', item.service_title);
        addText(
            details,
            'p',
            `${item.offer_name} · Quantity ${item.quantity}`
        );

        const amount = item.price_minor == null
            ? 'Custom quotation'
            : formatMoney(
                item.price_minor * Number(item.quantity || 1),
                item.currency || 'USD'
            );

        if (item.model === 'weekly' && item.price_minor != null) {
            addText(
                details,
                'small',
                'Weekly service'
            );
        }

        addText(row, 'strong', amount, 'confirmation-item-price');
        row.prepend(details);

        root.append(row);
    }
}

async function load() {
    if (!requestId || requestId.length > 128) {
        throw new Error('The request reference in this URL is invalid.');
    }

    await Auth.init();

    const auth = Auth.getState();

    if (auth.error) {
        throw new Error('Unable to verify your session. Please reload.');
    }

    if (!auth.authenticated) {
        location.assign(
            Auth.getSignInURL(location.pathname + location.search)
        );
        return;
    }

    const response = await fetch('/api/marketplace/requests', {
        credentials: 'same-origin',
        cache: 'no-store'
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error(result.error || 'Unable to load your requests.');
    }

    const request = (result.requests || []).find(
        item => item.id === requestId
    );

    if (!request) {
        throw new Error(
            'This request could not be found in your account. Open My Requests to check its status.'
        );
    }

    const reference =
        request.order_reference || request.id;

    $('confirmation-reference').textContent = reference;

    $('copy-reference').disabled = false;

    $('copy-reference').onclick = async () => {
        try {
            await navigator.clipboard.writeText(reference);

            $('copy-reference').textContent = 'Copied ✓';

            setTimeout(() => {
                $('copy-reference').textContent = 'Copy reference';
            }, 1500);
        } catch {
            $('copy-reference').textContent = 'Copy unavailable';
        }
    };

    $('confirmation-status').textContent =
        displayStatus(request.status);

    $('confirmation-requirements').textContent =
        request.requirements || 'No additional requirements provided.';

    $('confirmation-date').textContent =
        formatDate(request.created_at);

    renderItems(request.items);
}

load().catch(error => {
    $('confirmation-reference').textContent = 'Unavailable';
    $('confirmation-items').textContent = 'Request details could not be loaded.';
    $('confirmation-requirements').textContent = 'Unavailable';

    $('confirmation-error').textContent = error.message;
});
