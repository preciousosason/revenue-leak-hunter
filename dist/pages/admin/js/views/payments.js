
import { api, getAuthHeaders } from '../core/api.js';
import { API_URL } from '../core/config.js';
import { renderPaymentInstructions } from './payment-instructions.js';

let generation = 0;

const el = (tag, text, parent, className) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (parent) parent.append(n);
    if (className) n.className = className;
    return n;
};

const money = (amount, currency) =>
    new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency
    }).format((Number(amount) || 0) / 100);

function button(parent, label, action, variant = '') {
    const b = el('button', label, parent, 'payment-button ' + variant);
    b.type = 'button';
    b.addEventListener('click', action);
    return b;
}

function statusBadge(parent, status) {
    return el(
        'span',
        status,
        parent,
        'payment-status ' + status
    );
}

async function downloadEvidence(paymentId, message) {
    const response = await fetch(
        `${API_URL}/api/admin/payment-evidence/${encodeURIComponent(paymentId)}`,
        {
            headers: getAuthHeaders(),
            cache: 'no-store'
        }
    );

    if (!response.ok) {
        throw new Error('Receipt unavailable or access denied.');
    }

    const blob = await response.blob();

    const disposition = response.headers.get('Content-Disposition') || '';
    const extension =
        disposition.match(/receipt\.(pdf|jpg|png)/i)?.[1] || 'bin';

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = `payment-evidence-${paymentId}.${extension}`;
    document.body.append(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function renderTotals(root, totals) {
    if (!totals.length) return;

    const section = el('section', undefined, root, 'payment-summary-grid');

    for (const item of totals) {
        const verified = Number(item.verified_minor || 0);
        const pending = Number(item.pending_minor || 0);
        const outstanding = Math.max(
            0,
            Number(item.total_minor || 0) - verified
        );

        const values = [
            ['Verified funds', money(verified, item.currency), 'Confirmed receipts'],
            ['Pending review', money(pending, item.currency), `${item.pending_count || 0} submissions awaiting review`],
            ['Outstanding', money(outstanding, item.currency), 'Across accepted quotations'],
            ['Accepted quotation value', money(item.total_minor, item.currency), 'Gross quotation value']
        ];

        for (const [label, value, detail] of values) {
            const card = el('article', undefined, section, 'payment-summary-card');
            el('span', `${label} · ${item.currency}`, card);
            el('strong', value, card);
            el('small', detail, card);
        }
    }
}

function renderPaymentCard(root, payment, reload) {
    const card = el('article', undefined, root, 'payment-record-card');

    const top = el('div', undefined, card, 'payment-record-top');
    const amount = el(
        'strong',
        money(payment.amount_minor, payment.currency),
        top,
        'payment-record-amount'
    );

    statusBadge(top, payment.status);

    const person = el('div', undefined, card, 'payment-record-person');
    el('strong', payment.name || 'Customer', person);
    el('div', payment.email || 'No email available', person);

    const meta = el('div', undefined, card, 'payment-record-meta');

    const details = [
        ['Transaction reference', payment.reference],
        ['Quotation', payment.quotation_id],
        ['Submitted', payment.created_at],
        ['Customer ID', payment.client_id]
    ];

    for (const [label, value] of details) {
        const line = el('div', undefined, meta);
        const strong = el('strong', label + ': ', line);
        el('span', String(value || '—'), line);
    }

    if (payment.reviewed_at) {
        const review = el('div', undefined, meta);
        el('strong', 'Reviewed: ', review);
        el('span', payment.reviewed_at, review);

        if (payment.review_note) {
            const note = el('div', undefined, meta);
            el('strong', 'Review note: ', note);
            el('span', payment.review_note, note);
        }
    }

    const message = el('p', '', card, 'payment-record-message');
    message.setAttribute('role', 'status');

    const actions = el('div', undefined, card, 'payment-record-actions');

    button(actions, 'Download evidence', async () => {
        try {
            message.textContent = 'Preparing receipt…';
            await downloadEvidence(payment.id, message);
            message.textContent = 'Receipt downloaded.';
        } catch (error) {
            message.textContent = error.message;
        }
    });

    if (payment.status !== 'pending') return;

    const note = el('textarea', undefined, card, 'payment-review-note');
    note.maxLength = 1000;
    note.placeholder = 'Review note. Required when rejecting a payment.';

    let reviewing = false;

    async function review(action) {
        if (reviewing) return;

        if (action === 'reject' && !note.value.trim()) {
            message.textContent = 'Enter a rejection reason before rejecting.';
            return;
        }

        const confirmation = action === 'approve'
            ? 'Confirm that the funds have actually arrived in the receiving account? This action is final.'
            : 'Reject this payment submission? The customer will be notified.';

        if (!window.confirm(confirmation)) return;

        reviewing = true;

        approve.disabled = true;
        reject.disabled = true;

        message.textContent = 'Saving review decision…';

        try {
            await api(
                `/api/admin/payments/${encodeURIComponent(payment.id)}/review`,
                {
                    method: 'POST',
                    body: JSON.stringify({
                        action,
                        note: note.value.trim()
                    })
                }
            );

            await reload();
        } catch (error) {
            message.textContent = error.message || 'Unable to review payment.';
            reviewing = false;
            approve.disabled = false;
            reject.disabled = false;
        }
    }

    const approve = button(
        actions,
        'Verify funds received',
        () => review('approve'),
        'primary'
    );

    const reject = button(
        actions,
        'Reject submission',
        () => review('reject'),
        'danger'
    );
}

export async function loadPayments(status = 'pending', page = 1) {
    const root = document.getElementById('payments-root');

    if (!root) return;

    const current = ++generation;

    root.replaceChildren();
    root.classList.add('payment-workspace');

    const hero = el('header', undefined, root, 'payment-hero');
    const copy = el('div', undefined, hero);

    el('span', 'FINANCIAL OPERATIONS / CONTROL CENTER', copy, 'payment-kicker');
    el('h2', 'Payment operations', copy);
    el(
        'p',
        'Review submitted evidence, verify received funds and monitor outstanding balances.',
        copy
    );

    const heroActions = el('div', undefined, hero, 'payment-hero-actions');

    button(heroActions, 'Refresh data', () => loadPayments(status, page));

const instructionsPanel = el('div', undefined, root);

    void renderPaymentInstructions(instructionsPanel);

    const toolbar = el('div', undefined, root, 'payment-toolbar');

    const filter = el('select', undefined, toolbar, 'payment-filter');
    filter.setAttribute('aria-label', 'Filter payment status');

    for (const value of ['pending', 'verified', 'rejected', 'all']) {
        const option = el('option', value, filter);
        option.value = value;
    }

    filter.value = status;
    filter.onchange = () => loadPayments(filter.value, 1);

    const pageLabel = el('span', `Page ${page}`, toolbar);

    const notice = el('p', 'Loading payment records…', root, 'payment-notice');
    notice.setAttribute('role', 'status');

    const summaryRoot = el('div', undefined, root);
    const queue = el('div', undefined, root, 'payment-queue');
    const pagination = el('div', undefined, root, 'payment-pagination');

    async function reload() {
        await loadPayments(status, page);
    }

    try {
        const data = await api(
            `/api/admin/payments?status=${encodeURIComponent(status)}&page=${page}`
        );

        if (current !== generation) return;

        notice.textContent = '';

        renderTotals(summaryRoot, data.totals || []);

        if (!data.payments?.length) {
            el(
                'div',
                'No payment records match this filter.',
                queue,
                'payment-empty'
            );
        } else {
            for (const payment of data.payments) {
                renderPaymentCard(queue, payment, reload);
            }
        }

        if (page > 1) {
            button(pagination, '← Previous', () => loadPayments(status, page - 1));
        }

        pageLabel.textContent = `Page ${page}`;

        if (data.hasMore) {
            button(pagination, 'Next →', () => loadPayments(status, page + 1));
        }

    } catch (error) {
        if (current === generation) {
            notice.textContent = error.message || 'Unable to load payments.';
        }
    }
}
