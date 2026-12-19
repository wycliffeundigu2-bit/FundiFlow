const notice = document.getElementById('notice');
const dashboard = document.getElementById('dashboard');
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
async function refresh() {
  notice.textContent = 'Loading secure management data…'; notice.classList.remove('error');
  try {
    if (!window.supabaseClient) throw new Error('Supabase client is not configured.');
    const { data: sessionData } = await window.supabaseClient.auth.getSession();
    if (!sessionData.session) throw new Error('Please sign in to FundiFlow first, then open management.html again.');
    const data = await call('dashboard');
    document.getElementById('businessCount').textContent = data.metrics.businesses;
    document.getElementById('subscriptionCount').textContent = data.metrics.active_subscriptions;
    document.getElementById('pendingCount').textContent = data.metrics.pending_payments;
    document.getElementById('revenueCount').textContent = money(data.metrics.verified_revenue);
    document.getElementById('businessAccounts').innerHTML = data.businesses.length ? `<table><thead><tr><th>Business</th><th>Phone</th><th>Email</th><th>Registered</th></tr></thead><tbody>${data.businesses.map(row => `<tr><td>${safe(row.business_name || row.id)}</td><td>${safe(row.phone || '—')}</td><td>${safe(row.email || '—')}</td><td>${safe(new Date(row.created_at).toLocaleDateString('en-KE'))}</td></tr>`).join('')}</tbody></table>` : '<p class="empty">No businesses found.</p>';
    document.getElementById('subscriptionPayments').innerHTML = paymentTable(data.subscription_payments, 'subscription_payment');
    document.getElementById('featurePayments').innerHTML = paymentTable(data.feature_payments, 'feature_payment');
    dashboard.hidden = false; notice.textContent = 'Founder access verified. Confirm every receipt in the Pochi transaction history before approving.';
  } catch (error) { dashboard.hidden = true; notice.textContent = error.message; notice.classList.add('error'); }
}
document.addEventListener('click', async event => {
  if (event.target.id === 'refreshButton') { await refresh(); return; }
  const button = event.target.closest('button[data-kind]'); if (!button) return;
  const original = button.textContent; button.disabled = true; button.textContent = 'Working…';
  try { const result = await call(button.dataset.kind, { id: button.dataset.id, decision: button.dataset.decision }); notice.textContent = result.message; await refresh(); }
  catch (error) { notice.textContent = error.message; notice.classList.add('error'); button.disabled = false; button.textContent = original; }
});
refresh();
