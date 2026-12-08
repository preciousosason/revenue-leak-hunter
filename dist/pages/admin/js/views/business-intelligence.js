import { api } from '../core/api.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const number = value => new Intl.NumberFormat('en-US').format(Number(value || 0));
const money = (minor,currency='USD') => new Intl.NumberFormat('en-US',{style:'currency',currency,maximumFractionDigits:2}).format(Number(minor||0)/100);
const moneyTotals = (rows,key) => (rows||[]).filter(row=>Number(row[key]||0)!==0).map(row=>money(row[key],row.currency)).join(' · ') || '—';
let sequence = 0;
let lastReport = null;

function filters() {
    const start = $('analytics-start')?.value;
    const end = $('analytics-end')?.value;
    const timezone = $('analytics-timezone')?.value === 'UTC' ? 'UTC' : 'Africa/Lagos';
    const params = new URLSearchParams({timezone});
    if (start) params.set('start',start);
    if (end) params.set('end',end);
    return params;
}

function table(headers, rows, empty='No records in this period.') {
    if (!rows.length) return `<p class="bi-empty">${esc(empty)}</p>`;
    return `<div class="bi-table-wrap"><table class="bi-table"><thead><tr>${headers.map(x=>`<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
}

function metric(label,value,note) {
    return `<article class="bi-metric"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>${esc(note)}</small></article>`;
}

function render(data) {
    lastReport = data;
    const s = data.summary || {};
    const d = data.delivery || {};
    const root = $('business-intelligence-root');
    if (!root) return;

    const seenDays = new Set();
    const trendRows = (data.trend || []).map(row => {
        const firstForDay = !seenDays.has(row.day);
        seenDays.add(row.day);
        return `<tr><td>${esc(row.day)}</td><td>${esc(row.currency || '—')}</td><td>${firstForDay ? number(row.requests) : '—'}</td><td>${number(row.verified_payments)}</td><td>${money(row.cash_received_minor,row.currency || 'USD')}</td></tr>`;
    });
    const demandRows = (data.serviceDemand || []).map(row => `<tr><td>${esc(row.service_title)}</td><td>${number(row.request_count)}</td><td>${number(row.units_requested)}</td></tr>`);
    const sourceRows = (data.acquisition || []).map(row => `<tr><td>${esc(row.source || 'Unattributed')}</td><td>${esc(row.medium || '—')}</td><td>${number(row.enquiries)}</td></tr>`);
    const customerRows = (data.topCustomers || []).map(row => `<tr><td>${esc(row.name)}</td><td>${esc(row.business || '—')}</td><td>${esc(row.currency || '—')}</td><td>${number(row.requests)}</td><td>${money(row.verified_cash_minor,row.currency || 'USD')}</td></tr>`);

    root.innerHTML = `
      <header class="bi-header"><div><span class="analytics-kicker">10 / COMMERCIAL PERFORMANCE</span><h3>Business intelligence</h3><p>Commercial outcomes and delivery health, separate from website traffic.</p></div><div class="bi-header-meta">Updated ${esc(new Date(data.generatedAt).toLocaleString())}</div></header>
      <div class="bi-metrics">
        ${metric('Verified cash received',moneyTotals(data.currencyTotals,'cashReceivedMinor'),'Manually verified payments, separated by currency')}
        ${metric('Accepted contract value',moneyTotals(data.currencyTotals,'acceptedContractMinor'),'Accepted quotations, less discounts')}
        ${metric('Open sales pipeline',moneyTotals(data.currencyTotals,'openPipelineMinor'),`${number(s.openQuotations)} quotations awaiting a decision`)}
        ${metric('Service requests',number(s.requestsCreated),`${number(s.newCustomers)} new registered customers`)}
        ${metric('Quotation decision rate',`${Number(s.quoteDecisionRate||0).toFixed(1)}%`,'Accepted ÷ accepted and declined decisions')}
        ${metric('Payment reviews pending',number(s.pendingPaymentReviews),`${moneyTotals(data.currencyTotals,'pendingPaymentMinor')} submitted, not yet verified`)}
      </div>
      <div class="bi-grid">
        <article class="analytics-panel"><div class="analytics-panel-heading"><div><span class="analytics-kicker">11 / DELIVERY</span><h3>Project operations</h3></div></div><div class="bi-delivery-grid">
          ${metric('Active projects',number(d.active_projects),'Current snapshot')}
          ${metric('Paused projects',number(d.paused_projects),'Current snapshot')}
          ${metric('Completed projects',number(d.completed_projects),'Completed in selected period')}
          ${metric('Overdue tasks',number(d.overdue_tasks),'Open tasks past due date')}
          ${metric('Blocked tasks',number(d.blocked_tasks),'Current snapshot')}
          ${metric('Tasks completed',number(d.tasks_completed),'Completed in selected period')}
        </div></article>
        <article class="analytics-panel"><div class="analytics-panel-heading"><div><span class="analytics-kicker">12 / ACQUISITION</span><h3>Verified enquiry sources</h3></div></div>${table(['Source','Medium','Enquiries'],sourceRows)}</article>
      </div>
      <div class="bi-grid">
        <article class="analytics-panel"><div class="analytics-panel-heading"><div><span class="analytics-kicker">13 / DEMAND</span><h3>Most requested services</h3></div></div><p class="analytics-note">Based on service request snapshots, not final invoiced revenue.</p>${table(['Service','Requests','Units'],demandRows)}</article>
        <article class="analytics-panel"><div class="analytics-panel-heading"><div><span class="analytics-kicker">14 / CUSTOMER VALUE</span><h3>Top customers by verified cash</h3></div></div>${table(['Customer','Business','Currency','Requests','Verified cash'],customerRows)}</article>
      </div>
      <article class="analytics-panel"><div class="analytics-panel-heading"><div><span class="analytics-kicker">15 / DAILY ACTIVITY</span><h3>Requests and verified payments</h3></div></div>${table(['Day','Currency','Requests','Verified payments','Cash received'],trendRows)}</article>
      <details class="bi-definitions"><summary>Definitions and reporting limitations</summary><p>Verified cash received counts payment records whose status is verified and whose review timestamp falls in the selected period. Accepted contract value counts accepted quotation subtotal less discount. Open pipeline counts quotations currently marked sent. These are different measures and must not be added together.</p><p>Quotation decision rate uses accepted and declined quotations responded to in the selected period; revision requests are excluded. Service demand uses the service title captured when a customer submitted a request. Customer cash totals are attributed through accepted quotations linked to that customer's requests. Delivery task metrics are current snapshots except completed task/project counts, which use update timestamps.</p><p>Monetary totals are grouped by the currency on each quotation. Different currencies are never added together. Daily request counts appear once per date even when that date has verified payments in multiple currencies.</p></details>
      <div class="bi-export-row"><button type="button" id="bi-export" class="analytics-btn">Export business report CSV</button><span class="analytics-note">Period: ${esc(data.range.startDate)} → ${esc(data.range.endDate)} · ${esc(data.range.timezone)}</span></div>
    `;

    $('bi-export')?.addEventListener('click', exportCSV);
}

function exportCSV() {
    if (!lastReport) return;
    const rows = [
        ['Metric','Value'],
        ...(lastReport.currencyTotals||[]).flatMap(row=>[['Verified cash received '+row.currency+' minor units',row.cashReceivedMinor],['Accepted contract value '+row.currency+' minor units',row.acceptedContractMinor],['Open pipeline '+row.currency+' minor units',row.openPipelineMinor],['Pending payment evidence '+row.currency+' minor units',row.pendingPaymentMinor]]),
        ['Requests created',lastReport.summary.requestsCreated],
        ['New customers',lastReport.summary.newCustomers],
        ['Quotation decision rate percent',lastReport.summary.quoteDecisionRate],
        ['Pending payment reviews',lastReport.summary.pendingPaymentReviews],
        ['Active projects',lastReport.delivery.active_projects],
        ['Overdue tasks',lastReport.delivery.overdue_tasks],
        ['Blocked tasks',lastReport.delivery.blocked_tasks],
        [],['Daily activity'],['Date','Currency','Requests','Verified payments','Cash received minor units'],
        ...(lastReport.trend||[]).map(x=>[x.day,x.currency,x.requests,x.verified_payments,x.cash_received_minor])
    ];
    const csv = rows.map(row=>row.map(v=>'"'+String(v??'').replace(/"/g,'""')+'"').join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
    const a = document.createElement('a');
    a.href=url; a.download='leakendia-business-report.csv'; a.click(); URL.revokeObjectURL(url);
}

export async function loadBusinessIntelligence() {
    const root = $('business-intelligence-root');
    if (!root) return;
    const token = ++sequence;
    root.setAttribute('aria-busy','true');
    try {
        const data = await api(`/api/admin/analytics/business?${filters().toString()}`);
        if (token !== sequence) return;
        render(data);
    } catch (error) {
        if (token === sequence) root.innerHTML = `<p class="bi-error">${esc(error.message || 'Unable to load business reporting.')}</p>`;
    } finally {
        if (token === sequence) root.removeAttribute('aria-busy');
    }
}

export function initBusinessIntelligence() {
    const form = $('analytics-filters');
    if (!form || form.dataset.businessIntelligenceBound) return;
    form.dataset.businessIntelligenceBound = '1';
    form.addEventListener('submit', () => queueMicrotask(() => loadBusinessIntelligence()), true);
}
