-- Rendez-vous RH — sign-in methods for the HR space:
--   1. one-time link by e-mail (sent from the HR Outlook mailbox through the Power Automate flow; no SMTP needed)
--   2. Microsoft account (Supabase Auth, provider azure, restricted to the allowed domain)
--   3. permanent personal access links (transition; can be switched off)

create table if not exists public.rdv_login_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.rdv_admins(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists public.rdv_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.rdv_admins(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
alter table public.rdv_login_requests enable row level security;
alter table public.rdv_sessions enable row level security;
revoke all on public.rdv_login_requests, public.rdv_sessions from anon, authenticated;

insert into public.rdv_settings (key, value) values
  ('login_email', 'on'), ('login_microsoft', 'off'), ('login_links', 'on'),
  ('allowed_domain', 'm-automotive.com'), ('app_url', 'https://mdigital-rdv.vercel.app/')
on conflict (key) do nothing;

create or replace function public._rdv_hash(p text) returns text
language sql immutable as $$ select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex') $$;

-- identity: e-mail-link session, permanent access link, or Microsoft account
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
      v_domain := nullif((select value from rdv_settings where key = 'allowed_domain'), '');
      if v_domain is not null and v_email not like '%@' || v_domain then raise exception 'domain_not_allowed'; end if;
      select * into v from rdv_admins where lower(email) = v_email and active;
      if found then return v; end if;
      raise exception 'not_member';
    end if;
  end if;
  raise exception 'not_admin';
end $$;

-- ask for a one-time sign-in link (same answer whether or not the address has access)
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
  v_domain := nullif((select value from rdv_settings where key = 'allowed_domain'), '');
  if v_domain is not null and v_email not like '%@' || v_domain then raise exception 'domain_not_allowed'; end if;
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

-- exchange the one-time link for a 7-day session
create or replace function public.rdv_login_exchange(p_code text) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare r rdv_login_requests; u rdv_admins; v_tok text;
begin
  if coalesce((select value from rdv_settings where key = 'login_email'), 'on') <> 'on' then raise exception 'login_email_off'; end if;
  select * into r from rdv_login_requests where token_hash = _rdv_hash(p_code) for update;
  if not found or r.used_at is not null or r.expires_at <= now() then raise exception 'login_link_invalid'; end if;
  select * into u from rdv_admins where id = r.user_id and active;
  if not found then raise exception 'login_link_invalid'; end if;
  update rdv_login_requests set used_at = now() where id = r.id;
  v_tok := encode(extensions.gen_random_bytes(32), 'hex');
  insert into rdv_sessions (user_id, token_hash, expires_at) values (u.id, _rdv_hash(v_tok), now() + interval '7 days');
  update rdv_admins set last_seen_at = now() where id = u.id;
  return jsonb_build_object('token', v_tok, 'name', u.name);
end $$;

create or replace function public.rdv_a_logout(p_token text) returns boolean
language plpgsql volatile security definer set search_path = public as $$
begin
  delete from rdv_sessions where token_hash = _rdv_hash(p_token);
  return true;
end $$;
