const notice = document.getElementById('notice');
const dashboard = document.getElementById('dashboard');
const signInPanel = document.getElementById('signInPanel');
const signInForm = document.getElementById('signInForm');
const signOutButton = document.getElementById('signOutButton');

const modal = document.getElementById('managementModal');
const modalTitle = document.getElementById('modalTitle');
const modalDescription = document.getElementById('modalDescription');
const modalReason = document.getElementById('modalReason');
const modalPlanField = document.getElementById('modalPlanField');
const modalPlan = document.getElementById('modalPlan');
const modalReasonLabel = document.getElementById('modalReasonLabel');
const modalError = document.getElementById('modalError');
const modalConfirm = document.getElementById('modalConfirm');
const toast = document.getElementById('toast');

const money = value =>
  `KES ${Number(value || 0).toLocaleString('en-KE')}`;

const safe = value =>
  String(value ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;',
    '<':'&lt;',
    '>':'&gt;',
    '"':'&quot;',
    "'":'&#39;'
  }[c]));

let charts = {};
let pendingAccountAction = null;
let toastTimer = null;

function notify(message, error = false) {
  notice.textContent = message;
  notice.classList.toggle('error', error);

  toast.textContent = message;
  toast.classList.add('show');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4000);
}

async function call(action, extra = {}) {
  const { data, error } =
    await window.supabaseClient.functions.invoke(
      'platform-management',
      { body: { action, ...extra } }
    );

  if (error) {
    let message = error.message || 'Management service failed.';

    if (error.context instanceof Response) {
      try {
        const payload = await error.context.clone().json();
        message = payload.error || message;
      } catch (_) {}
    }

    throw new Error(message);
  }

  if (!data?.success) {
    throw new Error(data?.error || 'Management request failed.');
  }

  return data;
}

function paymentTable(rows, kind) {
  if (!rows.length) {
    return '<p class="empty">No pending payments.</p>';
  }

  return `
    <table>
      <thead>
        <tr>
          <th>Business</th>
          <th>${kind === 'subscription_payment' ? 'Plan' : 'Feature'}</th>
          <th>Amount</th>
          <th>M-Pesa reference</th>
          <th>Submitted</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map(row => `
          <tr>
            <td>${safe(row.businesses?.business_name || row.business_id)}</td>
            <td>${safe(row.plan || row.feature)}</td>
            <td>${money(row.amount)}</td>
            <td><strong>${safe(row.transaction_reference)}</strong></td>
            <td>${safe(new Date(row.created_at).toLocaleString('en-KE'))}</td>
            <td>
              <div class="actions">
                <button class="approve"
                  data-kind="${kind}"
                  data-id="${safe(row.id)}"
                  data-decision="approve">Approve</button>
                <button class="reject"
                  data-kind="${kind}"
                  data-id="${safe(row.id)}"
                  data-decision="reject">Reject</button>
              </div>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;
}

function destroyCharts() {
  Object.values(charts).forEach(chart => chart?.destroy());
  charts = {};
}

function renderDoughnut(containerId, labels, values, colors, emptyMessage) {
  const container = document.getElementById(containerId);

  if (!container) return;

  const total = values.reduce((sum, value) => sum + Number(value || 0), 0);

  if (!total) {
    container.innerHTML = `<div class="chart-empty">${safe(emptyMessage)}</div>`;
    return;
  }

  container.innerHTML = '<canvas></canvas>';

  const canvas = container.querySelector('canvas');

  charts[containerId] = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels,
      datasets: [{
        data: values,
        backgroundColor: colors,
        borderColor: '#101b32',
        borderWidth: 4,
        hoverOffset: 9,
        borderRadius: 5
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '69%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            color: '#a8bad5',
            padding: 17,
            usePointStyle: true,
            pointStyle: 'circle',
            font: { family: 'Manrope', size: 11 }
          }
        },
        tooltip: {
          callbacks: {
            label: context =>
              ` ${context.label}: ${Number(context.raw).toLocaleString('en-KE')}`
          }
        }
      }
    }
  });
}

function renderAnalytics(metrics) {
  destroyCharts();

  const plans = metrics.subscription_plans || {};

  renderDoughnut(
    'subscriptionChart',
    ['Free', 'Starter', 'Growth', 'Business'],
    [
      plans.Free || 0,
      plans.Starter || 0,
      plans.Growth || 0,
      plans.Business || 0
    ],
    ['#55c8ff', '#a78bfa', '#42e6ad', '#ffc56e'],
    'No active subscription records yet.'
  );

  renderDoughnut(
    'accountChart',
    ['Active', 'Suspended'],
    [
      metrics.active_businesses || 0,
      metrics.suspended_businesses || 0
    ],
    ['#42e6ad', '#ff718c'],
    'No business accounts to analyse yet.'
  );

  const subscriptionRevenue = Number(metrics.subscription_revenue || 0);
  const featureRevenue = Number(metrics.feature_revenue || 0);

  document.getElementById('subscriptionRevenue').textContent =
    money(subscriptionRevenue);

  document.getElementById('featureRevenue').textContent =
    money(featureRevenue);

  renderDoughnut(
    'revenueChart',
    ['Subscription revenue', 'Feature unlock revenue'],
    [subscriptionRevenue, featureRevenue],
    ['#55c8ff', '#a78bfa'],
    'No verified revenue recorded yet.'
  );
}

function renderBusinesses(rows) {
  document.getElementById('businessAccounts').innerHTML =
    rows.length ? `
      <table>
        <thead><tr><th>Business</th><th>Phone</th><th>Email</th><th>Plan</th><th>Registered</th><th>Status</th><th>Account actions</th></tr></thead>
        <tbody>${rows.map(row => {
          const suspended = row.account_status === 'suspended';
          const subscription = Array.isArray(row.business_subscriptions) ? row.business_subscriptions[0] : row.business_subscriptions;
          const plan = subscription?.plan || 'Free';
          const lifetime = subscription?.is_lifetime === true;
          return `<tr>
            <td>${safe(row.business_name || row.id)}</td>
            <td>${safe(row.phone || '—')}</td>
            <td>${safe(row.email || '—')}</td>
            <td><div class="account-plan"><strong>${safe(plan)}${lifetime ? ' · Lifetime' : ''}</strong><small>${safe(subscription?.status || 'No subscription row')}</small></div></td>
            <td>${safe(new Date(row.created_at).toLocaleDateString('en-KE'))}</td>
            <td><strong>${suspended ? 'Suspended' : 'Active'}</strong></td>
            <td><div class="actions">
              <button class="${suspended ? 'approve' : 'reject'}" data-account-action="${suspended ? 'reactivate_business' : 'suspend_business'}" data-business-id="${safe(row.id)}">${suspended ? 'Reactivate' : 'Suspend'}</button>
              ${lifetime ? '<button disabled title="Lifetime access is protected">Lifetime</button>' : `<button data-account-action="change_subscription_plan" data-business-id="${safe(row.id)}" data-current-plan="${safe(plan)}">Change plan</button>`}
            </div></td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : '<p class="empty">No businesses found.</p>';
}

function renderInvoiceReport(summary = {}) {
  document.getElementById('invoiceTotal').textContent = money(summary.total_invoiced);
  document.getElementById('invoicePaid').textContent = money(summary.total_paid);
  document.getElementById('invoiceOutstanding').textContent = money(summary.total_outstanding);
  document.getElementById('invoiceCount').textContent = Number(summary.invoice_count || 0).toLocaleString('en-KE');
  document.getElementById('paidInvoiceCount').textContent = `${Number(summary.paid_count || 0).toLocaleString('en-KE')} paid invoices`;
  document.getElementById('outstandingInvoiceCount').textContent = `${Number(summary.outstanding_count || 0).toLocaleString('en-KE')} invoices outstanding`;
  const rows = summary.recent_invoices || [];
  document.getElementById('invoiceReportTable').innerHTML = rows.length ? `
    <table><thead><tr><th>Business</th><th>Invoice</th><th>Date</th><th>Amount</th><th>Paid</th><th>Balance</th><th>Status</th></tr></thead>
    <tbody>${rows.map(row => {
      const amount = Number(row.amount || 0), paid = Number(row.amount_paid || 0);
      return `<tr><td>${safe(row.business_name || '—')}</td><td><strong>${safe(row.invoice_number || row.title || row.id)}</strong></td>
        <td>${safe(row.created_at ? new Date(row.created_at).toLocaleDateString('en-KE') : '—')}</td><td>${money(amount)}</td><td>${money(paid)}</td><td>${money(Math.max(amount-paid,0))}</td><td>${safe(row.status || '—')}</td></tr>`;
    }).join('')}</tbody></table>` : '<p class="empty">No issued invoices recorded yet.</p>';
}

function renderAuditLog(rows = []) {
  document.getElementById('auditLogTable').innerHTML = rows.length ? `
    <table><thead><tr><th>Date</th><th>Action</th><th>Business ID</th><th>Reason</th><th>Details</th></tr></thead>
    <tbody>${rows.map(row => `<tr><td>${safe(new Date(row.created_at).toLocaleString('en-KE'))}</td>
      <td><strong>${safe(row.action)}</strong></td><td>${safe(row.business_id || 'Platform-wide')}</td>
      <td><div class="audit-reason">${safe(row.reason || '—')}</div></td><td><div class="audit-reason">${safe(JSON.stringify(row.details || {}))}</div></td></tr>`).join('')}</tbody></table>` : '<p class="empty">No founder actions have been recorded yet.</p>';
}

function openAccountModal(action, businessId, currentPlan = 'Free') {
  pendingAccountAction = { action, businessId };
  const changingPlan = action === 'change_subscription_plan';
  const suspending = action === 'suspend_business';
  modalTitle.textContent = changingPlan ? 'Change subscription plan' : suspending ? 'Suspend business account' : 'Reactivate business account';
  modalDescription.textContent = changingPlan
    ? 'Apply a founder-managed plan override. Paid plans receive a one-month period. Lifetime entitlements cannot be changed here. This action is recorded in the audit trail.'
    : suspending
      ? 'This will prevent the business from accessing its FundiFlow workspace. Provide a reason before continuing.'
      : 'This will restore the business account and its workspace access. Provide a reason before continuing.';
  modalPlanField.hidden = !changingPlan;
  modalPlan.value = currentPlan;
  modalReasonLabel.textContent = changingPlan ? 'Reason for plan change' : suspending ? 'Reason for suspension' : 'Reason for reactivation';
  modalReason.value = '';
  modalError.hidden = true;
  modalConfirm.textContent = changingPlan ? 'Save plan change' : suspending ? 'Suspend account' : 'Reactivate account';
  modalConfirm.className = suspending ? 'reject' : 'primary-button';
  modal.hidden = false;
  (changingPlan ? modalPlan : modalReason).focus();
}

function closeModal() {
  if (modalConfirm.disabled) return;

  modal.hidden = true;
  pendingAccountAction = null;
  modalReason.value = '';
  modalError.hidden = true;
}

async function confirmAccountAction() {
  if (!pendingAccountAction) return;

  const reason = modalReason.value.trim();

  if (reason.length < 5) {
    modalError.textContent =
      'Please provide a reason of at least 5 characters.';
    modalError.hidden = false;
    modalReason.focus();
    return;
  }

  const { action, businessId } = pendingAccountAction;

  modalConfirm.disabled = true;
  modalConfirm.textContent = 'Processing…';

  try {
    const result = await call(action, {
      business_id: businessId,
      reason,
      ...(action === 'change_subscription_plan' ? { plan: modalPlan.value } : {})
    });

    modal.hidden = true;
    pendingAccountAction = null;

    notify(result.message);
    await refresh();
  } catch (error) {
    modalError.textContent = error.message;
    modalError.hidden = false;
  } finally {
    modalConfirm.disabled = false;

    if (pendingAccountAction) {
      modalConfirm.textContent =
        pendingAccountAction.action === 'change_subscription_plan'
          ? 'Save plan change'
          : pendingAccountAction.action === 'suspend_business'
            ? 'Suspend account'
            : 'Reactivate account';
    }
  }
}

function showSignedOut(
  message = 'Sign in with your FundiFlow Founder Admin account to continue.'
) {
  dashboard.hidden = true;
  signInPanel.hidden = false;
  notice.textContent = message;
  notice.classList.remove('error');
  signOutButton.hidden = true;
  destroyCharts();
}

async function refresh() {
  notice.textContent = 'Checking your administrator access…';
  notice.classList.remove('error');

  try {
    if (!window.supabaseClient) {
      throw new Error(
        'Supabase client is not configured. Check supabase-config.js.'
      );
    }

    const { data: sessionData, error: sessionError } =
      await window.supabaseClient.auth.getSession();

    if (sessionError) throw sessionError;

    if (!sessionData.session) {
      showSignedOut();
      return;
    }

    signInPanel.hidden = true;

    const data = await call('dashboard');
    const metrics = data.metrics;

    document.getElementById('businessCount').textContent =
      Number(metrics.businesses || 0).toLocaleString('en-KE');

    document.getElementById('subscriptionCount').textContent =
      Number(metrics.active_subscriptions || 0).toLocaleString('en-KE');

    document.getElementById('pendingCount').textContent =
      Number(metrics.pending_payments || 0).toLocaleString('en-KE');

    document.getElementById('revenueCount').textContent =
      money(metrics.verified_revenue);

    renderAnalytics(metrics);
    renderBusinesses(data.businesses || []);
    renderInvoiceReport(data.invoice_summary || {});
    renderAuditLog(data.audit_log || []);

    document.getElementById('subscriptionPayments').innerHTML =
      paymentTable(data.subscription_payments || [], 'subscription_payment');

    document.getElementById('featurePayments').innerHTML =
      paymentTable(data.feature_payments || [], 'feature_payment');

    dashboard.hidden = false;
    signOutButton.hidden = false;

    notice.textContent =
      'Founder access verified. Confirm every receipt in the Pochi transaction history before approving.';
  } catch (error) {
    dashboard.hidden = true;
    destroyCharts();

    const msg = error.message || 'Unable to load management portal.';

    signInPanel.hidden = false;
    notice.textContent =
      /administrator|platform admin|not authorized|forbidden/i.test(msg)
        ? `Signed in, but this account does not have Founder Admin access: ${msg}`
        : msg;

    notice.classList.add('error');
  }
}

signInForm.addEventListener('submit', async event => {
  event.preventDefault();

  const button = signInForm.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Authenticating…';

  try {
    if (!window.supabaseClient) {
      throw new Error('Supabase client is not configured.');
    }

    const email = document.getElementById('adminEmail').value.trim();
    const password = document.getElementById('adminPassword').value;

    const { error } =
      await window.supabaseClient.auth.signInWithPassword({
        email,
        password
      });

    if (error) throw error;

    document.getElementById('adminPassword').value = '';
    await refresh();
  } catch (error) {
    notify(error.message || 'Sign-in failed.', true);
  } finally {
    button.disabled = false;
    button.textContent = 'Authenticate securely →';
  }
});

signOutButton.addEventListener('click', async () => {
  const { error } = await window.supabaseClient.auth.signOut();

  if (error) {
    notify(error.message, true);
    return;
  }

  showSignedOut('You have been signed out.');
});

document.getElementById('refreshButton').addEventListener('click', refresh);

document.getElementById('modalClose').addEventListener('click', closeModal);
document.getElementById('modalCancel').addEventListener('click', closeModal);
modalConfirm.addEventListener('click', confirmAccountAction);

modal.addEventListener('click', event => {
  if (event.target === modal) closeModal();
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !modal.hidden) closeModal();
});

document.addEventListener('click', async event => {
  const accountButton = event.target.closest('button[data-account-action]');

  if (accountButton) {
    openAccountModal(
      accountButton.dataset.accountAction,
      accountButton.dataset.businessId,
      accountButton.dataset.currentPlan || 'Free'
    );
    return;
  }

  const button = event.target.closest('button[data-kind]');
  if (!button) return;

  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Working…';

  try {
    const result = await call(button.dataset.kind, {
      id: button.dataset.id,
      decision: button.dataset.decision
    });

    notify(result.message);
    await refresh();
  } catch (error) {
    notify(error.message, true);
    button.disabled = false;
    button.textContent = original;
  }
});

refresh();
