
drop policy if exists "Business owners and admins manage team members" on public.business_members;
create policy "Owners and admins add team members" on public.business_members for insert to authenticated
with check (private.current_business_role(business_id) in ('owner','admin'));
create policy "Owners and admins update team members" on public.business_members for update to authenticated
using (private.current_business_role(business_id) in ('owner','admin'))
with check (private.current_business_role(business_id) in ('owner','admin'));
create policy "Owners and admins delete team members" on public.business_members for delete to authenticated
using (private.current_business_role(business_id) in ('owner','admin'));

drop policy if exists "Owners manage their businesses" on public.businesses;
drop policy if exists "Team members can view their business" on public.businesses;
create policy "Business users can view their workspace" on public.businesses for select to authenticated
using (owner_id=(select auth.uid()) or private.current_business_role(id) is not null);
create policy "Owners create their businesses" on public.businesses for insert to authenticated
with check (owner_id=(select auth.uid()));
create policy "Owners update their businesses" on public.businesses for update to authenticated
using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
create policy "Owners delete their businesses" on public.businesses for delete to authenticated
using (owner_id=(select auth.uid()));

drop policy if exists "Managers manage project assignments" on public.project_assignments;
create policy "Managers add project assignments" on public.project_assignments for insert to authenticated
with check (private.has_business_permission(business_id,'projects.assign')
  and exists (select 1 from public.projects p where p.id=project_id and p.business_id=project_assignments.business_id)
  and exists (select 1 from public.business_members bm where bm.id=member_id and bm.business_id=project_assignments.business_id and bm.status='active'));
create policy "Managers update project assignments" on public.project_assignments for update to authenticated
using (private.has_business_permission(business_id,'projects.assign'))
with check (private.has_business_permission(business_id,'projects.assign')
  and exists (select 1 from public.projects p where p.id=project_id and p.business_id=project_assignments.business_id)
  and exists (select 1 from public.business_members bm where bm.id=member_id and bm.business_id=project_assignments.business_id and bm.status='active'));
create policy "Managers delete project assignments" on public.project_assignments for delete to authenticated
using (private.has_business_permission(business_id,'projects.assign'));
