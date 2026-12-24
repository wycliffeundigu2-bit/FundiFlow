-- Store a WhatsApp contact number for each FundiFlow team member.
alter table public.business_members add column if not exists phone text;
comment on column public.business_members.phone is 'Team member WhatsApp contact number in international or local format';
