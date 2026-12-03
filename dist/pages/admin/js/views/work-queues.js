
import { api } from '../core/api.js';
import { openConversation } from './conversation.js';
import { openCustomerProfile } from './customer-profile.js';
import { loadClients } from './clients.js';
import { formatDate } from '../core/utils.js';

const generations = { requests: 0, inbox: 0 };
const state = { rows: [], query: '', status: 'all' };

function el(tag, text = '', cls = '') {
    const node = document.createElement(tag);
    if (text !== '') node.textContent = text;
    if (cls) node.className = cls;
    return node;
}

function button(label, action, variant = '') {
    const b = el('button', label, `wq-button ${variant}`.trim());
    b.type = 'button';
    b.addEventListener('click', async () => {
        b.disabled = true;
        try { await action(); }
        catch (e) { alert(e.message || 'Action failed.'); }
        finally { b.disabled = false; }
    });
    return b;
}

const labels = {
    submitted: 'Submitted',
    consultation: 'In consultation',
    closed: 'Closed',
    cancelled: 'Cancelled'
};

function renderRequests(root) {
    const rows = state.rows.filter(r => {
        const status = state.status === 'all' || r.status === state.status;
        const text = [
            r.order_reference, r.id, r.name, r.email,
            r.business, r.website, r.requirements
        ].join(' ').toLowerCase();
        return status && text.includes(state.query.toLowerCase());
    });

    const list = root.querySelector('[data-list]');
    root.querySelector('[data-count]').textContent =
        `${rows.length} request${rows.length === 1 ? '' : 's'}`;
    list.replaceChildren();

    if (!rows.length) {
        const empty = el('div', '', 'wq-empty');
        empty.append(el('strong',
            state.rows.length ? 'No matching requests' : 'No service requests yet'));
        empty.append(el('p',
            state.rows.length
                ? 'Try another search or status filter.'
                : 'New customer enquiries will appear here.'));
        list.append(empty);
        return;
    }

    rows.forEach(row => {
        const card = el('article', '', 'wq-request-card');
        const top = el('div', '', 'wq-request-top');
        const identity = el('div');

        identity.append(el('span',
            row.order_reference || `REQ-${String(row.id).slice(0, 8)}`,
            'wq-reference'));
        identity.append(el('h3', row.name || 'Customer'));
        identity.append(el('p',
            [row.email, row.business].filter(Boolean).join(' · ') ||
            'Customer details unavailable'));

        top.append(identity);
        top.append(el('span',
            labels[row.status] || row.status || 'Unknown',
            `wq-status wq-status-${row.status || 'unknown'}`));
        card.append(top);

        const meta = el('div', '', 'wq-request-meta');
        meta.append(el('span',
            `${Number(row.item_count || 0)} selected service(s)`));
        meta.append(el('span', formatDate(row.created_at)));
        if (row.website) meta.append(el('span', row.website));
        card.append(meta);

        card.append(el('p',
            row.requirements || 'No additional requirements supplied.',
            'wq-requirements-preview'));

        const actions = el('div', '', 'wq-actions');
        actions.append(button('View request',
            () => showDetails(row.id), 'primary'));
        actions.append(button('Open conversation',
            () => openConversation(row.conversation_id)));
        actions.append(button('Customer profile',
            () => openCustomerProfile(
                row.client_id, openConversation, loadClients
            )));
        card.append(actions);
        list.append(card);
    });
}

async function showDetails(id) {
    const data = await api(
        `/api/admin/customer-requests/${encodeURIComponent(id)}`
    );
    const r = data.request;
    if (!r) throw new Error('Request details unavailable.');

    document.querySelector('[data-wq-modal]')?.remove();

    const overlay = el('div', '', 'wq-modal-backdrop');
    overlay.dataset.wqModal = 'true';

    const modal = el('section', '', 'wq-modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');

    const header = el('header', '', 'wq-modal-header');
    const intro = el('div');
    intro.append(el('span', r.order_reference || r.id, 'wq-reference'));
    intro.append(el('h2', 'Service request'));
    intro.append(el('p',
        `${r.customer_name || 'Customer'} · ${r.customer_email || ''}`));

    const close = el('button', '×', 'wq-modal-close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close details');
    close.onclick = () => overlay.remove();

    header.append(intro, close);
    modal.append(header);

    const body = el('div', '', 'wq-modal-body');
    const grid = el('div', '', 'wq-detail-grid');

    [
        ['Status', labels[r.status] || r.status],
        ['Submitted', formatDate(r.created_at)],
        ['Business', r.customer_business || 'Not provided'],
        ['Website', r.customer_website || 'Not provided']
    ].forEach(([label, value]) => {
        const item = el('div', '', 'wq-detail-item');
        item.append(el('span', label), el('strong', value || 'Not provided'));
        grid.append(item);
    });

    body.append(grid);
    body.append(el('h3', 'Selected services', 'wq-section-title'));

    const services = el('div', '', 'wq-service-list');
    (r.items || []).forEach(item => {
        const line = el('div', '', 'wq-service-line');
        const name = el('div');
        name.append(el('strong', item.service_title || 'Service'));
        name.append(el('span',
            `${item.offer_name || 'Package'} · ${item.model || 'Consultation'}`));
        line.append(name, el('span', `Qty ${item.quantity || 1}`));
        services.append(line);
    });

    if (!r.items?.length) {
        services.append(el('p', 'No service items attached.'));
    }

    body.append(services);
    body.append(el('h3', 'Customer requirements', 'wq-section-title'));
    body.append(el('p',
        r.requirements || 'No additional requirements provided.',
        'wq-detail-requirements'));

    modal.append(body);

    const footer = el('footer', '', 'wq-modal-footer');
    footer.append(button('Open conversation', () => {
        overlay.remove();
        return openConversation(r.conversation_id);
    }, 'primary'));
    footer.append(button('Customer profile', () => {
        overlay.remove();
        return openCustomerProfile(
            r.client_id, openConversation, loadClients
        );
    }));

    modal.append(footer);
    overlay.append(modal);
    overlay.onclick = e => {
        if (e.target === overlay) overlay.remove();
    };
    document.addEventListener('keydown', function escape(e) {
        if (e.key === 'Escape') {
            overlay.remove();
            document.removeEventListener('keydown', escape);
        }
    });
    document.body.append(overlay);
    close.focus();
}

async function loadRequests(root) {
    const ticket = ++generations.requests;
    root.replaceChildren();

    const shell = el('section', '', 'wq-shell');
    const heading = el('div', '', 'wq-heading');
    const copy = el('div');

    copy.append(el('span', 'CUSTOMER WORKFLOW', 'wq-eyebrow'));
    copy.append(el('h2', 'Service requests'));
    copy.append(el('p',
        'Review incoming enquiries, understand requested work, and continue the conversation.'));

    heading.append(copy);
    heading.append(button('Refresh', () => loadRequests(root)));
    shell.append(heading);

    const toolbar = el('div', '', 'wq-toolbar');
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Search reference, customer or requirements';
    search.value = state.query;
    search.setAttribute('aria-label', 'Search service requests');
    search.oninput = () => {
        state.query = search.value;
        renderRequests(root);
    };

    const filter = el('select');
    filter.setAttribute('aria-label', 'Filter by status');

    [
        ['all', 'All statuses'],
        ['submitted', 'Submitted'],
        ['consultation', 'In consultation'],
        ['closed', 'Closed'],
        ['cancelled', 'Cancelled']
    ].forEach(([value, label]) => {
        const option = el('option', label);
        option.value = value;
        filter.append(option);
    });

    filter.value = state.status;
    filter.onchange = () => {
        state.status = filter.value;
        renderRequests(root);
    };

    toolbar.append(search, filter);
    shell.append(toolbar);

    const summary = el('div', '', 'wq-list-summary');
    summary.append(el('strong', 'Incoming enquiries'));
    const count = el('span', 'Loading…', 'wq-count');
    count.dataset.count = 'true';
    summary.append(count);
    shell.append(summary);

    const list = el('div', '', 'wq-request-list');
    list.dataset.list = 'true';
    shell.append(list);
    root.append(shell);

    try {
        const data = await api('/api/admin/work-queue/requests?offset=0');
        if (ticket !== generations.requests) return;

        state.rows = data.rows || [];
        renderRequests(root);

        if (data.nextOffset !== null && data.nextOffset !== undefined) {
            shell.append(button('Load more requests', async () => {
                const next = await api(
                    `/api/admin/work-queue/requests?offset=${data.nextOffset}`
                );
                state.rows.push(...(next.rows || []));
                renderRequests(root);
            }));
        }
    } catch (error) {
        if (ticket !== generations.requests) return;
        list.replaceChildren(el('div',
            error.message || 'Unable to load requests.',
            'wq-empty wq-error'));
    }
}

async function loadInbox(root) {
    const ticket = ++generations.inbox;
    root.replaceChildren();

    const shell = el('section', '', 'wq-shell');
    const heading = el('div', '', 'wq-heading');
    const copy = el('div');
    copy.append(el('span', 'CUSTOMER WORKFLOW', 'wq-eyebrow'));
    copy.append(el('h2', 'Customer inbox'));
    copy.append(el('p',
        'Recent customer conversations and follow-up activity.'));
    heading.append(copy);
    heading.append(button('Refresh', () => loadInbox(root)));
    shell.append(heading);

    const list = el('div', '', 'wq-request-list');
    shell.append(list);
    root.append(shell);

    try {
        const data = await api('/api/admin/work-queue/inbox?offset=0');
        if (ticket !== generations.inbox) return;

        if (!data.rows?.length) {
            list.append(el('div', 'No conversations found.', 'wq-empty'));
        }

        (data.rows || []).forEach(row => {
            const card = el('article', '', 'wq-request-card');
            card.append(el('h3', row.subject || 'Conversation'));
            card.append(el('p',
                `${row.name || 'Customer'} · ${row.email || ''}`));
            card.append(el('p',
                `${row.status || 'Unknown'} · ${formatDate(row.updated_at)}`));

            const actions = el('div', '', 'wq-actions');
            actions.append(button('Open conversation',
                () => openConversation(row.id), 'primary'));
            actions.append(button('Customer profile',
                () => openCustomerProfile(
                    row.client_id, openConversation, loadClients
                )));
            card.append(actions);
            list.append(card);
        });
    } catch (error) {
        list.append(el('div',
            error.message || 'Unable to load inbox.',
            'wq-empty wq-error'));
    }
}

export const loadRequestQueue = () => {
    const root = document.getElementById('requests-root');
    if (root) loadRequests(root);
};

export const loadInboxQueue = () => {
    const root = document.getElementById('inbox-root');
    if (root) loadInbox(root);
};
