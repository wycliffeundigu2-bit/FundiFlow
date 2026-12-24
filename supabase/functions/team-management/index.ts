import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { ...corsHeaders, "Content-Type": "application/json" }
});

const normalizeWhatsAppPhone = (value: string) => {
  let digits = String(value || "").trim().replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  if (/^0[17]\d{8}$/.test(digits)) digits = `254${digits.slice(1)}`;
  else if (/^[17]\d{8}$/.test(digits)) digits = `254${digits}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : "";
};


const hasGrowthAccess = (subscription: any) => {
  const status = String(subscription?.status || "").toLowerCase();
  const periodEnd = subscription?.current_period_end ? new Date(subscription.current_period_end).getTime() : null;
  const growthPlan = ["Growth", "Business"].includes(subscription?.plan || "");
  return growthPlan && (
    subscription?.is_lifetime === true ||
    (["active", "trialing"].includes(status) &&
      (periodEnd === null || periodEnd > Date.now()))
  );
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "POST requests only." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const anon = Deno.env.get("SUPABASE_ANON_KEY");
    const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !anon || !secret) return json({ error: "Team service configuration is missing." }, 500);

    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first." }, 401);

    const userClient = createClient(url, anon, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false }
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return json({ error: "Your login session is invalid." }, 401);

    const admin = createClient(url, secret, { auth: { persistSession: false } });
    const body = await req.json();
    const action = String(body.action || "");
    const user = authData.user;

    if (action === "activate_invitation") {
      const email = String(user.email || "").trim().toLowerCase();
      if (!email) return json({ error: "Your account has no verified email address." }, 400);

      const { data: invitation, error: inviteLookupError } = await admin
        .from("business_members")
        .select("id,business_id,user_id,email,full_name,status,role")
        .eq("user_id", user.id)
        .in("status", ["invited", "active"])
        .maybeSingle();

      if (inviteLookupError) throw inviteLookupError;
      if (!invitation || !["invited", "active"].includes(invitation.status) || invitation.email.toLowerCase() !== email) {
        return json({ error: "No pending FundiFlow team invitation was found for this account." }, 404);
      }

      const { data: invitationSubscription, error: invitationSubscriptionError } = await admin
        .from("business_subscriptions")
        .select("plan,status,is_lifetime,current_period_end")
        .eq("business_id", invitation.business_id)
        .maybeSingle();
      if (invitationSubscriptionError) throw invitationSubscriptionError;
      const invitationPlanActive = hasGrowthAccess(invitationSubscription);
      if (!invitationPlanActive) {
        return json({ error: "This business needs an active Growth or Business subscription before staff access can be activated." }, 403);
      }

      let activated = { id: invitation.id, business_id: invitation.business_id, role: invitation.role, full_name: invitation.full_name, email: invitation.email };
      if (invitation.status === "invited") {
        const { data: accepted, error: activateError } = await admin
          .from("business_members")
          .update({ status: "active", updated_at: new Date().toISOString() })
          .eq("id", invitation.id)
          .eq("user_id", user.id)
          .eq("status", "invited")
          .select("id,business_id,role,full_name,email")
          .single();
        if (activateError) throw activateError;
        activated = accepted;
      }
      const { data: business, error: businessError } = await admin
        .from("businesses")
        .select("id,business_name,phone,email,account_status")
        .eq("id", activated.business_id)
        .maybeSingle();

      if (businessError || !business) throw businessError || new Error("The invited business no longer exists.");
      if (business.account_status === "suspended") return json({ error: "This business account is currently suspended." }, 403);

      return json({ success: true, business, member: activated });
    }

    const businessId = String(body.business_id || "");
    if (!businessId) return json({ error: "Business ID is required." }, 400);

    const [{ data: business, error: businessError }, { data: member, error: memberError }] = await Promise.all([
      admin.from("businesses").select("id,owner_id,business_name,account_status").eq("id", businessId).maybeSingle(),
      admin.from("business_members").select("id,role,status").eq("business_id", businessId).eq("user_id", user.id).eq("status", "active").maybeSingle()
    ]);
    if (businessError) throw businessError;
    if (memberError) throw memberError;
    if (!business || business.account_status === "suspended") return json({ error: "Business not found or unavailable." }, 404);

    const isOwner = business.owner_id === user.id;
    const isAdmin = member?.role === "admin";
    const isManager = member?.role === "manager";

    if (action === "add_comment") {
      const { data: collaborationSubscription, error: collaborationSubscriptionError } = await admin
        .from("business_subscriptions").select("plan,status,is_lifetime,current_period_end")
        .eq("business_id", businessId).maybeSingle();
      if (collaborationSubscriptionError) throw collaborationSubscriptionError;
      const collaborationPlanActive = hasGrowthAccess(collaborationSubscription);
      if (!collaborationPlanActive) return json({ error: "Project collaboration requires an active Growth or Business subscription." }, 403);
      if (!isOwner && !isAdmin && !isManager && member?.role !== "technician") {
        return json({ error: "You do not have permission to post project updates." }, 403);
      }
      const projectId = String(body.project_id || "");
      const message = String(body.message || "").trim();
      if (!message || message.length > 3000) return json({ error: "Write a message between 1 and 3000 characters." }, 400);
      const { data: project } = await admin.from("projects").select("id").eq("id", projectId).eq("business_id", businessId).maybeSingle();
      if (!project) return json({ error: "Project not found." }, 404);
      if (member?.role === "technician") {
        const { data: assignment } = await admin.from("project_assignments").select("id")
          .eq("business_id", businessId).eq("project_id", projectId).eq("member_id", member.id).maybeSingle();
        if (!assignment) return json({ error: "You can only post updates to projects assigned to you." }, 403);
      }
      const { data: comment, error } = await admin.from("project_comments").insert({
        business_id: businessId, project_id: projectId, author_user_id: user.id, message
      }).select("id,project_id,author_user_id,message,created_at").single();
      if (error) throw error;
      return json({ success: true, comment });
    }

    const { data: subscription, error: subscriptionError } = await admin
      .from("business_subscriptions")
      .select("plan,status,is_lifetime,current_period_end")
      .eq("business_id", businessId)
      .maybeSingle();
    if (subscriptionError) throw subscriptionError;
    if (!hasGrowthAccess(subscription)) {
      return json({ error: "Team management requires an active Growth or Business subscription." }, 403);
    }

    if (action === "my_workspace") {
      if (!member) return json({ error: "No active team membership was found." }, 403);
      let assignments: any[] = [];
      let projects: any[] = [];
      let comments: any[] = [];
      if (member.role === "technician") {
        const { data: assigned, error: assignmentError } = await admin.from("project_assignments")
          .select("id,project_id,member_id,notes,created_at")
          .eq("business_id", businessId).eq("member_id", member.id).order("created_at", { ascending: false });
        if (assignmentError) throw assignmentError;
        assignments = assigned || [];
        const projectIds = [...new Set(assignments.map(row => row.project_id))];
        if (projectIds.length) {
          const [projectResult, commentResult] = await Promise.all([
            admin.from("projects").select("id,project_name,status,due_date").eq("business_id", businessId).in("id", projectIds),
            admin.from("project_comments").select("id,project_id,author_user_id,message,created_at").eq("business_id", businessId).in("project_id", projectIds).order("created_at", { ascending: false }).limit(50)
          ]);
          if (projectResult.error) throw projectResult.error;
          if (commentResult.error) throw commentResult.error;
          projects = projectResult.data || [];
          comments = commentResult.data || [];
        }
      } else if (member.role === "viewer") {
        const [projectResult, commentResult] = await Promise.all([
          admin.from("projects").select("id,project_name,status,due_date").eq("business_id", businessId).order("created_at", { ascending: false }).limit(100),
          admin.from("project_comments").select("id,project_id,author_user_id,message,created_at").eq("business_id", businessId).order("created_at", { ascending: false }).limit(50)
        ]);
        if (projectResult.error) throw projectResult.error;
        if (commentResult.error) throw commentResult.error;
        projects = projectResult.data || [];
        comments = commentResult.data || [];
      } else {
        return json({ error: "Use the team management dashboard for your role." }, 400);
      }
      return json({ success: true, member, projects, assignments, comments, plan: subscription.plan });
    }

    if (action === "update_project_status") {
      if (!isOwner && !isAdmin && !isManager && member?.role !== "technician") {
        return json({ error: "You do not have permission to update project progress." }, 403);
      }
      const projectId = String(body.project_id || "");
      const status = String(body.status || "");
      const allowedStatuses = ["Pending", "In Progress", "On Hold", "Completed"];
      if (!projectId || !allowedStatuses.includes(status)) return json({ error: "Choose a valid project and status." }, 400);
      const { data: project, error: projectError } = await admin.from("projects")
        .select("id,project_name,status,due_date").eq("id", projectId).eq("business_id", businessId).maybeSingle();
      if (projectError) throw projectError;
      if (!project) return json({ error: "Project not found." }, 404);
      if (member?.role === "technician") {
        const { data: assignment, error: assignmentError } = await admin.from("project_assignments")
          .select("id").eq("business_id", businessId).eq("project_id", projectId).eq("member_id", member.id).maybeSingle();
        if (assignmentError) throw assignmentError;
        if (!assignment) return json({ error: "You can only update projects assigned to you." }, 403);
      }
      const { data: updated, error: updateError } = await admin.from("projects")
        .update({ status }).eq("id", projectId).eq("business_id", businessId)
        .select("id,project_name,status,due_date").single();
      if (updateError) throw updateError;
      return json({ success: true, project: updated });
    }

    if (!isOwner && !isAdmin && !isManager) return json({ error: "You do not have permission to manage this team." }, 403);

    if (action === "dashboard") {
      const [members, assignments, projects, comments] = await Promise.all([
        admin.from("business_members").select("id,email,full_name,phone,role,status,created_at").eq("business_id", businessId).neq("status", "removed").order("created_at", { ascending: false }),
        admin.from("project_assignments").select("id,project_id,member_id,notes,created_at").eq("business_id", businessId).order("created_at", { ascending: false }),
        admin.from("projects").select("id,project_name,status,due_date").eq("business_id", businessId).order("created_at", { ascending: false }).limit(100),
        admin.from("project_comments").select("id,project_id,author_user_id,message,created_at").eq("business_id", businessId).order("created_at", { ascending: false }).limit(50)
      ]);
      const failed = [members, assignments, projects, comments].find(result => result.error);
      if (failed) throw failed.error;
      return json({
        success: true,
        plan: subscription.plan,
        members: members.data || [],
        assignments: assignments.data || [],
        projects: projects.data || [],
        comments: comments.data || []
      });
    }

    if (action === "invite") {
      if (!isOwner && !isAdmin) return json({ error: "Only the owner or a team admin can invite staff." }, 403);
      const email = String(body.email || "").trim().toLowerCase();
      const fullName = String(body.full_name || "").trim();
      const phone = normalizeWhatsAppPhone(body.phone);
      const role = String(body.role || "technician");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid staff email address." }, 400);
      if (!phone) return json({ error: "Enter a valid WhatsApp number with country code." }, 400);
      if (!["admin", "manager", "technician", "viewer"].includes(role)) return json({ error: "Choose a valid team role." }, 400);

      const { data: duplicate, error: duplicateError } = await admin
        .from("business_members").select("id,status").eq("business_id", businessId).ilike("email", email).neq("status", "removed").maybeSingle();
      if (duplicateError) throw duplicateError;
      if (duplicate) return json({ error: "This email already belongs to a team member or has a pending invitation." }, 409);

      // Existing Auth users can also join a business team. For a new account,
      // generate an invite link; for an already-registered email, generate a
      // one-time magic link instead. Both are delivered by the owner through WhatsApp.
      // The redirect URL must be present in Supabase Auth's allowed redirect URLs.
      const redirectTo = "https://fundiflow.pages.dev/team/?flow=invite";
      let { data: invite, error: sendError } = await admin.auth.admin.generateLink({
        type: "invite",
        email,
        options: { redirectTo }
      });

      const alreadyRegistered = Boolean(sendError) && (
        String(sendError.code || "").toLowerCase() === "user_already_exists" ||
        /already (?:been )?registered|already exists|user already exists/i.test(sendError.message || "")
      );

      if (alreadyRegistered) {
        const existingLink = await admin.auth.admin.generateLink({
          type: "magiclink",
          email,
          options: { redirectTo }
        });
        invite = existingLink.data;
        sendError = existingLink.error;
      }

      if (sendError || !invite?.user || !invite?.properties?.action_link) {
        console.error("Team access link generation failed:", sendError);
        return json({ error: "FundiFlow could not create a secure access link for this address. Check the email and try again." }, 400);
      }

      const { data: saved, error: saveError } = await admin.from("business_members").insert({
        business_id: businessId,
        user_id: invite.user.id,
        email,
        full_name: fullName || null,
        phone,
        role,
        status: "invited",
        invited_by: user.id
      }).select("id,email,full_name,phone,role,status,created_at").single();

      if (saveError) {
        console.error("Team invitation record failed:", saveError);
        return json({ error: "The secure invitation link was created, but the team record could not be saved. Contact support before generating another link." }, 500);
      }
      return json({ success: true, member: saved, invite_link: invite.properties.action_link, message: "Secure invitation link created. Send it to the member through WhatsApp." });
    }

    if (action === "reinvite") {
      if (!isOwner && !isAdmin) return json({ error: "Only the owner or a team admin can re-invite staff." }, 403);
      const memberId = String(body.member_id || "");
      if (!memberId) return json({ error: "Choose a team member to re-invite." }, 400);

      const { data: target, error: targetError } = await admin.from("business_members")
        .select("id,user_id,email,full_name,phone,role,status")
        .eq("id", memberId).eq("business_id", businessId).neq("status", "removed").maybeSingle();
      if (targetError) throw targetError;
      if (!target) return json({ error: "This team member could not be found. Refresh the team list and try again." }, 404);
      const phone = normalizeWhatsAppPhone(target.phone);
      if (!phone) return json({ error: "Add a valid WhatsApp number to this team member before re-inviting them." }, 400);

      // Re-issue a one-time passwordless sign-in link for the existing Auth user.
      // The member row and role are preserved; activation accepts both invited and active memberships.
      const redirectTo = "https://fundiflow.pages.dev/team/?flow=invite";
      const { data: accessLink, error: linkError } = await admin.auth.admin.generateLink({
        type: "magiclink",
        email: target.email,
        options: { redirectTo }
      });
      if (linkError || !accessLink?.user || !accessLink?.properties?.action_link) {
        console.error("Team re-invitation link generation failed:", linkError);
        return json({ error: "FundiFlow could not generate a fresh sign-in link. Check the member's email and try again." }, 400);
      }

      return json({
        success: true,
        member: target,
        invite_link: accessLink.properties.action_link,
        message: "A fresh passwordless team access link is ready. Send it through WhatsApp."
      });
    }

    if (action === "update_member") {
      if (!isOwner && !isAdmin) return json({ error: "Only the owner or a team admin can change roles." }, 403);
      const memberId = String(body.member_id || "");
      const role = String(body.role || "");
      const hasPhoneValue = body.phone !== undefined && String(body.phone || "").trim() !== "";
      const phone = hasPhoneValue ? normalizeWhatsAppPhone(body.phone) : "";
      if (!memberId || !["admin", "manager", "technician", "viewer"].includes(role)) return json({ error: "Choose a valid member and role." }, 400);
      if (hasPhoneValue && !phone) return json({ error: "Enter a valid WhatsApp number with country code." }, 400);
      const { data: target } = await admin.from("business_members").select("user_id")
        .eq("id", memberId).eq("business_id", businessId).maybeSingle();
      if (target?.user_id === user.id) return json({ error: "You cannot change your own team role." }, 403);
      const { data: updated, error } = await admin.from("business_members")
        .update({ role, ...(hasPhoneValue ? { phone } : {}), updated_at: new Date().toISOString() })
        .eq("id", memberId).eq("business_id", businessId).neq("status", "removed")
        .select("id,email,full_name,role,status").maybeSingle();
      if (error) throw error;
      if (!updated) return json({ error: "Team member not found." }, 404);
      return json({ success: true, member: updated });
    }

    if (action === "remove_member") {
      if (!isOwner && !isAdmin) return json({ error: "Only the owner or a team admin can remove staff." }, 403);
      const memberId = String(body.member_id || "");
      if (!memberId) return json({ error: "Team member is required." }, 400);
      const { data: target } = await admin.from("business_members").select("user_id")
        .eq("id", memberId).eq("business_id", businessId).maybeSingle();
      if (target?.user_id === user.id) return json({ error: "You cannot remove your own team access." }, 403);
      const { data: removed, error } = await admin.from("business_members")
        .update({ status: "removed", updated_at: new Date().toISOString() })
        .eq("id", memberId).eq("business_id", businessId).neq("status", "removed")
        .select("id").maybeSingle();
      if (error) throw error;
      if (!removed) return json({ error: "Team member not found." }, 404);
      return json({ success: true, message: "Staff access removed. Their personal login account has not been deleted." });
    }

    if (action === "assign_project") {
      if (!isOwner && !isAdmin && !isManager) return json({ error: "You cannot assign projects." }, 403);
      const projectId = String(body.project_id || "");
      const memberId = String(body.member_id || "");
      const notes = String(body.notes || "").trim().slice(0, 1000);
      const [{ data: project }, { data: target }] = await Promise.all([
        admin.from("projects").select("id,project_name,status,due_date").eq("id", projectId).eq("business_id", businessId).maybeSingle(),
        admin.from("business_members").select("id,full_name,email,phone").eq("id", memberId).eq("business_id", businessId).eq("status", "active").maybeSingle()
      ]);
      if (!project || !target) return json({ error: "Choose a project and an active team member from this business." }, 400);
      if (!normalizeWhatsAppPhone(target.phone)) return json({ error: "Add a valid WhatsApp number to this team member before assigning a project." }, 400);
      const { data: assignment, error } = await admin.from("project_assignments").upsert({
        business_id: businessId, project_id: projectId, member_id: memberId, assigned_by: user.id, notes: notes || null
      }, { onConflict: "project_id,member_id" }).select("id,project_id,member_id,notes,created_at").single();
      if (error) throw error;
      return json({ success: true, assignment, member: target, project });
    }

    if (action === "unassign_project") {
      if (!isOwner && !isAdmin && !isManager) return json({ error: "You cannot change project assignments." }, 403);
      const assignmentId = String(body.assignment_id || "");
      const { data: deleted, error } = await admin.from("project_assignments").delete()
        .eq("id", assignmentId).eq("business_id", businessId).select("id").maybeSingle();
      if (error) throw error;
      if (!deleted) return json({ error: "Assignment not found." }, 404);
      return json({ success: true });
    }

    if (action === "add_comment") {
      const projectId = String(body.project_id || "");
      const message = String(body.message || "").trim();
      if (!message || message.length > 3000) return json({ error: "Write a message between 1 and 3000 characters." }, 400);
      const { data: project } = await admin.from("projects").select("id").eq("id", projectId).eq("business_id", businessId).maybeSingle();
      if (!project) return json({ error: "Project not found." }, 404);
      const { data: comment, error } = await admin.from("project_comments").insert({
        business_id: businessId, project_id: projectId, author_user_id: user.id, message
      }).select("id,project_id,author_user_id,message,created_at").single();
      if (error) throw error;
      return json({ success: true, comment });
    }

    return json({ error: "Unknown team action." }, 400);
  } catch (error) {
    console.error("Team management error:", error);
    return json({ error: error?.message || "Unexpected team service error." }, 500);
  }
});
