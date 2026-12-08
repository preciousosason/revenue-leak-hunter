export function initLogin({ onLoginSuccess } = {}) {
    const loginForm = document.getElementById('admin-login-form');
    const passwordInput = document.getElementById('admin-password');
    const loginButton = document.getElementById('admin-login-button');
    const loginError = document.getElementById('admin-login-error');

    function showError(message) {
        if (!loginError) return;

        loginError.textContent = message;
        loginError.hidden = false;
    }

    function hideError() {
        if (!loginError) return;

        loginError.textContent = '';
        loginError.hidden = true;
    }

    if (!loginForm) return;

    loginForm.addEventListener('submit', async event => {
        event.preventDefault();
        hideError();

        const password = passwordInput?.value || '';

        if (!password) {
            showError('Enter your admin password.');
            return;
        }

        if (loginButton) {
            loginButton.disabled = true;
            loginButton.innerHTML =
                '<span>Authenticating...</span><span>...</span>';
        }

        try {
            const response = await fetch('/api/admin/login', {
                method: 'POST',
                credentials: 'same-origin',
                cache: 'no-store',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ password })
            });

            const data = await response.json().catch(() => null);

            if (!response.ok || !data?.success) {
                throw new Error(
                    data?.error || 'Invalid admin credentials.'
                );
            }

            if (passwordInput) passwordInput.value = '';

            onLoginSuccess?.();

        } catch (error) {
            console.error('Admin login error:', error);

            showError(
                error.message || 'Unable to authenticate.'
            );

        } finally {
            if (loginButton) {
                loginButton.disabled = false;
                loginButton.innerHTML =
                    '<span>Authenticate</span><span>→</span>';
            }
        }
    });
}