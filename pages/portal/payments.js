
import { loadPaymentInstructions } from './payment-instructions.js';

const base = '/api/marketplace/payments';

const add = (tag, text, parent, className) => {
    const element = document.createElement(tag);

    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;

    parent.append(element);
    return element;
};

const money = (amount, currency) =>
    new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency
    }).format((Number(amount) || 0) / 100);

async function fetchLedger() {
    const response = await fetch(base, {
        credentials: 'same-origin',
        cache: 'no-store'
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
        throw new Error(data.error || 'Unable to load your payment ledger.');
    }

    return data.ledgers || [];
}

function paymentState(ledger) {
    if (ledger.balance_minor <= 0) {
        return {
            label: 'Fully paid',
            className: 'paid'
        };
    }

    if (ledger.verified_minor >= ledger.deposit_minor) {
        return {
            label: 'Deposit satisfied',
            className: 'paid'
        };
    }

    if (ledger.verified_minor > 0) {
        return {
            label: 'Partially paid',
            className: ''
        };
    }

    if (ledger.pending_minor > 0) {
        return {
            label: 'Payment under review',
            className: ''
        };
    }

    return {
        label: 'Awaiting payment',
        className: ''
    };
}

function metric(parent, label, amount, currency, emphasis = false) {
    const box = add(
        'div',
        undefined,
        parent,
        'customer-payment-metric' + (emphasis ? ' emphasis' : '')
    );

    add('span', label, box);
    add('strong', money(amount, currency), box);

    return box;
}

function createPaymentHistory(parent, payments, currency) {
    const section = add(
        'section',
        undefined,
        parent,
        'customer-payment-history'
    );

    add('h4', 'Payment activity', section);

    if (!payments.length) {
        add('p', 'No payment submissions yet.', section, 'customer-payment-footnote');
        return;
    }

    for (const payment of payments) {
        const row = add('div', undefined, section, 'customer-payment-entry');

        const left = add('div', undefined, row);
        add('strong', money(payment.amount_minor, currency), left);
        add('div', payment.reference, left);

        const right = add('div', undefined, row);
        add('strong', payment.status.toUpperCase(), right);
        add('div', payment.created_at, right);

        if (payment.review_note) {
            add('div', payment.review_note, right);
        }

        const link = add('a', 'Download submitted evidence', right);
        link.href =
            '/api/marketplace/payment-evidence/' +
            encodeURIComponent(payment.id);

        link.target = '_blank';
        link.rel = 'noopener';
    }
}

function createPaymentForm(parent, ledger, instructions, reload) {
    if (ledger.balance_minor <= 0) return;

    const section = add(
        'section',
        undefined,
        parent,
        'customer-payment-submit'
    );

    add('h4', 'Submit payment evidence', section);

    add(
        'p',
        'Transfer funds using the verified instructions above, then submit the transaction reference and receipt. Your balance changes only after Leakendia verifies the payment.',
        section
    );

    const instructionText = instructions.get(ledger.currency);

    if (!instructionText) {
        add(
            'p',
            'No active payment instructions are configured for this currency. Contact Leakendia before transferring funds.',
            section,
            'customer-payment-note'
        );

        return;
    }

    const form = add('form', undefined, section);
    const fields = add(
        'div',
        undefined,
        form,
        'customer-payment-form-grid'
    );

    const amountLabel = add('label', 'Amount paid (' + ledger.currency + ')', fields);
    const amount = add('input', undefined, amountLabel);

    amount.type = 'number';
    amount.required = true;
    amount.min = '0.01';
    amount.step = '0.01';
    amount.max = String(ledger.balance_minor / 100);

    const suggestedAmount = ledger.deposit_remaining_minor > 0
        ? Math.min(ledger.deposit_remaining_minor, ledger.balance_minor)
        : ledger.balance_minor;

    amount.value = (suggestedAmount / 100).toFixed(2);

    const referenceLabel = add('label', 'Bank transaction reference', fields);
    const reference = add('input', undefined, referenceLabel);

    reference.type = 'text';
    reference.required = true;
    reference.maxLength = 200;
    reference.autocomplete = 'off';
    reference.placeholder = 'Enter the actual transaction reference';

    const receiptLabel = add(
        'label',
        'Payment receipt (PDF, PNG or JPEG, max 5 MB)',
        form
    );

    const receipt = add('input', undefined, receiptLabel);
    receipt.type = 'file';
    receipt.accept = '.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg';
    receipt.required = true;

    const submit = add('button', 'Submit payment evidence →', form);
    submit.type = 'submit';

    const message = add('p', '', form, 'customer-payment-note');
    message.setAttribute('role', 'status');
    message.setAttribute('aria-live', 'polite');

    form.onsubmit = async event => {
        event.preventDefault();

        if (submit.disabled) return;

        const amountMinor = Math.round(Number(amount.value) * 100);

        if (
            !Number.isSafeInteger(amountMinor) ||
            amountMinor < 1 ||
            amountMinor > ledger.balance_minor
        ) {
            message.textContent = 'Enter an amount within your outstanding balance.';
            return;
        }

        if (!receipt.files?.[0]) {
            message.textContent = 'Choose your payment receipt.';
            return;
        }

        const file = receipt.files[0];

        if (file.size > 5 * 1024 * 1024) {
            message.textContent = 'The receipt must be 5 MB or smaller.';
            return;
        }

        submit.disabled = true;
        message.textContent = 'Uploading evidence securely…';

        try {
            const formData = new FormData();

            formData.set('quotation_id', ledger.quotation_id);
            formData.set('amount_minor', String(amountMinor));
            formData.set('reference', reference.value.trim());
            formData.set('receipt', file);

            const response = await fetch(base + '/submit', {
                method: 'POST',
                credentials: 'same-origin',
                body: formData
            });

            const result = await response.json();

            if (!response.ok || !result.success) {
                throw new Error(
                    result.error || 'Unable to submit payment evidence.'
                );
            }

            message.textContent =
                'Evidence submitted. Your payment is pending verification.';

            await reload();

        } catch (error) {
            message.textContent = error.message;
            submit.disabled = false;
        }
    };
}

function renderLedger(root, ledger, instructions, reload) {
    const card = add(
        'article',
        undefined,
        root,
        'customer-payment-card'
    );

    const header = add(
        'header',
        undefined,
        card,
        'customer-payment-card-head'
    );

    const title = add('div', undefined, header);

    add('span', 'ACCEPTED QUOTATION / FINANCIAL RECORD', title, 'customer-payment-kicker');
    add('h3', 'Quotation ' + ledger.quotation_id, title);
    add('p', 'Request ' + ledger.request_id, title);

    const state = paymentState(ledger);

    add(
        'span',
        state.label,
        header,
        'customer-payment-state ' + state.className
    );

    const metrics = add(
        'div',
        undefined,
        card,
        'customer-payment-balance'
    );

    metric(metrics, 'Quotation total', ledger.total_minor, ledger.currency);
    metric(metrics, 'Verified funds', ledger.verified_minor, ledger.currency);
    metric(metrics, 'Pending review', ledger.pending_minor, ledger.currency);
    metric(metrics, 'Outstanding balance', ledger.balance_minor, ledger.currency, true);

    const depositRemaining = Math.max(
        0,
        ledger.deposit_minor - ledger.verified_minor
    );

    metric(
        metrics,
        'Deposit remaining',
        depositRemaining,
        ledger.currency
    );

    const history = createPaymentHistory(
        card,
        ledger.payments || [],
        ledger.currency
    );

    if (ledger.balance_minor <= 0) {
        add(
            'p',
            'Your quotation has been fully paid. No further payment submission is required.',
            card,
            'customer-payment-footnote'
        );

        return;
    }

    const instructionsText = instructions.get(ledger.currency);

    if (instructionsText) {
        const panel = add(
            'section',
            undefined,
            card,
            'customer-payment-instructions'
        );

        add('h4', 'Verified payment instructions · ' + ledger.currency, panel);
        add('p', instructionsText, panel);
    }

    createPaymentForm(card, ledger, instructions, reload);

    add(
        'p',
        'Important: submitting evidence does not confirm payment. Your balance updates only after an administrator verifies that funds have arrived.',
        card,
        'customer-payment-footnote'
    );
}

export async function renderPayments(root, current) {
    root.replaceChildren();
    root.classList.add('customer-payment-center');

    const hero = add(
        'header',
        undefined,
        root,
        'customer-payment-hero'
    );

    add('span', 'PRIVATE PORTAL / FINANCIAL OVERVIEW', hero, 'customer-payment-kicker');
    add('h2', 'Payment center', hero);

    add(
        'p',
        'Track accepted quotations, deposits, verified payments and outstanding balances. Submit evidence after making a transfer.',
        hero
    );

    const list = add(
        'div',
        undefined,
        root,
        'customer-payment-list'
    );

    async function load() {
        list.replaceChildren();

        add('p', 'Loading financial records…', list, 'customer-payment-footnote');

        const [ledgers, instructions] = await Promise.all([
            fetchLedger(),
            loadPaymentInstructions().catch(() => new Map())
        ]);

        if (!current()) return;

        list.replaceChildren();

        if (!ledgers.length) {
            const empty = add(
                'section',
                undefined,
                list,
                'customer-payment-empty'
            );

            add('h3', 'No accepted quotations yet', empty);

            add(
                'p',
                'When you accept a quotation, its payment schedule and balance will appear here.',
                empty
            );

            return;
        }

        for (const ledger of ledgers) {
            renderLedger(list, ledger, instructions, load);
        }
    }

    try {
        await load();
    } catch (error) {
        if (!current()) return;

        list.replaceChildren();

        const message = add(
            'p',
            error.message || 'Unable to load payment records.',
            list,
            'customer-payment-note'
        );

        const retry = add('button', 'Retry', list);
        retry.type = 'button';
        retry.onclick = () => load().catch(e => {
            if (current()) message.textContent = e.message;
        });
    }
}
