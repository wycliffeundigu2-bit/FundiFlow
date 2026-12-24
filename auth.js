
const supabaseClient = window.supabaseClient;

const authScreen = document.getElementById('authScreen');
const appShell = document.querySelector('.app-shell');
const authForm = document.getElementById('authForm');
const passwordResetForm = document.getElementById('passwordResetForm');
const forgotPasswordButton = document.getElementById('forgotPassword');
const passwordResetMessage = document.getElementById('passwordResetMessage');

let isRegistering = false;
let passwordRecoveryMode =
  new URLSearchParams(window.location.hash.slice(1)).get('type') === 'recovery';

// Stores the current business ID for other FundiFlow files.
window.fundiFlowBusinessId = null;

function showAuthMessage(message, isError = true) {
  const box = document.getElementById('authMessage');
  box.textContent = message;
  box.style.color = isError ? '#b45309' : '#16804a';
}

function setAuthenticated(authenticated) {
  authScreen.hidden = authenticated;
  appShell.style.display = authenticated ? '' : 'none';
  document.body.classList.toggle('authenticated', authenticated);
}

function updateAuthMode() {
  document.getElementById('authTitle').textContent =
    isRegistering ? 'Create your FundiFlow account' : 'Welcome to FundiFlow';

  document.getElementById('authDescription').textContent =
    isRegistering
      ? 'Register your business to get started.'
      : 'Sign in to manage your business.';

  document.getElementById('businessNameField').hidden = !isRegistering;
  document.getElementById('authBusinessName').required = isRegistering;
  document.getElementById('businessMpesaField').hidden = !isRegistering;
  document.getElementById('authBusinessMpesa').required = isRegistering;

  document.getElementById('authSubmit').textContent =
    isRegistering ? 'Create account' : 'Sign in';

  document.getElementById('authSwitchText').textContent =
    isRegistering ? 'Already have an account?' : "Don't have an account?";

  document.getElementById('authSwitch').textContent =
    isRegistering ? 'Sign in' : 'Create account';
  forgotPasswordButton.hidden = isRegistering;

  showAuthMessage('');
}

updateAuthMode();

function showPasswordResetForm() {
  passwordRecoveryMode = true;
  window.fundiFlowBusinessId = null;
  window.resetWorkspaceState?.();
  setAuthenticated(false);
  authForm.hidden = true;
  passwordResetForm.hidden = false;
  document.querySelector('.auth-switch').hidden = true;
  document.getElementById('authTitle').textContent = 'Reset your password';
  document.getElementById('authDescription').textContent =
    'Choose a new password for your FundiFlow account.';
  passwordResetMessage.textContent = '';
  document.getElementById('newPassword').focus();
}

function showSignInForm(message, isError = false) {
  passwordRecoveryMode = false;
  if (window.location.hash) {
    window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
  }
  isRegistering = false;
  authForm.hidden = false;
  passwordResetForm.hidden = true;
  document.querySelector('.auth-switch').hidden = false;
  updateAuthMode();
  showAuthMessage(message, isError);
}

document.getElementById('authSwitch').addEventListener('click', () => {
  isRegistering = !isRegistering;
  updateAuthMode();
});

forgotPasswordButton.addEventListener('click', async () => {
  const emailInput = document.getElementById('authEmail');
  const email = emailInput.value.trim();

  if (!emailInput.checkValidity() || !email) {
    emailInput.reportValidity();
    return;
  }

  forgotPasswordButton.disabled = true;

  try {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email);
    if (error) throw error;

    showAuthMessage(
      'If an account exists for that email, password reset instructions will be sent.',
      false
    );
  } catch (error) {
    showAuthMessage(error.message || 'Could not request a password reset.');
  } finally {
    forgotPasswordButton.disabled = false;
  }
});

passwordResetForm.addEventListener('submit', async event => {
  event.preventDefault();

  const password = document.getElementById('newPassword').value;
  const confirmation = document.getElementById('confirmNewPassword').value;
  const submitButton = document.getElementById('passwordResetSubmit');

  if (password !== confirmation) {
    passwordResetMessage.textContent = 'The passwords do not match.';
    return;
  }

  submitButton.disabled = true;

  try {
    const { error } = await supabaseClient.auth.updateUser({ password });
    if (error) throw error;

    const { error: signOutError } = await supabaseClient.auth.signOut();
    if (signOutError) {
      throw new Error('Password updated, but sign-out failed. Please sign out before leaving this device.');
    }

    showSignInForm('Password updated. Sign in with your new password.', false);
  } catch (error) {
    passwordResetMessage.textContent =
      error.message || 'Could not update your password.';
  } finally {
    submitButton.disabled = false;
  }
});

document.getElementById('cancelPasswordReset').addEventListener('click', async () => {
  const button = document.getElementById('cancelPasswordReset');
  button.disabled = true;

  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;
    showSignInForm('Password reset cancelled.', false);
  } catch (error) {
    passwordResetMessage.textContent =
      error.message || 'Could not leave password recovery.';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('signOutButton').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;

  try {
    const { error } = await supabaseClient.auth.signOut();
    if (error) throw error;
  } catch (error) {
    showToast(error.message || 'Could not sign out.');
  } finally {
    button.disabled = false;
  }
});



async function setBusinessDetails(business) {
  if (!business || !business.id) {
    throw new Error('Your business record is missing its ID.');
  }

  // Prevent suspended business accounts from accessing the workspace.
  if (business.account_status === 'suspended') {
    window.fundiFlowBusinessId = null;
    window.resetWorkspaceState?.();

    await supabaseClient.auth.signOut();

    throw new Error(
      'Your FundiFlow business account has been suspended. Please contact FundiFlow support for assistance.'
    );
  }

  window.fundiFlowBusinessId = business.id;
  window.fundiFlowRole = business.member_role || 'owner';
  window.fundiFlowCanManageTeam = ['owner', 'admin'].includes(window.fundiFlowRole);
  window.fundiFlowCanAssignProjects = ['owner', 'admin', 'manager'].includes(window.fundiFlowRole);
  window.fundiFlowCanViewTeam = ['owner', 'admin', 'manager', 'technician', 'viewer'].includes(window.fundiFlowRole);
  document.querySelector('[data-page="team"]')?.toggleAttribute('hidden', !window.fundiFlowCanViewTeam);
  document.querySelector('[data-page="subscription"]')?.toggleAttribute('hidden', window.fundiFlowRole !== 'owner');
  document.querySelector('[data-page="dangerzone"]')?.toggleAttribute('hidden', window.fundiFlowRole !== 'owner');
  document.querySelector('[data-page="settings"]')?.toggleAttribute('hidden', !['owner', 'admin'].includes(window.fundiFlowRole));
  const profile = document.querySelector('.profile > span:nth-child(2)');
  if (profile) profile.innerHTML = '<strong>' + (window.fundiFlowRole === 'owner' ? 'Workspace owner' : 'Team member') + '</strong><small>' + window.fundiFlowRole + ' access</small>';
  window.resetWorkspaceState?.();
  state.business.name = business.business_name || 'My business';
  state.business.phone = business.phone || '';
  state.business.email = business.email || '';
  state.business.documentSettings = business.document_settings || state.business.documentSettings || { accent_color: '#2563eb', footer_text: 'Thank you for choosing our business.', logo_url: '', show_business_phone: true, show_business_email: true };
  saveState();

  if (!window.loadCloudCustomers) {
    throw new Error('Cloud workspace loading is unavailable.');
  }

  await window.loadCloudCustomers();
}

async function ensureBusiness(user, allowCreate = false) {
  const { data: existingBusiness, error: lookupError } =
    await supabaseClient
      .from('businesses')
      .select('*')
      .eq('owner_id', user.id)
      .maybeSingle();

  if (lookupError) throw lookupError;

  if (existingBusiness) {
    existingBusiness.member_role = 'owner';
    if (
      existingBusiness.business_name === 'My business' &&
      user.user_metadata?.business_name
    ) {
      const { data: updatedBusiness, error: updateError } =
        await supabaseClient
          .from('businesses')
          .update({
            business_name: user.user_metadata.business_name,
            phone: user.user_metadata?.business_phone || existingBusiness.phone || null
          })
          .eq('owner_id', user.id)
          .select()
          .single();

      if (updateError) throw updateError;

      return updatedBusiness;
    }

    return existingBusiness;
  }

  // Staff accounts must resolve through an accepted team invitation; never create
  // a separate empty business for a staff member signing into an existing workspace.
  if (!allowCreate && !user.user_metadata?.business_name) {
    const { data: invitationResult, error: invitationError } = await supabaseClient.functions.invoke(
      'team-management', { body: { action: 'activate_invitation' } }
    );
    if (invitationError) {
      let message = invitationError.message || 'Could not verify your team invitation.';
      if (invitationError.context instanceof Response) {
        try { message = (await invitationError.context.clone().json()).error || message; } catch (_) {}
      }
      throw new Error(message);
    }
    if (!invitationResult?.success || !invitationResult.business) {
      throw new Error(invitationResult?.error || 'This account is not linked to a FundiFlow business. Please contact the business owner.');
    }
    return { ...invitationResult.business, member_role: invitationResult.member?.role || 'technician' };
  }

  const businessName =
    user.user_metadata?.business_name || 'My business';
  const businessPhone = user.user_metadata?.business_phone || null;

  const { data: newBusiness, error: insertError } =
    await supabaseClient
      .from('businesses')
      .insert({
        owner_id: user.id,
        business_name: businessName,
        phone: businessPhone,
        email: user.email
      })
      .select()
      .single();

  if (insertError) throw insertError;

  newBusiness.member_role = 'owner';
  return newBusiness;
}

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();

  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const businessName = document.getElementById('authBusinessName').value.trim();
  const businessPhone = document.getElementById('authBusinessMpesa').value.trim();

  const submitButton = document.getElementById('authSubmit');
  submitButton.disabled = true;
  showAuthMessage('Please wait...', false);

  try {
    if (isRegistering) {
      if (!businessName) {
        throw new Error('Please enter your business name.');
      }
      if (!businessPhone || !/^(?:\+?254|0)[17]\d{8}$/.test(businessPhone.replace(/[\s-]/g, ''))) {
        throw new Error('Enter a valid Kenyan M-Pesa mobile number, e.g. 0712345678, 0112345678 or +254712345678.');
      }

      const { data, error } = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: {
            business_name: businessName,
            business_phone: businessPhone.replace(/[\s-]/g, '')
          }
        }
      });

      if (error) throw error;

      if (data.session) {
        const business = await ensureBusiness(data.user, true);
        await setBusinessDetails(business);
        setAuthenticated(true);
        showAuthMessage('');
      } else {
        showAuthMessage(
          'Account created! Check your email for the confirmation link, then sign in.',
          false
        );
      }
    } else {
      const { data, error } = await supabaseClient.auth.signInWithPassword({
        email,
        password
      });

      if (error) throw error;

      const business = await ensureBusiness(data.user, false);
      await setBusinessDetails(business);
      setAuthenticated(true);
      showAuthMessage('');
    }
  } catch (error) {
    window.fundiFlowBusinessId = null;
    window.resetWorkspaceState?.();
    setAuthenticated(false);
    showAuthMessage(error.message || 'Something went wrong.');
  } finally {
    submitButton.disabled = false;
  }
});

async function checkExistingSession() {
  try {
    const { data, error } = await supabaseClient.auth.getSession();

    if (error) throw error;

    if (passwordRecoveryMode) {
      showPasswordResetForm();
      return;
    }

    if (data.session) {
      const business = await ensureBusiness(data.session.user, false);
      await setBusinessDetails(business);
      setAuthenticated(true);
    } else {
      window.fundiFlowBusinessId = null;
      window.resetWorkspaceState?.();
      setAuthenticated(false);
    }
  } catch (error) {
    window.fundiFlowBusinessId = null;
    window.resetWorkspaceState?.();
    setAuthenticated(false);
    showAuthMessage(error.message || 'Could not check your login.');
  }
}

supabaseClient.auth.onAuthStateChange((event, session) => {
  if (event === 'PASSWORD_RECOVERY') {
    showPasswordResetForm();
    return;
  }

  if (event === 'SIGNED_OUT' || !session) {
    window.fundiFlowBusinessId = null;
    window.resetWorkspaceState?.();
    setAuthenticated(false);
  }
});

checkExistingSession();
