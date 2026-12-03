
const base = '/api/marketplace/requests';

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
        throw Error(result.error || 'Request unavailable');
    }

    return result;
}

const labels = {
    submitted: 'Submitted',
    consultation: 'Under consultation',
    closed: 'Closed',
    cancelled: 'Cancelled'
};

function formatDate(value) {
    if (!value) return '—';

    const date = new Date(value.replace(' ', 'T') + 'Z');

    if (Number.isNaN(date.getTime())) return value;

    return new Intl.DateTimeFormat('en-GB', {
        dateStyle: 'medium',
        timeStyle: 'short'
    }).format(date);
}

function add(tag, value, parent) {
    const element = document.createElement(tag);
    element.textContent = value ?? '';
    parent.append(element);
    return element;
}

export async function renderRequests(root, current) {
    root.replaceChildren();

    const loading = add('p', 'Loading your requests…', root);

    try {
        const { requests } = await api();

        if (!current()) return;

        root.replaceChildren();

        if (!requests.length) {
            const empty = document.createElement('section');
            empty.className = 'workspace-session';

            add('h3', 'No requests yet', empty);

            add(
                'p',
                'Your submitted service requests will appear here.',
                empty
            );

            const browse = add('a', 'Explore Marketplace →', empty);
            browse.href = '/marketplace';

            root.append(empty);
            return;
        }

        const heading = document.createElement('div');
        heading.className = 'requests-heading';

        add('h3', 'Your service requests', heading);

        add(
            'p',
            `${requests.length} ${requests.length === 1 ? 'request' : 'requests'}`,
            heading
        );

        root.append(heading);

        for (const request of requests) {
            const section = document.createElement('section');
            section.className = 'workspace-session request-card';

            const top = document.createElement('div');
            top.className = 'request-card-top';

            const title = add(
                'h3',
                request.order_reference || request.id,
                top
            );

            title.className = 'request-reference';

            const status = add(
                'span',
                labels[request.status] || request.status,
                top
            );

            status.className = 'request-status request-status-' + request.status;

            section.append(top);

            add(
                'p',
                'Submitted ' + formatDate(request.created_at),
                section
            );

            if (request.requirements) {
                const details = document.createElement('details');

                add('summary', 'Project requirements', details);

                add('p', request.requirements, details);

                section.append(details);
            }

            const items = document.createElement('div');
            items.className = 'request-items';

            add('strong', 'Selected services', items);

            for (const item of request.items || []) {
                add(
                    'p',
                    `${item.service_title} / ${item.offer_name} × ${item.quantity}`,
                    items
                );
            }

            section.append(items);

            const conversation = document.createElement('div');
            conversation.className = 'request-conversation';

            const toggle = add(
                'button',
                'Open conversation',
                conversation
            );

            toggle.type = 'button';

            const panel = document.createElement('div');
            panel.hidden = true;
            panel.className = 'request-message-panel';

            conversation.append(panel);
            section.append(conversation);

            let loaded = false;

            toggle.onclick = async () => {
                if (!current()) return;

                panel.hidden = !panel.hidden;

                if (panel.hidden) return;

                if (loaded) return;

                toggle.disabled = true;
                toggle.textContent = 'Loading conversation…';

                try {
                    const path =
                        '/' + encodeURIComponent(request.id) + '/messages';

                    const { messages } = await api(path);

                    if (!current()) return;

                    panel.replaceChildren();

                    for (const message of messages) {
                        const messageBox = document.createElement('article');
                        messageBox.className = 'request-message';

                        add(
                            'strong',
                            message.sender_type === 'client'
                                ? 'You'
                                : 'Leakendia',
                            messageBox
                        );

                        add('p', message.message, messageBox);

                        add(
                            'small',
                            formatDate(message.created_at),
                            messageBox
                        );

                        panel.append(messageBox);
                    }

                    const form = document.createElement('form');
                    form.className = 'request-message-form';

                    const input = document.createElement('textarea');
                    input.maxLength = 5000;
                    input.required = true;
                    input.placeholder = 'Write a message…';
                    input.setAttribute('aria-label', 'Your message');

                    const send = add('button', 'Send message', form);
                    send.type = 'submit';

                    form.prepend(input);

                    form.onsubmit = async event => {
                        event.preventDefault();

                        if (!input.value.trim()) return;

                        send.disabled = true;

                        try {
                            await api(path, {
                                message: input.value.trim()
                            });

                            input.value = '';
                            panel.replaceChildren();
                            loaded = false;

                            toggle.click();
                        } catch (error) {
                            add('p', error.message, panel);
                            send.disabled = false;
                        }
                    };

                    panel.append(form);
                    loaded = true;

                } catch (error) {
                    add('p', error.message, panel);
                } finally {
                    toggle.disabled = false;
                    toggle.textContent = 'Close conversation';
                }
            };

            root.append(section);
        }

    } catch (error) {
        if (current()) loading.textContent = error.message;
    }
}
