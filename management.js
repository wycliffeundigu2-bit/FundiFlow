const notice = document.getElementById('notice');
const dashboard = document.getElementById('dashboard');
const signInPanel = document.getElementById('signInPanel');
const signInForm = document.getElementById('signInForm');
const signOutButton = document.getElementById('signOutButton');
const money = value => `KES ${Number(value || 0).toLocaleString('en-KE')}`;
const safe = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

async function call(action, extra = {}) {
  const { data, error } = await window.supabaseClient.functions.invoke('platform-management', { body: { action, ...extra } });
  if (error) {
    let message = error.message || 'Management service failed.';
    if (error.context instanceof Response) { try { const payload = await error.context.clone().json(); message = payload.error || message; } catch (_) {} }
    throw new Error(message);
  }
  if (!data?.success) throw new Error(data?.error || 'Management request failed.');
  return data;
}
function paymentTable(rows, kind) {
  if (!rows.length) return '<p class="empty">No pending payments.</p>';
  return `<table><thead><tr><th>Business</th><th>${kind === 'subscription_payment' ? 'Plan' : 'Feature'}</th><th>Amount</th><th>M-Pesa reference</th><th>Submitted</th><th>Actions</th></tr></thead><tbody>${rows.map(row => `<tr><td>${safe(row.businesses?.business_name || row.business_id)}</td><td>${safe(row.plan || row.feature)}</td><td>${money(row.amount)}</td><td><strong>${safe(row.transaction_reference)}</strong></td><td>${safe(new Date(row.created_at).toLocaleString('en-KE'))}</td><td><div class="actions"><button class="approve" data-kind="${kind}" data-id="${safe(row.id)}" data-decision="approve">Approve</button><button class="reject" data-kind="${kind}" data-id="${safe(row.id)}" data-decision="reject">Reject</button></div></td></tr>`).join('')}</tbody></table>`;
}
function showSignedOut(message = 'Sign in with your FundiFlow Founder Admin account to continue.') {
  dashboard.hidden = true;
  signInPanel.hidden = false;
  notice.textContent = message;
  notice.classList.remove('error');
  signOutButton.hidden = true;
}
async function refresh() {
  notice.textContent = 'Checking your administrator access…'; notice.classList.remove('error');
  try {
    if (!window.supabaseClient) throw new Error('Supabase client is not configured. Check that supabase-config.js exists in your website root.');
    const { data: sessionData, error: sessionError } = await window.supabaseClient.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) { showSignedOut(); return; }
    signInPanel.hidden = true;
    const data = await call('dashboard');
    document.getElementById('businessCount').textContent = data.metrics.businesses;
    document.getElementById('subscriptionCount').textContent = data.metrics.active_subscriptions;
    document.getElementById('pendingCount').textContent = data.metrics.pending_payments;
    document.getElementById('revenueCount').textContent = money(data.metrics.verified_revenue);
    document.getElementById('businessAccounts').innerHTML = data.businesses.length ? `<table><thead><tr><th>Business</th><th>Phone</th><th>Email</th><th>Registered</th><th>Status</th><th>Account actions</th></tr></thead><tbody>${data.businesses.map(row => {
      const suspended = row.account_status === 'suspended';
      return `<tr>
        <td>${safe(row.business_name || row.id)}</td>
        <td>${safe(row.phone || '—')}</td>
        <td>${safe(row.email || '—')}</td>
        <td>${safe(new Date(row.created_at).toLocaleDateString('en-KE'))}</td>
        <td><strong>${suspended ? 'Suspended' : 'Active'}</strong></td>
        <td><button class="${suspended ? 'approve' : 'reject'}" data-account-action="${suspended ? 'reactivate_business' : 'suspend_business'}" data-business-id="${safe(row.id)}">${suspended ? 'Reactivate' : 'Suspend'}</button></td>
      </tr>`;
    }).join('')}</tbody></table>` : '<p class="empty">No businesses found.</p>';
    document.getElementById('subscriptionPayments').innerHTML = paymentTable(data.subscription_payments, 'subscription_payment');
    document.getElementById('featurePayments').innerHTML = paymentTable(data.feature_payments, 'feature_payment');
    dashboard.hidden = false; signOutButton.hidden = false;
    notice.textContent = 'Founder access verified. Confirm every receipt in the Pochi transaction history before approving.';
  } catch (error) {
    dashboard.hidden = true;
    const msg = error.message || 'Unable to load management portal.';
    if (/administrator|platform admin|not authorized|forbidden/i.test(msg)) {
      signInPanel.hidden = false;
      notice.textContent = `Signed in, but this account does not have Founder Admin access: ${msg}`;
    } else {
      signInPanel.hidden = false;
      notice.textContent = msg;
    }
    notice.classList.add('error');
  }
}
signInForm.addEventListener('submit', async event => {
  event.preventDefault();
  const button = signInForm.querySelector('button[type="submit"]');
  button.disabled = true; button.textContent = 'Signing in…';
  try {
    if (!window.supabaseClient) throw new Error('Supabase client is not configured.');
    const email = document.getElementById('adminEmail').value.trim();
    const password = document.getElementById('adminPassword').value;
    const { error } = await window.supabaseClient.auth.signInWithPassword({ email, password });
    if (error) throw error;
    document.getElementById('adminPassword').value = '';
    await refresh();
  } catch (error) {
    notice.textContent = error.message || 'Sign-in failed.';
    notice.classList.add('error');
  } finally { button.disabled = false; button.textContent = 'Sign in securely'; }
});
signOutButton.addEventListener('click', async () => {
  const { error } = await window.supabaseClient.auth.signOut();
  if (error) { notice.textContent = error.message; notice.classList.add('error'); return; }
  showSignedOut('You have been signed out.');
});
document.addEventListener('click', async event => {
  if (event.target.id === 'refreshButton') { await refresh(); return; }
  const accountButton = event.target.closest('button[data-account-action]');
  if (accountButton) {
    const reason = window.prompt(
      accountButton.dataset.accountAction === 'suspend_business'
        ? 'Why are you suspending this business account?'
        : 'Why are you reactivating this business account?'
    );

    if (reason === null) return;
    if (reason.trim().length < 5) {
      notice.textContent = 'Please provide a reason of at least 5 characters.';
      notice.classList.add('error');
      return;
    }

    accountButton.disabled = true;
    const original = accountButton.textContent;
    accountButton.textContent = 'Working…';

    try {
      const result = await call(accountButton.dataset.accountAction, {
        business_id: accountButton.dataset.businessId,
        reason: reason.trim()
      });
      notice.textContent = result.message;
      await refresh();
    } catch (error) {
      notice.textContent = error.message;
      notice.classList.add('error');
      accountButton.disabled = false;
      accountButton.textContent = original;
    }
    return;
  }

  const button = event.target.closest('button[data-kind]'); if (!button) return;
  const original = button.textContent; button.disabled = true; button.textContent = 'Working…';
  try { const result = await call(button.dataset.kind, { id: button.dataset.id, decision: button.dataset.decision }); notice.textContent = result.message; await refresh(); }
  catch (error) { notice.textContent = error.message; notice.classList.add('error'); button.disabled = false; button.textContent = original; }
});
refresh();
