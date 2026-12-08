const endpoint = '/api/marketplace/notification-preferences';

export async function renderNotificationPreferences(root, current) {
    const section = document.createElement('section');
    section.className = 'workspace-session notification-preferences';
    root.append(section);
    const heading = document.createElement('h3');
    heading.textContent = 'Email preferences';
    section.append(heading);
    const description = document.createElement('p');
    description.textContent = 'Choose whether Leakendia sends account and service updates to your email. Important updates remain available inside your workspace.';
    section.append(description);
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    section.append(status);

    try {
        const response = await fetch(endpoint, { credentials: 'same-origin', cache: 'no-store' });
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.error || 'Unable to load email preferences.');
        if (!current()) return;

        const label = document.createElement('label');
        label.className = 'notification-preferences-toggle';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = Boolean(data.preferences?.email_enabled);
        const text = document.createElement('span');
        text.textContent = 'Send me email notifications';
        label.append(checkbox, text);
        section.insertBefore(label, status);

        checkbox.addEventListener('change', async () => {
            checkbox.disabled = true;
            status.textContent = 'Saving…';
            try {
                const save = await fetch(endpoint, {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email_enabled: checkbox.checked })
                });
                const result = await save.json();
                if (!save.ok || !result.success) throw new Error(result.error || 'Unable to save preferences.');
                status.textContent = 'Your email preference has been saved.';
            } catch (error) {
                checkbox.checked = !checkbox.checked;
                status.textContent = error.message;
            } finally {
                checkbox.disabled = false;
            }
        });
    } catch (error) {
        status.textContent = error.message;
    }
}
