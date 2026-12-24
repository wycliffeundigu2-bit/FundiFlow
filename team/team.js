(() => {
  const supabase = window.supabaseClient;
  const $ = id => document.getElementById(id);
  const authView = $('authView'), portalView = $('portalView');
  let session = null, workspace = null, member = null, business = null;
  if (!supabase) { $('authMessage').textContent = 'FundiFlow could not connect to its secure sign-in service.'; return; }

  function message(text, error = true) { $('authMessage').textContent = text || ''; $('authMessage').style.color = error ? 'var(--amber)' : 'var(--green)'; }
  function setBusy(button, busy, label) { button.disabled = busy; if (busy) button.dataset.oldText = button.textContent; button.textContent = busy ? label : (button.dataset.oldText || label); }
  function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function dateText(value) { if (!value) return 'No due date'; const d = new Date(value + (String(value).length === 10 ? 'T00:00:00' : '')); return Number.isNaN(d.getTime()) ? 'No due date' : d.toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}); }
  function roleName(role) { return ({owner:'Owner',admin:'Team admin',manager:'Project manager',technician:'Technician',viewer:'Viewer'})[role] || 'Team member'; }
  function showAuth() { authView.hidden = false; portalView.hidden = true; }
  function showPortal() { authView.hidden = true; portalView.hidden = false; }

  async function invoke(action, extra = {}) {
    const { data, error } = await supabase.functions.invoke('team-management', { body: { action, business_id: business.id, ...extra } });
    if (error) {
      let detail = error.message || 'The team service could not complete this request.';
      if (error.context instanceof Response) { try { detail = (await error.context.clone().json()).error || detail; } catch (_) {} }
      throw new Error(detail);
    }
    if (!data?.success) throw new Error(data?.error || 'The team service returned an unexpected response.');
    return data;
  }

  async function resolveMembership() {
    const { data, error } = await supabase.functions.invoke('team-management', { body: { action: 'activate_invitation' } });
    if (error) {
      let detail = error.message || 'Could not verify your team access.';
      if (error.context instanceof Response) { try { detail = (await error.context.clone().json()).error || detail; } catch (_) {} }
      throw new Error(detail);
    }
    if (!data?.success || !data.business || !data.member) throw new Error(data?.error || 'This login is not linked to an active FundiFlow team invitation.');
    business = data.business; member = data.member;
    return data;
  }

  async function loadWorkspace() {
    await resolveMembership();
    const result = ['technician','viewer'].includes(member.role)
      ? await invoke('my_workspace')
      : await invoke('dashboard');
    workspace = result;
    render();
    showPortal();
  }

  function render() {
    const role = member.role;
    const name = member.full_name || session.user.email?.split('@')[0] || 'Team member';
    $('businessName').textContent = business.business_name || 'Business workspace';
    $('footerBusiness').textContent = business.business_name || 'Team workspace';
    $('memberName').textContent = name;
    $('memberRole').textContent = roleName(role);
    $('avatar').textContent = name.split(/\s+/).slice(0,2).map(x=>x[0]).join('').toUpperCase();
    $('welcomeTitle').textContent = 'Welcome back, ' + name.split(' ')[0] + '.';
    $('heroTitle').textContent = role === 'technician' ? 'Your assignments. Your progress.' : role === 'viewer' ? 'Stay close to the work.' : 'Keep the whole team moving.';
    $('heroText').textContent = role === 'technician' ? 'Focus on your assigned projects and keep the team informed.' : 'Your projects, progress and team conversations in one secure workspace.';
    const projects = workspace.projects || [], assignments = workspace.assignments || [], comments = workspace.comments || [];
    const active = projects.filter(p => !['Completed','completed'].includes(p.status)).length;
    $('stats').innerHTML = [
      ['Visible projects',projects.length,'accent'],['In progress',active,''],['Team updates',comments.length,'']
    ].map(([label,value,cls])=>'<div class="stat"><small>'+label+'</small><strong class="'+cls+'">'+value+'</strong></div>').join('');
    $('projectGrid').innerHTML = projects.length ? projects.map(projectCard).join('') : '<div class="empty">No projects are assigned to you yet. Your business manager can assign work here.</div>';
    $('updatesList').innerHTML = comments.length ? comments.slice(0,30).map(c=>'<article class="update-item"><strong>'+escapeHtml(projectName(c.project_id))+'</strong><p>'+escapeHtml(c.message)+'</p><small>'+dateText(c.created_at)+'</small></article>').join('') : '<div class="empty">No project updates yet. Updates from your team will appear here.</div>';
    $('updateProject').innerHTML = '<option value="">Choose a project</option>'+projects.map(p=>'<option value="'+escapeHtml(p.id)+'">'+escapeHtml(p.project_name)+'</option>').join('');
    const canComment = ['owner','admin','manager','technician'].includes(role);
    $('updateForm').hidden = !canComment;
  }

  function projectName(id) { return (workspace.projects || []).find(p=>p.id===id)?.project_name || 'Project update'; }
  function projectCard(p) {
    const status = p.status || 'Pending', safe = escapeHtml(status);
    const assigned = (workspace.assignments || []).find(a=>a.project_id===p.id);
    const note = assigned?.notes ? '<p class="project-note">'+escapeHtml(assigned.notes)+'</p>' : '';
    const canChange = ['owner','admin','manager','technician'].includes(member.role);
    const options = ['Pending','In Progress','On Hold','Completed'];
    const control = canChange ? '<div class="project-actions"><select aria-label="Project status" id="status-'+escapeHtml(p.id)+'">'+options.map(s=>'<option '+(s.toLowerCase()===status.toLowerCase()?'selected':'')+'>'+s+'</option>').join('')+'</select><button class="mini-button" data-status="'+escapeHtml(p.id)+'">Update</button></div>' : '';
    return '<article class="project-card"><div class="project-top"><h3>'+escapeHtml(p.project_name || 'Untitled project')+'</h3><span class="status '+(status.toLowerCase()==='completed'?'completed':status.toLowerCase()==='on hold'?'on-hold':'')+'">'+safe+'</span></div><div class="project-meta">Due '+dateText(p.due_date)+'</div>'+note+control+'</article>';
  }

  $('projectGrid').addEventListener('click', async event => {
    const button = event.target.closest('[data-status]');
    if (!button) return;
    const projectId = button.dataset.status, status = $('status-'+projectId).value;
    button.disabled = true; button.textContent = 'Saving…';
    try { await invoke('update_project_status',{project_id:projectId,status}); await loadWorkspace(); message(''); }
    catch (error) { message(error.message); button.disabled=false; button.textContent='Update'; }
  });

  $('updateForm').addEventListener('submit', async event => {
    event.preventDefault();
    const button = $('postUpdate'); const projectId = $('updateProject').value; const text = $('updateMessage').value.trim();
    if (!projectId || !text) return;
    setBusy(button,true,'Posting…');
    try { await invoke('add_comment',{project_id:projectId,message:text}); $('updateMessage').value=''; await loadWorkspace(); }
    catch(error) { message(error.message); }
    finally { button.disabled=false; button.textContent='Post update →'; }
  });

  $('loginForm').addEventListener('submit', async event => {
    event.preventDefault(); const button=$('loginButton'); setBusy(button,true,'Signing in…'); message('');
    try {
      const {data,error}=await supabase.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});
      if(error) throw error; session=data.session; await loadWorkspace();
    } catch(error) { message(error.message || 'Could not sign in.'); }
    finally { button.disabled=false; button.textContent='Sign in to Team Portal →'; }
  });

  $('passwordForm').addEventListener('submit', async event => {
    event.preventDefault(); const a=$('newPassword').value,b=$('confirmPassword').value;
    if(a.length<8 || a!==b) { message('Use at least 8 characters and make sure both passwords match.'); return; }
    const button=$('savePassword'); setBusy(button,true,'Saving password…');
    try { const {error}=await supabase.auth.updateUser({password:a}); if(error) throw error; $('passwordForm').hidden=true; await loadWorkspace(); }
    catch(error) { message(error.message); }
    finally { button.disabled=false; button.textContent='Set password and continue →'; }
  });

  $('signOut').addEventListener('click', async () => { await supabase.auth.signOut(); session=null; business=null; member=null; showAuth(); $('loginForm').hidden=false; $('passwordForm').hidden=true; message('You have signed out.',false); });

  supabase.auth.onAuthStateChange((_event,nextSession) => { session=nextSession; });
  (async () => {
    const {data,error}=await supabase.auth.getSession();
    if(error) { message(error.message); return; }
    session=data.session;
    if(session) {
      try { await loadWorkspace(); }
      catch(error) {
        const isInvite = new URLSearchParams(location.hash.slice(1)).get('type') === 'invite';
        if(isInvite) { $('loginForm').hidden=true; $('passwordForm').hidden=false; $('authHeading').textContent='Create your team password'; $('authIntro').textContent='Your invitation is verified. Set a password to finish joining the workspace.'; }
        message(error.message || 'Your team access could not be loaded.');
      }
    } else {
      const params=new URLSearchParams(location.hash.slice(1));
      if(params.get('type')==='invite') { $('loginForm').hidden=true; $('passwordForm').hidden=false; $('authHeading').textContent='Create your team password'; $('authIntro').textContent='Your invitation is ready. Set a password to continue.'; }
      showAuth();
    }
  })();
})();