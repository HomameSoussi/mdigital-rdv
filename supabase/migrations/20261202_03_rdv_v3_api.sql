-- Rendez-vous RH — v3 API: roles (admin / rh / viewer), campaign owners, meeting rooms, sign-in methods.
-- Depends on 02 (roles/rooms schema) and 04 (sign-in: e-mail link, Microsoft, access links). Only CREATE OR REPLACE + grants.

-- ---------- public config (login screen) ----------
create or replace function public.rdv_public_config() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'app_title', (select value from rdv_settings where key = 'app_title'),
    'login_email', coalesce((select value from rdv_settings where key = 'login_email'), 'on') = 'on'
                   and (select value is not null from rdv_settings where key = 'webhook_url'),
    'login_microsoft', coalesce((select value from rdv_settings where key = 'login_microsoft'), 'off') = 'on',
    'login_links', coalesce((select value from rdv_settings where key = 'login_links'), 'on') = 'on',
    'allowed_domain', (select value from rdv_settings where key = 'allowed_domain'));
$$;

-- ---------- participant board (adds the room as location) ----------
create or replace function public.rdv_board(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_p rdv_participants; v_pe rdv_people; v_c rdv_campaigns; v_r rdv_rooms;
begin
  select * into v_p from rdv_participants where token = p_token;
  if not found then raise exception 'invalid_token'; end if;
  select * into v_pe from rdv_people where id = v_p.person_id;
  select * into v_c from rdv_campaigns where id = v_p.campaign_id;
  select * into v_r from rdv_rooms where id = v_c.room_id;
  if v_c.status = 'draft' then raise exception 'campaign_draft'; end if;
  return jsonb_build_object(
    'app_title', (select value from rdv_settings where key = 'app_title'),
    'hr_contact', (select value from rdv_settings where key = 'hr_contact'),
    'campaign', jsonb_build_object(
      'title', v_c.title, 'description', v_c.description, 'status', v_c.status,
      'show_names', v_c.show_names, 'mode', v_c.mode,
      'location', coalesce(nullif(v_c.location, ''), v_r.name || coalesce(' · ' || nullif(v_r.location, ''), '')),
      'close_at', v_c.close_at, 'min_notice_hours', v_c.min_notice_hours,
      'open', v_c.status = 'open' and (v_c.close_at is null or v_c.close_at > now())),
    'me', jsonb_build_object('name', v_pe.full_name, 'department', v_pe.department),
    'server_time', now(),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'booked', b.id is not null,
        'mine', coalesce(b.participant_id = v_p.id, false),
        'booked_by', case when b.id is not null and (v_c.show_names or b.participant_id = v_p.id) then pe.full_name end,
        'department', case when b.id is not null and (v_c.show_names or b.participant_id = v_p.id) then pe.department end
      ) order by s.starts_at)
      from rdv_slots s
      left join rdv_bookings b on b.slot_id = s.id
      left join rdv_participants pa on pa.id = b.participant_id
      left join rdv_people pe on pe.id = pa.person_id
      where s.campaign_id = v_c.id
        and (s.ends_at > now() - interval '1 day' or b.participant_id = v_p.id)
    ), '[]'::jsonb)
  );
end $$;

-- ---------- who am I ----------
create or replace function public.rdv_a_whoami(p_token text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v rdv_admins := _rdv_admin(p_token);
begin
  update rdv_admins set last_seen_at = now() where id = v.id;
  return jsonb_build_object('id', v.id, 'name', v.name, 'email', v.email, 'role', v.role, 'all_campaigns', v.all_campaigns,
    'org', (select value from rdv_settings where key = 'org_name'),
    'app_title', (select value from rdv_settings where key = 'app_title'),
    'login_email', coalesce((select value from rdv_settings where key = 'login_email'), 'on'),
    'login_microsoft', coalesce((select value from rdv_settings where key = 'login_microsoft'), 'off'),
    'login_links', coalesce((select value from rdv_settings where key = 'login_links'), 'on'),
    'webhook', (select value is not null from rdv_settings where key = 'webhook_url'));
end $$;

-- ---------- campaigns ----------
create or replace function public.rdv_a_campaigns(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'title', c.title, 'status', c.status, 'mode', c.mode, 'close_at', c.close_at, 'created_at', c.created_at,
      'participants', (select count(*) from rdv_participants p where p.campaign_id = c.id),
      'booked', (select count(*) from rdv_bookings b where b.campaign_id = c.id),
      'slots', (select count(*) from rdv_slots s where s.campaign_id = c.id),
      'free_future', (select count(*) from rdv_slots s where s.campaign_id = c.id and s.starts_at > now()
                        and not exists (select 1 from rdv_bookings b where b.slot_id = s.id)),
      'first_slot', (select min(starts_at) from rdv_slots s where s.campaign_id = c.id),
      'last_slot', (select max(ends_at) from rdv_slots s where s.campaign_id = c.id),
      'owners', (select coalesce(jsonb_agg(a.name order by a.name), '[]'::jsonb) from rdv_campaign_owners o join rdv_admins a on a.id = o.user_id where o.campaign_id = c.id),
      'mine', exists (select 1 from rdv_campaign_owners o where o.campaign_id = c.id and o.user_id = u.id)
    ) order by (c.status = 'closed'), c.created_at desc)
    from rdv_campaigns c where _rdv_can_see(u, c.id)), '[]'::jsonb);
end $$;

create or replace function public.rdv_a_campaign(p_token text, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_c rdv_campaigns; v_full boolean;
begin
  select * into v_c from rdv_campaigns where id = p_id;
  if not found or not _rdv_can_see(u, p_id) then raise exception 'not_found'; end if;
  v_full := u.role in ('admin', 'rh');
  return jsonb_build_object(
    'campaign', to_jsonb(v_c),
    'can_edit', v_full,
    'can_delete', u.role = 'admin' or (u.role = 'rh' and exists (select 1 from rdv_campaign_owners o where o.campaign_id = p_id and o.user_id = u.id)),
    'can_owners', u.role = 'admin' or (u.role = 'rh' and exists (select 1 from rdv_campaign_owners o where o.campaign_id = p_id and o.user_id = u.id)),
    'owners', coalesce((select jsonb_agg(o.user_id) from rdv_campaign_owners o where o.campaign_id = p_id), '[]'::jsonb),
    'room', (select to_jsonb(r) from rdv_rooms r where r.id = v_c.room_id),
    'participants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pa.id, 'token', case when v_full then pa.token end, 'person_id', pe.id, 'name', pe.full_name,
        'email', case when v_full then pe.email end,
        'department', pe.department, 'job_title', pe.job_title, 'active', pe.active,
        'booking_id', b.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'booked_by', b.booked_by, 'booked_at', b.created_at,
        'invite', case when b.id is null then null
                       when b.invite_request_id is null then 'none'
                       when r.id is null then 'sent'
                       when r.status_code between 200 and 299 then 'ok'
                       else 'error' end,
        'invite_detail', coalesce(r.error_msg, r.status_code::text)
      ) order by (b.id is not null), pe.department nulls last, pe.full_name)
      from rdv_participants pa
      join rdv_people pe on pe.id = pa.person_id
      left join rdv_bookings b on b.participant_id = pa.id
      left join rdv_slots s on s.id = b.slot_id
      left join net._http_response r on r.id = b.invite_request_id
      where pa.campaign_id = p_id), '[]'::jsonb),
    'slots', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'starts_at', s.starts_at, 'ends_at', s.ends_at,
        'booking_id', b.id, 'name', pe.full_name, 'department', pe.department
      ) order by s.starts_at)
      from rdv_slots s
      left join rdv_bookings b on b.slot_id = s.id
      left join rdv_participants pa on pa.id = b.participant_id
      left join rdv_people pe on pe.id = pa.person_id
      where s.campaign_id = p_id), '[]'::jsonb)
  );
end $$;

create or replace function public.rdv_a_campaign_save(p_token text, p_id uuid, p_data jsonb) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_id uuid;
begin
  perform _rdv_need(u, 'rh');
  if p_id is null then
    if nullif(trim(coalesce(p_data->>'title', '')), '') is null then raise exception 'title_required'; end if;
    insert into rdv_campaigns (title, description, email_template, created_by)
    values (trim(p_data->>'title'), nullif(trim(coalesce(p_data->>'description', '')), ''),
      E'Bonjour {prenom},\n\nMerci de réserver le créneau qui vous convient pour « {campagne} » via votre lien personnel :\n{lien}\n\nL''invitation vous sera envoyée automatiquement dès votre réservation.\n\nBien cordialement,', u.id)
    returning id into v_id;
    insert into rdv_campaign_owners (campaign_id, user_id) values (v_id, u.id);
    return v_id;
  end if;
  perform _rdv_edit(u, p_id);
  if p_data ? 'title' and nullif(trim(coalesce(p_data->>'title', '')), '') is null then raise exception 'title_required'; end if;
  update rdv_campaigns set
    title            = case when p_data ? 'title' then trim(p_data->>'title') else title end,
    description      = case when p_data ? 'description' then nullif(trim(coalesce(p_data->>'description', '')), '') else description end,
    meeting_title    = case when p_data ? 'meeting_title' then coalesce(nullif(trim(coalesce(p_data->>'meeting_title', '')), ''), '{campagne} – {nom}') else meeting_title end,
    meeting_message  = case when p_data ? 'meeting_message' then nullif(trim(coalesce(p_data->>'meeting_message', '')), '') else meeting_message end,
    email_template   = case when p_data ? 'email_template' then nullif(trim(coalesce(p_data->>'email_template', '')), '') else email_template end,
    mode             = case when p_data ? 'mode' then p_data->>'mode' else mode end,
    location         = case when p_data ? 'location' then nullif(trim(coalesce(p_data->>'location', '')), '') else location end,
    room_id          = case when p_data ? 'room_id' then nullif(p_data->>'room_id', '')::uuid else room_id end,
    extra_attendees  = case when p_data ? 'extra_attendees' then nullif(trim(coalesce(p_data->>'extra_attendees', '')), '') else extra_attendees end,
    show_names       = case when p_data ? 'show_names' then (p_data->>'show_names')::boolean else show_names end,
    status           = case when p_data ? 'status' then p_data->>'status' else status end,
    close_at         = case when p_data ? 'close_at' then nullif(p_data->>'close_at', '')::timestamptz else close_at end,
    min_notice_hours = case when p_data ? 'min_notice_hours' then (p_data->>'min_notice_hours')::int else min_notice_hours end,
    slot_minutes     = case when p_data ? 'slot_minutes' then (p_data->>'slot_minutes')::int else slot_minutes end,
    pause_minutes    = case when p_data ? 'pause_minutes' then (p_data->>'pause_minutes')::int else pause_minutes end,
    day_start        = case when p_data ? 'day_start' then p_data->>'day_start' else day_start end,
    day_end          = case when p_data ? 'day_end' then p_data->>'day_end' else day_end end,
    weekdays         = case when p_data ? 'weekdays' then array(select (x #>> '{}')::int from jsonb_array_elements(p_data->'weekdays') x) else weekdays end,
    updated_at = now()
  where id = p_id;
  if not found then raise exception 'not_found'; end if;
  if p_data ? 'owners' then
    if u.role <> 'admin' and not exists (select 1 from rdv_campaign_owners where campaign_id = p_id and user_id = u.id) then raise exception 'forbidden'; end if;
    delete from rdv_campaign_owners where campaign_id = p_id;
    insert into rdv_campaign_owners (campaign_id, user_id)
    select p_id, (x #>> '{}')::uuid from jsonb_array_elements(p_data->'owners') x
    where exists (select 1 from rdv_admins a where a.id = (x #>> '{}')::uuid)
    on conflict do nothing;
  end if;
  return p_id;
end $$;

create or replace function public.rdv_a_campaign_duplicate(p_token text, p_id uuid) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_id uuid;
begin
  perform _rdv_need(u, 'rh');
  if not _rdv_can_see(u, p_id) then raise exception 'not_found'; end if;
  insert into rdv_campaigns (title, description, meeting_title, meeting_message, email_template, mode, location, room_id,
                             extra_attendees, show_names, status, min_notice_hours, slot_minutes,
                             pause_minutes, day_start, day_end, weekdays, created_by)
  select title || ' (copie)', description, meeting_title, meeting_message, email_template, mode, location, room_id,
         extra_attendees, show_names, 'draft', min_notice_hours, slot_minutes,
         pause_minutes, day_start, day_end, weekdays, u.id
  from rdv_campaigns where id = p_id returning id into v_id;
  if v_id is null then raise exception 'not_found'; end if;
  insert into rdv_campaign_owners (campaign_id, user_id)
  select v_id, user_id from rdv_campaign_owners where campaign_id = p_id
  union select v_id, u.id on conflict do nothing;
  insert into rdv_participants (campaign_id, person_id)
  select v_id, pa.person_id from rdv_participants pa join rdv_people pe on pe.id = pa.person_id
  where pa.campaign_id = p_id and pe.active;
  return v_id;
end $$;

create or replace function public.rdv_a_campaign_delete(p_token text, p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  if not (u.role = 'admin' or (u.role = 'rh' and exists (select 1 from rdv_campaign_owners o where o.campaign_id = p_id and o.user_id = u.id))) then
    raise exception 'forbidden';
  end if;
  if exists (select 1 from rdv_bookings where campaign_id = p_id) then raise exception 'campaign_has_bookings'; end if;
  delete from rdv_campaigns where id = p_id;
  return true;
end $$;

-- ---------- slots ----------
create or replace function public.rdv_a_slots_add(p_token text, p_campaign uuid, p_slots jsonb) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_n integer;
begin
  perform _rdv_edit(u, p_campaign);
  with ins as (
    insert into rdv_slots (campaign_id, starts_at, ends_at)
    select p_campaign, (e->>'starts_at')::timestamptz, (e->>'ends_at')::timestamptz
    from jsonb_array_elements(p_slots) e
    where (e->>'starts_at')::timestamptz > now()
    on conflict (campaign_id, starts_at) do nothing
    returning 1)
  select count(*) into v_n from ins;
  return v_n;
end $$;

create or replace function public.rdv_a_slot_delete(p_token text, p_slot uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_slot_campaign(p_slot));
  if exists (select 1 from rdv_bookings where slot_id = p_slot) then raise exception 'slot_booked'; end if;
  delete from rdv_slots where id = p_slot;
  return true;
end $$;

create or replace function public.rdv_a_slot_update(p_token text, p_slot uuid, p_starts_at timestamptz, p_ends_at timestamptz) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_slot_campaign(p_slot));
  if exists (select 1 from rdv_bookings where slot_id = p_slot) then raise exception 'slot_booked'; end if;
  if p_ends_at <= p_starts_at then raise exception 'slot_invalid'; end if;
  if p_starts_at <= now() then raise exception 'slot_past'; end if;
  begin
    update rdv_slots set starts_at = p_starts_at, ends_at = p_ends_at where id = p_slot;
  exception when unique_violation then raise exception 'slot_exists';
  end;
  if not found then raise exception 'not_found'; end if;
  return true;
end $$;

-- ---------- participants & bookings ----------
create or replace function public.rdv_a_participants_add(p_token text, p_campaign uuid, p_people jsonb) returns integer
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_n integer;
begin
  perform _rdv_edit(u, p_campaign);
  with ins as (
    insert into rdv_participants (campaign_id, person_id)
    select p_campaign, (x #>> '{}')::uuid from jsonb_array_elements(p_people) x
    on conflict (campaign_id, person_id) do nothing returning 1)
  select count(*) into v_n from ins;
  return v_n;
end $$;

create or replace function public.rdv_a_participant_remove(p_token text, p_participant uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_participant_campaign(p_participant));
  if exists (select 1 from rdv_bookings where participant_id = p_participant) then raise exception 'participant_booked'; end if;
  delete from rdv_participants where id = p_participant;
  return true;
end $$;

create or replace function public.rdv_a_book_for(p_token text, p_participant uuid, p_slot uuid) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_participant_campaign(p_participant));
  return _rdv_book(p_participant, p_slot, 'admin', 0);
end $$;

create or replace function public.rdv_a_release(p_token text, p_booking uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_booking_campaign(p_booking));
  delete from rdv_bookings where id = p_booking;
  return true;
end $$;

create or replace function public.rdv_a_resend(p_token text, p_booking uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_edit(u, _rdv_booking_campaign(p_booking));
  if (select value from rdv_settings where key = 'webhook_url') is null then raise exception 'no_webhook'; end if;
  perform _rdv_send(p_booking);
  return true;
end $$;

-- ---------- people directory (HR and admins) ----------
create or replace function public.rdv_a_people(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'rh');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', pe.id, 'name', pe.full_name, 'email', pe.email, 'department', pe.department,
      'job_title', pe.job_title, 'active', pe.active,
      'campaigns', (select count(*) from rdv_participants pa where pa.person_id = pe.id)
    ) order by pe.active desc, pe.department nulls last, pe.full_name)
    from rdv_people pe), '[]'::jsonb);
end $$;

create or replace function public.rdv_a_person_save(p_token text, p_id uuid, p_data jsonb) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_id uuid;
begin
  perform _rdv_need(u, 'rh');
  if nullif(trim(coalesce(p_data->>'name', '')), '') is null or position('@' in coalesce(p_data->>'email', '')) < 2 then
    raise exception 'person_invalid';
  end if;
  begin
    if p_id is null then
      insert into rdv_people (full_name, email, department, job_title)
      values (trim(p_data->>'name'), lower(trim(p_data->>'email')),
              nullif(trim(coalesce(p_data->>'department', '')), ''), nullif(trim(coalesce(p_data->>'job_title', '')), ''))
      returning id into v_id;
    else
      update rdv_people set full_name = trim(p_data->>'name'), email = lower(trim(p_data->>'email')),
        department = nullif(trim(coalesce(p_data->>'department', '')), ''),
        job_title = nullif(trim(coalesce(p_data->>'job_title', '')), '')
      where id = p_id returning id into v_id;
      if v_id is null then raise exception 'not_found'; end if;
    end if;
  exception when unique_violation then raise exception 'email_exists';
  end;
  return v_id;
end $$;

create or replace function public.rdv_a_people_import(p_token text, p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); r jsonb; v_added int := 0; v_updated int := 0; v_bad int := 0; v_email text; v_name text;
begin
  perform _rdv_need(u, 'rh');
  for r in select * from jsonb_array_elements(p_rows) loop
    v_name := nullif(trim(coalesce(r->>'name', '')), '');
    v_email := lower(trim(coalesce(r->>'email', '')));
    if v_name is null or position('@' in v_email) < 2 then v_bad := v_bad + 1; continue; end if;
    update rdv_people set full_name = v_name,
      department = coalesce(nullif(trim(coalesce(r->>'department', '')), ''), department),
      job_title = coalesce(nullif(trim(coalesce(r->>'job_title', '')), ''), job_title),
      active = true
    where lower(email) = v_email;
    if found then v_updated := v_updated + 1;
    else
      insert into rdv_people (full_name, email, department, job_title)
      values (v_name, v_email, nullif(trim(coalesce(r->>'department', '')), ''), nullif(trim(coalesce(r->>'job_title', '')), ''));
      v_added := v_added + 1;
    end if;
  end loop;
  return jsonb_build_object('added', v_added, 'updated', v_updated, 'invalid', v_bad);
end $$;

create or replace function public.rdv_a_person_active(p_token text, p_id uuid, p_active boolean) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'rh');
  update rdv_people set active = p_active where id = p_id;
  return true;
end $$;

create or replace function public.rdv_a_person_delete(p_token text, p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'rh');
  if exists (select 1 from rdv_participants where person_id = p_id) then raise exception 'person_in_use'; end if;
  delete from rdv_people where id = p_id;
  return true;
end $$;

-- ---------- team (for owner pickers) and rooms (for room pickers) ----------
create or replace function public.rdv_a_team(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'rh');
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'role', a.role) order by a.name)
                   from rdv_admins a where a.active and a.role in ('admin', 'rh')), '[]'::jsonb);
end $$;

create or replace function public.rdv_a_rooms(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'rh');
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'email', r.email, 'location', r.location,
                     'capacity', r.capacity, 'active', r.active,
                     'campaigns', (select count(*) from rdv_campaigns c where c.room_id = r.id)) order by r.active desc, r.name)
                   from rdv_rooms r), '[]'::jsonb);
end $$;

create or replace function public.rdv_a_room_save(p_token text, p_id uuid, p_data jsonb) returns uuid
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_id uuid;
begin
  perform _rdv_need(u, 'admin');
  if nullif(trim(coalesce(p_data->>'name', '')), '') is null then raise exception 'room_invalid'; end if;
  if p_id is null then
    insert into rdv_rooms (name, email, location, capacity)
    values (trim(p_data->>'name'), nullif(lower(trim(coalesce(p_data->>'email', ''))), ''),
            nullif(trim(coalesce(p_data->>'location', '')), ''), nullif(p_data->>'capacity', '')::int)
    returning id into v_id;
  else
    update rdv_rooms set name = trim(p_data->>'name'),
      email = nullif(lower(trim(coalesce(p_data->>'email', ''))), ''),
      location = nullif(trim(coalesce(p_data->>'location', '')), ''),
      capacity = nullif(p_data->>'capacity', '')::int,
      active = coalesce((p_data->>'active')::boolean, active)
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'not_found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.rdv_a_room_delete(p_token text, p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'admin');
  if exists (select 1 from rdv_campaigns where room_id = p_id and status <> 'closed') then raise exception 'room_in_use'; end if;
  delete from rdv_rooms where id = p_id;
  return true;
end $$;

-- ---------- settings, users & access (admins only) ----------
create or replace function public.rdv_a_settings(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(me, 'admin');
  return jsonb_build_object(
    'settings', (select jsonb_object_agg(key, value) from rdv_settings),
    'admins', (select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'email', a.email, 'role', a.role,
                 'all_campaigns', a.all_campaigns, 'active', a.active, 'last_seen_at', a.last_seen_at,
                 'token', a.token, 'created_at', a.created_at, 'me', a.id = me.id,
                 'campaigns', (select count(*) from rdv_campaign_owners o where o.user_id = a.id))
               order by a.active desc, a.role, a.name) from rdv_admins a));
end $$;

create or replace function public.rdv_a_setting_set(p_token text, p_key text, p_value text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(u, 'admin');
  if p_key not in ('webhook_url', 'org_name', 'app_title', 'hr_contact', 'login_email', 'login_microsoft', 'login_links', 'allowed_domain', 'app_url') then
    raise exception 'bad_setting';
  end if;
  if p_key in ('webhook_url', 'app_url') and nullif(trim(coalesce(p_value, '')), '') is not null and trim(p_value) not like 'https://%' then
    raise exception 'bad_url';
  end if;
  if p_key like 'login_%' and p_value not in ('on', 'off') then raise exception 'bad_setting'; end if;
  if p_key = 'allowed_domain' then p_value := lower(trim(both '@ ' from coalesce(p_value, ''))); end if;
  insert into rdv_settings (key, value) values (p_key, nullif(trim(coalesce(p_value, '')), ''))
  on conflict (key) do update set value = excluded.value;
  -- never lock everyone out: without access links, an active admin must be able to sign in by e-mail or Microsoft
  if coalesce((select value from rdv_settings where key = 'login_links'), 'on') = 'off' then
    if not exists (select 1 from rdv_admins where role = 'admin' and active and email is not null) then raise exception 'no_admin_email'; end if;
    if coalesce((select value from rdv_settings where key = 'login_email'), 'on') = 'off'
       and coalesce((select value from rdv_settings where key = 'login_microsoft'), 'off') = 'off' then
      raise exception 'no_login_method';
    end if;
  end if;
  return true;
end $$;

create or replace function public.rdv_a_user_save(p_token text, p_id uuid, p_data jsonb) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare me rdv_admins := _rdv_admin(p_token); v rdv_admins; v_role text := coalesce(p_data->>'role', 'rh');
begin
  perform _rdv_need(me, 'admin');
  if nullif(trim(coalesce(p_data->>'name', '')), '') is null then raise exception 'person_invalid'; end if;
  if v_role not in ('admin', 'rh', 'viewer') then raise exception 'bad_setting'; end if;
  if nullif(trim(coalesce(p_data->>'email', '')), '') is not null
     and nullif((select value from rdv_settings where key = 'allowed_domain'), '') is not null
     and lower(trim(p_data->>'email')) not like '%@' || (select value from rdv_settings where key = 'allowed_domain') then
    raise exception 'domain_not_allowed';
  end if;
  begin
    if p_id is null then
      insert into rdv_admins (name, email, role, all_campaigns)
      values (trim(p_data->>'name'), nullif(lower(trim(coalesce(p_data->>'email', ''))), ''), v_role,
              coalesce((p_data->>'all_campaigns')::boolean, true))
      returning * into v;
    else
      if p_id = me.id and (v_role <> 'admin' or coalesce((p_data->>'active')::boolean, true) = false) then
        raise exception 'cannot_remove_self';
      end if;
      update rdv_admins set name = trim(p_data->>'name'),
        email = nullif(lower(trim(coalesce(p_data->>'email', ''))), ''),
        role = v_role,
        all_campaigns = coalesce((p_data->>'all_campaigns')::boolean, all_campaigns),
        active = coalesce((p_data->>'active')::boolean, active)
      where id = p_id returning * into v;
      if v.id is null then raise exception 'not_found'; end if;
    end if;
  exception when unique_violation then raise exception 'email_exists';
  end;
  return jsonb_build_object('id', v.id, 'token', v.token);
end $$;

create or replace function public.rdv_a_user_new_link(p_token text, p_id uuid) returns text
language plpgsql volatile security definer set search_path = public as $$
declare me rdv_admins := _rdv_admin(p_token); v_t text;
begin
  perform _rdv_need(me, 'admin');
  update rdv_admins set token = encode(extensions.gen_random_bytes(20), 'hex') where id = p_id returning token into v_t;
  if v_t is null then raise exception 'not_found'; end if;
  delete from rdv_sessions where user_id = p_id;
  return v_t;
end $$;

create or replace function public.rdv_a_user_remove(p_token text, p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
declare me rdv_admins := _rdv_admin(p_token);
begin
  perform _rdv_need(me, 'admin');
  if me.id = p_id then raise exception 'cannot_remove_self'; end if;
  delete from rdv_admins where id = p_id;
  return true;
end $$;

-- v2 names kept working for pages still open on the previous version
create or replace function public.rdv_a_admin_add(p_token text, p_name text, p_email text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
begin
  return rdv_a_user_save(p_token, null, jsonb_build_object('name', p_name, 'email', p_email, 'role', 'admin'));
end $$;
create or replace function public.rdv_a_admin_remove(p_token text, p_id uuid) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  return rdv_a_user_remove(p_token, p_id);
end $$;

create or replace function public.rdv_a_webhook_test(p_token text, p_email text) returns bigint
language plpgsql volatile security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); v_url text; v_start timestamptz; v_req bigint;
begin
  perform _rdv_need(u, 'admin');
  select value into v_url from rdv_settings where key = 'webhook_url';
  if v_url is null then raise exception 'no_webhook'; end if;
  v_start := date_trunc('hour', now()) + interval '1 day';
  select net.http_post(url := v_url, body := jsonb_build_object(
      'type', 'test', 'bookingId', gen_random_uuid(), 'campaign', 'Test',
      'participantName', 'Test', 'participantEmail', lower(trim(p_email)), 'department', 'Test',
      'attendees', lower(trim(p_email)),
      'start', to_char(v_start at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'end', to_char((v_start + interval '30 minutes') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS'),
      'subject', '[TEST] Outil de rendez-vous RH', 'message', 'Invitation de test : vous pouvez la supprimer.',
      'online', true, 'location', '', 'room', '', 'roomName', '', 'link', ''),
    headers := '{"Content-Type": "application/json"}'::jsonb) into v_req;
  return v_req;
end $$;

create or replace function public.rdv_a_request_status(p_token text, p_request bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare u rdv_admins := _rdv_admin(p_token); r record;
begin
  perform _rdv_need(u, 'admin');
  select status_code, error_msg into r from net._http_response where id = p_request;
  if not found then return jsonb_build_object('done', false); end if;
  return jsonb_build_object('done', true, 'status', r.status_code, 'error', r.error_msg);
end $$;

-- ================= permissions: only the rdv_ API is reachable (anonymous link holders and Microsoft-signed-in users) =================
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.rdv_public_config(), public.rdv_login_request(text), public.rdv_login_exchange(text), public.rdv_a_logout(text),
  public.rdv_board(text), public.rdv_book(text, uuid),
  public.rdv_a_whoami(text), public.rdv_a_campaigns(text), public.rdv_a_campaign(text, uuid),
  public.rdv_a_campaign_save(text, uuid, jsonb), public.rdv_a_campaign_duplicate(text, uuid),
  public.rdv_a_campaign_delete(text, uuid), public.rdv_a_slots_add(text, uuid, jsonb),
  public.rdv_a_slot_delete(text, uuid), public.rdv_a_slot_update(text, uuid, timestamptz, timestamptz),
  public.rdv_a_participants_add(text, uuid, jsonb),
  public.rdv_a_participant_remove(text, uuid), public.rdv_a_book_for(text, uuid, uuid),
  public.rdv_a_release(text, uuid), public.rdv_a_resend(text, uuid), public.rdv_a_people(text),
  public.rdv_a_person_save(text, uuid, jsonb), public.rdv_a_people_import(text, jsonb),
  public.rdv_a_person_active(text, uuid, boolean), public.rdv_a_person_delete(text, uuid),
  public.rdv_a_team(text), public.rdv_a_rooms(text), public.rdv_a_room_save(text, uuid, jsonb), public.rdv_a_room_delete(text, uuid),
  public.rdv_a_settings(text), public.rdv_a_setting_set(text, text, text),
  public.rdv_a_user_save(text, uuid, jsonb), public.rdv_a_user_new_link(text, uuid), public.rdv_a_user_remove(text, uuid),
  public.rdv_a_admin_add(text, text, text), public.rdv_a_admin_remove(text, uuid),
  public.rdv_a_webhook_test(text, text), public.rdv_a_request_status(text, bigint)
to anon, authenticated;
