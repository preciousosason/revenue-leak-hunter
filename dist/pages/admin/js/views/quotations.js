
import { api } from '../core/api.js';

const money = (minor, currency) => new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency
}).format((Number(minor) || 0) / 100);

const node = (tag, text, parent, className) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    parent.append(el);
    return el;
};

export function mountQuotations(root, requestId) {
    const endpoint = '/api/admin/request-quotations/' +
        encodeURIComponent(requestId);

    root.replaceChildren();
    root.classList.add('quote-admin');

    const header = node('div', undefined, root, 'quote-admin-header');
    const heading = node('div', undefined, header);

    node('span', 'COMMERCIAL WORKSPACE / QUOTATIONS', heading, 'quote-kicker');
    node('h3', 'Quotation studio', heading);
    node('p', 'Build, price and issue a structured proposal for this request.', heading, 'quote-subtitle');

    const history = node('section', undefined, root, 'quote-history');
    const historyHead = node('div', undefined, history, 'quote-section-head');
    node('h4', 'Revision history', historyHead);
    const historyBody = node('div', undefined, history, 'quote-history-list');

    const form = node('form', undefined, root, 'quote-builder');
    form.noValidate = true;

    const builderHead = node('div', undefined, form, 'quote-section-head');
    node('div', 'NEW QUOTATION / REVISION', builderHead, 'quote-kicker');
    node('h4', 'Build proposal', builderHead);

    const settings = node('div', undefined, form, 'quote-settings');

    function field(parent, labelText, options = {}) {
        const wrap = node('label', undefined, parent, 'quote-field');
        node('span', labelText, wrap);

        let input;

        if (options.select) {
            input = node('select', undefined, wrap);
            for (const [value, label] of options.select) {
                const option = node('option', label, input);
                option.value = value;
            }
        } else if (options.textarea) {
            input = node('textarea', undefined, wrap);
            input.rows = options.rows || 3;
        } else {
            input = node('input', undefined, wrap);
            input.type = options.type || 'text';
        }

        if (options.value !== undefined) input.value = options.value;
        if (options.min !== undefined) input.min = options.min;
        if (options.max !== undefined) input.max = options.max;
        if (options.step !== undefined) input.step = options.step;
        if (options.required) input.required = true;
        if (options.placeholder) input.placeholder = options.placeholder;

        return input;
    }

    const currency = field(settings, 'Currency', {
        select: [
            ['USD', 'USD · US Dollar'],
            ['NGN', 'NGN · Nigerian Naira'],
            ['GBP', 'GBP · British Pound'],
            ['EUR', 'EUR · Euro']
        ],
        value: 'USD'
    });

    const validity = field(settings, 'Valid for (days)', {
        type: 'number', value: '14', min: '1', max: '90', step: '1'
    });

    const discount = field(settings, 'Discount', {
        type: 'number', value: '0', min: '0', step: '0.01'
    });

    const deposit = field(settings, 'Deposit required', {
        type: 'number', value: '0', min: '0', step: '0.01'
    });

    const itemsSection = node('section', undefined, form, 'quote-items-section');
    const itemsHead = node('div', undefined, itemsSection, 'quote-section-head');
    const itemTitle = node('div', undefined, itemsHead);
    node('h4', 'Quotation line items', itemTitle);
    node('p', 'Define exactly what the customer is receiving.', itemTitle, 'quote-subtitle');

    const addItem = node('button', '+ Add line item', itemsHead, 'quote-add-item');
    addItem.type = 'button';

    const itemRows = node('div', undefined, itemsSection, 'quote-item-rows');
    const items = [];

    const preview = node('section', undefined, form, 'quote-live-preview');
    node('span', 'LIVE FINANCIAL PREVIEW', preview, 'quote-kicker');
    const previewGrid = node('div', undefined, preview, 'quote-preview-grid');

    const subtotalValue = node('strong', '—', previewGrid);
    const discountValue = node('strong', '—', previewGrid);
    const totalValue = node('strong', '—', previewGrid);
    const depositValue = node('strong', '—', previewGrid);
    const balanceValue = node('strong', '—', previewGrid);

    for (const [label, value] of [
        ['Subtotal', subtotalValue],
        ['Discount', discountValue],
        ['Quotation total', totalValue],
        ['Deposit due', depositValue],
        ['Remaining balance', balanceValue]
    ]) {
        const row = node('div', undefined, previewGrid, 'quote-preview-row');
        node('span', label, row);
        row.append(value);
    }

    const terms = field(form, 'Scope, terms and conditions', {
        textarea: true,
        rows: 5,
        placeholder: 'Describe the agreed scope, deliverables, exclusions, timelines and commercial terms.'
    });

    const actions = node('div', undefined, form, 'quote-builder-actions');
    const message = node('p', '', actions, 'quote-builder-message');
    const submit = node('button', 'Issue quotation →', actions, 'quote-issue-button');
    submit.type = 'submit';

    function amount(value) {
        if (value.trim() === '') return 0;
        const n = Number(value);
        if (!Number.isFinite(n) || n < 0) throw Error('Enter valid non-negative prices.');
        const minor = Math.round(n * 100);
        if (!Number.isSafeInteger(minor)) throw Error('Price is too large.');
        return minor;
    }

    function totals() {
        const subtotal = items.reduce((sum, item) => {
            const qty = Number(item.quantity.value);
            const unit = amount(item.price.value);
            if (!Number.isInteger(qty) || qty < 1 || qty > 100) {
                throw Error('Each line item quantity must be between 1 and 100.');
            }
            return sum + qty * unit;
        }, 0);

        const discountMinor = amount(discount.value);
        const depositMinor = amount(deposit.value);

        if (!Number.isSafeInteger(subtotal) ||
            discountMinor > subtotal ||
            depositMinor > subtotal - discountMinor) {
            throw Error('Discount or deposit exceeds the available quotation total.');
        }

        return {
            subtotal,
            discount: discountMinor,
            total: subtotal - discountMinor,
            deposit: depositMinor,
            balance: subtotal - discountMinor - depositMinor
        };
    }

    function updatePreview() {
        try {
            const t = totals();
            const c = currency.value;

            subtotalValue.textContent = money(t.subtotal, c);
            discountValue.textContent = money(t.discount, c);
            totalValue.textContent = money(t.total, c);
            depositValue.textContent = money(t.deposit, c);
            balanceValue.textContent = money(t.balance, c);

            message.textContent = '';
            submit.disabled = items.length === 0;
        } catch (error) {
            message.textContent = error.message;
            submit.disabled = true;
        }
    }

    function addRow(data = {}) {
        if (items.length >= 30) return;

        const row = node('div', undefined, itemRows, 'quote-item-row');

        const description = field(row, 'Description', {
            placeholder: 'e.g. Technical SEO audit',
            value: data.description || ''
        });

        const quantity = field(row, 'Qty', {
            type: 'number',
            value: String(data.quantity || 1),
            min: '1',
            max: '100',
            step: '1'
        });

        const price = field(row, 'Unit price', {
            type: 'number',
            value: data.unitMinor == null ? '' : String(data.unitMinor / 100),
            min: '0',
            step: '0.01',
            placeholder: '0.00'
        });

        const remove = node('button', 'Remove', row, 'quote-remove-item');
        remove.type = 'button';

        const entry = { row, description, quantity, price };
        items.push(entry);

        for (const input of [description, quantity, price]) {
            input.addEventListener('input', updatePreview);
        }

        remove.onclick = () => {
            items.splice(items.indexOf(entry), 1);
            row.remove();
            updatePreview();
        };

        updatePreview();
    }

    addItem.onclick = () => addRow();

    for (const input of [currency, validity, discount, deposit]) {
        input.addEventListener('input', updatePreview);
        input.addEventListener('change', updatePreview);
    }

    function renderHistory(quotations) {
        historyBody.replaceChildren();

        if (!quotations.length) {
            node('p', 'No quotations have been issued for this request yet.', historyBody, 'quote-empty');
            return;
        }

        for (const q of quotations) {
            const card = node('article', undefined, historyBody, 'quote-history-card');

            const top = node('div', undefined, card, 'quote-history-top');
            node('strong', `REVISION ${q.revision}`, top);
            node('span', q.status.replaceAll('_', ' '), top, 'quote-status quote-status-' + q.status);

            node('p', `${money(q.total_minor, q.currency)} · Expires ${new Date(q.expires_at).toLocaleDateString()}`, card);

            if (q.response_note) {
                node('p', 'Customer response: ' + q.response_note, card, 'quote-response-note');
            }

            const details = node('details', undefined, card);
            node('summary', 'View line items and terms', details);

            for (const item of q.items || []) {
                node('p', `${item.description} × ${item.quantity} · ${money(item.unit_minor * item.quantity, q.currency)}`, details);
            }

            node('p', q.terms || 'No additional terms.', details);
        }
    }

    async function load() {
        historyBody.replaceChildren();
        node('p', 'Loading quotation history…', historyBody, 'quote-empty');

        try {
            const result = await api(endpoint);
            renderHistory(result.quotations || []);
        } catch (error) {
            historyBody.replaceChildren();
            node('p', error.message || 'Unable to load quotation history.', historyBody, 'quote-error');
        }
    }

    addRow();

    form.addEventListener('submit', async event => {
        event.preventDefault();

        if (submit.disabled) return;

        if (!confirm('Issue this quotation? Any currently outstanding quotation will be superseded.')) {
            return;
        }

        let t;

        try {
            t = totals();

            const payload = {
                currency: currency.value,
                discountMinor: t.discount,
                depositMinor: t.deposit,
                validDays: Number(validity.value),
                terms: terms.value.trim(),
                items: items.map(item => ({
                    description: item.description.value.trim(),
                    quantity: Number(item.quantity.value),
                    unitMinor: amount(item.price.value)
                }))
            };

            if (!payload.items.length || payload.items.some(i => !i.description)) {
                throw Error('Every line item needs a description.');
            }

            if (!Number.isInteger(payload.validDays) ||
                payload.validDays < 1 || payload.validDays > 90) {
                throw Error('Validity must be between 1 and 90 days.');
            }

            submit.disabled = true;
            submit.textContent = 'Issuing quotation…';

            await api(endpoint, {
                method: 'POST',
                body: JSON.stringify(payload)
            });

            form.reset();
            itemRows.replaceChildren();
            items.length = 0;
            currency.value = 'USD';
            validity.value = '14';
            discount.value = '0';
            deposit.value = '0';
            terms.value = '';
            addRow();

            message.textContent = 'Quotation issued successfully.';
            await load();
        } catch (error) {
            message.textContent = error.message || 'Unable to issue quotation.';
        } finally {
            submit.disabled = false;
            submit.textContent = 'Issue quotation →';
            updatePreview();
        }
    });

    load();
}
