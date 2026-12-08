// Dedicated admin session cookie. Kept separate from customer sessions.
const COOKIE = '__Host-leakendia_admin';
const LOCAL_COOKIE = 'leakendia_admin_local';

function local(request) {
  const url = new URL(request.url);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export function readAdminCookie(request) {
  const name = local(request) ? LOCAL_COOKIE : COOKIE;
  const parts = (request.headers.get('Cookie') || '').split(';');
  const matches = [];
  for (const part of parts) {
    const index = part.indexOf('=');
    if (index < 0 || part.slice(0, index).trim() !== name) continue;
    try { matches.push(decodeURIComponent(part.slice(index + 1).trim())); }
    catch { return null; }
  }
  return matches.length === 1 && matches[0] ? matches[0] : null;
}

export function adminSessionCookie(request, token, maxAge = 60 * 60 * 8) {
  const isLocal = local(request);
  const name = isLocal ? LOCAL_COOKIE : COOKIE;
  return [
    `${name}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${Math.max(0, Math.floor(maxAge))}`,
    ...(isLocal ? [] : ['Secure'])
  ].join('; ');
}

export function clearAdminSessionCookie(request) {
  return adminSessionCookie(request, '', 0) + '; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
}
