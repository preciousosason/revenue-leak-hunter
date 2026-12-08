import { api } from '../core/api.js';
import { switchView } from '../core/navigation.js';

let requestToken = 0;
const $ = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = String(text);
  return node;
};
const number = value => Number(value || 0).toLocaleString();
const date = value => value ? new Date(value.replace(' ', 'T') + (value.endsWith('Z') ? '' : 'Z')).toLocaleString() : 'Date unavailable';
const money = (minor, currency) => {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || 'USD', maximumFractionDigits: 2 }).format(Number(minor || 0) / 100); }
  catch { return `${currency || ''} ${(Number(minor || 0) / 100).toFixed(2)}`; }
};
function action(label, view, cls = '') {
  const b = $('button', `ops-action ${cls}`, label);
  b.type = 'button'; b.addEventListener('click', () => switchView(view));
  return b;
}
function panel(title, eyebrow, actionNode) {
  const card = $('section', 'ops-panel');
  const head = $('header', 'ops-panel-head');
  const copy = $('div'); copy.append($('span', 'ops-eyebrow', eyebrow), $('h3', '', title));
  head.append(copy); if (actionNode) head.append(actionNode); card.append(head);
  return card;
}
function row(primary, secondary, meta, view) {
  const item = $('article', 'ops-row');
  const main = $('div', 'ops-row-main');
  main.append($('strong', '', primary || 'Untitled record'), $('span', '', secondary || 'Details unavailable'));
  item.append(main, $('span', 'ops-row-meta', meta || ''));
  if (view) { item.tabIndex = 0; item.setAttribute('role', 'button'); item.addEventListener('click', () => switchView(view)); item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchView(view); } }); }
  return item;
}
function sectionList(title, eyebrow, rows, empty, view, formatter) {
  const card = panel(title, eyebrow, action('Open queue ↗', view));
  const list = $('div', 'ops-list');
  if (!rows.length) list.append($('p', 'ops-empty', empty));
  rows.forEach(item => list.append(formatter(item)));
  card.append(list); return card;
}
function render(root, data) {
  root.replaceChildren();
  const s = data.summary || {};
  const header = $('header', 'ops-hero');
  const intro = $('div'); intro.append($('span', 'ops-eyebrow', 'LEAKENDIA / BUSINESS OPERATIONS'), $('h2', '', 'Operational command center'), $('p', '', 'A live view of work that needs a decision, a response, or a next step.'));
  const tools = $('div', 'ops-hero-tools');
  const stamp = $('span', 'ops-updated', `Updated ${new Date(data.generated_at).toLocaleTimeString()}`);
  const refresh = $('button', 'ops-refresh', '↻ Refresh'); refresh.type = 'button'; refresh.addEventListener('click', loadOperationsDashboard);
  tools.append(stamp, refresh); header.append(intro, tools); root.append(header);

  const metrics = [
    ['NEW REQUESTS', s.requests_new, 'Submitted and awaiting review', 'requests'],
    ['OPEN REQUESTS', s.requests_open, 'Not closed or cancelled', 'requests'],
    ['QUOTES TO FOLLOW UP', s.quotations_waiting, 'Sent, awaiting customer response', 'requests'],
    ['PAYMENTS TO VERIFY', s.payments_pending, 'Evidence awaiting manual review', 'payments'],
    ['ACTIVE PROJECTS', s.projects_active, 'Currently being delivered', 'projects'],
    ['CUSTOMERS · 7 DAYS', s.customers_7d, `${number(s.customers_total)} total customer records`, 'clients']
  ];
  const grid = $('div', 'ops-metric-grid');
  metrics.forEach(([label, value, note, view], i) => {
    const card = $('button', 'ops-metric'); card.type = 'button'; card.addEventListener('click', () => switchView(view));
    card.append($('span', 'ops-metric-label', label), $('strong', 'ops-metric-value', number(value)), $('span', 'ops-metric-note', note), $('span', 'ops-metric-index', String(i + 1).padStart(2, '0'))); grid.append(card);
  }); root.append(grid);

  const attention = $('section', 'ops-attention');
  attention.append($('div', 'ops-section-title', 'Needs attention now'));
  const alerts = [
    ['Requests awaiting review', s.requests_new, 'requests'],
    ['Quotation responses pending', s.quotations_waiting, 'quotations'],
    ['Payments awaiting verification', s.payments_pending, 'payments'],
    ['Customer messages awaiting reply', s.conversations_waiting_reply, 'inbox'],
    ['Projects paused', s.projects_paused, 'projects']
  ];
  const alertGrid = $('div', 'ops-alert-grid');
  alerts.forEach(([label, value, view]) => { const a = $('button', `ops-alert ${Number(value) ? 'is-active' : ''}`); a.type = 'button'; a.addEventListener('click', () => switchView(view)); a.append($('strong', '', number(value)), $('span', '', label), $('span', 'ops-alert-arrow', '↗')); alertGrid.append(a); });
  attention.append(alertGrid); root.append(attention);

  const columns = $('div', 'ops-content-grid');
  columns.append(sectionList('Service requests', '01 / INTAKE', data.attention?.requests || [], 'No open requests. The queue is clear.', 'requests', r => row(r.order_reference || r.id, `${r.name || 'Customer'} · ${r.email || ''}`, `${r.status} · ${date(r.created_at)}`, 'requests')));
  columns.append(sectionList('Payment verification', '02 / FINANCE', data.attention?.payments || [], 'No payments are waiting for verification.', 'payments', p => row(money(p.amount_minor, p.currency), `${p.name || 'Customer'} · ${p.order_reference || ''}`, `Pending · ${date(p.created_at)}`, 'payments')));
  columns.append(sectionList('Quotation follow-ups', '03 / COMMERCIAL', data.attention?.quotations || [], 'No quotations are awaiting a response.', 'quotations', q => row(q.order_reference || q.id, `${q.name || 'Customer'} · Revision ${q.revision}`, `${q.status} · ${money(q.subtotal_minor - q.discount_minor, q.currency)}`, 'quotations')));
  columns.append(sectionList('Customer replies', '04 / COMMUNICATION', data.attention?.replies || [], 'No latest customer messages are waiting for a reply.', 'inbox', c => row(c.name || 'Customer', c.subject || 'Conversation', `Last message · ${date(c.last_message_at)}`, 'inbox')));
  root.append(columns);

  const lower = $('div', 'ops-content-grid ops-lower-grid');
  lower.append(sectionList('Recent business activity', 'LIVE FEED', data.activity || [], 'No business activity recorded yet.', 'requests', e => {
    const target = ({ request: 'requests', quotation: 'quotations', payment: 'payments', project: 'projects', customer: 'clients' })[e.kind] || 'overview';
    return row(e.title, `${e.customer || 'Customer'} · ${e.reference || ''}`, date(e.happened_at), target);
  }));
  lower.append(sectionList('Latest customers', 'CUSTOMER SIGNAL', data.recent_customers || [], 'No customer records yet.', 'clients', c => row(c.name, c.email, `Joined ${date(c.created_at)}`, 'clients')));
  root.append(lower);
  root.append($('p', 'ops-footnote', 'Financial figures are shown only in their source currency. All payment verification, quotation decisions, and project status changes remain manual.'));
}

export async function loadOperationsDashboard() {
  const root = document.getElementById('ops-center-root');
  if (!root) return;
  const token = ++requestToken;
  root.replaceChildren($('p', 'ops-loading', 'Loading operational intelligence…'));
  try {
    const data = await api('/api/admin/operations-dashboard');
    if (token !== requestToken) return;
    render(root, data);
  } catch (error) {
    if (token !== requestToken) return;
    root.replaceChildren();
    const box = $('div', 'ops-error'); box.append($('strong', '', 'Operational data could not be loaded'), $('p', '', error.message || 'Check the admin API and try again.'));
    const retry = $('button', 'ops-refresh', 'Retry'); retry.type = 'button'; retry.addEventListener('click', loadOperationsDashboard); box.append(retry); root.append(box);
  }
}
