-- Pushmeldingen voor het beheer en het bezorgportaal (webapp op het beginscherm, ook iPhone).
-- Alles is aanvullend: bestaande tabellen en gegevens blijven ongewijzigd.
-- Opzet: triggers zetten een melding in mtf_push_outbox en roepen de serverfunctie mtf-push aan,
-- die de melding naar de aangemelde apparaten stuurt. Zolang niemand meldingen aan heeft staan, gebeurt er niets.

-- Aangemelde apparaten. Eén rij per apparaat (endpoint); prefs = welke soorten meldingen aan staan.
create table if not exists public.mtf_push_subscriptions(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  prefs jsonb not null default '{}'::jsonb,
  device text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_ok_at timestamptz,
  fails integer not null default 0);
create index if not exists mtf_push_subscriptions_user_idx on public.mtf_push_subscriptions(user_id);

-- Wachtrij met te versturen meldingen.
create table if not exists public.mtf_push_outbox(
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  location text not null,
  category text not null,
  user_id uuid,              -- alleen voor deze persoon (taak, rit); leeg = iedereen met het juiste recht
  title text not null,
  body text not null default '',
  tag text,
  status text not null default 'pending',   -- pending, bezig, sent, geen, mislukt
  attempts integer not null default 0,
  claimed_at timestamptz,
  sent_at timestamptz,
  result jsonb);
create index if not exists mtf_push_outbox_open_idx on public.mtf_push_outbox(created_at) where status in ('pending','bezig');
create index if not exists mtf_push_outbox_tag_idx on public.mtf_push_outbox(tag);

-- Instellingen van de pushdienst (sleutelpaar van de website, stand van de inbox-controle).
create table if not exists public.mtf_push_config(
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now());

-- Geen policies: alleen de serverfuncties (servicesleutel) kunnen erbij.
alter table public.mtf_push_subscriptions enable row level security;
alter table public.mtf_push_outbox enable row level security;
alter table public.mtf_push_config enable row level security;
revoke all on public.mtf_push_subscriptions, public.mtf_push_outbox, public.mtf_push_config from anon, authenticated;
grant all on public.mtf_push_subscriptions, public.mtf_push_outbox, public.mtf_push_config to service_role;

-- Roept de serverfunctie aan (na het vastleggen van de wijziging, via pg_net).
create or replace function public.mtf_push_kick(p_actie text default 'verwerk') returns void
language plpgsql security definer set search_path = '' as $$
declare sleutel text;
begin
  select decrypted_secret into sleutel from vault.decrypted_secrets where name = 'mtf_service_role_key' limit 1;
  if sleutel is null then return; end if;
  perform net.http_post(
    url := 'https://uywydquzvdbpfjjrwsbt.supabase.co/functions/v1/mtf-push',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || sleutel),
    body := jsonb_build_object('actie', p_actie));
end $$;

-- Zet één melding klaar. Mag nooit een bestelling of statuswijziging blokkeren.
create or replace function public.mtf_push_queue(p_location text, p_category text, p_user uuid, p_title text, p_body text, p_tag text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.mtf_push_subscriptions) then return; end if;
  insert into public.mtf_push_outbox(location, category, user_id, title, body, tag)
  values (p_location, p_category, p_user, left(p_title, 120), left(coalesce(p_body, ''), 300), p_tag);
  perform public.mtf_push_kick('verwerk');
exception when others then
  raise warning 'mtf_push_queue: %', sqlerrm;
end $$;

-- De wachtrij uitlezen: pakt openstaande meldingen en markeert ze als bezig, zodat twee aanroepen nooit dezelfde melding sturen.
create or replace function public.mtf_push_claim(p_max integer default 40) returns setof public.mtf_push_outbox
language plpgsql security definer set search_path = '' as $$
begin
  -- Te oud om nog nuttig te zijn.
  update public.mtf_push_outbox set status = 'mislukt', result = jsonb_build_object('reden', 'verlopen')
   where status in ('pending','bezig') and created_at < now() - interval '30 minutes';
  return query
  update public.mtf_push_outbox o set status = 'bezig', attempts = o.attempts + 1, claimed_at = now()
   where o.id in (
     select x.id from public.mtf_push_outbox x
      where (x.status = 'pending' or (x.status = 'bezig' and x.claimed_at < now() - interval '2 minutes')) and x.attempts < 3
      order by x.id limit p_max for update skip locked)
  returning o.*;
end $$;

revoke all on function public.mtf_push_kick(text), public.mtf_push_queue(text,text,uuid,text,text,text), public.mtf_push_claim(integer) from public, anon, authenticated;
grant execute on function public.mtf_push_claim(integer) to service_role;

-- Bestellingen: nieuwe bestelling, betaling, annulering, bezorging en ritten voor de bezorger.
create or replace function public.mtf_push_order() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  loc text := case tg_table_schema when 'mtf_ob' then 'oud-beijerland' else 'spijkenisse' end;
  nr text; bedrag text; wanneer text; vandaag date := (now() at time zone 'Europe/Amsterdam')::date;
  naam text; adres text; regel text; open_status boolean;
begin
  nr := case when loc = 'oud-beijerland' then 'MTFOB' || lpad(new.order_number::text, 5, '0')
             when new.order_number between 1 and 999 then 'MTF00284' || lpad(new.order_number::text, 3, '0')
             else new.order_number::text end;
  bedrag := '€ ' || replace(to_char(coalesce(new.total, 0), 'FM999990.00'), '.', ',');
  wanneer := case when new.requested_date = vandaag then 'vandaag' when new.requested_date = vandaag + 1 then 'morgen'
                  else to_char(new.requested_date, 'DD-MM') end || coalesce(' ' || to_char(new.requested_time, 'HH24:MI'), '');
  naam := split_part(btrim(coalesce(new.customer_name, '')), ' ', 1);
  adres := nullif(btrim(concat_ws(', ', nullif(btrim(coalesce(new.address, '')), ''), nullif(btrim(coalesce(new.city, '')), ''))), '');
  regel := concat_ws(' · ', new.method || ' ' || wanneer, bedrag, nullif(naam, ''));
  open_status := new.status in ('Nieuw','In bereiding','Klaar','Onderweg');

  if tg_op = 'INSERT' then
    perform public.mtf_push_queue(loc, 'bestelling', null, 'Nieuwe bestelling ' || nr,
      concat_ws(' · ', regel, case when new.payment ilike 'online%' and new.online_payment_state is distinct from 'paid' then 'wacht op online betaling' else new.payment end),
      'bestelling-' || new.id);
    return new;
  end if;

  if new.online_payment_state is distinct from old.online_payment_state then
    if new.online_payment_state = 'paid' then
      perform public.mtf_push_queue(loc, 'betaling', null, 'Betaling ontvangen · ' || nr, concat_ws(' · ', bedrag, 'online betaald', nullif(naam, '')), 'betaling-' || new.id);
    elsif new.online_payment_state in ('failed','expired','canceled') then
      perform public.mtf_push_queue(loc, 'betaling', null, 'Betaling mislukt · ' || nr, concat_ws(' · ', bedrag, 'online betaling niet gelukt', nullif(naam, '')), 'betaling-' || new.id);
    end if;
  end if;

  if new.status is distinct from old.status then
    if new.status = 'Geannuleerd' then
      perform public.mtf_push_queue(loc, 'annulering', null, 'Bestelling geannuleerd · ' || nr, regel, 'status-' || new.id);
      if new.driver_id is not null and new.method = 'Bezorgen' then
        perform public.mtf_push_queue(loc, 'rit', new.driver_id, 'Rit vervallen · ' || nr, concat_ws(' · ', 'Deze bestelling is geannuleerd', adres), 'rit-' || new.id);
      end if;
    elsif new.status = 'Onderweg' and new.method = 'Bezorgen' then
      perform public.mtf_push_queue(loc, 'bezorging', null, 'Bezorger onderweg · ' || nr, concat_ws(' · ', 'Naar ' || coalesce(adres, 'de klant'), nullif(naam, '')), 'status-' || new.id);
    elsif new.status = 'Bezorgd' and new.method = 'Bezorgen' then
      perform public.mtf_push_queue(loc, 'bezorging', null, 'Afgeleverd · ' || nr, concat_ws(' · ', adres, bedrag, nullif(naam, '')), 'status-' || new.id);
    elsif new.status = 'Klaar' and new.method = 'Bezorgen' and new.driver_id is not null then
      perform public.mtf_push_queue(loc, 'rit', new.driver_id, 'Bestelling staat klaar · ' || nr, concat_ws(' · ', adres, wanneer), 'rit-' || new.id);
    end if;
  end if;

  if new.driver_id is distinct from old.driver_id and new.method = 'Bezorgen' and open_status then
    if new.driver_id is not null then
      perform public.mtf_push_queue(loc, 'rit', new.driver_id, 'Nieuwe rit voor jou · ' || nr, concat_ws(' · ', adres, wanneer, new.status), 'rit-' || new.id);
    end if;
    if old.driver_id is not null then
      perform public.mtf_push_queue(loc, 'rit', old.driver_id, 'Rit gewijzigd · ' || nr, 'Deze bestelling is niet meer aan jou toegewezen', 'rit-' || new.id);
    end if;
  end if;
  return new;
exception when others then
  raise warning 'mtf_push_order: %', sqlerrm;
  return new;
end $$;

-- Taken: melding voor wie de taak krijgt toegewezen (niet voor de maker zelf, en één keer per taak).
create or replace function public.mtf_push_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  loc text := case tg_table_schema when 'mtf_ob' then 'oud-beijerland' else 'spijkenisse' end;
  t record; label text := 'taak-' || new.task_id || '-' || new.user_id;
begin
  if exists (select 1 from public.mtf_push_outbox where tag = label) then return new; end if;
  execute format('select title, deadline, created_by::text as maker, status from %I.mtf_tasks where id = $1', tg_table_schema) into t using new.task_id;
  if t.title is null or t.maker is not distinct from new.user_id::text or t.status in ('Afgerond','Geannuleerd') then return new; end if;
  perform public.mtf_push_queue(loc, 'taak', new.user_id, 'Nieuwe taak voor jou', concat_ws(' · ', t.title, 'deadline ' || to_char(t.deadline, 'DD-MM')), label);
  return new;
exception when others then
  raise warning 'mtf_push_task: %', sqlerrm;
  return new;
end $$;

-- Magazijn: melding zodra een artikel op of onder de minimumvoorraad komt.
create or replace function public.mtf_push_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare loc text := case tg_table_schema when 'mtf_ob' then 'oud-beijerland' else 'spijkenisse' end;
begin
  if new.active and coalesce(new.minimum, 0) > 0 and new.quantity <= new.minimum and old.quantity > old.minimum then
    perform public.mtf_push_queue(loc, 'voorraad', null, 'Voorraad laag: ' || new.name,
      'Nog ' || trim(to_char(new.quantity, 'FM999990.###'), '.') || ' ' || coalesce(new.unit, '') || ' · minimum ' || trim(to_char(new.minimum, 'FM999990.###'), '.'), 'voorraad-' || new.id);
  end if;
  return new;
exception when others then
  raise warning 'mtf_push_stock: %', sqlerrm;
  return new;
end $$;

revoke all on function public.mtf_push_order(), public.mtf_push_task(), public.mtf_push_stock() from public, anon, authenticated;

do $$
declare s text;
begin
  foreach s in array array['public','mtf_ob'] loop
    execute format('drop trigger if exists mtf_push_order on %I.orders', s);
    execute format('create trigger mtf_push_order after insert or update of status, driver_id, online_payment_state on %I.orders for each row execute function public.mtf_push_order()', s);
    execute format('drop trigger if exists mtf_push_task on %I.mtf_task_assignees', s);
    execute format('create trigger mtf_push_task after insert on %I.mtf_task_assignees for each row execute function public.mtf_push_task()', s);
    execute format('drop trigger if exists mtf_push_stock on %I.mtf_stock', s);
    execute format('create trigger mtf_push_stock after update of quantity on %I.mtf_stock for each row execute function public.mtf_push_stock()', s);
  end loop;
end $$;

-- Vangnet en inbox-controle: elke 2 minuten. Doet alleen iets als er apparaten zijn aangemeld.
select cron.unschedule('mtf-push-tik') where exists (select 1 from cron.job where jobname = 'mtf-push-tik');
select cron.schedule('mtf-push-tik', '*/2 * * * *', $cron$
  select public.mtf_push_kick('tik') where exists (select 1 from public.mtf_push_subscriptions);
  delete from public.mtf_push_outbox where created_at < now() - interval '14 days';
$cron$);
