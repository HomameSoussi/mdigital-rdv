-- Rendez-vous RH v3.1: several allowed e-mail domains

-- Allowed e-mail domains: one or several, separated by commas (e.g. "m-automotive.com, m-automotiv.ma").
create or replace function public._rdv_domain_ok(p_email text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(trim((select value from rdv_settings where key = 'allowed_domain')), ''), '') = ''
      or regexp_replace(lower(trim(coalesce(p_email, ''))), '^.*@', '') = any (
           select trim(both '@ ' from d) from regexp_split_to_table(lower((select value from rdv_settings where key = 'allowed_domain')), '[,; ]+') d
            where trim(both '@ ' from d) <> '')
$$;
revoke execute on function public._rdv_domain_ok(text) from public, anon, authenticated;

create or replace function public._rdv_admin(p_token text) returns public.rdv_admins
language plpgsql stable security definer set search_path = public as $$
declare v rdv_admins; v_email text; v_provider text; v_domain text;
begin
  if p_token is not null and length(p_token) >= 20 then
    select a.* into v from rdv_sessions s join rdv_admins a on a.id = s.user_id
     where s.token_hash = _rdv_hash(p_token) and s.expires_at > now() and a.active;
    if found then return v; end if;
    if coalesce((select value from rdv_settings where key = 'login_links'), 'on') = 'on' then
      select * into v from rdv_admins where token = p_token and active;
      if found then return v; end if;
    end if;
  end if;
  if coalesce((select value from rdv_settings where key = 'login_microsoft'), 'off') = 'on' then
    v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
    v_provider := coalesce(auth.jwt() -> 'app_metadata' ->> 'provider', '');
    if v_email <> '' and v_provider = 'azure' then
      if not _rdv_domain_ok(v_email) then raise exception 'domain_not_allowed'; end if;
      select * into v from rdv_admins where lower(email) = v_email and active;
      if found then return v; end if;
      raise exception 'not_member';
    end if;
  end if;
  raise exception 'not_admin';
end $$;

create or replace function public.rdv_login_request(p_email text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
  u rdv_admins; v_code text; v_url text; v_app text; v_domain text; v_link text; v_first text; v_title text;
begin
  if coalesce((select value from rdv_settings where key = 'login_email'), 'on') <> 'on' then raise exception 'login_email_off'; end if;
  select value into v_url from rdv_settings where key = 'webhook_url';
  if v_url is null then raise exception 'login_unavailable'; end if;
  if position('@' in v_email) < 2 then raise exception 'person_invalid'; end if;
  if not _rdv_domain_ok(v_email) then raise exception 'domain_not_allowed'; end if;
  select * into u from rdv_admins where lower(email) = v_email and active;
  if not found then return jsonb_build_object('sent', true); end if;
  if (select count(*) from rdv_login_requests where user_id = u.id and created_at > now() - interval '1 hour') >= 5 then
    return jsonb_build_object('sent', true);
  end if;
  v_code := encode(extensions.gen_random_bytes(24), 'hex');
  insert into rdv_login_requests (user_id, token_hash, expires_at) values (u.id, _rdv_hash(v_code), now() + interval '15 minutes');
  v_app := coalesce(nullif((select value from rdv_settings where key = 'app_url'), ''), 'https://mdigital-rdv.vercel.app/');
  v_link := v_app || '?login=' || v_code;
  v_first := replace(replace(split_part(u.name, ' ', 1), '<', ''), '>', '');
  v_title := coalesce((select value from rdv_settings where key = 'app_title'), 'Rendez-vous RH');
  perform net.http_post(url := v_url, body := jsonb_build_object(
      'type', 'login', 'bookingId', gen_random_uuid(), 'campaign', '',
      'participantName', u.name, 'participantEmail', u.email, 'department', '', 'attendees', u.email,
      'start', '', 'end', '', 'online', false, 'location', '', 'room', '', 'roomName', '',
      'subject', 'Votre lien de connexion – ' || v_title,
      'link', v_link,
      'message', '<p>Bonjour ' || v_first || ',</p><p>Voici votre lien de connexion à l''espace RH « ' || v_title || ' » :</p>'
                 || '<p><a href="' || v_link || '">Se connecter à l''espace RH</a></p>'
                 || '<p>Ce lien est valable 15 minutes et ne fonctionne qu''une fois. Si vous n''avez rien demandé, ignorez cet e-mail.</p>'),
    headers := '{"Content-Type": "application/json"}'::jsonb);
  return jsonb_build_object('sent', true);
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
  if p_key = 'allowed_domain' then
    select string_agg(d, ', ' order by o) into p_value from (
      select distinct on (d) d, o from (
        select trim(both '@ ' from x) d, o from regexp_split_to_table(lower(coalesce(p_value, '')), '[,; ]+') with ordinality t(x, o)) a
      where d <> '' order by d, o) b;
    if p_value is not null and p_value !~ '^[a-z0-9.-]+\.[a-z]{2,}(, [a-z0-9.-]+\.[a-z]{2,})*$' then raise exception 'bad_setting'; end if;
  end if;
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
     and not _rdv_domain_ok(p_data->>'email') then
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
