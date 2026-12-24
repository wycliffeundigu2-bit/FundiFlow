const STORAGE_KEY = 'fundiflow.workspace.v1';

const emptyState = () => ({
  business: { name: 'My business', currency: 'KES', phone: '', email: '', documentSettings: { accent_color: '#2563eb', footer_text: 'Thank you for choosing our business.', logo_url: '', show_business_phone: true, show_business_email: true } },
  customers: [], quotations: [], invoices: [], payments: [], projects: [], expenses: []
});

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved && typeof saved === 'object') return { ...emptyState(), ...saved, business: { ...emptyState().business, ...(saved.business || {}), documentSettings: { ...emptyState().business.documentSettings, ...((saved.business || {}).documentSettings || {}) } } };
  } catch (error) {
    console.warn('FundiFlow could not read saved workspace data.', error);
  }
  return emptyState();
}

let state = loadState();
let toastTimer;
let activeQuoteSendTrigger = null;
let activeQuoteSendContext = null;
let pendingConfirmationAction = null;
let subscriptionStatusPolls = 0;
let subscriptionStatusTimer = null;
const content = document.getElementById('pageContent');
const modalRoot = document.getElementById('modalRoot');
const toast = document.getElementById('toast');
const currencyOptions = ['KES', 'USD', 'UGX', 'TZS'];
const pages = {
  dashboard: 'Overview', customers: 'Customers', quotations: 'Quotations', invoices: 'Invoices',
  projects: 'Projects', team: 'Team', portfolio: 'My Portfolio', expenses: 'Expenses', reports: 'Reports', subscription: 'Subscription', settings: 'Settings', dangerzone: 'Danger Zone'
};

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    const name = document.getElementById('businessNameSide');
    if (name) name.textContent = state.business.name || 'My business';
  } catch (error) {
    showToast('Could not save. Your browser storage may be full or disabled.');
  }
}

window.resetWorkspaceState = function () {
  if (modalRoot.querySelector('#quoteSendDialog')) closeQuotationSendDialog();
  state = emptyState();
  renderPage(currentPage);
};

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function money(value) {
  const amount = Number(value) || 0;
  try {
    return new Intl.NumberFormat('en-KE', { style: 'currency', currency: state.business.currency || 'KES', maximumFractionDigits: 2 }).format(amount);
  } catch {
    return `${state.business.currency || 'KES'} ${amount.toFixed(2)}`;
  }
}

function dateLabel(value) {
  if (!value) return '—';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? escapeHTML(value) : date.toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
}

function makeId() {
  return window.crypto?.randomUUID ? window.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}


let currentPage = 'dashboard';
let portfolioProjectPrefill = '';
let portfolioItems = [];
let teamWorkspace = { members: [], assignments: [], projects: [], comments: [], plan: '' };
let teamWorkspaceError = '';

function setPage(page) {
  if (!pages[page]) return;
  if (['subscription', 'dangerzone'].includes(page) && window.fundiFlowRole !== 'owner') {
    showToast('Only the business owner can access this section.');
    return;
  }
  if (page === 'settings' && !['owner', 'admin'].includes(window.fundiFlowRole)) {
    showToast('Your role cannot access business settings.');
    return;
  }
  if (page === 'team' && !window.fundiFlowCanViewTeam) {
    showToast('Only the owner or a team admin can manage the team.');
    return;
  }

  if (page === 'subscription') {
    subscriptionStatusPolls = 0;
    clearTimeout(subscriptionStatusTimer);
  }

  if (modalRoot.querySelector('#quoteSendDialog')) closeQuotationSendDialog();
  currentPage = page;

  document.querySelectorAll('.nav-link').forEach(link =>
    link.classList.toggle('active', link.dataset.page === page)
  );

  document.getElementById('pageCrumb').textContent = pages[page];
  document.getElementById('sidebar').classList.remove('open');
  document.querySelector('.app-shell').classList.remove('nav-open');
  document.getElementById('mobileMenu').setAttribute('aria-expanded', 'false');

  renderPage(page);
}

function heading(title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">FUNDIFLOW WORKSPACE</span><h1>${title}</h1><p>${description}</p></div>${action ? `<div class="heading-actions">${action}</div>` : ''}</div>`;
}

function button(label, action, style = 'primary') {
  return `<button class="btn btn-${style}" data-action="${action}">${label}</button>`;
}

function statCard(label, value, note, icon) {
  return `<article class="stat-card"><div class="stat-top"><span>${label}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${note}</div></article>`;
}

function statusTag(value) {
  const clean = String(value || 'Draft').toLowerCase().replace(/\s+/g, '-');
  return `<span class="status ${escapeHTML(clean)}">${escapeHTML(value || 'Draft')}</span>`;
}

function customerName(id) {
  return state.customers.find(customer => customer.id === id)?.name || 'Customer not found';
}

function isVerifiedPayment(payment) {
  return payment.verified === true;
}

function isSendableDraftQuotation(quotation) {
  if (!quotation || String(quotation.status || '').trim().toLowerCase() !== 'draft') return false;
  if (!quotation.customerId || !Number.isFinite(Number(quotation.amount)) || Number(quotation.amount) < 0) return false;
  if (!Array.isArray(quotation.items) || quotation.items.length === 0) return false;

  return quotation.items.every(item =>
    String(item.name || '').trim() &&
    Number.isFinite(Number(item.quantity)) &&
    Number(item.quantity) > 0 &&
    Number.isFinite(Number(item.unitAmount)) &&
    Number(item.unitAmount) >= 0 &&
    Number.isFinite(Number(item.totalAmount)) &&
    Number(item.totalAmount) >= 0
  );
}

function isShareableQuotation(quotation) {
  return ['draft', 'sent', 'viewed'].includes(
    String(quotation?.status || '').trim().toLowerCase()
  ) && isSendableDraftQuotation({ ...quotation, status: 'Draft' });
}

function normalizeWhatsAppPhone(value) {
  const cleaned = String(value || '').trim().replace(/[^\d+]/g, '');
  let digits;

  if (cleaned.startsWith('+')) digits = cleaned.slice(1);
  else if (cleaned.startsWith('00')) digits = cleaned.slice(2);
  else digits = cleaned;

  if (/^0[17]\d{8}$/.test(digits)) digits = `254${digits.slice(1)}`;
  else if (/^[17]\d{8}$/.test(digits)) digits = `254${digits}`;

  return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}

function isCustomerPhoneVerified(customer) {
  const normalizedPhone = normalizeWhatsAppPhone(customer?.phone);
  return Boolean(
    normalizedPhone &&
    customer?.phoneVerificationStatus === 'verified' &&
    customer?.phoneVerifiedAt &&
    customer?.phoneVerifiedNumber === normalizedPhone
  );
}

function closeQuotationSendDialog() {
  modalRoot.innerHTML = '';
  if (activeQuoteSendTrigger?.isConnected) activeQuoteSendTrigger.disabled = false;
  activeQuoteSendTrigger = null;
  activeQuoteSendContext = null;
}

async function openQuotationSendDialog(quotationId, trigger) {
  if (trigger?.disabled) return;
  const cached = state.quotations.find(item => item.id === quotationId);
  if (!isShareableQuotation(cached)) {
    showToast('Only saved, itemised quotations with a customer can be published.');
    return;
  }
  if (trigger) { trigger.disabled = true; trigger.dataset.originalLabel = trigger.textContent; trigger.textContent = 'Sending…'; }
  try {
    const [quotations, customers] = await Promise.all([
      window.FundiFlowDB.load('quotations'), window.FundiFlowDB.load('customers')
    ]);
    const quotation = quotations.find(item => item.id === quotationId);
    if (!isShareableQuotation(quotation)) throw new Error('This quotation can no longer be published. Refresh and try again.');
    const customer = customers.find(item => item.id === quotation.customerId);
    if (!customer) throw new Error('The quotation customer could not be verified for this business.');
    await publishQuotationToPortal(quotation, customer);
  } catch (error) {
    console.error('Quotation portal publishing failed:', error);
    showToast(error.message || 'Could not publish the quotation.');
  } finally {
    if (trigger?.isConnected) {
      trigger.disabled = false;
      trigger.textContent = trigger.dataset.originalLabel || 'Send to Customer Portal';
      delete trigger.dataset.originalLabel;
    }
  }
}

async function publishQuotationToPortal(quotation, customer) {
  if (!window.FundiFlowDB || typeof window.FundiFlowDB.createQuotationShareLink !== 'function') {
    throw new Error('Customer portal publishing is not configured in the database client.');
  }
  const portalUrl = new URL('customer-portal.html', window.location.href);
  portalUrl.search = ''; portalUrl.hash = '';
  await window.FundiFlowDB.createQuotationShareLink({
    quotationId: quotation.id, customerId: customer.id,
    portalUrl: portalUrl.toString(), unverifiedConfirmation: false
  });
  const quotations = await window.FundiFlowDB.load('quotations');
  updateQuotationList(quotations);
  showToast(`Quotation ${quotation.number || ''} published to ${customer.name || 'the customer'}’s portal.`);
}

async function handleQuotationShareConfirm() {
  const context = activeQuoteSendContext;
  const button = modalRoot.querySelector('[data-quote-send-confirm]');
  if (!context || !button || button.disabled) return;
  button.disabled = true;
  button.textContent = 'Publishing…';
  modalRoot.querySelector('[data-send-message]').textContent = 'Creating the private customer portal link…';
  try {
    await publishQuotationToPortal(context.quotation, context.customer);
  } catch (error) {
    const message = modalRoot.querySelector('[data-send-message]');
    if (message) message.textContent = error.message || 'Could not publish the quotation.';
    modalRoot.querySelector('.quote-send-status')?.classList.add('is-error');
    button.disabled = false;
    button.textContent = 'Publish to Customer Portal';
  }
}

function updateQuotationList(quotations) {
  state.quotations = quotations;
  saveState();
  if (currentPage === 'quotations') renderPage('quotations');
}

function renderDashboard() {
  const activeInvoices = state.invoices.filter(invoice =>
    !['Draft', 'Cancelled'].includes(invoice.status)
  );
  const invoiced = activeInvoices.reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0);
  const outstanding = activeInvoices.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.amount) - Number(invoice.paid || 0)), 0);
  const verifiedPayments = state.payments.filter(isVerifiedPayment);
  const collected = verifiedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const expenses = state.expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const activeProjects = state.projects.filter(project => !['Completed', 'Cancelled'].includes(project.status)).length;
  const pendingQuotations = state.quotations.filter(quotation =>
    !['Accepted', 'Rejected', 'Expired', 'Cancelled'].includes(quotation.status)
  ).length;
  const recent = [...state.invoices].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, 5);
  const activities = [
    ...state.invoices.map(record => ({
      label: 'Invoice created',
      detail: `${record.number || 'Invoice'} · ${customerName(record.customerId)}`,
      amount: Number(record.amount || 0),
      date: record.createdAt,
      icon: '▧'
    })),
    ...state.quotations.map(record => ({
      label: 'Quotation created',
      detail: `${record.number || 'Quotation'} · ${customerName(record.customerId)}`,
      amount: Number(record.amount || 0),
      date: record.createdAt,
      icon: '▤'
    })),
    ...state.projects.map(record => ({
      label: 'Project created',
      detail: record.title || 'Project',
      amount: null,
      date: record.createdAt,
      icon: '▣'
    })),
    ...state.expenses.map(record => ({
      label: 'Expense recorded',
      detail: record.title || record.category || 'Expense',
      amount: Number(record.amount || 0),
      date: record.createdAt || record.date,
      icon: '↘'
    })),
    ...verifiedPayments.map(record => ({
      label: 'Payment recorded',
      detail: record.method || record.reference || 'Verified customer payment',
      amount: Number(record.amount || 0),
      date: record.createdAt || record.date,
      icon: '↗'
    }))
  ].filter(activity => activity.date)
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
    .slice(0, 5);

  const activityRows = activities.length
    ? activities.map(activity => {
      const date = new Date(activity.date);
      const dateText = Number.isNaN(date.getTime())
        ? ''
        : date.toLocaleDateString('en-KE', { day: 'numeric', month: 'short' });
      return `<li class="activity-item"><span class="activity-icon" aria-hidden="true">${activity.icon}</span><span class="activity-copy"><strong>${escapeHTML(activity.label)}</strong><small>${escapeHTML(activity.detail)} · ${escapeHTML(dateText)}</small></span>${activity.amount === null ? '' : `<span class="activity-amount">${money(activity.amount)}</span>`}</li>`;
    }).join('')
    : '<li class="empty-row">Recent records will appear here.</li>';

  const projectRows = state.projects
    .filter(project => !['Completed', 'Cancelled'].includes(project.status))
    .slice(0, 4)
    .map(project => `<li class="project-pulse-item"><span class="activity-icon" aria-hidden="true">▣</span><span class="project-pulse-copy"><strong>${escapeHTML(project.title || 'Project')}</strong><small>Due ${escapeHTML(dateLabel(project.dueDate))}</small></span>${statusTag(project.status)}</li>`)
    .join('') || '<li class="empty-row">No active projects yet.</li>';

  const months = [];
  for (let offset = 5; offset >= 0; offset--) {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - offset);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    const payments = verifiedPayments
      .filter(payment => String(payment.date || payment.createdAt || '').slice(0, 7) === key)
      .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const billed = activeInvoices
      .filter(invoice => String(invoice.createdAt || '').slice(0, 7) === key)
      .reduce((sum, invoice) => sum + Number(invoice.amount || 0), 0);
    months.push({
      label: date.toLocaleDateString('en', { month: 'short' }),
      payments,
      billed
    });
  }
  const max = Math.max(
    ...months.flatMap(month => [month.payments, month.billed]),
    1
  );
  const chart = months.map(month => `<div class="chart-column" title="${escapeHTML(month.label)}: billed ${escapeHTML(money(month.billed))}, received ${escapeHTML(money(month.payments))}"><span class="bar billed" style="height:${month.billed ? Math.max(5, month.billed / max * 100) : 3}%"></span><span class="bar primary" style="height:${month.payments ? Math.max(5, month.payments / max * 100) : 3}%"></span></div>`).join('');
  const rows = recent.length ? recent.map(invoice => `<tr><td>${escapeHTML(invoice.number)}</td><td>${escapeHTML(customerName(invoice.customerId))}</td><td>${money(invoice.amount)}</td><td>${statusTag(invoice.status)}</td></tr>`).join('') : '<tr><td colspan="4" class="empty-row">No invoices yet. Create your first invoice to get started.</td></tr>';
  return `${heading('Your business at a glance', `A clear view of ${escapeHTML(state.business.name || 'your business')}.`, button('+ New invoice', 'new:invoices'))}
    <section class="panel mobile-quick-actions"><div class="panel-header"><div><h2>Quick actions</h2><p>Shortcuts to your most-used tasks</p></div></div><div class="quick-list mobile-quick-list"><button class="quick-action" data-action="new:customers"><span class="quick-icon">♙</span><span><strong>Add a customer</strong><small>Save a new customer</small></span></button><button class="quick-action" data-action="new:quotations"><span class="quick-icon">▤</span><span><strong>Create a quotation</strong><small>Prepare a price proposal</small></span></button><button class="quick-action" data-action="new:projects"><span class="quick-icon">▣</span><span><strong>Start a project</strong><small>Track upcoming work</small></span></button></div></section>
    <div class="stats-grid">${statCard('Total billed', money(invoiced), 'Invoice totals, including unpaid amounts', '▤')}${statCard('Verified payments', money(collected), 'Unverified entries are excluded', '↗')}${statCard('Outstanding', money(outstanding), 'Remaining invoice balances', '▧')}${statCard('Total expenses', money(expenses), 'From recorded expense entries', '↘')}${statCard('Estimated profit', money(collected - expenses), 'Verified payments minus expenses', '◈')}${statCard('Active projects', activeProjects, 'Planned or in progress', '▣')}${statCard('Pending quotations', pendingQuotations, 'Awaiting a final decision', '◷')}</div>
    <div class="dashboard-grid"><section class="panel"><div class="panel-header"><div><h2>Revenue overview</h2><p>Invoice totals compared with verified payments</p></div><div class="revenue-summary"><strong>${money(collected)}</strong></div></div><div class="chart-wrap">${chart}</div><div class="chart-labels">${months.map(month => `<span>${escapeHTML(month.label)}</span>`).join('')}</div><div class="chart-legend"><span><i class="legend-billed"></i>Billed</span><span><i></i>Verified payments</span></div></section>
    <section class="panel desktop-quick-actions"><div class="panel-header"><div><h2>Quick actions</h2><p>Keep your work moving</p></div></div><div class="quick-list"><button class="quick-action" data-action="new:customers"><span class="quick-icon">♙</span><span><strong>Add a customer</strong><small>Keep contact details in one place</small></span></button><button class="quick-action" data-action="new:quotations"><span class="quick-icon">▤</span><span><strong>Create a quotation</strong><small>Prepare a clear price proposal</small></span></button><button class="quick-action" data-action="new:projects"><span class="quick-icon">▣</span><span><strong>Start a project</strong><small>Track upcoming work</small></span></button></div></section></div>
    <div class="dashboard-grid dashboard-grid-even"><section class="panel"><div class="panel-header"><div><h2>Recent activity</h2><p>Latest records in this workspace</p></div></div><ul class="activity-list">${activityRows}</ul></section><section class="panel"><div class="panel-header"><div><h2>Project pulse</h2><p>Status and due dates from active projects</p></div><button class="text-link" data-page="projects">View projects</button></div><ul class="project-pulse-list">${projectRows}</ul></section></div>
    <section class="panel"><div class="panel-header"><div><h2>Recent invoices</h2><p>Your latest billing activity</p></div><button class="text-link" data-page="invoices">View invoices →</button></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Invoice</th><th>Customer</th><th>Amount</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

const statusOptions = {
  quotations: ['Draft', 'Sent', 'Viewed', 'Accepted', 'Rejected', 'Expired'],
  invoices: ['Draft', 'Sent', 'Overdue', 'Cancelled'],
  projects: ['Planned', 'In Progress', 'On Hold', 'Completed', 'Cancelled']
};

const configs = {
  customers: { title: 'Customers', description: 'Manage customer contacts and keep important details together.', singular: 'customer', fields: ['name', 'email', 'phone', 'address'], columns: [['name', 'Customer'], ['email', 'Email'], ['phone', 'Phone'], ['phoneVerificationStatus', 'WhatsApp verification'], ['phoneVerifiedAt', 'Verified on'], ['address', 'Address']] },
  quotations: { title: 'Quotations', description: 'Prepare and track price proposals for your customers.', singular: 'quotation', fields: ['customerId', 'title', 'amount', 'validUntil', 'notes'], columns: [['number', 'Quote'], ['customerId', 'Customer'], ['title', 'Description'], ['itemization', 'Details'], ['amount', 'Amount'], ['validUntil', 'Valid until'], ['status', 'Status'], ['rejectionReason', 'Rejection reason'], ['respondedAt', 'Responded at']] },
  invoices: { title: 'Invoices', description: 'Track invoices; payment status changes require verified payment processing.', singular: 'invoice', fields: ['customerId', 'title', 'amount', 'dueDate', 'notes'], columns: [['number', 'Invoice'], ['customerId', 'Customer'], ['title', 'Description'], ['amount', 'Amount'], ['dueDate', 'Due date'], ['status', 'Status']] },
  projects: { title: 'Projects', description: 'Organize work, customers, deadlines and project budgets.', singular: 'project', fields: ['title', 'customerId', 'status', 'startDate', 'dueDate', 'budget'], columns: [['title', 'Project'], ['customerId', 'Customer'], ['status', 'Status'], ['startDate', 'Start'], ['dueDate', 'Due'], ['budget', 'Budget']] },
  expenses: { title: 'Expenses', description: 'Keep a simple record of business and project costs.', singular: 'expense', fields: ['title', 'category', 'amount', 'date', 'projectId', 'notes'], columns: [['title', 'Expense'], ['category', 'Category'], ['projectId', 'Project'], ['date', 'Date'], ['amount', 'Amount']] }
};

function displayValue(type, key, item) {
  const value = item[key];
  if (key === 'customerId') return escapeHTML(customerName(value));
  if (key === 'projectId') return escapeHTML(state.projects.find(project => project.id === value)?.title || '—');
  if (key === 'phoneVerificationStatus') {
    return isCustomerPhoneVerified(item) ? 'Verified' : 'Unverified';
  }
  if (key === 'phoneVerifiedAt') {
    return isCustomerPhoneVerified(item) && value
      ? dateLabel(String(value).slice(0, 10))
      : '—';
  }
  if (key === 'amount' || key === 'budget') return money(value);
  if (key === 'itemization') {
    const itemCount = Array.isArray(item.items) ? item.items.length : 0;
    return itemCount
      ? `<span class="quote-item-count">${itemCount} ${itemCount === 1 ? 'item' : 'items'}</span>`
      : '<span class="quote-legacy-tag">Legacy · amount only</span>';
  }
  if (key === 'status') return statusTag(value);
  if (key === 'respondedAt') {
    const date = value ? new Date(value) : null;
    return date && !Number.isNaN(date.getTime())
      ? escapeHTML(date.toLocaleString('en-KE'))
      : '—';
  }
  if (['date', 'dueDate', 'validUntil', 'startDate'].includes(key)) return dateLabel(value);
  if (key === 'number') return escapeHTML(value || '—');
  return escapeHTML(value || '—');
}

function renderList(type) {
  const config = configs[type];
  const items = [...state[type]].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const headers = config.columns.map(([, label]) => `<th>${label}</th>`).join('');
  const rows = items.length ? items.map(item => {
    const searchable = config.columns.map(([key]) => key === 'customerId' ? customerName(item[key]) : item[key]).join(' ');
    const cells = config.columns.map(([key]) => `<td>${displayValue(type, key, item)}</td>`).join('');
    const statusAction = type !== 'quotations' && statusOptions[type]
      ? `<button class="btn btn-secondary btn-small" data-action="status:${type}:${item.id}">Edit status</button>`
      : '';
    const portfolioAction = type === 'projects' && String(item.status).toLowerCase() === 'completed'
      ? `<button class="btn btn-secondary btn-small" data-action="portfolio-from-project:${item.id}">Add to portfolio</button>`
      : '';
    const paymentAction = type === 'invoices' && item.status !== 'Paid' && item.status !== 'Cancelled'
      ? '<button class="btn btn-secondary btn-small" type="button" data-action="review-payments">Review payments</button>'
      : '';
    const sendAction = type === 'quotations' && isShareableQuotation(item)
      ? `<button class="btn btn-secondary btn-small" data-action="send-quotation:${escapeHTML(item.id)}">${item.status === 'Draft' ? 'Send to Customer Portal' : 'Resend to Customer Portal'}</button>`
      : '';
    const convertAction = type === 'quotations' && item.status === 'Accepted'
      ? `<button class="btn btn-primary btn-small" data-action="convert-quotation:${escapeHTML(item.id)}">Create invoice</button>`
      : '';
    const revokeAction = type === 'quotations' &&
      ['Sent', 'Viewed', 'Accepted', 'Rejected', 'Expired'].includes(item.status)
      ? `<button class="btn btn-secondary btn-small" data-action="revoke-quotation:${escapeHTML(item.id)}">Revoke customer link</button>`
      : '';
    const editAction = type === 'customers'
  ? `<button class="btn btn-secondary btn-small" data-action="edit:customers:${item.id}">Edit</button>
     <button class="btn btn-secondary btn-small" data-action="portal:${item.id}">Customer link</button>`
  : '';

const documentActions = ['quotations','invoices'].includes(type) ? `<button class="btn btn-secondary btn-small" data-action="pdf-document:${type}:${escapeHTML(item.id)}">PDF</button><button class="btn btn-secondary btn-small" data-action="email-document:${type}:${escapeHTML(item.id)}">Email PDF</button>` : '';
    const actions = `${editAction}${sendAction}${convertAction}${revokeAction}${documentActions}${statusAction}${portfolioAction}${paymentAction}`;
    const deleteAction = type === 'quotations' && item.status !== 'Draft'
  ? '<span class="quote-locked-tag" title="This interface hides deletion for non-Draft quotations. Backend enforcement is not verified.">Interface locked · backend unverified</span>'
      : `<button class="text-link" data-action="delete:${type}:${item.id}" aria-label="Delete ${escapeHTML(config.singular)}">Delete</button>`;
    return `<tr data-search="${escapeHTML(searchable.toLowerCase())}">${cells}<td class="row-actions">${actions}${deleteAction}</td></tr>`;
  }).join('') : `<tr><td colspan="${config.columns.length + 1}" class="empty-row">No ${config.title.toLowerCase()} yet. Use “Add ${config.singular}” to create your first record.</td></tr>`;
  return `${heading(config.title, config.description, button(`+ Add ${config.singular}`, `new:${type}`))}<section class="content-card"><div class="list-toolbar"><label class="search-box"><input type="search" id="listSearch" placeholder="Search ${config.title.toLowerCase()}" aria-label="Search ${config.title.toLowerCase()}"></label><span class="subtle">${items.length} ${items.length === 1 ? 'record' : 'records'}</span></div><div class="table-wrap"><table class="data-table"><thead><tr>${headers}<th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}


function renderPortfolio() {
  const projectOptions = state.projects.map(project =>
    `<option value="${escapeHTML(project.id)}">${escapeHTML(project.title)} · ${escapeHTML(project.status)}</option>`
  ).join('');
  return `${heading('My Work Portfolio', 'Build trust with a visual record of the work your business delivers.')}
    <section class="portfolio-intro-panel">
      <div><span class="portfolio-kicker">YOUR DIGITAL SHOWROOM</span><h2>Show customers what you can build.</h2><p>Upload real project photos, add a short story, and publish the work to your customer portal.</p></div>
      <div class="portfolio-intro-mark" aria-hidden="true">⌂</div>
    </section>
    <section class="content-card portfolio-compose">
      <div class="panel-header"><div><h2>Publish a project</h2><p>Choose up to six photos for each portfolio post.</p></div><span class="portfolio-counter">01 / SHOWCASE</span></div>
      <form id="portfolioPostForm" class="portfolio-form">
        <div class="form-grid">
          <div class="field"><label for="portfolioTitle">Project title</label><input id="portfolioTitle" name="title" maxlength="120" placeholder="e.g. Modern three-bedroom roof installation" required></div>
          <div class="field"><label for="portfolioCategory">Work category</label><select id="portfolioCategory" name="category" required><option>General</option><option>Roofing</option><option>Roof installation</option><option>Roof repairs</option><option>Roof trusses</option><option>Roof waterproofing</option><option>Roof insulation</option><option>Gutters & rainwater systems</option><option>Other roofing works</option><option>Gypsum work</option><option>Gypsum ceilings & partitions</option><option>Ceiling installation</option><option>Construction</option><option>Plumbing</option><option>Electrical</option><option>Painting</option><option>Flooring & tiling</option><option>Carpentry</option><option>Welding & fabrication</option><option>Renovation</option><option>Landscaping</option></select></div>
          <div class="field full"><label for="portfolioDescription">Project description</label><textarea id="portfolioDescription" name="description" maxlength="1200" rows="3" placeholder="Describe the work completed, materials used, or the challenge solved."></textarea></div>
          <div class="field"><label for="portfolioProject">Link to an existing project (optional)</label><select id="portfolioProject" name="project_id"><option value="">Standalone portfolio post</option>${projectOptions}</select></div>
          <div class="field"><label for="portfolioPhotos">Project photos</label><input id="portfolioPhotos" name="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple required><small class="field-hint">JPG, PNG or WebP · up to 6 photos · 8 MB each</small></div>
        </div>
        <label class="portfolio-publish-option"><input type="checkbox" name="published" checked><span><strong>Publish to customer links</strong><small>Customers with your FundiFlow link can see this work.</small></span></label>
        <div class="portfolio-form-actions"><span class="portfolio-form-note">Only photos you choose to publish are shown to customers.</span><button class="btn btn-primary" type="submit">＋ Publish to portfolio</button></div>
      </form>
    </section>
    <section class="portfolio-library-section"><div class="panel-header"><div><h2>Portfolio gallery</h2><p>Manage the work customers can see.</p></div><span class="subtle" id="portfolioCount">Loading…</span></div><div id="portfolioGrid" class="portfolio-grid"><div class="portfolio-loading">Loading your work gallery…</div></div></section>`;
}

async function portfolioSignedUrl(path) {
  const { data, error } = await window.supabaseClient.storage.from('fundi-portfolio').createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}

function renderPortfolioCards(items) {
  const grid = document.getElementById('portfolioGrid');
  const count = document.getElementById('portfolioCount');
  if (!grid || !count) return;
  count.textContent = `${items.length} ${items.length === 1 ? 'project' : 'projects'}`;
  if (!items.length) {
    grid.innerHTML = '<div class="portfolio-empty"><span>⌂</span><h3>Your portfolio starts here</h3><p>Upload photos of your best work. Published projects will appear in the customer showcase.</p></div>';
    return;
  }
  grid.innerHTML = items.map(item => {
    const photos = item.image_urls || [];
    return `<article class="portfolio-work-card">
      <div class="portfolio-work-image"><img src="${escapeHTML(photos[0] || '')}" alt="${escapeHTML(item.title)}" loading="lazy">${photos.length > 1 ? `<span class="portfolio-photo-count">${photos.length} photos</span><div class="portfolio-thumb-strip">${photos.slice(1, 5).map((url, index) => `<img src="${escapeHTML(url)}" alt="${escapeHTML(item.title)} photo ${index + 2}" loading="lazy">`).join('')}</div>` : ''}</div>
      <div class="portfolio-work-body"><div class="portfolio-work-meta"><span>${escapeHTML(item.category)}</span><span class="portfolio-publish-state ${item.published ? 'is-published' : ''}">${item.published ? 'LIVE ON CUSTOMER LINK' : 'HIDDEN'}</span></div><h3>${escapeHTML(item.title)}</h3><p>${escapeHTML(item.description || 'No project description added.')}</p><div class="portfolio-work-actions"><button class="btn btn-secondary btn-small" data-action="portfolio-edit:${escapeHTML(item.id)}">Edit details</button><button class="btn btn-secondary btn-small" data-action="portfolio-toggle:${escapeHTML(item.id)}">${item.published ? 'Unpublish' : 'Publish'}</button><button class="text-link" data-action="portfolio-delete:${escapeHTML(item.id)}">Delete</button></div></div>
    </article>`;
  }).join('');
}

async function loadPortfolio() {
  const grid = document.getElementById('portfolioGrid');
  if (!grid || !window.fundiFlowBusinessId) return;
  try {
    const { data, error } = await window.supabaseClient.from('portfolio_items').select('*')
      .eq('business_id', window.fundiFlowBusinessId)
      .order('display_order', { ascending: true }).order('created_at', { ascending: false });
    if (error) throw error;
    portfolioItems = await Promise.all((data || []).map(async item => ({
      ...item,
      image_urls: await Promise.all((item.image_paths || []).map(path => portfolioSignedUrl(path)))
    })));
    renderPortfolioCards(portfolioItems);
  } catch (error) {
    console.error('Portfolio load failed:', error);
    grid.innerHTML = '<div class="portfolio-empty"><h3>Portfolio could not load</h3><p>' + escapeHTML(error.message || 'Please refresh and try again.') + '</p></div>';
  }
}

async function publishPortfolioPost(form) {
  const button = form.querySelector('[type="submit"]');
  const files = Array.from(form.elements.photos.files || []);
  if (!files.length || files.length > 6) throw new Error('Choose between 1 and 6 project photos.');
  for (const file of files) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use JPG, PNG or WebP photos only.');
    if (file.size > 8 * 1024 * 1024) throw new Error('Each photo must be 8 MB or smaller.');
  }
  button.disabled = true;
  button.textContent = 'Uploading project photos…';
  const businessId = window.fundiFlowBusinessId;
  const uploadedPaths = [];
  try {
    for (const file of files) {
      const extension = file.type === 'image/jpeg' ? 'jpg' : file.type === 'image/png' ? 'png' : 'webp';
      const path = `${businessId}/${crypto.randomUUID()}.${extension}`;
      const { error } = await window.supabaseClient.storage.from('fundi-portfolio').upload(path, file, { contentType: file.type, cacheControl: '3600', upsert: false });
      if (error) throw error;
      uploadedPaths.push(path);
    }
    const values = new FormData(form);
    const { error } = await window.supabaseClient.from('portfolio_items').insert({
      business_id: businessId,
      project_id: values.get('project_id') || null,
      title: String(values.get('title') || '').trim(),
      category: String(values.get('category') || 'General'),
      description: String(values.get('description') || '').trim() || null,
      image_paths: uploadedPaths,
      published: values.get('published') === 'on'
    });
    if (error) throw error;
    form.reset();
    showToast('Your work has been added to the portfolio.');
    await loadPortfolio();
  } catch (error) {
    if (uploadedPaths.length) await window.supabaseClient.storage.from('fundi-portfolio').remove(uploadedPaths);
    throw error;
  } finally {
    button.disabled = false;
    button.textContent = '＋ Publish to portfolio';
  }
}


function editPortfolioPost(id) {
  const item = portfolioItems.find(post => post.id === id);
  if (!item) return;
  modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal" role="dialog" aria-modal="true" aria-labelledby="portfolioEditTitle">
    <div class="modal-head"><div><h2 id="portfolioEditTitle">Edit portfolio post</h2><p>Update the project details customers see.</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
    <form id="portfolioEditForm" data-id="${escapeHTML(item.id)}">
      <div class="form-grid">
        <div class="field"><label for="portfolioEditTitleField">Project title</label><input id="portfolioEditTitleField" name="title" maxlength="120" required value="${escapeHTML(item.title)}"></div>
        <div class="field"><label for="portfolioEditCategory">Category</label><input id="portfolioEditCategory" name="category" maxlength="60" required value="${escapeHTML(item.category)}"></div>
        <div class="field full"><label for="portfolioEditDescription">Description</label><textarea id="portfolioEditDescription" name="description" maxlength="1200" rows="4">${escapeHTML(item.description || '')}</textarea></div>
      </div>
      <label class="portfolio-publish-option"><input type="checkbox" name="published" ${item.published ? 'checked' : ''}><span><strong>Published on customer links</strong><small>Turn off to hide this post without deleting it.</small></span></label>
      <div class="modal-actions"><button class="btn btn-secondary" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Save changes</button></div>
    </form>
  </section></div>`;
}

async function togglePortfolioPost(id) {
  const item = portfolioItems.find(post => post.id === id);
  if (!item) return;
  const { error } = await window.supabaseClient.from('portfolio_items')
    .update({ published: !item.published, updated_at: new Date().toISOString() })
    .eq('id', id).eq('business_id', window.fundiFlowBusinessId);
  if (error) throw error;
  await loadPortfolio();
  showToast(item.published ? 'Portfolio post hidden from customers.' : 'Portfolio post published to customer links.');
}

async function deletePortfolioPost(id) {
  const item = portfolioItems.find(post => post.id === id);
  if (!item) return;
  const confirmed = await requestDangerZoneConfirmation('Delete portfolio post?', 'This removes the selected portfolio post and its uploaded photos. It does not delete the linked project or customer records.', 'Delete post');
  if (!confirmed) return;
  const { error } = await window.supabaseClient.from('portfolio_items').delete().eq('id', id).eq('business_id', window.fundiFlowBusinessId);
  if (error) throw error;
  if (item.image_paths?.length) {
    const { error: storageError } = await window.supabaseClient.storage.from('fundi-portfolio').remove(item.image_paths);
    if (storageError) console.warn('Portfolio photos cleanup failed:', storageError);
  }
  await loadPortfolio();
  showToast('Portfolio post deleted.');
}

function renderReports() {
  const income = state.payments.filter(isVerifiedPayment)
    .reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
  const expenses = state.expenses.reduce((sum, expense) => sum + Number(expense.amount || 0), 0);
  const outstanding = state.invoices.reduce((sum, invoice) => sum + Math.max(0, Number(invoice.amount) - Number(invoice.paid || 0)), 0);
  return `${heading('Reports', 'A financial overview based on records synced from your cloud business account.')}
    <div class="stats-grid">${statCard('Verified payments', money(income), 'Unverified entries are excluded', '↗')}${statCard('Expenses recorded', money(expenses), 'From your expense entries', '↘')}${statCard('Recorded difference', money(income - expenses), 'Verified payments minus expenses', '▥')}${statCard('Invoice balance due', money(outstanding), 'Outstanding invoice amounts', '▧')}</div>
    <section class="panel"><div class="panel-header"><div><h2>Workspace summary</h2><p>Use these figures as a working overview, not as tax or accounting advice.</p></div></div><p class="metric-note">${state.invoices.length} invoices · ${state.quotations.length} quotations · ${state.projects.length} projects · ${state.expenses.length} expenses. Figures reflect the records currently synced from this business account.</p></section>
    <div id="tierInsightsSection" class="tier-insights-section"><section class="content-card"><p class="subtle">Verifying your subscription features…</p></section></div>`;
}

async function loadTierReportSections() {
  const target = document.getElementById('tierInsightsSection');
  if (!target) return;
  try {
    const result = await window.FundiFlowDB.loadSubscriptionStatus();
    const entitlement = result?.entitlements || {};
    const growthAccess = entitlement.advanced_insights === true;
    const businessAccess = entitlement.advanced_reports === true;
    if (!growthAccess) {
      target.innerHTML = '<section class="content-card tier-locked-card"><span class="eyebrow">GROWTH FEATURE</span><h2>Advanced insights</h2><p>Unlock team performance insights, collection rates and project pipeline analysis with Growth or Business.</p><button class="btn btn-secondary" type="button" data-action="go-subscription">Explore Growth</button></section>';
      return;
    }

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const verifiedPayments = state.payments.filter(isVerifiedPayment);
    const verifiedIncome = verifiedPayments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0);
    const invoiceTotal = state.invoices.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const paidTotal = state.invoices.reduce((sum, item) => sum + Number(item.paid || 0), 0);
    const outstandingTotal = state.invoices.reduce((sum, item) => sum + Math.max(0, Number(item.amount || 0) - Number(item.paid || 0)), 0);
    const collectionRate = invoiceTotal > 0 ? Math.min(100, Math.round((paidTotal / invoiceTotal) * 100)) : 0;
    const overdueInvoices = state.invoices.filter(item => {
      const due = item.dueDate ? new Date(item.dueDate + 'T00:00:00') : null;
      return due && !Number.isNaN(due.getTime()) && due < today && Number(item.amount || 0) - Number(item.paid || 0) > 0;
    });
    const pendingQuotes = state.quotations.filter(item => !['accepted', 'rejected', 'cancelled', 'expired'].includes(String(item.status || '').toLowerCase()));
    const acceptedQuotes = state.quotations.filter(item => String(item.status || '').toLowerCase() === 'accepted');
    const decidedQuotes = state.quotations.filter(item => ['accepted', 'rejected'].includes(String(item.status || '').toLowerCase()));
    const quoteWinRate = decidedQuotes.length ? Math.round(acceptedQuotes.length / decidedQuotes.length * 100) : 0;
    const activeProjects = state.projects.filter(item => !['completed', 'cancelled'].includes(String(item.status || '').toLowerCase()));
    const completedProjects = state.projects.filter(item => String(item.status || '').toLowerCase() === 'completed');
    const projectCompletion = state.projects.length ? Math.round(completedProjects.length / state.projects.length * 100) : 0;
    const customerBalances = new Map();
    state.invoices.forEach(invoice => {
      const key = invoice.customerId || 'unknown';
      customerBalances.set(key, (customerBalances.get(key) || 0) + Math.max(0, Number(invoice.amount || 0) - Number(invoice.paid || 0)));
    });
    const largestBalance = [...customerBalances.entries()].sort((x, y) => y[1] - x[1])[0];
    const largestCustomer = largestBalance ? (state.customers.find(c => c.id === largestBalance[0])?.name || 'Customer') : 'No outstanding balances';

    const months = [];
    for (let offset = 5; offset >= 0; offset--) {
      const date = new Date(today.getFullYear(), today.getMonth() - offset, 1);
      months.push({ key: date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0'), label: date.toLocaleDateString('en-KE', { month: 'short' }), total: 0 });
    }
    verifiedPayments.forEach(payment => {
      const date = new Date(payment.createdAt || payment.created_at);
      if (Number.isNaN(date.getTime())) return;
      const key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
      const month = months.find(item => item.key === key);
      if (month) month.total += Number(payment.amount || 0);
    });
    const maxMonth = Math.max(1, ...months.map(item => item.total));
    const revenueBars = months.map(month => {
      const width = Math.round(month.total / maxMonth * 100);
      return '<div class="insight-bar-row"><span>' + escapeHTML(month.label) + '</span><div class="insight-bar-track"><i style="width:' + width + '%"></i></div><strong>' + money(month.total) + '</strong></div>';
    }).join('');

    let teamInsights = '';
    if (['owner', 'admin', 'manager'].includes(window.fundiFlowRole)) {
      try {
        const teamData = await teamRequest('dashboard');
        const activeMembers = (teamData.members || []).filter(member => member.status === 'active');
        const workload = activeMembers.map(member => ({
          name: member.full_name || member.email,
          count: (teamData.assignments || []).filter(item => item.member_id === member.id).length
        })).sort((x, y) => y.count - x.count);
        const maxWork = Math.max(1, ...workload.map(item => item.count));
        const workloadRows = workload.map(item => {
          const width = Math.round(item.count / maxWork * 100);
          return '<div class="insight-bar-row"><span>' + escapeHTML(item.name) + '</span><div class="insight-bar-track"><i style="width:' + width + '%"></i></div><strong>' + item.count + '</strong></div>';
        }).join('');
        teamInsights = '<section class="content-card insight-detail-card"><div class="panel-header"><div><span class="eyebrow">TEAM OPERATIONS</span><h3>Assignment workload</h3><p>Current assignments by active team member.</p></div><strong>' + activeMembers.length + ' active staff</strong></div>' + (workloadRows || '<p class="empty-row">No active team members yet. Add staff in the Team workspace to track workload.</p>') + '</section>';
      } catch (_) {
        teamInsights = '<section class="content-card insight-detail-card"><h3>Team workload</h3><p class="metric-note">Team workload is unavailable until your Growth team workspace can be loaded.</p></section>';
      }
    }

    const insightCards = '<div class="stats-grid">' +
      statCard('Invoice collection rate', collectionRate + '%', money(paidTotal) + ' collected of ' + money(invoiceTotal), '◉') +
      statCard('Verified income', money(verifiedIncome), verifiedPayments.length + ' verified payment entries', '✓') +
      statCard('Overdue invoices', overdueInvoices.length, money(overdueInvoices.reduce((sum, item) => sum + Math.max(0, Number(item.amount || 0) - Number(item.paid || 0)), 0)) + ' overdue balance', '◷') +
      statCard('Quotation win rate', quoteWinRate + '%', acceptedQuotes.length + ' accepted · ' + pendingQuotes.length + ' still open', '↗') +
      statCard('Project completion', projectCompletion + '%', completedProjects.length + ' completed of ' + state.projects.length, '◆') +
      statCard('Active project pipeline', activeProjects.length, 'Projects not completed or cancelled', '▣') + '</div>' +
      '<div class="insight-detail-grid">' +
      '<section class="content-card insight-detail-card"><div class="panel-header"><div><span class="eyebrow">CASHFLOW SIGNAL</span><h3>Verified collections · 6 months</h3><p>Only payments marked verified are included.</p></div></div>' + revenueBars + '</section>' +
      '<section class="content-card insight-detail-card"><span class="eyebrow">CUSTOMER RISK</span><h3>Largest outstanding balance</h3><p class="insight-highlight">' + escapeHTML(largestCustomer) + '</p><strong class="insight-amount">' + money(largestBalance?.[1] || 0) + '</strong><p class="metric-note">' + overdueInvoices.length + ' invoices are past their due date.</p></section></div>';

    const advanced = businessAccess
      ? '<section class="content-card"><div class="panel-header"><div><span class="eyebrow">BUSINESS TIER</span><h2>Advanced reports</h2><p>Expanded financial and management reporting.</p></div></div><div class="stats-grid">' +
        statCard('Gross invoiced', money(invoiceTotal), 'All saved invoices', '▤') +
        statCard('Verified income', money(verifiedIncome), 'Verified receipts only', '↗') +
        statCard('Outstanding', money(outstandingTotal), 'Unpaid invoice balances', '◷') +
        statCard('Net recorded', money(verifiedIncome - state.expenses.reduce((sum, item) => sum + Number(item.amount || 0), 0)), 'Verified income less expenses', '▥') +
        '</div></section>'
      : '';
    target.innerHTML = '<section class="content-card"><span class="eyebrow">GROWTH INSIGHTS</span><h2>Advanced insights</h2><p>Operational and financial signals from your synced business records.</p>' + insightCards + '</section>' + teamInsights + advanced;
  } catch (error) {
    target.innerHTML = '<section class="content-card"><p class="team-error">Subscription features could not be verified. Advanced insights remain locked until verification succeeds.</p></section>';
  }
}

const subscriptionPlans = [
  {
    name: 'Free',
    price: 0,
    description: 'The essentials for running your business.',
    features: [
      'First 10 months: unlimited customers; then 30 new customers per month',
      'First 10 months: unlimited quotations; then 30 new quotations per month',
      'First 10 months: unlimited invoices; then 30 new invoices per month',
      'First 10 months: unlimited projects; then 30 new projects per month',
      'KES 50 adds 30 more entries to one feature until month-end',
      'Invoice balance tracking',
      'Basic reports and data export',
      'Cloud sync for core business records'
    ]
  },
  {
    name: 'Starter',
    price: 100,
    description: 'More tools for your documents.',
    features: [
      'Everything in Free',
      'Professional PDFs',
      'Email delivery',
      'Document customisation'
    ]
  },
  {
    name: 'Growth',
    price: 300,
    description: 'More tools for your team.',
    features: [
      'Everything in Starter',
      'Team members and staff roles',
      'Project assignments',
      'Team collaboration',
      'Advanced insights'
    ]
  },
  {
    name: 'Business',
    price: 700,
    description: 'More tools for your business operations.',
    features: [
      'Everything in Growth',
      'Expanded management controls',
      'Advanced reports',
      'Priority support'
    ]
  }
];

const subscriptionComparison = [
  ['Customer management', [true, true, true, true]],
  ['Basic quotations and invoice tracking', [true, true, true, true]],
  ['First 10 months: unlimited new records', [true, false, false, false]],
  ['After 10 months: 30 new records per feature each month', [true, false, false, false]],
  ['KES 50 adds 30 entries to one feature until month-end', [true, false, false, false]],
  ['Projects and expenses', [true, true, true, true]],
  ['Basic reports and data export', [true, true, true, true]],
  ['Cloud synchronization', [true, true, true, true]],
  ['Automated cloud backups', [false, false, false, false]],
  ['Professional PDFs', [false, true, true, true]],
  ['Email delivery', [false, true, true, true]],
  ['Document customisation', [false, true, true, true]],
  ['Team members, roles and collaboration', [false, false, true, true]],
  ['Project assignments', [false, false, true, true]],
  ['Advanced insights', [false, false, true, true]],
  ['Expanded management controls', [false, false, false, true]],
  ['Advanced reports', [false, false, false, true]],
  ['Priority support', [false, false, false, true]]
];

function renderSubscription() {
  const planCards = subscriptionPlans.map(plan => `
    <article class="plan-card subscription-plan-card${plan.name === 'Business' ? ' plan-card-business' : ''}">
      <span class="eyebrow">${plan.name === 'Free' ? 'NO MONTHLY FEE' : 'MONTHLY PLAN'}</span>
      <h3>${plan.name}</h3>
      <p>${plan.description}</p>
      <div class="plan-price">KES ${plan.price.toLocaleString('en-KE')} <span>/month</span></div>
      <ul>${plan.features.map(feature => `<li>${feature}</li>`).join('')}</ul>
      <button class="btn btn-secondary subscription-plan-button" type="button"${plan.name === 'Free'
        ? ' disabled title="The Free plan does not require payment"'
        : ` data-action="subscription-checkout:${plan.name}"`}>
        ${plan.name === 'Free' ? 'Free plan' : 'Choose plan'}
      </button>
    </article>`).join('');

  const comparisonRows = subscriptionComparison.map(([feature, availability]) => `
    <tr>
      <th scope="row">${feature}</th>
      ${availability.map(included => `<td><span class="${included ? 'comparison-included' : 'comparison-excluded'}" aria-label="${included ? 'Included' : 'Not included'}">${included ? '✓' : '—'}</span></td>`).join('')}
    </tr>`).join('');

  return `${heading('Subscription & billing', 'Review plan options and subscription records for this business.')}
    <div class="subscription-page">
      <div id="subscriptionFeedback" class="setup-callout subscription-unavailable" role="status" aria-live="polite">
        Pochi la Biashara subscription payments are recorded here. Pending references remain visible until the FundiFlow administrator verifies or rejects them.
      </div>

      <section class="content-card subscription-current" aria-labelledby="currentSubscriptionTitle">
        <div class="subscription-section-heading">
          <div><span class="eyebrow">BUSINESS SUBSCRIPTION</span><h2 id="currentSubscriptionTitle">Current plan</h2></div>
          <span id="subscriptionStatusBadge" class="subscription-status unavailable-status">Loading</span>
        </div>
        <div class="subscription-current-grid">
          <div><small>Plan</small><strong id="subscriptionCurrentPlan">Loading</strong></div>
          <div><small>Billing status</small><strong id="subscriptionBillingStatus">Loading</strong></div>
          <div><small>Period started</small><strong id="subscriptionPeriodStart">—</strong></div>
          <div><small>Renews / ends</small><strong id="subscriptionPeriodEnd">—</strong></div>
        </div>
        <p class="subscription-help">Customer portal users remain free. Only a verified M-Pesa transaction can activate a paid business plan.</p>
      </section>

      <section class="content-card founder-redemption" aria-labelledby="founderCodeTitle">
        <div class="subscription-section-heading">
          <div><span class="eyebrow">FAMILY FOUNDER ACCESS</span><h2 id="founderCodeTitle">Family founder code</h2></div>
          <span class="founder-shield" aria-hidden="true">✦</span>
        </div>
        <p>Enter your family promo code to unlock lifetime access to FundiFlow features on this business account.</p>
        <form id="founderCodeForm" class="founder-code-form" novalidate>
          <label class="visually-hidden" for="founderCodeInput">Promo code</label>
          <input id="founderCodeInput" name="code" type="text" maxlength="80" autocomplete="off" autocapitalize="characters" placeholder="Enter promo code">
          <button id="founderCodeSubmit" class="btn btn-primary" type="submit">
            <span class="founder-submit-label">Redeem code</span>
            <span class="founder-submit-spinner" hidden aria-hidden="true"></span>
          </button>
        </form>
        <p id="founderRedeemMessage" class="billing-feedback" role="status" aria-live="polite">
          Enter the family founder code to activate lifetime access.
        </p>
      </section>

      <section class="subscription-plans-section" aria-labelledby="plansTitle">
        <div class="subscription-section-heading">
          <div><span class="eyebrow">MONTHLY PLAN PRICES</span><h2 id="plansTitle">Choose the tools your business needs</h2></div>
        </div>
        <p class="subscription-pricing-note">Pay manually through FundiFlow’s Pochi la Biashara number. Your plan activates only after the M-Pesa receipt is verified.</p>
        <div class="plan-grid subscription-plan-grid">${planCards}</div>
      </section>

      <section class="content-card comparison-section" aria-labelledby="comparisonTitle">
        <div class="subscription-section-heading">
          <div><span class="eyebrow">SIDE-BY-SIDE FEATURES</span><h2 id="comparisonTitle">Plan comparison</h2></div>
        </div>
        <div class="comparison-table-wrap">
          <table class="subscription-comparison-table">
            <caption class="visually-hidden">Feature availability across FundiFlow subscription plans</caption>
            <thead><tr><th scope="col">Feature</th>${subscriptionPlans.map(plan => `<th scope="col">${plan.name}</th>`).join('')}</tr></thead>
            <tbody>${comparisonRows}</tbody>
          </table>
        </div>
        <p class="cloud-plans-note">Cloud synchronization is available across all plans. Automated cloud backups are not configured yet.</p>
        <p class="subscription-help">Feature access must be enforced by trusted subscription entitlements; this page does not grant paid features.</p>
      </section>

      <section class="content-card billing-history-section" aria-labelledby="billingHistoryTitle">
        <div class="subscription-section-heading">
          <div><span class="eyebrow">SUBSCRIPTION PAYMENTS</span><h2 id="billingHistoryTitle">Billing history and receipts</h2></div>
        </div>
        <p>Subscription payments submitted through Pochi remain pending until the FundiFlow administrator verifies the receipt.</p>
        <div class="table-wrap billing-table-wrap">
          <table class="data-table billing-history-table">
          <thead><tr><th>Date</th><th>Plan / description</th><th>Amount</th><th>Payment method</th><th>Status</th><th>M-Pesa receipt</th></tr></thead>
            <tbody id="billingHistoryBody"><tr><td colspan="6">Loading billing history…</td></tr></tbody>
          </table>
        </div>
        <p class="subscription-help">Submitted M-Pesa codes are shown as pending references until verified or rejected. Completed transactions appear only after verification with a genuine receipt reference. Customer project payments are separate and never appear in subscription billing.</p>
      </section>

      <p class="subscription-footer-note">Customer portal access remains free and separate from fundi subscriptions. Subscription payments go to FundiFlow’s Pochi la Biashara wallet.</p>
    </div>`;
}

async function handleFounderCodeRedemption(form) {
  const input = form.elements.code;
  const button = form.querySelector('#founderCodeSubmit');
  const spinner = form.querySelector('.founder-submit-spinner');
  const label = form.querySelector('.founder-submit-label');
  const feedback = document.getElementById('founderRedeemMessage');
  const code = input.value.trim();

  feedback.classList.remove('is-error', 'is-success');

  if (!code) {
    feedback.textContent = 'Enter a promo code to continue.';
    feedback.classList.add('is-error');
    input.focus();
    return;
  }

  if (button.disabled) return;

  button.disabled = true;
  spinner.hidden = false;
  label.textContent = 'Checking...';
  feedback.textContent = 'Checking with the secure subscription service...';

  try {
    const redeem = window.FundiFlowDB?.redeemFounderCode;
    if (typeof redeem !== 'function') {
      throw new Error('Secure redemption is unavailable: the `redeem_founder_code` backend operation is not configured. No entitlement was changed.');
    }

    const result = await redeem.call(window.FundiFlowDB, code);
    if (!result || result.success !== true) {
      throw new Error(result?.error || 'The subscription service did not confirm redemption.');
    }

    feedback.textContent = 'The subscription service confirmed the redemption. Reload subscription details to verify the persisted entitlement.';
    feedback.classList.add('is-success');
    input.value = '';
  } catch (error) {
    feedback.textContent = error.message || 'Founder-code redemption could not be completed.';
    feedback.classList.add('is-error');
  } finally {
    button.disabled = false;
    spinner.hidden = true;
    label.textContent = 'Redeem code';
  }
}

function renderSettings() {
  const currencies = currencyOptions.map(code => `<option value="${code}" ${state.business.currency === code ? 'selected' : ''}>${code}</option>`).join('');
  const pending = state.payments.filter(payment => payment.verified !== true);
  const pendingRows = pending.length ? pending.map(payment => {
    const invoice = state.invoices.find(item => item.id === payment.invoiceId);
    const customer = invoice ? customerName(invoice.customerId) : 'Customer';
    return `<tr><td>${escapeHTML(invoice?.number || 'Invoice')}</td><td>${escapeHTML(customer)}</td><td>${money(payment.amount)}</td><td>${escapeHTML(payment.reference || '—')}</td><td><button class="btn btn-primary btn-small" data-action="verify-invoice-payment:${escapeHTML(payment.id)}">Verify received</button></td></tr>`;
  }).join('') : '<tr><td colspan="5" class="empty-row">No customer payments awaiting verification.</td></tr>';
  const doc = state.business.documentSettings || {};
  return `${heading('Settings', 'Set the business details and document identity used across your workspace.')}
    <div class="settings-grid"><section class="content-card settings-section"><h2>Business profile</h2><p>Your M-Pesa number is shown to customers in their invoices. Keep it up to date.</p><form id="settingsForm"><div class="form-grid"><div class="field"><label for="businessName">Business name</label><input id="businessName" name="name" maxlength="100" value="${escapeHTML(state.business.name)}" required></div><div class="field"><label for="currency">Currency</label><select id="currency" name="currency">${currencies}</select></div><div class="field"><label for="businessPhone">M-Pesa number for customer payments</label><input id="businessPhone" name="phone" type="tel" inputmode="tel" maxlength="20" value="${escapeHTML(state.business.phone)}" required></div><div class="field"><label for="businessEmail">Business email</label><input id="businessEmail" name="email" type="email" maxlength="120" value="${escapeHTML(state.business.email)}"></div></div><button class="btn btn-primary" type="submit">Save business details</button></form></section>
    <section class="content-card settings-section"><h2>Data and integrations</h2><p>Customer project payments are sent directly to your M-Pesa number. FundiFlow does not hold these funds.</p><button class="btn btn-secondary" data-action="export">Export workspace data</button><div class="setup-callout"><strong>Payment safety</strong>Customer-submitted transaction codes remain pending until you confirm receipt in M-Pesa and verify them below.</div></section></div>
    <section class="content-card settings-section document-settings-card"><div class="panel-header"><div><span class="eyebrow">STARTER DOCUMENT STUDIO</span><h2>Document customisation</h2><p>Brand quotation and invoice PDFs with your logo, accent colour and footer.</p></div><span class="subscription-status">STARTER+</span></div>
      <div id="docSettingsLocked" class="setup-callout">Checking your Starter entitlement…</div>
      <form id="docSettingsForm" hidden>
        <div class="form-grid">
          <div class="field full"><label for="documentLogoFile">Business logo</label><input id="documentLogoFile" name="logo_file" type="file" accept="image/png,image/jpeg"><small class="field-hint">Upload a PNG or JPG logo up to 2 MB. It will appear on your quotation and invoice PDFs.</small><img id="documentLogoPreview" class="document-logo-settings-preview" src="${escapeHTML(doc.logo_url || '')}" alt="Current business logo" ${doc.logo_url ? '' : 'hidden'}><label class="document-setting-remove-logo"><input type="checkbox" name="remove_logo"> Remove current logo</label></div>
          <div class="field full portal-watermark-setting">
            <label for="portalWatermarkLogoFile">Customer portal watermark logo</label>
            <input id="portalWatermarkLogoFile" name="portal_watermark_file" type="file" accept="image/png,image/jpeg">
            <small class="field-hint">Upload a separate PNG or JPG watermark (up to 2 MB). It appears large and centred behind the customer portal content. A transparent PNG works best.</small>
            <div class="portal-watermark-preview-wrap">
              <img id="portalWatermarkLogoPreview" class="document-logo-settings-preview" src="${escapeHTML(doc.portal_watermark_logo_url || '')}" alt="Customer portal watermark preview" ${doc.portal_watermark_logo_url ? '' : 'hidden'}>
              <span id="portalWatermarkPreviewEmpty" ${doc.portal_watermark_logo_url ? 'hidden' : ''}>No separate watermark uploaded. The business logo will be used as a fallback.</span>
            </div>
            <label class="document-setting-remove-logo"><input type="checkbox" name="remove_portal_watermark"> Remove customer portal watermark</label>
          </div>
          <div class="field"><label for="documentAccentColor">Document accent colour</label><input id="documentAccentColor" name="accent_color" type="color" value="${escapeHTML(doc.accent_color || '#2563eb')}"></div>
          <div class="field"><label for="documentFooterText">Footer message</label><input id="documentFooterText" name="footer_text" maxlength="160" value="${escapeHTML(doc.footer_text || 'Thank you for choosing our business.')}"></div>
        </div>
        <div class="document-setting-toggles"><label><input type="checkbox" name="show_business_phone" ${doc.show_business_phone !== false ? 'checked' : ''}> Show business phone</label><label><input type="checkbox" name="show_business_email" ${doc.show_business_email !== false ? 'checked' : ''}> Show business email</label></div>
        <button class="btn btn-primary" type="submit">Save document branding</button>
      </form>
    </section>
    <section class="content-card settings-section"><div class="panel-header"><div><h2>Recent document emails</h2><p>Track PDF emails accepted by the sending service.</p></div></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Document</th><th>Recipient</th><th>Subject</th><th>Status</th><th>Sent</th></tr></thead><tbody id="documentEmailHistoryBody"><tr><td colspan="5" class="empty-row">Loading email history…</td></tr></tbody></table></div></section>
    <section class="content-card settings-section"><h2>Customer payments awaiting verification</h2><p>Only verify after confirming the transaction in M-Pesa or your statement.</p><div class="table-wrap"><table class="data-table"><thead><tr><th>Invoice</th><th>Customer</th><th>Amount</th><th>M-Pesa code</th><th>Action</th></tr></thead><tbody>${pendingRows}</tbody></table></div></section>`;
}

function renderDangerZone() {
  return `${heading('Danger Zone', 'Permanent and irreversible actions for your FundiFlow workspace. Take a moment to read each warning.')}
    <div class="danger-zone-intro"><span class="danger-zone-icon">⚠</span><div><strong>Proceed with care</strong><p>These actions permanently remove information. Export your workspace before continuing if you may need a copy.</p></div></div>
    <div class="danger-zone-grid">
      <section class="content-card danger-card">
        <span class="danger-label">WORKSPACE DATA</span>
        <h2>Reset everything to zero</h2>
        <p>Delete all customers, quotations and their items, invoices and payment records, projects, expenses, customer portal links, and feature-unlock usage/payment submissions.</p>
        <p><strong>This keeps your login, business profile and current subscription.</strong> You can start entering records again from a clean workspace.</p>
        <form id="dangerResetForm" class="danger-form">
          <button class="btn btn-danger" type="submit">Reset all workspace data</button>
          <p class="danger-feedback" id="resetFeedback" role="status"></p>
        </form>
      </section>
      <section class="content-card danger-card danger-card-account">
        <span class="danger-label">ACCOUNT DELETION</span>
        <h2>Delete my account</h2>
        <p>This permanently deletes your business workspace, subscription, customer records, financial records, portal links and your FundiFlow login account.</p>
        <p><strong>You will not be able to sign in again.</strong> This cannot be undone. Founder administrator accounts must be handled separately.</p>
        <form id="dangerDeleteForm" class="danger-form">
          <button class="btn btn-danger" type="submit">Permanently delete my account</button>
          <p class="danger-feedback" id="deleteFeedback" role="status"></p>
        </form>
      </section>
    </div>`;
}


function teamEsc(value) { return escapeHTML(value); }

async function teamRequest(action, extra = {}) {
  const { data, error } = await window.supabaseClient.functions.invoke('team-management', {
    body: { action, business_id: window.fundiFlowBusinessId, ...extra }
  });
  if (error) {
    let message = error.message || 'Team service failed.';
    if (error.context instanceof Response) {
      try { message = (await error.context.clone().json()).error || message; } catch (_) {}
    }
    throw new Error(message);
  }
  if (!data?.success) throw new Error(data?.error || 'Team request failed.');
  return data;
}


function renderMyTeamPage() {
  const role = teamWorkspace.member?.role || window.fundiFlowRole || 'team member';
  const isTechnician = role === 'technician';
  const projects = teamWorkspace.projects || [];
  const cards = projects.map(project => {
    const assignment = (teamWorkspace.assignments || []).find(item => item.project_id === project.id);
    const comments = (teamWorkspace.comments || []).filter(item => item.project_id === project.id);
    return `<article class="team-project-card">
      <div class="team-project-head"><div><strong>${teamEsc(project.project_name)}</strong><small>Due ${teamEsc(dateLabel(project.due_date))}</small></div>${statusTag(project.status)}</div>
      ${assignment?.notes ? `<p class="team-project-note">${teamEsc(assignment.notes)}</p>` : ''}
      <div class="team-comment-list">${comments.map(comment => `<article class="team-comment"><div><strong>Project update</strong><small>${teamEsc(new Date(comment.created_at).toLocaleString('en-KE'))}</small></div><p>${teamEsc(comment.message)}</p></article>`).join('') || '<p class="empty-row">No updates yet.</p>'}</div>
      ${isTechnician ? `<form class="team-comment-form" data-team-comment-form><input type="hidden" name="project_id" value="${teamEsc(project.id)}"><label>Post an update<textarea name="message" rows="2" maxlength="3000" required placeholder="Progress, blockers or next steps…"></textarea></label><button class="btn btn-primary" type="submit">Post update</button></form>` : ''}
    </article>`;
  }).join('') || '<p class="empty-row">No projects are assigned to you yet. Your manager will see your team availability and can assign work here.</p>';
  return `${heading('My team workspace', isTechnician ? 'Your assigned projects and team updates.' : 'Read-only project overview for your business.')}
    <section class="content-card team-section"><div class="panel-header"><div><h2>My role</h2><p>${teamEsc(role)} access · ${projects.length} visible projects</p></div></div><div class="team-project-grid">${cards}</div></section>`;
}

function renderTeamPage() {
  if (!window.fundiFlowCanAssignProjects) return renderMyTeamPage();
  const canAdminTeam = window.fundiFlowCanManageTeam;

  const activeMembers = teamWorkspace.members.filter(member => member.status === 'active');
  const memberRows = teamWorkspace.members.length ? teamWorkspace.members.map(member => `
    <tr>
      <td><strong>${teamEsc(member.full_name || member.email)}</strong><br><small>${teamEsc(member.email)}</small></td>
      <td><span class="team-status ${teamEsc(member.status)}">${teamEsc(member.status)}</span></td>
      <td>${canAdminTeam ? `
        <form class="team-role-form" data-team-role-form data-member-id="${teamEsc(member.id)}">
          <select name="role" aria-label="Role for ${teamEsc(member.email)}">
            ${['admin','manager','technician','viewer'].map(role => `<option value="${role}" ${member.role === role ? 'selected' : ''}>${role[0].toUpperCase()+role.slice(1)}</option>`).join('')}
          </select>
          <input name="phone" type="tel" value="${teamEsc(member.phone || '')}" placeholder="WhatsApp number" aria-label="WhatsApp number for ${teamEsc(member.email)}">
          <button class="btn btn-secondary btn-small" type="submit">Save</button>
        </form>` : `<span class="team-status">${teamEsc(member.role)}</span><br><small>${teamEsc(member.phone || 'No WhatsApp number')}</small>`}
      </td>
      <td>${new Date(member.created_at).toLocaleDateString('en-KE')}${canAdminTeam ? `<br><button class="btn btn-secondary btn-small" type="button" data-team-reinvite="${teamEsc(member.id)}">Re-invite</button><br><button class="text-link team-remove" type="button" data-team-remove="${teamEsc(member.id)}">Remove access</button>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="empty-row">No team members yet. Invite your first staff member above.</td></tr>';

  const projectOptions = teamWorkspace.projects.map(project => `<option value="${teamEsc(project.id)}">${teamEsc(project.project_name)}</option>`).join('');
  const memberOptions = activeMembers.map(member => `<option value="${teamEsc(member.id)}">${teamEsc(member.full_name || member.email)}</option>`).join('');
  const assignmentRows = teamWorkspace.assignments.map(item => {
    const project = teamWorkspace.projects.find(row => row.id === item.project_id);
    const member = teamWorkspace.members.find(row => row.id === item.member_id);
    return `<tr><td>${teamEsc(project?.project_name || 'Project')}</td><td>${teamEsc(member?.full_name || member?.email || 'Team member')}</td><td>${teamEsc(item.notes || '—')} <button class="text-link" type="button" data-team-unassign="${teamEsc(item.id)}">Unassign</button></td></tr>`;
  }).join('') || '<tr><td colspan="3" class="empty-row">No project assignments yet.</td></tr>';
  const commentRows = teamWorkspace.comments.map(comment => {
    const project = teamWorkspace.projects.find(row => row.id === comment.project_id);
    return `<article class="team-comment"><div><strong>${teamEsc(project?.project_name || 'Project update')}</strong><small>${teamEsc(new Date(comment.created_at).toLocaleString('en-KE'))}</small></div><p>${teamEsc(comment.message)}</p></article>`;
  }).join('') || '<p class="empty-row">Team updates will appear here when staff start collaborating.</p>';

  return `
    ${heading('Team management', 'Invite staff, control workspace access and coordinate project work.', '<span class="team-plan-label">Growth &amp; Business</span>')}
    <div class="stats-grid">
      ${statCard('Team members', activeMembers.length, 'Active staff accounts', '♧')}
      ${statCard('Pending invitations', teamWorkspace.members.filter(member => member.status === 'invited').length, 'Awaiting WhatsApp invitation acceptance', '✉')}
      ${statCard('Project assignments', teamWorkspace.assignments.length, 'Allocated team tasks', '▣')}
    </div>
    ${canAdminTeam ? `<section class="content-card team-section">
      <div class="panel-header"><div><h2>Invite a team member</h2><p>Enter the email linked to their secure FundiFlow account invitation and their WhatsApp number. FundiFlow creates a one-time access link and prepares a WhatsApp message for you to send; it does not email the link.</p></div></div>
      <form id="teamInviteForm" class="team-form-grid">
        <label>Full name<input name="full_name" maxlength="100" placeholder="Staff member's name"></label>
        <label>Email address<input name="email" type="email" required placeholder="name@example.com"></label>
        <label>WhatsApp number<input name="phone" type="tel" required inputmode="tel" placeholder="+254 7XX XXX XXX"></label>
        <label>Workspace role<select name="role"><option value="technician">Technician</option><option value="manager">Manager</option><option value="viewer">Viewer</option><option value="admin">Admin</option></select></label>
        <button class="btn btn-primary" type="submit">Invite on WhatsApp</button>
      </form>
      <p class="team-help">Admins can manage team access. Managers can coordinate projects and operational records. Technicians can view project work and post updates. Viewers have read-only access.</p>
    </section>` : ''}
    <section class="content-card team-section">
      <div class="panel-header"><div><h2>Team access</h2><p>Change roles as responsibilities evolve. Removed staff lose access without deleting their personal login account.</p></div></div>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Staff member</th><th>Status</th><th>Role</th><th>Added</th></tr></thead><tbody>${memberRows}</tbody></table></div>
    </section>
    <section class="content-card team-section">
      <div class="panel-header"><div><h2>Project assignments</h2><p>Allocate a project to an active team member. FundiFlow prepares a WhatsApp assignment message for the selected member.</p></div></div>
      <form id="teamAssignForm" class="team-form-grid">
        <label>Project<select name="project_id" required><option value="">Choose project</option>${projectOptions}</select></label>
        <label>Team member<select name="member_id" required><option value="">Choose staff member</option>${memberOptions}</select></label>
        <label>Assignment notes<input name="notes" maxlength="1000" placeholder="Task or responsibility"></label>
        <button class="btn btn-primary" type="submit" ${!projectOptions || !memberOptions ? 'disabled' : ''}>Assign project</button>
      </form>
      <div class="table-wrap"><table class="data-table"><thead><tr><th>Project</th><th>Assigned to</th><th>Notes</th></tr></thead><tbody>${assignmentRows}</tbody></table></div>
    </section>
    <section class="content-card team-section">
      <div class="panel-header"><div><h2>Team collaboration</h2><p>Share progress notes against a project.</p></div></div>
      <form id="teamCommentForm" class="team-comment-form">
        <label>Project<select name="project_id" required><option value="">Choose project</option>${projectOptions}</select></label>
        <label>Update<textarea name="message" rows="3" maxlength="3000" required placeholder="Share progress, blockers or next steps…"></textarea></label>
        <button class="btn btn-primary" type="submit" ${!projectOptions ? 'disabled' : ''}>Post update</button>
      </form>
      <div class="team-comment-list">${commentRows}</div>
    </section>`;
}

async function loadTeamPage() {
  if (!window.fundiFlowCanViewTeam) return;
  content.innerHTML = `${heading('Team workspace', 'Loading your team workspace…')}<section class="content-card"><p class="subtle">Connecting securely…</p></section>`;
  try {
    teamWorkspace = await teamRequest(window.fundiFlowCanAssignProjects ? 'dashboard' : 'my_workspace');
    teamWorkspaceError = '';
    if (currentPage === 'team') content.innerHTML = renderTeamPage();
  } catch (error) {
    teamWorkspaceError = error.message || 'Could not load team workspace.';
    if (currentPage === 'team') {
      content.innerHTML = `${heading('Team management', 'Manage your Growth and Business team.')}<section class="content-card"><p class="team-error">${teamEsc(teamWorkspaceError)}</p><button class="btn btn-secondary" data-action="team-retry">Try again</button><button class="btn btn-primary" data-action="go-subscription">View plans</button></section>`;
    }
  }
}

function openPreparedWhatsApp(tab, phone, message) {
  const normalized = normalizeWhatsAppPhone(phone);
  if (!normalized) throw new Error('Enter a valid WhatsApp number, including the country code.');
  const url = `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
  if (tab && !tab.closed) {
    tab.opener = null;
    tab.location.href = url;
  } else {
    showToast('Saved successfully. Allow pop-ups to open the prepared WhatsApp message.');
  }
}

async function handleTeamForm(form) {
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  const values = Object.fromEntries(new FormData(form).entries());
  let whatsappTab = null;
  try {
    if (form.id === 'teamInviteForm') {
      const phone = normalizeWhatsAppPhone(values.phone);
      if (!phone) throw new Error('Enter a valid WhatsApp number, e.g. +254 7XX XXX XXX.');
      whatsappTab = window.open('about:blank', '_blank');
      const result = await teamRequest('invite', { ...values, phone });
      const inviteMessage = `Hello ${values.full_name || 'there'}, you have been invited to join ${state.business.name || 'our'} team on FundiFlow as a ${values.role}. Use this secure invitation link to accept and activate your team access: ${result.invite_link}. This link is personal and should not be forwarded. We look forward to working with you.`;
      openPreparedWhatsApp(whatsappTab, phone, inviteMessage);
      showToast(result.message || 'Invitation created. WhatsApp message prepared.');
    } else if (form.id === 'teamAssignForm') {
      const member = teamWorkspace.members.find(item => item.id === values.member_id);
      const project = teamWorkspace.projects.find(item => item.id === values.project_id);
      if (!member) throw new Error('Choose a team member.');
      const phone = normalizeWhatsAppPhone(member.phone);
      if (!phone) throw new Error('This team member has no valid WhatsApp number. Add it in Team access first.');
      whatsappTab = window.open('about:blank', '_blank');
      const assignmentResult = await teamRequest('assign_project', values);
      // The assignment is saved in Supabase first. The WhatsApp message then opens
      // the member's Team Portal directly on this project; the portal fetches the
      // saved assignment when the member opens the link.
      const teamPortalUrl = new URL('team/', window.location.href);
      teamPortalUrl.searchParams.set('project', values.project_id);
      const assignmentMessage = `Hello ${member.full_name || member.email}, you have been assigned to the FundiFlow project: ${project?.project_name || 'Project'}. ${values.notes ? `Assignment: ${values.notes}. ` : ''}${project?.due_date ? `Due date: ${project.due_date}. ` : ''}Your assignment is now available in your FundiFlow Team Portal. Open it here: ${teamPortalUrl.toString()}`;
      openPreparedWhatsApp(whatsappTab, phone, assignmentMessage);
      showToast('Project saved to the Team Portal. WhatsApp notification prepared.');
    } else if (form.id === 'teamCommentForm' || form.matches('[data-team-comment-form]')) {
      await teamRequest('add_comment', values);
      showToast('Team update posted.');
    } else if (form.matches('[data-team-role-form]')) {
      await teamRequest('update_member', { member_id: form.dataset.memberId, role: values.role, phone: values.phone });
      showToast('Team role and WhatsApp number updated.');
    }
    await loadTeamPage();
  } catch (error) {
    if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
    showToast(error.message || 'Could not update the team.');
    button.disabled = false;
  }
}

function renderPage(page) {
  if (!content) return;
  content.innerHTML = page === 'dashboard' ? renderDashboard()
    : configs[page] ? renderList(page)
    : page === 'team' ? renderTeamPage()
    : page === 'portfolio' ? renderPortfolio()
    : page === 'reports' ? renderReports()
    : page === 'subscription' ? renderSubscription()
    : page === 'settings' ? renderSettings()
    : page === 'dangerzone' ? renderDangerZone()
    : renderDashboard();
  if (page === 'subscription') refreshSubscriptionPage();
  if (page === 'team') loadTeamPage();
  if (page === 'reports') loadTierReportSections();
  if (page === 'settings') loadDocumentSettingsAccess();
  if (page === 'settings') loadDocumentEmailHistory();
  if (page === 'portfolio') loadPortfolio();
}

function subscriptionDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString('en-KE', {
        day: 'numeric',
        month: 'short',
        year: 'numeric'
      });
}

function appendBillingCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  row.appendChild(cell);
}

async function refreshSubscriptionPage() {
  const feedback = document.getElementById('subscriptionFeedback');
  const body = document.getElementById('billingHistoryBody');
  if (!feedback || !body) return;

  try {
    const result = await window.FundiFlowDB.loadSubscriptionStatus();
    const subscription = result.subscription;
    document.getElementById('subscriptionCurrentPlan').textContent =
      subscription.plan || 'Free';
    const isLifetime = subscription.is_lifetime === true;
    const isFreePlan = String(subscription.plan || 'Free').toLowerCase() === 'free' && !isLifetime;
    const freeTrial = result.free_trial || {};
    const trialActive = isFreePlan && freeTrial.active === true;
    document.getElementById('subscriptionBillingStatus').textContent =
      isLifetime ? 'Lifetime access' : (trialActive ? '10-month free access' : (subscription.status || 'active'));
    document.getElementById('subscriptionPeriodStart').textContent =
      trialActive ? subscriptionDate(freeTrial.started_at) : subscriptionDate(subscription.current_period_start);
    document.getElementById('subscriptionPeriodEnd').textContent =
      isLifetime ? 'No renewal required' : (trialActive ? subscriptionDate(freeTrial.ends_at) : subscriptionDate(subscription.current_period_end));
    const badge = document.getElementById('subscriptionStatusBadge');
    badge.className = 'subscription-status';
    badge.textContent = isLifetime ? 'Lifetime' : (trialActive ? 'Free trial' : (subscription.status || 'active'));

    body.replaceChildren();
    const billingHistory = Array.isArray(result.billing_history) ? result.billing_history : [];
    if (!billingHistory.length) {
      const emptyRow = document.createElement('tr');
      const emptyCell = document.createElement('td');
      emptyCell.colSpan = 6;
      emptyCell.textContent = 'No subscription payments yet.';
      emptyRow.appendChild(emptyCell);
      body.appendChild(emptyRow);
    } else {
      billingHistory.forEach(payment => {
        const row = document.createElement('tr');
        appendBillingCell(row, subscriptionDate(payment.created_at));
        appendBillingCell(row, payment.plan || 'Subscription');
        appendBillingCell(row, `KES ${Number(payment.amount || 0).toLocaleString('en-KE')}`);
        appendBillingCell(row, payment.source || 'Pochi la Biashara');
        appendBillingCell(row, payment.status || 'Pending');
        appendBillingCell(row, payment.receipt_reference || 'Reference not available');
        body.appendChild(row);
      });
    }

    feedback.textContent = trialActive
      ? `Your 10-month Free period is active, with ${freeTrial.days_remaining || 0} days remaining. After it ends, the Free plan includes 30 new customers, quotations, invoices and projects per calendar month. KES 50 adds 30 more entries to one feature until month-end after receipt verification.`
      : (isFreePlan
        ? 'Your 10-month introductory Free period has ended. Monthly limits now apply: 30 new customers, quotations, invoices and projects per feature. KES 50 adds 30 more entries to one feature until month-end after receipt verification.'
        : 'Subscription payments are made through Pochi la Biashara. Your paid plan appears after your M-Pesa transaction reference is verified and approved by FundiFlow.');
    if (billingHistory.some(payment => String(payment.status || '').toLowerCase() === 'pending') &&
        currentPage === 'subscription' &&
        subscriptionStatusPolls < 30) {
      subscriptionStatusPolls += 1;
      subscriptionStatusTimer = setTimeout(() => {
        if (currentPage === 'subscription') refreshSubscriptionPage();
      }, 6000);
    } else {
      clearTimeout(subscriptionStatusTimer);
    }
  } catch (error) {
    document.getElementById('subscriptionCurrentPlan').textContent = 'Unavailable';
    document.getElementById('subscriptionBillingStatus').textContent = 'Unavailable';
    body.replaceChildren();
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 6;
    cell.textContent = 'Billing history could not be loaded.';
    row.appendChild(cell);
    body.appendChild(row);
    feedback.textContent = error.message || 'Could not load subscription details.';
    feedback.classList.add('is-error');
  }
}

function featureLabel(feature) {
  return ({ customers: 'customers', quotations: 'quotations', invoices: 'invoices', projects: 'projects' })[feature] || feature;
}

function openFeatureUnlockModal(feature) {
  if (!['customers','quotations','invoices','projects'].includes(feature)) return;
  if (modalRoot.querySelector('#featureUnlockForm')) return;
  modalRoot.innerHTML = `
    <div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="featureUnlockTitle">
      <div class="modal-head"><div><span class="eyebrow">FREE PLAN USAGE LIMIT</span><h2 id="featureUnlockTitle">Add ${escapeHTML(featureLabel(feature))}</h2><p>Your included monthly entries for this feature have been used.</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
      <div class="setup-callout"><strong>KES 50 for 30 additional entries</strong><p>Pay KES 50 to FundiFlow’s Pochi la Biashara. Once the receipt is checked and approved, 30 additional entries are added to this feature until the end of this calendar month. Your existing records remain untouched.</p><p><strong>Pay to: 0183486572</strong></p><ol><li>Open M-Pesa and choose Pochi la Biashara.</li><li>Enter 0183486572 and KES 50.</li><li>Complete the payment and keep the M-Pesa receipt.</li></ol></div>
      <form id="featureUnlockForm" data-feature="${escapeHTML(feature)}"><div class="field"><label for="featureUnlockReference">M-Pesa transaction code</label><input id="featureUnlockReference" name="reference" maxlength="20" autocomplete="off" required placeholder="e.g. QGS32TH5F"></div><p id="featureUnlockMessage" class="billing-feedback" role="status" aria-live="polite">30 additional entries are added after FundiFlow verifies your M-Pesa receipt.</p><div class="modal-actions"><button class="btn btn-secondary" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Submit KES 50 receipt</button></div></form>
    </section></div>`;
}

window.addEventListener('fundiflow:limit-reached', event => {
  const feature = event.detail?.feature;
  showToast(`Free monthly ${featureLabel(feature)} limit reached.`);
  openFeatureUnlockModal(feature);
});

async function handleFeatureUnlockCheckout(form) {
  const button = form.querySelector('[type="submit"]');
  const message = form.querySelector('#featureUnlockMessage');
  button.disabled = true; button.textContent = 'Submitting…';
  try {
    const result = await window.FundiFlowDB.submitFeatureUnlockPayment(form.dataset.feature, form.elements.reference.value.trim().toUpperCase());
    message.textContent = result.message || 'Payment submitted for verification.';
    message.classList.remove('is-error');
    button.textContent = 'Submitted';
    showToast('KES 50 receipt submitted. Awaiting administrator approval.');
  } catch (error) {
    message.textContent = error.message || 'Could not submit the payment reference.';
    message.classList.add('is-error');
    button.disabled = false; button.textContent = 'Submit KES 50 receipt';
  }
}

function openSubscriptionCheckout(planName) {
  const plan = subscriptionPlans.find(item => item.name === planName && item.name !== 'Free');
  if (!plan) { showToast('Choose a valid paid subscription plan.'); return; }
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <section class="modal" role="dialog" aria-modal="true" aria-labelledby="subscriptionCheckoutTitle">
        <div class="modal-head"><div><h2 id="subscriptionCheckoutTitle">Pay for ${escapeHTML(plan.name)}</h2>
          <p>KES ${plan.price.toLocaleString('en-KE')} per month · Pochi la Biashara</p></div>
          <button class="modal-close" type="button" aria-label="Close" data-close-modal>×</button></div>
        <div class="mpesa-payment-instructions">
          <p><strong>Pay to FundiFlow</strong></p>
          <div class="mpesa-number-line"><strong>0183486572</strong><button class="btn btn-secondary btn-small" type="button" data-copy-pochi>Copy number</button></div>
          <ol><li>Open M-Pesa on your phone.</li><li>Select <strong>Pochi la Biashara</strong>.</li><li>Enter <strong>0183486572</strong>.</li><li>Enter <strong>KES ${plan.price.toLocaleString('en-KE')}</strong>.</li><li>Confirm the details and enter your M-Pesa PIN.</li></ol>
        </div>
        <form id="subscriptionCheckoutForm">
          <input type="hidden" name="plan" value="${escapeHTML(plan.name)}">
          <div class="field"><label for="subscriptionReference">M-Pesa transaction code</label>
            <input id="subscriptionReference" name="reference" type="text" maxlength="20" autocomplete="off" placeholder="e.g. QAB12CDE34" required></div>
          <p id="subscriptionCheckoutMessage" class="billing-feedback" role="status" aria-live="polite">Your subscription will remain unchanged until the payment is checked and approved.</p>
          <div class="modal-actions"><button class="btn btn-secondary" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Submit payment reference</button></div>
        </form>
      </section>
    </div>`;
}

async function handleSubscriptionCheckout(form) {
  const button = form.querySelector('[type="submit"]');
  const message = form.querySelector('#subscriptionCheckoutMessage');
  button.disabled = true;
  message.classList.remove('is-error');
  message.textContent = 'Submitting your payment reference…';
  try {
    const result = await window.FundiFlowDB.startSubscriptionPayment(
      form.elements.plan.value, form.elements.reference.value.trim().toUpperCase()
    );
    modalRoot.innerHTML = '';
    showToast(result.message || 'Payment submitted for verification.');
    await refreshSubscriptionPage();
  } catch (error) {
    message.textContent = error.message || 'Could not submit the payment reference.';
    message.classList.add('is-error'); button.disabled = false;
  }
}

function field(name, label, type = 'text', options = {}) {
  const id = `field-${name}`;
  const required = options.required ? 'required' : '';
  const max = options.maxlength ? `maxlength="${options.maxlength}"` : '';
  const min = options.min !== undefined ? `min="${options.min}"` : '';
  const step = options.step ? `step="${options.step}"` : '';
  const value = options.value !== undefined ? `value="${escapeHTML(options.value)}"` : '';
  if (type === 'select') {
    const choices = options.choices || [];
    return `<div class="field ${options.full ? 'full' : ''}"><label for="${id}">${label}${required ? ' *' : ''}</label><select id="${id}" name="${name}" ${required}>${choices.map(([choiceValue, text]) => `<option value="${escapeHTML(choiceValue)}" ${options.value === choiceValue ? 'selected' : ''}>${escapeHTML(text)}</option>`).join('')}</select></div>`;
  }
  if (type === 'textarea') return `<div class="field ${options.full ? 'full' : ''}"><label for="${id}">${label}</label><textarea id="${id}" name="${name}" ${max}>${escapeHTML(options.value || '')}</textarea></div>`;
  return `<div class="field ${options.full ? 'full' : ''}"><label for="${id}">${label}${required ? ' *' : ''}</label><input id="${id}" name="${name}" type="${type}" ${required} ${max} ${min} ${step} ${value}></div>`;
}

function selectChoices(items, placeholder, valueKey = 'id', labelKey = 'name') {
  return [['', placeholder], ...items.map(item => [item[valueKey], item[labelKey]])];
}

function openModal(title, description, fields, submitLabel, formType, extra = {}) {
  modalRoot.innerHTML = `<div class="modal-backdrop" data-close-modal><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modalTitle"><div class="modal-head"><div><h2 id="modalTitle">${title}</h2><p>${description}</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div><form id="recordForm" data-form="${formType}" ${extra.dataset || ''}><div class="form-grid">${fields}</div><div class="modal-actions"><button class="btn btn-secondary" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">${submitLabel}</button></div></form></section></div>`;
  modalRoot.querySelector('input, select, textarea')?.focus();
}

function openConfirmationDialog(title, description, confirmLabel, onConfirm, danger = false) {
  pendingConfirmationAction = onConfirm;
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <section class="modal confirmation-modal" role="dialog" aria-modal="true" aria-labelledby="confirmationTitle">
        <div class="modal-head">
          <div><h2 id="confirmationTitle">${escapeHTML(title)}</h2><p>${escapeHTML(description)}</p></div>
          <button class="modal-close" type="button" data-close-modal aria-label="Close">×</button>
        </div>
        <div class="modal-actions">
          <button class="btn btn-secondary" type="button" data-close-modal>Cancel</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm-action>${escapeHTML(confirmLabel)}</button>
        </div>
      </section>
    </div>`;
}


function newRecord(type) {
  const customerOptions = selectChoices(state.customers, 'Choose a customer');
  const projectOptions = selectChoices(state.projects, 'No project');
  const today = new Date().toISOString().slice(0, 10);
  const amount = field('amount', 'Amount', 'number', { required: true, min: '0.01', step: '0.01' });
  const customer = field('customerId', 'Customer', 'select', { required: true, choices: customerOptions });
  if (['quotations', 'invoices'].includes(type) && !state.customers.length) {
    showToast('Add a customer before creating a quotation or invoice.');
    setPage('customers');
    return;
  }
  if (type === 'customers') openModal('Add customer', 'Add the contact details you need to work with this customer.', `${field('name', 'Customer or business name', 'text', { required: true, maxlength: 100 })}${field('email', 'Email', 'email', { maxlength: 120 })}${field('phone', 'Phone', 'tel', { maxlength: 40 })}${field('address', 'Address', 'text', { maxlength: 180, full: true })}`, 'Save customer', type);
  if (type === 'quotations') openQuotationBuilder();
  if (type === 'invoices') openModal('Create invoice', 'Create a simple invoice record for your customer.', `${customer}${field('title', 'Description of work', 'text', { required: true, maxlength: 120 })}${amount}${field('dueDate', 'Due date', 'date', { value: '' })}${field('notes', 'Notes', 'textarea', { full: true, maxlength: 1000 })}`, 'Save invoice', type);
  if (type === 'projects') openModal('Create project', 'Set up a project and track its progress.', `${field('title', 'Project name', 'text', { required: true, maxlength: 120 })}${field('customerId', 'Customer', 'select', { choices: customerOptions })}${field('status', 'Status', 'select', { value: 'Planned', choices: [['Planned', 'Planned'], ['In progress', 'In progress'], ['Completed', 'Completed'], ['Cancelled', 'Cancelled']] })}${field('startDate', 'Start date', 'date', { value: today })}${field('dueDate', 'Due date', 'date')}${field('budget', 'Budget', 'number', { min: '0', step: '0.01' })}`, 'Save project', type);
  if (type === 'expenses') openModal('Add expense', 'Record a business cost. Keep receipts separately for your records.', `${field('title', 'Expense description', 'text', { required: true, maxlength: 120 })}${field('category', 'Category', 'text', { maxlength: 60 })}${amount}${field('date', 'Date', 'date', { required: true, value: today })}${field('projectId', 'Project', 'select', { choices: projectOptions })}${field('notes', 'Notes', 'textarea', { full: true, maxlength: 1000 })}`, 'Save expense', type);
}

function openBasicQuotationForm() {
  const customer = field(
    'customerId',
    'Customer',
    'select',
    { required: true, choices: selectChoices(state.customers, 'Choose a customer') }
  );
  const amount = field('amount', 'Amount', 'number', {
    required: true,
    min: '0.01',
    step: '0.01'
  });

  openModal(
    'Create basic quotation',
    'Use the existing single-amount format. Item details from the visual builder are not saved in this format.',
    `${customer}${field('title', 'Description of work', 'text', { required: true, maxlength: 120 })}${amount}${field('validUntil', 'Valid until', 'date', { value: '' })}${field('notes', 'Notes', 'textarea', { full: true, maxlength: 1000 })}`,
    'Save basic quotation',
    'quotations'
  );
}

function editCustomer(id) {
  const customer = state.customers.find(item => item.id === id);

  if (!customer) {
    showToast('Customer not found.');
    return;
  }

  openModal(
    'Edit customer',
    'Update this customer’s contact details.',
    `${field('name', 'Customer or business name', 'text', {
      required: true,
      maxlength: 100,
      value: customer.name || ''
    })}${field('email', 'Email', 'email', {
      maxlength: 120,
      value: customer.email || ''
    })}${field('phone', 'Phone', 'tel', {
      maxlength: 40,
      value: customer.phone || ''
    })}${field('address', 'Address', 'text', {
      maxlength: 180,
      full: true,
      value: customer.address || ''
    })}`,
    'Save changes',
    'customer-edit'
  );

  const form = document.getElementById('recordForm');
  if (form) {
    form.dataset.customerId = id;
  }
}

async function handleCustomerEdit(form) {
  const customerId = form.dataset.customerId;
  const businessId = window.fundiFlowBusinessId;
  const formData = new FormData(form);

  if (!businessId || !customerId) {
    throw new Error('Customer or business ID is missing.');
  }

  const updates = {
    name: formData.get('name').trim(),
    email: formData.get('email').trim() || null,
    phone: formData.get('phone').trim() || null,
    address: formData.get('address').trim() || null
  };

  const { data, error } = await window.supabaseClient
    .from('customers')
    .update(updates)
    .eq('id', customerId)
    .eq('business_id', businessId)
    .select()
    .single();

  if (error) throw error;

  state.customers = state.customers.map(customer =>
    customer.id === customerId
      ? {
          ...customer,
          name: data.name,
          email: data.email || '',
          phone: data.phone || '',
          address: data.address || ''
        }
      : customer
  );

  saveState();
  modalRoot.innerHTML = '';
  renderPage('customers');
  showToast('Customer updated successfully.');
}



async function generateCustomerLink(customerId) {
  try {
    const customer = state.customers.find(
      item => item.id === customerId
    );

    if (!customer) {
      throw new Error('Customer not found.');
    }

    if (!modalRoot) {
      throw new Error('FundiFlow modal container is unavailable.');
    }

    showToast('Creating private customer link...');

    const portalUrl = new URL(
      'customer-portal.html',
      window.location.href
    ).toString();

    const { data, error } =
      await window.supabaseClient.functions.invoke(
        'customer-portal',
        {
          body: {
            action: 'create_link',
            customer_id: customerId,
            portal_url: portalUrl
          }
        }
      );

    if (error) throw error;

    if (!data || !data.success || !data.portal_link) {
      throw new Error(
        data?.error || 'Could not generate the customer link.'
      );
    }

    // Build a FundiFlow website modal.
    modalRoot.innerHTML = `
      <div class="customer-link-overlay">
        <section
          class="customer-link-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="customerLinkTitle"
        >
          <button
            type="button"
            class="customer-link-close"
            data-link-close
            aria-label="Close"
          >×</button>

          <div class="customer-link-icon">🔗</div>

          <p class="customer-link-eyebrow">PRIVATE CUSTOMER ACCESS</p>

          <h2 id="customerLinkTitle">Customer portal link created</h2>

          <p class="customer-link-description">
            A secure private link has been created for
            <strong data-customer-name></strong>.
          </p>

          <label class="customer-link-label" for="customerPortalLink">
            Private portal link
          </label>

          <div class="customer-link-field">
            <input
              id="customerPortalLink"
              type="text"
              readonly
              aria-label="Private customer portal link"
            />
          </div>

          <button
            type="button"
            class="btn btn-primary customer-link-copy"
            data-link-copy
          >
            Copy private link
          </button>

          <a
            class="btn btn-secondary customer-link-whatsapp"
            data-link-whatsapp
            href="#"
            target="_blank"
            rel="noopener noreferrer"
          >
            Share through WhatsApp
          </a>

          <p class="customer-link-feedback" role="status" aria-live="polite">
            Keep this link private. Anyone with the link may access this customer's portal.
          </p>

          <button
            type="button"
            class="customer-link-done"
            data-link-close
          >
            Done
          </button>
        </section>
      </div>
    `;

    const linkInput = modalRoot.querySelector('#customerPortalLink');
    const customerName = modalRoot.querySelector('[data-customer-name]');
    const copyButton = modalRoot.querySelector('[data-link-copy]');
    const whatsappButton = modalRoot.querySelector('[data-link-whatsapp]');
    const feedback = modalRoot.querySelector('.customer-link-feedback');

    linkInput.value = data.portal_link;
    customerName.textContent = customer.name;

    whatsappButton.href =
      'https://wa.me/?text=' +
      encodeURIComponent(
        `Hello ${customer.name}, here is your private FundiFlow customer portal link: ${data.portal_link}`
      );

    copyButton.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(data.portal_link);
        feedback.textContent = 'Private link copied successfully!';
        copyButton.textContent = 'Copied!';
      } catch (copyError) {
        console.error('Clipboard error:', copyError);
        linkInput.focus();
        linkInput.select();
        feedback.textContent =
          'Automatic copying is unavailable. Select and copy the link manually.';
      }
    });

    modalRoot.querySelectorAll('[data-link-close]').forEach(button => {
      button.addEventListener('click', () => {
        modalRoot.innerHTML = '';
      });
    });

    showToast('Private customer link created successfully.');

  } catch (error) {
    console.error('Customer link error:', error);

    let message = error.message || 'Could not create customer link.';

    if (error.context instanceof Response) {
      try {
        const details = await error.context.clone().json();
        message = details.error || message;
      } catch (_) {
        // Keep the original error message.
      }
    }

    showToast(message);
  }
}


function nextNumber(type) {
  const prefix = type === 'invoices' ? 'INV' : 'QUO';
  const sequence = state[type].length + 1;
  return `${prefix}-${String(sequence).padStart(4, '0')}`;
}

async function convertAcceptedQuotationToInvoice(quotationId) {
  const quotation = state.quotations.find(item => item.id === quotationId);
  if (!quotation || quotation.status !== 'Accepted') {
    showToast('Only customer-accepted quotations can be converted to invoices.');
    return;
  }
  const sourceLabel = 'Converted from quotation ' + (quotation.number || quotation.id);
  const existing = state.invoices.find(invoice =>
    invoice.customerId === quotation.customerId &&
    String(invoice.notes || '').includes(sourceLabel)
  );
  if (existing) {
    showToast('This quotation already has an invoice: ' + (existing.number || 'Invoice'));
    setPage('invoices');
    return;
  }
  try {
    const invoice = await window.FundiFlowDB.create('invoices', {
      customerId: quotation.customerId,
      number: nextNumber('invoices'),
      title: quotation.title || 'Accepted quotation',
      amount: Number(quotation.amount || 0),
      paid: 0,
      dueDate: '',
      notes: sourceLabel + '. Review the invoice and set its due date before sending it to the customer.',
      status: 'Draft'
    });
    state.invoices.unshift(invoice);
    saveState();
    showToast('Draft invoice created from the accepted quotation. Review it before sending.');
    setPage('invoices');
  } catch (error) {
    showToast(error.message || 'Could not convert the accepted quotation.');
  }
}

function quoteMoney(value) {
  const cents = typeof value === 'bigint' ? value : BigInt(value);
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, '0');
  return `KSh ${whole.toLocaleString('en-KE')}.${fraction}`;
}

function parseQuoteDecimal(value, decimalPlaces, mustBePositive = false) {
  const text = String(value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;

  const [wholePart, fractionPart = ''] = text.split('.');
  if (fractionPart.length > decimalPlaces) return null;

  const scale = 10n ** BigInt(decimalPlaces);
  const fraction = fractionPart.padEnd(decimalPlaces, '0') || '0';
  const scaled = BigInt(wholePart || '0') * scale + BigInt(fraction);

  if (mustBePositive && scaled <= 0n) return null;
  return { scaled, text };
}

function parseQuotePercentage(value) {
  const text = String(value).trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;

  const [wholePart, fractionPart = ''] = text.split('.');
  const denominator = 10n ** BigInt(fractionPart.length);
  const scaled = BigInt(wholePart || '0') * denominator +
    BigInt(fractionPart || '0');

  return {
    scaled,
    denominator,
    text: `${BigInt(wholePart || '0').toString()}${fractionPart
      ? `.${fractionPart.replace(/0+$/, '')}` : ''}`.replace(/\.$/, '')
  };
}

function roundQuoteDivision(numerator, denominator) {
  return (numerator + denominator / 2n) / denominator;
}

function quoteItemRow(index) {
  return `<tr data-quote-item>
    <td data-label="Item"><input name="itemDescription" data-item-field="description" maxlength="160" placeholder="e.g. Supply and install fittings" required></td>
    <td data-label="Quantity"><input name="quantity" data-item-field="quantity" type="text" inputmode="decimal" value="1" autocomplete="off" aria-label="Quantity for item ${index + 1}" required></td>
    <td data-label="Unit amount"><div class="quote-currency-input"><span>KSh</span><input name="unitAmount" data-item-field="unitAmount" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off" aria-label="Unit amount for item ${index + 1}" required></div></td>
    <td data-label="Total amount"><output class="quote-item-total">${quoteMoney(0)}</output></td>
    <td data-label="Actions"><button class="quote-remove-item" type="button" data-quote-action="remove-item" aria-label="Remove item ${index + 1}" title="Remove item">×</button></td>
  </tr>`;
}

function readQuoteItems(form) {
  return [...form.querySelectorAll('[data-quote-item]')].map(row => {
    const description = row.querySelector('[data-item-field="description"]').value.trim();
    const quantityInput = row.querySelector('[data-item-field="quantity"]');
    const amountInput = row.querySelector('[data-item-field="unitAmount"]');
    const quantity = parseQuoteDecimal(quantityInput.value, 3, true);
    const unitAmount = parseQuoteDecimal(amountInput.value, 2);
    const valuesValid = Boolean(quantity && unitAmount);
    const totalCents = valuesValid
      ? roundQuoteDivision(quantity.scaled * unitAmount.scaled, 1000n)
      : null;
    const descriptionInput = row.querySelector('[data-item-field="description"]');
    const descriptionValid = Boolean(description);

    descriptionInput.setCustomValidity(
      descriptionValid ? '' : 'Enter an item description.'
    );
    descriptionInput.setAttribute('aria-invalid', String(!descriptionValid));
    quantityInput.setCustomValidity(
      quantity
        ? ''
        : 'Enter a quantity greater than zero with no more than 3 decimal places.'
    );
    quantityInput.setAttribute('aria-invalid', String(!quantity));
    amountInput.setCustomValidity(
      unitAmount
        ? ''
        : 'Enter a non-negative unit amount with no more than 2 decimal places.'
    );
    amountInput.setAttribute('aria-invalid', String(!unitAmount));

    return {
      description,
      quantity,
      unitAmount,
      totalCents,
      valid: Boolean(description) && valuesValid
    };
  });
}

function updateQuotationPreview(form) {
  const items = readQuoteItems(form);
  const labourInput = form.elements.labourPercentage;
  const labourPercentage = parseQuotePercentage(labourInput.value);
  labourInput.setCustomValidity(
    labourPercentage ? '' : 'Enter a non-negative percentage using decimal digits.'
  );
  labourInput.setAttribute('aria-invalid', String(!labourPercentage));
  labourInput.closest('.quote-percent-input').classList.toggle(
    'is-invalid',
    !labourPercentage
  );
  const itemsValid = items.length > 0 && items.every(item => item.valid);
  const calculationsValid = itemsValid && Boolean(labourPercentage);
  const subtotal = calculationsValid
    ? items.reduce((sum, item) => sum + item.totalCents, 0n)
    : null;
  const labour = calculationsValid
    ? roundQuoteDivision(
        subtotal * labourPercentage.scaled,
        100n * labourPercentage.denominator
      )
    : null;
  const grandTotal = calculationsValid ? subtotal + labour : null;
  const selectedCustomer = state.customers.find(
    customer => customer.id === form.elements.customerId.value
  );
  const business = state.business;
  const previewRows = items.length
    ? items.map(item => `<tr>
        <td>${escapeHTML(item.description || 'Item description')}</td>
        <td>${item.quantity ? escapeHTML(item.quantity.text) : '—'}</td>
        <td>${item.unitAmount ? quoteMoney(item.unitAmount.scaled) : '—'}</td>
        <td>${item.totalCents === null ? '—' : quoteMoney(item.totalCents)}</td>
      </tr>`).join('')
    : '<tr><td colspan="4">Add an item to see it in the quotation.</td></tr>';

  form.querySelectorAll('[data-quote-item]').forEach((row, index, rows) => {
    row.querySelector('.quote-item-total').textContent =
      items[index].totalCents === null
        ? '—'
        : quoteMoney(items[index].totalCents);
    const removeButton = row.querySelector('[data-quote-action="remove-item"]');
    removeButton.disabled = rows.length === 1;
    removeButton.setAttribute('aria-label', `Remove item ${index + 1}`);
  });

  const formatTotal = value => value === null ? '—' : quoteMoney(value);
  form.querySelector('#quoteItemsSubtotal').textContent = formatTotal(subtotal);
  form.querySelector('#quoteLabourAmount').textContent = formatTotal(labour);
  form.querySelector('#quoteGrandTotal').textContent = formatTotal(grandTotal);
  form.querySelector('#quotePreviewSubtotal').textContent = formatTotal(subtotal);
  form.querySelector('#quotePreviewLabour').textContent = formatTotal(labour);
  form.querySelector('#quotePreviewGrandTotal').textContent = formatTotal(grandTotal);
  form.querySelector('#quoteLabourPreview').textContent =
    labourPercentage ? `${labourPercentage.text}%` : 'Not calculated';
  form.querySelector('#quoteCalculationMessage').textContent =
    calculationsValid
      ? ''
      : 'Enter a description, a positive quantity (up to 3 decimals), a unit amount (up to 2 decimals), and a valid labour percentage to calculate totals.';

  const businessContact = [business.phone, business.email]
    .filter(Boolean)
    .join(' · ');
  const customerContact = selectedCustomer
    ? [selectedCustomer.phone, selectedCustomer.email].filter(Boolean).join(' · ')
    : '';

  form.querySelector('#quotePreviewBusiness').textContent =
    business.name || 'Your business';
  form.querySelector('#quotePreviewBusinessContact').textContent =
    businessContact || 'Add business contact details in Settings';
  form.querySelector('#quotePreviewCustomer').textContent =
    selectedCustomer?.name || 'Select a customer';
  form.querySelector('#quotePreviewCustomerContact').textContent =
    customerContact || (selectedCustomer ? 'No contact details on file' : '');
  form.querySelector('#quotePreviewNumber').textContent = nextNumber('quotations');
  form.querySelector('#quotePreviewDate').textContent = dateLabel(new Date().toISOString().slice(0, 10));
  form.querySelector('#quotePreviewValidity').textContent =
    form.elements.validUntil.value
      ? dateLabel(form.elements.validUntil.value)
      : 'Not specified';
  form.querySelector('#quotePreviewTitle').textContent =
    form.elements.title.value.trim() || 'Project title';
  form.querySelector('#quotePreviewDescription').textContent =
    form.elements.description.value.trim() || 'Project description will appear here.';
  form.querySelector('#quotePreviewRows').innerHTML = previewRows;
  form.querySelector('#quotePreviewPaymentTerms').textContent =
    form.elements.paymentTerms.value.trim() || 'No payment terms specified.';
  form.querySelector('#quotePreviewNotes').textContent =
    form.elements.notes.value.trim() || 'No additional notes or conditions.';
  applyDocumentBranding(form);
  form.querySelector('#quotePreviewValidity').classList.toggle(
    'is-placeholder',
    !form.elements.validUntil.value
  );

  return { items, labourPercentage, subtotal, labour, grandTotal, valid: calculationsValid };
}

/**
 * Professional quotation PDF export is a paid feature.
 * Always read the entitlement from the authenticated Supabase function; never
 * trust a plan value supplied by browser storage or the page itself.
 */
async function hasProfessionalPdfAccess() {
  if (!window.FundiFlowDB || typeof window.FundiFlowDB.loadSubscriptionStatus !== 'function') {
    throw new Error('Subscription verification is unavailable. Please try again shortly.');
  }

  const result = await window.FundiFlowDB.loadSubscriptionStatus();
  const subscription = result && result.subscription;
  const plan = String(subscription?.plan || 'Free').trim().toLowerCase();
  const status = String(subscription?.status || '').trim().toLowerCase();
  const paidPlan = ['starter', 'growth', 'business'].includes(plan);
  const activeStatus = ['active', 'trialing'].includes(status);
  const endValue = subscription?.current_period_end;
  const isLifetime = subscription?.is_lifetime === true;
  const periodIsCurrent = !endValue || new Date(endValue).getTime() > Date.now();

  return paidPlan && activeStatus && (isLifetime || periodIsCurrent);
}


function documentSettings() {
  return state.business.documentSettings || {};
}
function documentAccent() {
  const value = String(documentSettings().accent_color || '#2563eb');
  return /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#2563eb';
}
function applyDocumentBranding(form) {
  const preview = form.querySelector('#quotationPreview');
  if (!preview) return;
  const settings = documentSettings();
  const accent = documentAccent();
  preview.style.borderTop = `5px solid ${accent}`;
  const title = preview.querySelector('.quote-preview-document strong');
  if (title) title.style.color = accent;
  const brand = preview.querySelector('.quote-preview-brand');
  const mark = brand?.querySelector('.brand-mark');
  if (mark) {
    mark.style.background = accent;
    const logoUrl = String(settings.logo_url || '').trim();
    let logo = brand.querySelector('.document-logo');
    if (logoUrl && /^https:\/\//i.test(logoUrl)) {
      if (!logo) {
        logo = document.createElement('img');
        logo.className = 'document-logo';
        logo.alt = `${state.business.name || 'Business'} logo`;
        brand.insertBefore(logo, mark);
      }
      logo.src = logoUrl;
      mark.hidden = true;
    } else {
      if (logo) logo.remove();
      mark.hidden = false;
    }
  }
  const contact = form.querySelector('#quotePreviewBusinessContact');
  if (contact) {
    const details = [];
    if (settings.show_business_phone !== false && state.business.phone) details.push(state.business.phone);
    if (settings.show_business_email !== false && state.business.email) details.push(state.business.email);
    contact.textContent = details.join(' · ') || 'Business contact details';
  }
  let footer = preview.querySelector('.quote-preview-custom-footer');
  if (!footer) {
    footer = document.createElement('p');
    footer.className = 'quote-preview-custom-footer';
    preview.appendChild(footer);
  }
  footer.textContent = settings.footer_text || 'Thank you for choosing our business.';
  footer.style.borderTopColor = accent;
}

async function loadDocumentEmailHistory() {
  const body = document.getElementById('documentEmailHistoryBody');
  if (!body || !window.fundiFlowBusinessId) return;
  try {
    const { data, error } = await window.supabaseClient.from('document_email_logs')
      .select('document_type,recipient_email,subject,status,sent_at,created_at')
      .eq('business_id', window.fundiFlowBusinessId)
      .order('created_at', { ascending: false }).limit(8);
    if (error) throw error;
    body.replaceChildren();
    if (!data?.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.className = 'empty-row';
      cell.textContent = 'No document emails have been sent yet.';
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }
    data.forEach(item => {
      const row = document.createElement('tr');
      const values = [
        String(item.document_type || 'document').toUpperCase(),
        item.recipient_email || '',
        item.subject || '',
        item.status || 'unknown',
        item.sent_at ? new Date(item.sent_at).toLocaleString('en-KE') : '—'
      ];
      values.forEach(value => {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.appendChild(cell);
      });
      body.appendChild(row);
    });
  } catch (error) {
    body.replaceChildren();
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 5;
    cell.className = 'empty-row';
    cell.textContent = 'Email history is unavailable for this account.';
    row.appendChild(cell);
    body.appendChild(row);
  }
}

async function loadDocumentSettingsAccess() {
  const locked = document.getElementById('docSettingsLocked');
  const form = document.getElementById('docSettingsForm');
  if (!locked || !form) return;
  try {
    const result = await window.FundiFlowDB.loadSubscriptionStatus();
    if (result?.entitlements?.document_customization === true) {
      locked.hidden = true;
      form.hidden = false;
    } else {
      locked.innerHTML = '<strong>Starter feature locked</strong><p>Upgrade to Starter, Growth or Business to add your logo, choose document colours and set a custom footer.</p><button class="btn btn-secondary" type="button" data-page="subscription">View plans</button>';
    }
  } catch (_) {
    locked.textContent = 'Subscription verification failed. Document customisation stays locked until your plan can be verified.';
  }
}

async function hasStarterDocumentAccess(feature = 'professional_pdfs') {
  const result = await window.FundiFlowDB.loadSubscriptionStatus();
  if (result?.entitlements?.[feature] !== true) {
    throw new Error(feature === 'email_delivery'
      ? 'Email delivery requires an active Starter, Growth or Business plan.'
      : 'Professional PDFs require an active Starter, Growth or Business plan.');
  }
  return true;
}

function documentHtml(type, record) {
  const customer = state.customers.find(item => item.id === record.customerId);
  if (!customer) throw new Error('Customer details are unavailable.');
  const settings = documentSettings();
  const accent = documentAccent();
  const quote = type === 'quotations';
  const items = quote ? (record.items || []) : [{
    name: record.title || 'Work supplied', description: record.notes || '',
    quantity: 1, unitAmount: record.amount, totalAmount: record.amount
  }];
  const rows = items.length ? items.map(item => `<tr><td>${escapeHTML(item.name || item.description || 'Work item')}<small>${escapeHTML(item.description || '')}</small></td><td>${escapeHTML(item.quantity ?? 1)}</td><td>${money(item.unitAmount ?? item.unit_price)}</td><td>${money(item.totalAmount ?? item.line_total ?? item.amount)}</td></tr>`).join('') : '<tr><td colspan="4">No line items</td></tr>';
  const logo = settings.logo_url && /^https:\/\//i.test(settings.logo_url) ? `<img class="logo" src="${escapeHTML(settings.logo_url)}" alt="Business logo">` : '';
  const contact = [settings.show_business_phone !== false ? state.business.phone : '', settings.show_business_email !== false ? state.business.email : ''].filter(Boolean).map(escapeHTML).join(' · ');
  const balance = Math.max(0, Number(record.amount || 0) - Number(record.paid || 0));
  return `<!doctype html><html><head><meta charset="utf-8"><title>${quote ? 'Quotation' : 'Invoice'} ${escapeHTML(record.number)}</title><style>
  @page{size:A4;margin:18mm 17mm}
  *{box-sizing:border-box;-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}
  html,body{width:100%;margin:0;padding:0}
  body{font-family:Arial,Helvetica,sans-serif;color:#000;background:#fff;font-size:15px;line-height:1.65;overflow:visible}
  .top{width:100%;border-top:10px solid ${accent};padding:22px 4px 26px;display:flex;justify-content:space-between;align-items:center;gap:18px;break-inside:avoid}
  .brand{display:flex;align-items:center;gap:14px;min-width:0;max-width:65%}.logo{max-width:120px;max-height:70px;object-fit:contain}.brand h1{font-size:25px;line-height:1.25;margin:0 0 5px;color:#000;overflow-wrap:anywhere}.muted{color:#000!important;font-size:14px;overflow-wrap:anywhere}.doc-title{text-align:right;color:${accent}!important;font-size:28px;line-height:1.25;font-weight:900;min-width:30%;overflow-wrap:anywhere}
  .meta{width:100%;display:flex;justify-content:space-between;gap:22px;background:#edf1f5;border-left:6px solid ${accent};padding:18px 20px;margin:22px 0;font-size:15px;color:#000;break-inside:avoid}.meta>div{min-width:0;max-width:50%;overflow-wrap:anywhere}.meta strong{display:block;margin-bottom:7px;color:#000}
  h2{font-size:22px;line-height:1.3;margin:24px 0 10px;color:#000;overflow-wrap:anywhere}h3{font-size:17px;line-height:1.35;color:#000}p{line-height:1.65;color:#000;overflow-wrap:anywhere;word-break:normal}
  table{width:100%;max-width:100%;table-layout:fixed;border-collapse:separate;border-spacing:0;margin-top:22px;font-size:14px;break-inside:auto}
  thead{display:table-header-group}tfoot{display:table-footer-group}tr{break-inside:avoid;page-break-inside:avoid}
  th{background:${accent}!important;color:#fff!important;text-align:left;padding:13px 10px;font-size:14px;line-height:1.35;font-weight:800;border:0;border-bottom:3px solid ${accent};overflow-wrap:break-word}
  th:nth-child(1){width:54%}th:nth-child(2){width:10%}th:nth-child(3){width:18%}th:nth-child(4){width:18%}
  td{padding:13px 10px;border:0;border-bottom:1px solid #8b96a5;vertical-align:top;color:#000!important;line-height:1.55;overflow-wrap:anywhere;word-break:normal}
  td small{display:block;color:#000!important;font-size:13px;line-height:1.5;margin-top:6px;overflow-wrap:anywhere}
  .total{margin:24px 0 0 auto;width:280px;max-width:100%;background:#edf1f5;border-top:5px solid ${accent};padding:18px;color:#000;break-inside:avoid}.total strong{font-size:23px;line-height:1.3;color:#000!important;display:block;margin-top:8px;overflow-wrap:anywhere}
  .footer{border-top:2px solid ${accent};margin-top:42px;padding-top:16px;color:#000!important;font-size:14px;line-height:1.6;overflow-wrap:anywhere;break-inside:avoid}
  @media print{body{font-size:15px}a{color:#000;text-decoration:none}.meta,.total,th{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}}
  @media screen{body{max-width:210mm;margin:24px auto;padding:18mm;background:#fff;box-shadow:0 2px 18px #0002}}
  </style></head><body><header class="top"><div class="brand">${logo}<div><h1>${escapeHTML(state.business.name)}</h1><div class="muted">${contact}</div></div></div><div class="doc-title">${quote ? 'QUOTATION' : 'INVOICE'}<br><small>${escapeHTML(record.number)}</small></div></header>
  <div class="meta"><div><strong>PREPARED FOR</strong>${escapeHTML(customer.name)}<br>${escapeHTML(customer.email || '')}<br>${escapeHTML(customer.phone || '')}</div><div><strong>DOCUMENT DATE</strong>${escapeHTML(dateLabel((record.createdAt || new Date().toISOString()).slice(0,10)))}<br>${quote ? 'Valid until: ' + escapeHTML(record.validUntil || 'Not specified') : 'Due date: ' + escapeHTML(record.dueDate || 'Not specified')}</div></div>
  <h2>${escapeHTML(record.title || (quote ? 'Quotation' : 'Invoice'))}</h2><p>${escapeHTML(record.description || '')}</p><table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Total</th></tr></thead><tbody>${rows}</tbody></table>
  <div class="total"><span>${quote ? 'Quotation total' : 'Invoice total'}</span><strong>${money(record.amount)}</strong>${quote ? '' : `<p>Paid: ${money(record.paid)}<br>Balance: <strong>${money(balance)}</strong></p>`}</div>
  ${record.paymentTerms ? `<h3>Payment terms</h3><p>${escapeHTML(record.paymentTerms)}</p>` : ''}${record.notes && quote ? `<h3>Notes and conditions</h3><p>${escapeHTML(record.notes)}</p>` : ''}
  <footer class="footer">${escapeHTML(settings.footer_text || 'Thank you for choosing our business.')}</footer></body></html>`;
}

async function handleSavedDocumentPdf(type, id) {
  const record = state[type]?.find(item => item.id === id);
  if (!record) { showToast('Document not found.'); return; }
  const printWindow = window.open('', '_blank');
  if (!printWindow) { showToast('Allow pop-ups for FundiFlow to prepare the PDF.'); return; }
  try {
    await hasStarterDocumentAccess('professional_pdfs');
    printWindow.document.open();
    printWindow.document.write(documentHtml(type, record));
    printWindow.document.close();
    printWindow.onload = () => { printWindow.focus(); printWindow.print(); };
  } catch (error) {
    printWindow.close();
    showToast(error.message || 'Could not prepare the PDF.');
  }
}

function openDocumentEmailModal(type, id) {
  const record = state[type]?.find(item => item.id === id);
  const customer = record && state.customers.find(item => item.id === record.customerId);
  if (!record || !customer) { showToast('Document or customer not found.'); return; }
  if (!customer.email) { showToast('Add an email address to this customer before sending a document.'); return; }
  const label = type === 'quotations' ? 'Quotation' : 'Invoice';
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="documentEmailTitle">
    <div class="modal-head"><div><h2 id="documentEmailTitle">Email ${label} PDF</h2><p>Send a professional PDF copy to your customer.</p></div><button class="modal-close" type="button" data-close-modal aria-label="Close">×</button></div>
    <form id="documentEmailForm" data-document-type="${type}" data-document-id="${escapeHTML(id)}">
      <div class="field"><label for="documentEmailRecipient">Recipient email</label><input id="documentEmailRecipient" name="recipient_email" type="email" value="${escapeHTML(customer.email)}" required></div>
      <div class="field"><label for="documentEmailSubject">Subject</label><input id="documentEmailSubject" name="subject" maxlength="180" value="${escapeHTML(label + ' ' + (record.number || '') + ' from ' + state.business.name)}" required></div>
      <p class="setup-callout">A professional PDF is attached. FundiFlow records whether the email provider accepted it.</p>
      <div class="modal-actions"><button class="btn btn-secondary" type="button" data-close-modal>Cancel</button><button class="btn btn-primary" type="submit">Send PDF email</button></div>
      <p id="documentEmailFeedback" class="billing-feedback" role="status" aria-live="polite"></p>
    </form></section></div>`;
}

async function handleDocumentEmail(form) {
  const button = form.querySelector('[type="submit"]');
  const feedback = form.querySelector('#documentEmailFeedback');
  button.disabled = true;
  feedback.textContent = 'Verifying Starter access and sending your PDF…';
  try {
    await hasStarterDocumentAccess('email_delivery');
    const { data, error } = await window.supabaseClient.functions.invoke('send-document-email', {
      body: {
        document_type: form.dataset.documentType === 'quotations' ? 'quotation' : 'invoice',
        document_id: form.dataset.documentId,
        recipient_email: form.elements.recipient_email.value.trim(),
        subject: form.elements.subject.value.trim()
      }
    });
    if (error) {
      let message = error.message || 'Email delivery failed.';
      if (error.context instanceof Response) {
        try { message = (await error.context.clone().json()).error || message; } catch (_) {}
      }
      throw new Error(message);
    }
    if (!data?.success) throw new Error(data?.error || 'The email provider did not confirm the request.');
    modalRoot.innerHTML = '';
    showToast(data.message || 'Document email accepted by the provider.');
  } catch (error) {
    feedback.textContent = error.message || 'Could not send the document email.';
    feedback.classList.add('is-error');
    button.disabled = false;
  }
}

async function handleQuotationPdfExport(form, button) {
  // Open synchronously from the click gesture so browser popup blockers do not
  // suppress the print/PDF window while the secure entitlement check runs.
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    showToast('Allow pop-ups for FundiFlow to download a quotation PDF.');
    return;
  }

  const originalLabel = button.textContent;
  button.disabled = true;
  button.textContent = 'Verifying plan…';

  try {
    const allowed = await hasProfessionalPdfAccess();
    if (!allowed) {
      printWindow.close();
      showToast('Professional PDFs require an active Starter, Growth or Business plan.');
      setPage('subscription');
      return;
    }

    const preview = form.querySelector('#quotationPreview');
    if (!preview) throw new Error('The quotation preview is not available.');

    const styleLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      .map(link => `<link rel="stylesheet" href="${link.href}">`).join('');
    const printAccent = documentAccent();
    const printStyles = `
      <style>
        @page { size: A4; margin: 14mm; }
        html, body { margin: 0; padding: 0; background: #fff !important; color: #172033 !important; }
        body { font-family: Arial, sans-serif; }
        .quote-preview { width: 100% !important; max-width: none !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; border: 0 !important; border-top: 5px solid ${printAccent} !important; background: #fff !important; color: #172033 !important; }
        .quote-preview-table thead th { background: ${printAccent} !important; border-color: ${printAccent} !important; color: #fff !important; }
        .quote-preview-grand { border-top: 2px solid ${printAccent} !important; }
        .quote-preview-custom-footer { border-top-color: ${printAccent} !important; }
        .quote-preview * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .quote-preview-header, .quote-preview-meta, .quote-preview-project, .quote-preview-table-wrap, .quote-preview-totals, .quote-preview-terms { break-inside: avoid; }
        .quote-preview-table { width: 100%; border-collapse: collapse; }
        .quote-preview-table tr { break-inside: avoid; }
        .quote-preview-terms { margin-top: 22px; }
      </style>`;

    printWindow.document.open();
    printWindow.document.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FundiFlow quotation</title>${styleLinks}${printStyles}</head><body>${preview.outerHTML}</body></html>`);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => {
      printWindow.focus();
      printWindow.print();
    };
  } catch (error) {
    printWindow.close();
    showToast(error.message || 'Could not verify your subscription or prepare the PDF.');
  } finally {
    button.disabled = false;
    button.textContent = originalLabel;
  }
}


function openQuotationBuilder() {
  const today = new Date().toISOString().slice(0, 10);
  const customers = selectChoices(state.customers, 'Choose a customer');
  const customerOptions = customers.map(([value, label]) =>
    `<option value="${escapeHTML(value)}">${escapeHTML(label)}</option>`
  ).join('');

  modalRoot.innerHTML = `<div class="modal-backdrop quote-builder-backdrop">
    <section class="modal quotation-builder" role="dialog" aria-modal="true" aria-labelledby="quoteBuilderTitle">
      <header class="quote-builder-head">
        <div>
          <span class="eyebrow">FUNDIFLOW QUOTATION BUILDER</span>
          <h2 id="quoteBuilderTitle">Create a quotation</h2>
          <p>Build a clear itemised proposal and review it before sharing.</p>
        </div>
        <button class="modal-close" type="button" data-close-modal aria-label="Close quotation builder">×</button>
      </header>
      <form id="quotationBuilderForm" novalidate>
        <div class="quote-builder-grid">
          <div class="quote-editor">
            <section class="quote-editor-section">
              <div class="quote-section-heading"><span class="quote-section-step">01</span><div><h3>Project details</h3><p>Choose the customer and describe the work.</p></div></div>
              <div class="quote-form-grid">
                <div class="field"><label for="quoteCustomer">Customer *</label><select id="quoteCustomer" name="customerId" required>${customerOptions}</select></div>
                <div class="field"><label for="quoteTitle">Quotation title *</label><input id="quoteTitle" name="title" maxlength="120" placeholder="e.g. Kitchen renovation" required></div>
                <div class="field quote-field-full"><label for="quoteDescription">Project description *</label><textarea id="quoteDescription" name="description" maxlength="2000" placeholder="Describe the work included in this quotation." required></textarea></div>
                <div class="field"><label for="quoteValidity">Valid until</label><input id="quoteValidity" name="validUntil" type="date" min="${today}"></div>
                <div class="field"><label for="quotePaymentTerms">Payment terms</label><input id="quotePaymentTerms" name="paymentTerms" maxlength="500" placeholder="e.g. 50% deposit, balance on completion"></div>
                <div class="field quote-field-full"><label for="quoteNotes">Notes and conditions</label><textarea id="quoteNotes" name="notes" maxlength="2000" placeholder="Add exclusions, conditions, or other notes."></textarea></div>
              </div>
            </section>

            <section class="quote-editor-section">
              <div class="quote-section-heading"><span class="quote-section-step">02</span><div><h3>Items and pricing</h3><p>Enter quantities and unit amounts in Kenyan Shillings.</p></div></div>
              <div class="quote-items-wrap">
                <table class="quote-items-table">
                  <thead><tr><th>Item</th><th>Quantity</th><th>Unit amount</th><th>Total amount</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
                  <tbody id="quoteItemsBody">${quoteItemRow(0)}</tbody>
                </table>
              </div>
              <button class="btn btn-secondary quote-add-item" type="button" data-quote-action="add-item"><span aria-hidden="true">＋</span> Add items</button>
              <div class="quote-calculation">
                <div class="quote-labour-field"><div><strong>Labour</strong><small>Any non-negative percentage is supported</small></div><label class="quote-percent-input"><input name="labourPercentage" type="text" inputmode="decimal" autocomplete="off" value="0" aria-label="Labour percentage"><span>%</span></label></div>
                <div class="quote-total-row"><span>Items subtotal</span><strong id="quoteItemsSubtotal">${quoteMoney(0)}</strong></div>
                <div class="quote-total-row"><span>Calculated labour</span><strong id="quoteLabourAmount">${quoteMoney(0)}</strong></div>
                <div class="quote-total-row quote-grand-total"><span>Grand total <small>KES</small></span><strong id="quoteGrandTotal">${quoteMoney(0)}</strong></div>
                <p id="quoteCalculationMessage" class="quote-calculation-message" role="status" aria-live="polite"></p>
              </div>
            </section>
          </div>

          <aside class="quote-preview-panel">
            <div class="quote-preview-toolbar"><div><span class="eyebrow">LIVE PREVIEW</span><h3>Customer quotation</h3></div><span class="quote-preview-status">DRAFT</span></div>
            <article class="quote-preview" id="quotationPreview">
              <header class="quote-preview-header"><div class="quote-preview-brand"><span class="brand-mark">F<span>F</span></span><div><strong id="quotePreviewBusiness">Your business</strong><small id="quotePreviewBusinessContact"></small></div></div><div class="quote-preview-document"><strong>QUOTATION</strong><span id="quotePreviewNumber"></span></div></header>
              <div class="quote-preview-meta"><div><small>PREPARED FOR</small><strong id="quotePreviewCustomer">Select a customer</strong><span id="quotePreviewCustomerContact"></span></div><div><small>QUOTE DATE</small><span id="quotePreviewDate"></span><small>VALID UNTIL</small><span id="quotePreviewValidity" class="is-placeholder">Not specified</span></div></div>
              <section class="quote-preview-project"><h4 id="quotePreviewTitle">Project title</h4><p id="quotePreviewDescription">Project description will appear here.</p></section>
              <div class="quote-preview-table-wrap"><table class="quote-preview-table"><thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Total</th></tr></thead><tbody id="quotePreviewRows"></tbody></table></div>
              <div class="quote-preview-totals"><div><span>Items subtotal</span><strong id="quotePreviewSubtotal">${quoteMoney(0)}</strong></div><div><span>Labour (<span id="quoteLabourPreview">0% · ${quoteMoney(0)}</span>)</span><strong id="quotePreviewLabour">${quoteMoney(0)}</strong></div><div class="quote-preview-grand"><span>Grand total</span><strong id="quotePreviewGrandTotal">${quoteMoney(0)}</strong></div></div>
              <div class="quote-preview-terms"><div><small>PAYMENT TERMS</small><p id="quotePreviewPaymentTerms">No payment terms specified.</p></div><div><small>NOTES &amp; CONDITIONS</small><p id="quotePreviewNotes">No additional notes or conditions.</p></div><p class="quote-deposit-note">No deposit requirement configured.</p></div>
            </article>
          </aside>
        </div>
        
<div class="quote-builder-footer">
  <p class="quote-save-blocker" role="status">
    Save your itemised quotation securely to your FundiFlow cloud database.
    Sending publishes the quotation to the customer portal and does not open WhatsApp.
  </p>
  <div class="quote-builder-actions">
    <button class="btn btn-secondary" type="button" data-close-modal>
      Close
    </button>
    <button class="btn btn-secondary" type="button" data-quote-action="export-pdf" title="Requires an active Starter, Growth or Business subscription">
      Download PDF · Starter+
    </button>
    <button class="btn btn-primary" type="button" data-quote-action="send-draft">
      Send to Customer Portal
    </button>
  </div>
</div>
</form>
</section>
</div>`;


  const form = modalRoot.querySelector('#quotationBuilderForm');
  updateQuotationPreview(form);
  form.querySelector('#quoteCustomer').focus();
}

async function handleQuotationDraftSave(form, button, shareAfterSave = false) {
  const preview = updateQuotationPreview(form);

  if (!form.reportValidity()) return;

  if (!preview.valid) {
    showToast('Please correct the quotation items and labour percentage.');
    return;
  }

  if (!form.elements.customerId.value) {
    showToast('Please select a customer.');
    return;
  }

  if (!window.FundiFlowDB ||
      typeof window.FundiFlowDB.saveDraftQuotation !== 'function') {
    showToast('Secure quotation saving is not available.');
    return;
  }

  const customer = shareAfterSave
    ? state.customers.find(item => item.id === form.elements.customerId.value)
    : null;
  if (shareAfterSave && !customer) {
    showToast('Please select a valid customer.');
    return;
  }

  button.disabled = true;
  button.textContent = shareAfterSave ? 'Publishing to portal…' : 'Saving...';
  let saved = false;

  try {
    const result = await window.FundiFlowDB.saveDraftQuotation({
      customerId: form.elements.customerId.value,
      number: nextNumber('quotations'),
      title: form.elements.title.value.trim(),
      description: form.elements.description.value.trim(),
      validUntil: form.elements.validUntil.value || null,
      paymentTerms: form.elements.paymentTerms.value.trim(),
      notes: form.elements.notes.value.trim(),
      labourPercentage: preview.labourPercentage.text,
      items: preview.items.map(item => ({
        name: item.description,
        quantity: item.quantity.text,
        unitAmount: item.unitAmount.text
      }))
    });
    saved = true;

    // Reload the saved quotation and its item rows from Supabase.
    const quotations = await window.FundiFlowDB.load('quotations');
    const savedQuotation = quotations.find(
      quotation => quotation.id === result.quotation_id
    );

    if (!savedQuotation) {
      throw new Error('Quotation was saved, but could not be reloaded.');
    }

    updateQuotationList(quotations);
    modalRoot.innerHTML = '';
    currentPage = 'quotations';
    document.getElementById('pageCrumb').textContent = pages.quotations;
    renderPage('quotations');
    if (shareAfterSave) {
      await publishQuotationToPortal(savedQuotation, customer);
    } else {
      showToast('Itemised quotation saved successfully.');
    }

  } catch (error) {
    console.error('Quotation save error:', error);
    showToast(error.message || 'Could not save quotation.');

    if (!saved) {
      button.disabled = false;
      button.textContent = shareAfterSave ? 'Send to Customer Portal' : 'Save draft';
    } else {
      modalRoot.innerHTML = '';
      renderPage('quotations');
    }
  }
}


async function handleCreate(form, type) {
  const values = Object.fromEntries(new FormData(form).entries());

  if (!window.FundiFlowDB) {
    throw new Error('Central database manager is not loaded.');
  }

  if (['quotations', 'invoices'].includes(type)) {
    values.amount = Number(values.amount);
    values.number = nextNumber(type);
    values.status = 'Draft';

    if (type === 'invoices') {
      values.paid = 0;
    }
  }

  if (type === 'projects' && values.budget) {
    values.budget = Number(values.budget);
  }

  if (type === 'expenses') {
    values.amount = Number(values.amount);
  }

  if (type === 'expenses' && !values.projectId) {
    delete values.projectId;
  }

  if (type === 'projects' && !values.customerId) {
    delete values.customerId;
  }

  const record = await window.FundiFlowDB.create(type, values);

  state[type].push(record);

  saveState();
  modalRoot.innerHTML = '';
  renderPage(type);

  showToast(`${configs[type].singular} saved to the cloud.`);
}

function editRecordStatus(type, id) {
  if (type === 'quotations') return;
  const record = state[type]?.find(item => item.id === id);
  const choices = statusOptions[type];
  if (!record || !choices) return;
  const options = choices.map(status => [status, status]);
  openModal('Update status', `Change the status for ${escapeHTML(record.number || record.title || configs[type].singular)}.`, field('status', 'New status', 'select', { value: record.status || choices[0], choices: options }), 'Save status', 'status', { dataset: `data-record-type="${type}" data-record-id="${escapeHTML(id)}"` });
}


async function handleStatusUpdate(form) {
  const type = form.dataset.recordType;
  const id = form.dataset.recordId;
  const record = state[type]?.find(item => item.id === id);
  const nextStatus = new FormData(form).get('status');

  const allowedStatuses = type === 'quotations' ? null : statusOptions[type];
  if (!record || !allowedStatuses?.includes(nextStatus)) return;

  try {
    const updated = await window.FundiFlowDB.update(type, id, {
      status: nextStatus
    });

    Object.assign(record, updated);

    saveState();
    modalRoot.innerHTML = '';
    renderPage(type);

    showToast('Status updated and saved to the cloud.');
  } catch (error) {
    console.error('Status update failed:', error);
    showToast('Could not update status: ' + error.message);
  }
}

async function deleteRecord(type, id, confirmed = false) {
  const record = state[type]?.find(item => item.id === id);

  if (type === 'quotations' && record && record.status !== 'Draft') {
    showToast('Only Draft quotations can be deleted.');
    return;
  }

  if (!record) return;
  if (!confirmed) {
    openConfirmationDialog(
      `Delete ${configs[type].singular}?`,
      'This action cannot be undone. The record will be removed from this business workspace.',
      'Delete',
      () => deleteRecord(type, id, true),
      true
    );
    return;
  }

  try {
    if (type === 'customers') {
      const businessId = window.fundiFlowBusinessId;

      if (!businessId) {
        throw new Error('Please sign in first.');
      }

      const { data, error } = await window.supabaseClient
        .from('customers')
        .delete()
        .eq('id', id)
        .eq('business_id', businessId)
        .select('id')
        .maybeSingle();

      if (error) throw error;

      if (!data) {
        throw new Error('Customer was not found or could not be deleted.');
      }
    }

    if (type === 'quotations') {
      if (!window.FundiFlowDB || typeof window.FundiFlowDB.remove !== 'function') {
        throw new Error('Quotation deletion is unavailable until cloud deletion is configured.');
      }

      await window.FundiFlowDB.remove('quotations', id);
    }

    if (type === 'invoices') {
      state.payments = state.payments.filter(
        payment => payment.invoiceId !== id
      );
    }

    state[type] = state[type].filter(item => item.id !== id);

    saveState();
    renderPage(type);
    showToast('Record deleted successfully.');

  } catch (error) {
    console.error('Delete error:', error);
    showToast(error.message || 'Could not delete record.');
  }
}

async function revokeQuotationLinks(quotationId, button, confirmed = false) {
  if (!confirmed) {
    openConfirmationDialog(
      'Revoke customer links?',
      'Customers will no longer be able to open or respond to this quotation using its active links.',
      'Revoke links',
      () => revokeQuotationLinks(quotationId, button, true),
      true
    );
    return;
  }

  button.disabled = true;
  try {
    if (!window.FundiFlowDB ||
        typeof window.FundiFlowDB.revokeQuotationShareLinks !== 'function') {
      throw new Error('Secure quotation-link revocation is not available yet.');
    }

    const result = await window.FundiFlowDB.revokeQuotationShareLinks(quotationId);
    const count = Number(result.revoked_count) || 0;
    showToast(count
      ? `${count} customer link${count === 1 ? '' : 's'} revoked.`
      : 'There were no active customer links to revoke.');
  } catch (error) {
    console.error('Quotation link revocation failed:', error);
    showToast(error.message || 'Could not revoke customer links.');
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-page]');
  if (nav) {
    event.preventDefault();
    setPage(nav.dataset.page);
    return;
  }
  const actionElement = event.target.closest('[data-action]');
  if (actionElement) {
    const action = actionElement.dataset.action;
    if (action.startsWith('pdf-document:')) {
      const [, type, id] = action.split(':');
      await handleSavedDocumentPdf(type, id);
    } else if (action.startsWith('email-document:')) {
      const [, type, id] = action.split(':');
      openDocumentEmailModal(type, id);
    } else if (action.startsWith('convert-quotation:')) {
      await convertAcceptedQuotationToInvoice(action.slice('convert-quotation:'.length));
    } else if (action === 'review-payments') {
      setPage('settings');
    } else if (action.startsWith('verify-invoice-payment:')) {
      const paymentId = action.slice('verify-invoice-payment:'.length);
      actionElement.disabled = true;
      try {
        await window.FundiFlowDB.verifyCustomerInvoicePayment(paymentId);
        await loadCloudCustomers();
        renderPage('settings');
        showToast('Payment verified and invoice balance updated.');
      } catch (error) { actionElement.disabled = false; showToast(error.message || 'Could not verify payment.'); }
    } else if (action.startsWith('portfolio-from-project:')) {
      portfolioProjectPrefill = action.slice('portfolio-from-project:'.length);
      const project = state.projects.find(item => item.id === portfolioProjectPrefill);
      setPage('portfolio');
      setTimeout(() => {
        const select = document.getElementById('portfolioProject');
        const title = document.getElementById('portfolioTitle');
        if (select) select.value = portfolioProjectPrefill;
        if (title && project && !title.value) title.value = project.title;
        document.getElementById('portfolioTitle')?.focus();
      }, 0);
    } else if (action.startsWith('portfolio-edit:')) {
      editPortfolioPost(action.slice('portfolio-edit:'.length));
    } else if (action.startsWith('portfolio-toggle:')) {
      try { await togglePortfolioPost(action.slice('portfolio-toggle:'.length)); }
      catch (error) { showToast(error.message || 'Could not update portfolio post.'); }
    } else if (action.startsWith('portfolio-delete:')) {
      try { await deletePortfolioPost(action.slice('portfolio-delete:'.length)); }
      catch (error) { showToast(error.message || 'Could not delete portfolio post.'); }
    } else if (action.startsWith('subscription-checkout:')) {
      openSubscriptionCheckout(action.slice('subscription-checkout:'.length));
    } else if (action.startsWith('new:')) {
  newRecord(action.split(':')[1]);
}
else if (action.startsWith('send-quotation:')) {
  openQuotationSendDialog(action.slice('send-quotation:'.length), actionElement);
}
else if (action.startsWith('revoke-quotation:')) {
  revokeQuotationLinks(action.slice('revoke-quotation:'.length), actionElement);
}
else if (action.startsWith('edit:')) {
  const [, type, id] = action.split(':');
  editCustomer(id);
}
else if (action.startsWith('portal:')) {
  const customerId = action.slice('portal:'.length);
  generateCustomerLink(customerId);
}
    else if (action.startsWith('status:')) {
      const [, type, id] = action.split(':');
      editRecordStatus(type, id);
    }
    else if (action.startsWith('delete:')) {
      const [, type, id] = action.split(':');
      deleteRecord(type, id);
    } else if (action === 'export') {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'fundiflow-workspace.json';
      link.click();
      URL.revokeObjectURL(url);
    }
    return;
  }
  // Close only when the backdrop itself is clicked, or a close/cancel button is clicked.
  // Do not use closest('[data-close-modal]') here: the backdrop surrounds the modal,
  // so that would also close the dialog when users click inside it.
  if (
    event.target.matches('.modal-backdrop') ||
    event.target.closest('.modal-close, button[data-close-modal]')
  ) {
    if (modalRoot.querySelector('#quoteSendDialog')) closeQuotationSendDialog();
    else modalRoot.innerHTML = '';
  }
  if (event.target.closest('.notice-close')) event.target.closest('.notice').remove();
  if (event.target.closest('#mobileMenu')) {
    const open = document.getElementById('sidebar').classList.toggle('open');
    document.querySelector('.app-shell').classList.toggle('nav-open', open);
    document.getElementById('mobileMenu').setAttribute('aria-expanded', String(open));
  }
  if (event.target.closest('#sidebarBackdrop')) {
    document.getElementById('sidebar').classList.remove('open');
    document.querySelector('.app-shell').classList.remove('nav-open');
    document.getElementById('mobileMenu').setAttribute('aria-expanded', 'false');
  }
  if (event.target.closest('#sidebarCollapse')) {
    const collapsed = document.body.classList.toggle('sidebar-collapsed');
    const control = document.getElementById('sidebarCollapse');
    control.setAttribute('aria-pressed', String(collapsed));
    control.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    control.textContent = collapsed ? '⇥' : '⇤';
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;

  document.getElementById('sidebar').classList.remove('open');
  document.querySelector('.app-shell').classList.remove('nav-open');
  document.getElementById('mobileMenu').setAttribute('aria-expanded', 'false');
  if (modalRoot.querySelector('#quotationBuilderForm')) modalRoot.innerHTML = '';
  else if (modalRoot.querySelector('#quoteSendDialog')) closeQuotationSendDialog();
  else if (modalRoot.querySelector('#subscriptionCheckoutForm')) modalRoot.innerHTML = '';
});

modalRoot.addEventListener('click', event => {
  const confirmButton = event.target.closest('[data-confirm-action]');
  if (confirmButton) {
    const confirmAction = pendingConfirmationAction;
    pendingConfirmationAction = null;
    modalRoot.innerHTML = '';
    if (confirmAction) {
      try {
        const result = confirmAction();
        Promise.resolve(result).catch(error => {
          console.error('Confirmed action failed:', error);
          showToast(error.message || 'The action could not be completed.');
        });
      } catch (error) {
        console.error('Confirmed action failed:', error);
        showToast(error.message || 'The action could not be completed.');
      }
    }
    return;
  }
  if (event.target.closest('[data-copy-pochi]')) {
    navigator.clipboard?.writeText('0183486572').then(() => showToast('Pochi number copied.')).catch(() => showToast('Copy unavailable; select the number manually.'));
    return;
  }
  // Close only when the backdrop itself or an explicit close button is clicked.
  // The backdrop wraps the dialog, so checking closest('[data-close-modal]')
  // would also close the form when a user clicks an input inside it.
  if (
    event.target.matches('.modal-backdrop') ||
    event.target.closest('.modal-close, button[data-close-modal]')
  ) {
    if (modalRoot.querySelector('#quoteSendDialog')) closeQuotationSendDialog();
    else modalRoot.innerHTML = '';
    return;
  }
  if (event.target.closest('[data-quote-send-confirm]')) {
    handleQuotationShareConfirm();
    return;
  }

  const action = event.target.closest('[data-quote-action]');
  const form = modalRoot.querySelector('#quotationBuilderForm');
  if (!action || !form) return;

  if (action.dataset.quoteAction === 'legacy') {
    openConfirmationDialog(
      'Switch to a basic quotation?',
      'This will discard the itemised preview. The basic quotation uses one amount and will not include the item rows.',
      'Switch format',
      () => {
        modalRoot.innerHTML = '';
        openBasicQuotationForm();
      }
    );
    return;
      } else if (action.dataset.quoteAction === 'save-draft') {
    handleQuotationDraftSave(form, action);
    return;
  } else if (action.dataset.quoteAction === 'send-draft') {
    handleQuotationDraftSave(form, action, true);
    return;
  } else if (action.dataset.quoteAction === 'export-pdf') {
    handleQuotationPdfExport(form, action);
    return;
  } else if (action.dataset.quoteAction === 'add-item') {
    const body = form.querySelector('#quoteItemsBody');
    body.insertAdjacentHTML('beforeend', quoteItemRow(body.querySelectorAll('[data-quote-item]').length));
    body.querySelector('tr:last-child [data-item-field="description"]').focus();
  } else if (action.dataset.quoteAction === 'remove-item') {
    action.closest('[data-quote-item]')?.remove();
  }

  updateQuotationPreview(form);
});

modalRoot.addEventListener('input', event => {
  const form = event.target.closest('#quotationBuilderForm');
  if (form) updateQuotationPreview(form);
});

modalRoot.addEventListener('change', event => {
  const form = event.target.closest('#quotationBuilderForm');
  if (form) updateQuotationPreview(form);
});

modalRoot.addEventListener('submit', event => {
  if (event.target.id === 'quotationBuilderForm') event.preventDefault();
  if (event.target.id === 'subscriptionCheckoutForm') event.preventDefault();
});

content.addEventListener('input', event => {
  if (event.target.id !== 'listSearch') return;
  const query = event.target.value.trim().toLowerCase();
  content.querySelectorAll('tbody tr[data-search]').forEach(row => { row.hidden = !row.dataset.search.includes(query); });
});

content.addEventListener('submit', async event => {
  if (event.target.id === 'portfolioPostForm') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    try { await publishPortfolioPost(event.target); }
    catch (error) { showToast(error.message || 'Could not publish this portfolio post.'); }
    return;
  }
  if (event.target.id === 'founderCodeForm') {
    event.preventDefault();
    await handleFounderCodeRedemption(event.target);
    return;
  }

  if (event.target.id === 'docSettingsForm') {
    event.preventDefault();
    const form = event.target;
    const values = new FormData(form);
    const logoFile = form.elements.logo_file.files?.[0] || null;
    const watermarkFile = form.elements.portal_watermark_file.files?.[0] || null;
    let logoUrl = values.get('remove_logo') === 'on' ? '' : String(state.business.documentSettings?.logo_url || '');
    let portalWatermarkUrl = values.get('remove_portal_watermark') === 'on' ? '' : String(state.business.documentSettings?.portal_watermark_logo_url || '');
    if (logoFile) {
      const allowedTypes = ['image/png','image/jpeg'];
      if (!allowedTypes.includes(logoFile.type) || logoFile.size > 2 * 1024 * 1024) {
        showToast('Choose a PNG or JPG logo no larger than 2 MB.');
        return;
      }
    }
    if (watermarkFile) {
      const allowedTypes = ['image/png','image/jpeg'];
      if (!allowedTypes.includes(watermarkFile.type) || watermarkFile.size > 2 * 1024 * 1024) {
        showToast('Choose a PNG or JPG watermark no larger than 2 MB.');
        return;
      }
    }
    const settings = {
      logo_url: logoUrl,
      portal_watermark_logo_url: portalWatermarkUrl,
      accent_color: String(values.get('accent_color') || '#2563eb'),
      footer_text: String(values.get('footer_text') || '').trim(),
      show_business_phone: values.get('show_business_phone') === 'on',
      show_business_email: values.get('show_business_email') === 'on'
    };
    try {
      if (logoFile) {
        const extension = logoFile.type === 'image/png' ? 'png' : 'jpg';
        const logoPath = `${window.fundiFlowBusinessId}/${makeId()}.${extension}`;
        const { error: uploadError } = await window.supabaseClient.storage
          .from('fundi-document-branding').upload(logoPath, logoFile, { upsert: false, contentType: logoFile.type });
        if (uploadError) throw uploadError;
        const publicResult = window.supabaseClient.storage.from('fundi-document-branding').getPublicUrl(logoPath);
        logoUrl = publicResult.data.publicUrl;
        settings.logo_url = logoUrl;
      }
      if (watermarkFile) {
        const extension = watermarkFile.type === 'image/png' ? 'png' : 'jpg';
        const watermarkPath = `${window.fundiFlowBusinessId}/portal-watermark-${makeId()}.${extension}`;
        const { error: watermarkUploadError } = await window.supabaseClient.storage
          .from('fundi-document-branding').upload(watermarkPath, watermarkFile, { upsert: false, contentType: watermarkFile.type });
        if (watermarkUploadError) throw watermarkUploadError;
        const watermarkPublicResult = window.supabaseClient.storage.from('fundi-document-branding').getPublicUrl(watermarkPath);
        portalWatermarkUrl = watermarkPublicResult.data.publicUrl;
        settings.portal_watermark_logo_url = portalWatermarkUrl;
      }
      const { data, error } = await window.supabaseClient.from('businesses')
        .update({ document_settings: settings })
        .eq('id', window.fundiFlowBusinessId)
        .select('document_settings').maybeSingle();
      if (error) throw error;
      if (!data) throw new Error('Document settings were not saved.');
      state.business.documentSettings = data.document_settings || settings;
      const logoPreview = document.getElementById('documentLogoPreview');
      if (logoPreview) { logoPreview.src = state.business.documentSettings.logo_url || ''; logoPreview.hidden = !state.business.documentSettings.logo_url; }
      const watermarkPreview = document.getElementById('portalWatermarkLogoPreview');
      const watermarkEmpty = document.getElementById('portalWatermarkPreviewEmpty');
      if (watermarkPreview) {
        watermarkPreview.src = state.business.documentSettings.portal_watermark_logo_url || '';
        watermarkPreview.hidden = !state.business.documentSettings.portal_watermark_logo_url;
      }
      if (watermarkEmpty) watermarkEmpty.hidden = !!state.business.documentSettings.portal_watermark_logo_url;
      saveState();
      showToast('Document branding saved.');
    } catch (error) {
      showToast(error.message || 'Could not save document branding.');
    }
    return;
  }

  if (event.target.id === 'settingsForm') {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target).entries());
    const phone = String(values.phone || '').replace(/[\s-]/g, '');
    if (!/^(?:\+?254|0)[17]\d{8}$/.test(phone)) { showToast('Enter a valid Kenyan M-Pesa number.'); return; }
    try {
      const { data: updatedBusiness, error } = await window.supabaseClient.from('businesses').update({
        business_name: values.name, phone, email: values.email || null
      }).eq('id', window.fundiFlowBusinessId).select('id').maybeSingle();
      if (error) throw error;
      if (!updatedBusiness) throw new Error('Business details were not saved. Check your account permissions.');
      state.business = { ...state.business, ...values, phone };
      saveState(); renderPage('settings'); showToast('Business details saved to your account.');
    } catch (error) { showToast(error.message || 'Could not save business details.'); }
  }
});


modalRoot.addEventListener('submit', async event => {
  if (event.target.id === 'documentEmailForm') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    await handleDocumentEmail(event.target);
    return;
  }
  if (event.target.id === 'portfolioEditForm') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    const form = event.target;
    const values = new FormData(form);
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      const { error } = await window.supabaseClient.from('portfolio_items').update({
        title: String(values.get('title') || '').trim(),
        category: String(values.get('category') || '').trim(),
        description: String(values.get('description') || '').trim() || null,
        published: values.get('published') === 'on',
        updated_at: new Date().toISOString()
      }).eq('id', form.dataset.id).eq('business_id', window.fundiFlowBusinessId);
      if (error) throw error;
      modalRoot.innerHTML = '';
      await loadPortfolio();
      showToast('Portfolio details updated.');
    } catch (error) {
      showToast(error.message || 'Could not update portfolio details.');
      button.disabled = false;
    }
    return;
  }
  if (event.target.id === 'subscriptionCheckoutForm') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    await handleSubscriptionCheckout(event.target);
    return;
  }
  if (event.target.id === 'featureUnlockForm') {
    event.preventDefault();
    if (!event.target.reportValidity()) return;
    await handleFeatureUnlockCheckout(event.target);
    return;
  }

  if (event.target.id !== 'recordForm') return;

  event.preventDefault();

  const form = event.target;

  if (!form.reportValidity()) return;

  const submitButton = form.querySelector('[type="submit"]');

  if (submitButton) submitButton.disabled = true;

  try {
    if (form.dataset.form === 'status') {
  await handleStatusUpdate(form);
} else if (form.dataset.form === 'customer-edit') {
  await handleCustomerEdit(form);
} else {
  await handleCreate(form, form.dataset.form);
}
  } catch (error) {
    console.error('FundiFlow save error:', error);
    showToast(error.message || 'Could not save. Please try again.');

    if (submitButton) submitButton.disabled = false;
  }
});

document.getElementById('year').textContent = new Date().getFullYear();
const sideName = document.getElementById('businessNameSide');
if (sideName) sideName.textContent = state.business.name || 'My business';
setPage('dashboard');


let fundiRealtimeChannel = null;
let fundiRealtimeBusinessId = null;
let fundiSyncDebounce = null;
let fundiSyncPoll = null;
let fundiLastSyncAt = 0;
let fundiCloudRefreshBusy = false;

function setFundiSyncStatus(label, state = 'ok') {
  const badge = document.getElementById('syncStatus');
  if (!badge) return;
  badge.textContent = label;
  badge.dataset.state = state;
}

function queueFundiCloudRefresh() {
  if (!navigator.onLine || !window.fundiFlowBusinessId || fundiCloudRefreshBusy) return;
  clearTimeout(fundiSyncDebounce);
  fundiSyncDebounce = setTimeout(async () => {
    try { await window.loadCloudCustomers(); }
    catch (error) { console.warn('Background cloud refresh failed:', error); setFundiSyncStatus('Sync paused', 'error'); }
  }, 900);
}

function startFundiRealtimeSync() {
  if (!window.supabaseClient || !window.fundiFlowBusinessId) return;
  const businessId = window.fundiFlowBusinessId;
  if (fundiRealtimeChannel && fundiRealtimeBusinessId === businessId) return;
  if (fundiRealtimeChannel) window.supabaseClient.removeChannel(fundiRealtimeChannel);
  fundiRealtimeBusinessId = businessId;
  const channel = window.supabaseClient.channel('fundi-workspace-' + businessId);
  ['customers','quotations','invoices','projects','expenses'].forEach(table => {
    channel.on('postgres_changes', { event: '*', schema: 'public', table, filter: 'business_id=eq.' + businessId }, queueFundiCloudRefresh);
  });
  fundiRealtimeChannel = channel.subscribe(status => {
    if (status === 'SUBSCRIBED') setFundiSyncStatus('Cloud synced', 'ok');
    else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') { fundiRealtimeBusinessId = null; setFundiSyncStatus('Auto-sync unavailable', 'warn'); }
  });
  clearInterval(fundiSyncPoll);
  // Realtime is the fast path; periodic refresh is the recovery path when a
  // browser, network, or project publication does not deliver a change event.
  fundiSyncPoll = setInterval(() => {
    if (document.visibilityState === 'visible' && navigator.onLine &&
        Date.now() - fundiLastSyncAt > 60000) queueFundiCloudRefresh();
  }, 30000);
}

window.addEventListener('offline', () => setFundiSyncStatus('Offline · reconnect', 'warn'));
window.addEventListener('online', () => {
  setFundiSyncStatus('Reconnecting…', 'warn');
  queueFundiCloudRefresh();
  startFundiRealtimeSync();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && navigator.onLine &&
      Date.now() - fundiLastSyncAt > 60000) queueFundiCloudRefresh();
});

window.loadCloudCustomers = async function () {
  if (!window.fundiFlowBusinessId) {
    throw new Error('Business ID not found. Please sign in again.');
  }

  if (!window.FundiFlowDB) {
    throw new Error('Central database manager is not loaded.');
  }

  if (!navigator.onLine) { setFundiSyncStatus('Offline · reconnect', 'warn'); throw new Error('You are offline. Reconnect to refresh your cloud workspace.'); }
  if (fundiCloudRefreshBusy) return;
  fundiCloudRefreshBusy = true;
  let records;
  try { records = await window.FundiFlowDB.loadAll(); } finally { fundiCloudRefreshBusy = false; }

  state.customers = records.customers || [];
  state.quotations = records.quotations || [];
  state.invoices = records.invoices || [];
  state.projects = records.projects || [];
  state.expenses = records.expenses || [];
  state.payments = records.payments || [];

  saveState();
  fundiLastSyncAt = Date.now();
  setFundiSyncStatus('Cloud synced', 'ok');
  renderPage(currentPage);
  startFundiRealtimeSync();

};

// Ask for the current password in a FundiFlow modal, not an inline Danger Zone field.
function requestDangerZoneConfirmation(title, message, confirmLabel) {
  return new Promise(resolve => {
    modalRoot.innerHTML = `
      <div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="dangerConfirmTitle">
        <div class="modal-head"><div><span class="eyebrow">PLEASE CONFIRM</span><h2 id="dangerConfirmTitle">${escapeHTML(title)}</h2><p>${escapeHTML(message)}</p></div><button class="modal-close" type="button" data-danger-cancel aria-label="Close">×</button></div>
        <div class="modal-actions"><button class="btn btn-secondary" type="button" data-danger-cancel>Cancel</button><button class="btn btn-danger" type="button" data-danger-confirm>${escapeHTML(confirmLabel)}</button></div>
      </section></div>`;
    const finish = value => { modalRoot.innerHTML = ''; resolve(value); };
    modalRoot.querySelectorAll('[data-danger-cancel]').forEach(button => button.addEventListener('click', () => finish(false), { once: true }));
    modalRoot.querySelector('[data-danger-confirm]').addEventListener('click', () => finish(true), { once: true });
  });
}

content.addEventListener('submit', async event => {
  if (event.target.id === 'dangerResetForm') {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    const feedback = document.getElementById('resetFeedback');
    button.disabled = true;
    try {
      const confirmed = await requestDangerZoneConfirmation(
        'Reset your workspace?',
        'This permanently deletes all customers, quotations, invoices, projects, expenses and related records. Your login, business profile and current subscription will remain.',
        'Yes, reset everything'
      );
      if (!confirmed) {
        feedback.textContent = 'Reset cancelled. No data was changed.';
        return;
      }
      feedback.textContent = 'Resetting your workspace…';
      await window.FundiFlowDB.resetMyWorkspace();
      showToast('Workspace reset. Your business profile and subscription are intact.');
      await window.loadCloudCustomers();
      const refreshedFeedback = document.getElementById('resetFeedback');
      if (refreshedFeedback) refreshedFeedback.textContent = 'All workspace records have been reset to zero.';
    } catch (error) {
      feedback.textContent = error.message || 'Workspace reset failed. No further action was taken.';
    } finally {
      button.disabled = false;
    }
    return;
  }

  if (event.target.id === 'dangerDeleteForm') {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    const feedback = document.getElementById('deleteFeedback');
    button.disabled = true;
    try {
      const confirmed = await requestDangerZoneConfirmation(
        'Permanently delete your account?',
        'This deletes your entire business workspace, subscription, financial records, portal links and FundiFlow login. You will not be able to sign in again. This cannot be undone.',
        'Yes, permanently delete'
      );
      if (!confirmed) {
        feedback.textContent = 'Account deletion cancelled. Nothing was deleted.';
        return;
      }
      feedback.textContent = 'Permanently deleting your business and login account…';
      const { data, error } = await window.supabaseClient.functions.invoke('delete-fundi-account', { body: { confirmation: 'DELETE MY ACCOUNT' } });
      if (error) {
        let message = error.message || 'Account deletion failed.';
        if (error.context && typeof error.context.json === 'function') {
          try { const body = await error.context.clone().json(); message = body.error || message; } catch {}
        }
        throw new Error(message);
      }
      if (!data?.success) throw new Error(data?.error || 'Account deletion was not confirmed.');
      localStorage.removeItem(STORAGE_KEY);
      await window.supabaseClient.auth.signOut({ scope: 'local' });
      window.location.reload();
    } catch (error) {
      feedback.textContent = error.message || 'Account deletion failed. Contact support if the workspace was already removed.';
      button.disabled = false;
    }
  }
});


content.addEventListener('submit', async event => {
  const form = event.target;
  if (['teamInviteForm','teamAssignForm','teamCommentForm'].includes(form.id) || form.matches('[data-team-role-form], [data-team-comment-form]')) {
    event.preventDefault();
    await handleTeamForm(form);
  }
});

content.addEventListener('click', event => {
  const retry = event.target.closest('[data-action="team-retry"]');
  if (retry) loadTeamPage();
  const subscription = event.target.closest('[data-action="go-subscription"]');
  if (subscription) setPage('subscription');
});

content.addEventListener('click', async event => {
  const reinvite = event.target.closest('[data-team-reinvite]');
  if (reinvite) {
    const member = teamWorkspace.members.find(item => item.id === reinvite.dataset.teamReinvite);
    if (!member) { showToast('Team member not found. Refresh the team list and try again.'); return; }
    const phone = normalizeWhatsAppPhone(member.phone);
    if (!phone) { showToast('Add a valid WhatsApp number to this member before re-inviting them.'); return; }
    const whatsappTab = window.open('about:blank', '_blank');
    reinvite.disabled = true;
    reinvite.textContent = 'Preparing…';
    try {
      const result = await teamRequest('reinvite', { member_id: member.id });
      const inviteMessage = `Hello ${member.full_name || 'there'}, here is your fresh secure link to access ${state.business.name || 'our'} team on FundiFlow. Open it to sign in directly to the Team Portal: ${result.invite_link}. This personal link can only be used once and should not be forwarded.`;
      openPreparedWhatsApp(whatsappTab, phone, inviteMessage);
      showToast('Fresh team access link prepared in WhatsApp.');
    } catch (error) {
      if (whatsappTab && !whatsappTab.closed) whatsappTab.close();
      showToast(error.message || 'Could not re-invite this team member.');
    } finally {
      reinvite.disabled = false;
      reinvite.textContent = 'Re-invite';
    }
    return;
  }

  const remove = event.target.closest('[data-team-remove]');
  if (remove) {
    const confirmed = await requestDangerZoneConfirmation(
      'Remove this staff member?',
      'Their access to this business workspace will be revoked. Their personal FundiFlow login and your business records will not be deleted.',
      'Remove access'
    );
    if (!confirmed) return;
    remove.disabled = true;
    try {
      await teamRequest('remove_member', { member_id: remove.dataset.teamRemove });
      showToast('Staff access removed.');
      await loadTeamPage();
    } catch (error) {
      remove.disabled = false;
      showToast(error.message || 'Could not remove staff access.');
    }
  }

  const unassign = event.target.closest('[data-team-unassign]');
  if (unassign) {
    unassign.disabled = true;
    try {
      await teamRequest('unassign_project', { assignment_id: unassign.dataset.teamUnassign });
      showToast('Project assignment removed.');
      await loadTeamPage();
    } catch (error) {
      unassign.disabled = false;
      showToast(error.message || 'Could not remove project assignment.');
    }
  }
});
