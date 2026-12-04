
const base = '/api/marketplace/quotations';

const money = (minor, currency) => new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency
}).format((Number(minor) || 0) / 100);

const add = (tag, text, parent, className) => {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;
    parent.append(el);
    return el;
};

async function api(path = '', body) {
    const response = await fetch(base + path, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...(body ? {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        } : {})
    });

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw Error(result.error || 'Quotation service unavailable.');
    }

    return result;
}

function statusClass(status) {
    return 'customer-quote-status customer-quote-status-' +
        status.replaceAll('_', '-');
}

function renderQuotation(q, root, reload) {
    const card = add('article', undefined, root, 'customer-quote-card');

    const header = add('header', undefined, card, 'customer-quote-header');
    const titleGroup = add('div', undefined, header);

    add('span', `PROPOSAL / REVISION ${q.revision}`, titleGroup, 'customer-quote-kicker');
    add('h3', 'Quotation', titleGroup);

    add('span', q.status.replaceAll('_', ' '), header, statusClass(q.status));

    const meta = add('div', undefined, card, 'customer-quote-meta');
    add('span', 'Request ' + (q.order_reference || q.request_id), meta);
    add('span', 'Issued ' + new Date(q.created_at).toLocaleDateString(), meta);
    add('span', 'Expires ' + new Date(q.expires_at).toLocaleDateString(), meta);

    const items = add('div', undefined, card, 'customer-quote-items');

    const itemHeader = add('div', undefined, items, 'customer-quote-item customer-quote-item-head');
    add('span', 'DESCRIPTION', itemHeader);
    add('span', 'QTY', itemHeader);
    add('span', 'AMOUNT', itemHeader);

    for (const item of q.items || []) {
        const row = add('div', undefined, items, 'customer-quote-item');
        add('span', item.description, row);
        add('span', String(item.quantity), row);
        add('strong', money(item.unit_minor * item.quantity, q.currency), row);
    }

    const totals = add('div', undefined, card, 'customer-quote-totals');

    const line = (label, value, strong = false) => {
        const row = add('div', undefined, totals, strong
            ? 'customer-quote-total customer-quote-total-final'
            : 'customer-quote-total');
        add('span', label, row);
        add('strong', value, row);
    };

    line('Subtotal', money(q.subtotal_minor, q.currency));
    line('Discount', '− ' + money(q.discount_minor, q.currency));
    line('Quotation total', money(q.total_minor, q.currency), true);
    line('Deposit due', money(q.deposit_minor, q.currency));
    line('Remaining balance', money(q.total_minor - q.deposit_minor, q.currency));

    const terms = add('section', undefined, card, 'customer-quote-terms');
    add('h4', 'Scope and terms', terms);
    add('p', q.terms || 'No additional terms were provided.', terms);

    if (q.response_note) {
        const response = add('div', undefined, card, 'customer-quote-response');
        add('strong', 'Your previous response', response);
        add('p', q.response_note, response);
    }

    const expired = Date.parse(q.expires_at) <= Date.now();
    const actionable = q.status === 'sent' && !expired;

    if (q.status === 'sent' && expired) {
        add('p', 'This quotation has expired. Contact Leakendia if you need an updated proposal.', card, 'customer-quote-expired');
    }

    if (actionable) {
        const actions = add('section', undefined, card, 'customer-quote-actions');

        const note = add('textarea', undefined, actions);
        note.rows = 3;
        note.maxLength = 4000;
        note.placeholder = 'Optional note or details about requested changes';

        const buttons = add('div', undefined, actions, 'customer-quote-buttons');

        for (const [label, status, className] of [
            ['Accept quotation', 'accepted', 'customer-quote-accept'],
            ['Request changes', 'revision_requested', 'customer-quote-revise'],
            ['Decline', 'declined', 'customer-quote-decline']
        ]) {
            const button = add('button', label, buttons, className);
            button.type = 'button';

            button.onclick = async () => {
                const confirmation = status === 'accepted'
                    ? 'Accept this quotation? This does not record a payment.'
                    : status === 'declined'
                        ? 'Decline this quotation?'
                        : 'Request a revision to this quotation?';

                if (!confirm(confirmation)) return;

                button.disabled = true;

                try {
                    await api('/' + encodeURIComponent(q.id) + '/respond', {
                        status,
                        note: note.value.trim()
                    });

                    await reload();
                } catch (error) {
                    add('p', error.message, actions, 'customer-quote-error');
                    button.disabled = false;
                }
            };
        }
    }

    return card;
}

export async function renderQuotations(root, current) {
    root.replaceChildren();
    root.classList.add('customer-quotations');

    const header = add('header', undefined, root, 'customer-quotations-header');
    add('span', 'COMMERCIAL / PROPOSALS', header, 'customer-quote-kicker');
    add('h2', 'Your quotations', header);
    add('p', 'Review proposals, compare revisions and respond securely.', header);

    const content = add('div', undefined, root, 'customer-quotations-list');

    const load = async () => {
        content.replaceChildren();
        add('p', 'Loading your quotations…', content, 'customer-quote-loading');

        const result = await api();

        if (!current()) return;

        content.replaceChildren();

        const quotations = result.quotations || [];

        if (!quotations.length) {
            const empty = add('section', undefined, content, 'customer-quote-empty');
            add('span', 'L.', empty, 'customer-quote-empty-mark');
            add('h3', 'No quotations yet', empty);
            add('p', 'When Leakendia prepares a proposal for one of your service requests, it will appear here.', empty);
            return;
        }

        const latest = new Map();

        for (const q of quotations) {
            if (!latest.has(q.request_id)) latest.set(q.request_id, q.revision);
        }

        for (const q of quotations) {
            renderQuotation(q, content, load);
        }
    };

    try {
        await load();
    } catch (error) {
        if (current()) add('p', error.message, content, 'customer-quote-error');
    }
}
