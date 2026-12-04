
import { api } from '../core/api.js';

const currencies = ['USD', 'NGN', 'GBP', 'EUR'];

const add = (tag, text, parent, className) => {
    const el = document.createElement(tag);

    if (text !== undefined) el.textContent = text;
    if (className) el.className = className;

    parent.append(el);
    return el;
};

export async function renderPaymentInstructions(root) {
    const section = add(
        'section',
        undefined,
        root,
        'payment-instructions-panel'
    );

    add('span', 'RECEIVING CONFIGURATION', section, 'payment-kicker');
    add('h3', 'Payment instructions', section);

    add(
        'p',
        'Configure the receiving details customers see after accepting a quotation. Verify every account detail before activating it.',
        section
    );

    const notice = add('p', 'Loading payment instructions…', section);
    notice.className = 'payment-notice';
    notice.setAttribute('role', 'status');

    const grid = add('div', undefined, section, 'payment-instructions-grid');

    try {
        const data = await api('/api/admin/payment-instructions');

        notice.textContent = '';

        for (const currency of currencies) {
            const old = data.instructions.find(
                item => item.currency === currency
            );

            const form = add(
                'form',
                undefined,
                grid,
                'payment-instructions-form'
            );

            add('h4', currency, form);

            const label = add('label', 'Payment methods and instructions', form);
            const input = add('textarea', undefined, label);

            input.required = true;
            input.maxLength = 3000;
            input.rows = 5;
            input.placeholder =
                'Bank name, account name, account number, transfer details and payment reference instructions.';
            input.value = old?.instructions || '';

            const activeLabel = add('label', undefined, form, 'payment-active');
            const active = add('input', undefined, activeLabel);

            active.type = 'checkbox';
            active.checked = old?.active === 1;

            add('span', 'Show these instructions to eligible customers', activeLabel);

            const save = add(
                'button',
                'Save ' + currency + ' instructions',
                form,
                'payment-button primary'
            );

            save.type = 'submit';

            const status = add('p', '', form, 'payment-notice');
            status.setAttribute('role', 'status');

            form.onsubmit = async event => {
                event.preventDefault();

                if (!input.value.trim()) {
                    status.textContent = 'Enter payment instructions first.';
                    return;
                }

                if (!window.confirm(
                    `Save ${currency} receiving instructions? Double-check the receiving details.`
                )) return;

                save.disabled = true;
                status.textContent = 'Saving…';

                try {
                    await api('/api/admin/payment-instructions', {
                        method: 'POST',
                        body: JSON.stringify({
                            currency,
                            instructions: input.value.trim(),
                            active: active.checked
                        })
                    });

                    status.textContent = 'Payment instructions saved.';
                } catch (error) {
                    status.textContent = error.message;
                } finally {
                    save.disabled = false;
                }
            };
        }
    } catch (error) {
        notice.textContent =
            error.message || 'Unable to load payment instructions.';
    }
}
