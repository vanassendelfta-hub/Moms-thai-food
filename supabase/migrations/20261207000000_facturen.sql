-- Facturen in het beheer: factuur maken, betaalvoorwaarden (aanbetaling + restant) en betalen met iDEAL via Mollie.
-- Alles is aanvullend: bestaande tabellen en gegevens blijven ongewijzigd.
-- De tabellen zijn alleen bereikbaar via de serverfunctie mtf-facturen (servicesleutel); geen rechtstreekse toegang voor de browser.

-- Bedrijfsgegevens op de factuur en de nummering. Altijd precies één rij.
create table if not exists public.mtf_factuur_instellingen(
  id integer primary key default 1 check (id = 1),
  bedrijfsnaam text not null default 'Mom''s Thai Food',
  adres text not null default '',
  postcode_plaats text not null default '',
  kvk text not null default '',
  btw_nummer text not null default '',
  kor boolean not null default false,            -- kleineondernemersregeling: factuur zonder btw
  iban text not null default '',
  iban_tnv text not null default '',
  email text not null default 'info@momsthaifood.nl',
  telefoon text not null default '',
  website text not null default 'www.momsthaifood.nl',
  prefix text not null default 'F',
  volgnummer integer not null default 1 check (volgnummer >= 1),
  btw_standaard numeric(4,1) not null default 9,
  voettekst text not null default '',
  updated_at timestamptz not null default now());
insert into public.mtf_factuur_instellingen(id, adres, postcode_plaats, kvk)
values (1, 'Winston Churchilllaan', '3202 GN Spijkenisse', '98349511')
on conflict (id) do nothing;

create table if not exists public.mtf_facturen(
  id uuid primary key default gen_random_uuid(),
  nummer text unique,                             -- leeg zolang het een concept is
  status text not null default 'concept' check (status in ('concept','open','betaald','geannuleerd')),
  token text not null unique default (replace(gen_random_uuid()::text,'-','') || replace(gen_random_uuid()::text,'-','')),
  klant_naam text not null default '',
  klant_bedrijf text not null default '',
  klant_email text not null default '',
  klant_telefoon text not null default '',
  klant_adres text not null default '',
  klant_postcode_plaats text not null default '',
  referentie text not null default '',
  omschrijving text not null default '',
  factuurdatum date not null default (now() at time zone 'Europe/Amsterdam')::date,
  leverdatum date,
  regels jsonb not null default '[]'::jsonb,      -- [{omschrijving, aantal, prijs (per stuk, incl. btw), btw}]
  opmerking text not null default '',
  totaal numeric(10,2) not null default 0,
  afzender jsonb,                                 -- bedrijfsgegevens zoals ze waren toen de factuur definitief werd
  aangemaakt_door text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  definitief_op timestamptz,
  verstuurd_op timestamptz,
  verstuurd_naar text);
create index if not exists mtf_facturen_created_idx on public.mtf_facturen(created_at desc);

-- Betaaltermijnen: bijvoorbeeld "Aanbetaling 50%" en "Restant 50%". Elke termijn heeft een eigen iDEAL-betaling.
create table if not exists public.mtf_factuur_termijnen(
  id uuid primary key default gen_random_uuid(),
  factuur_id uuid not null references public.mtf_facturen(id) on delete cascade,
  volgorde integer not null default 1,
  omschrijving text not null,
  procent numeric(5,2) not null check (procent > 0 and procent <= 100),
  bedrag numeric(10,2) not null check (bedrag >= 0),
  vervaldatum date,
  status text not null default 'open' check (status in ('open','betaald')),
  betaald_op timestamptz,
  betaald_via text,
  mollie_id text,
  mollie_status text);
create index if not exists mtf_factuur_termijnen_factuur_idx on public.mtf_factuur_termijnen(factuur_id, volgorde);
create index if not exists mtf_factuur_termijnen_mollie_idx on public.mtf_factuur_termijnen(mollie_id);

alter table public.mtf_factuur_instellingen enable row level security;
alter table public.mtf_facturen enable row level security;
alter table public.mtf_factuur_termijnen enable row level security;

-- Factuur definitief maken: geeft het eerstvolgende nummer uit (doorlopend, zonder gaten) en zet de status op open.
create or replace function public.mtf_factuur_definitief(p_id uuid, p_afzender jsonb) returns text
language plpgsql security definer set search_path = public as $$
declare f public.mtf_facturen; s record; n text;
begin
  select * into f from public.mtf_facturen where id = p_id for update;
  if not found then raise exception 'Factuur niet gevonden'; end if;
  if f.nummer is not null then return f.nummer; end if;
  update public.mtf_factuur_instellingen set volgnummer = volgnummer + 1, updated_at = now() where id = 1
    returning prefix, volgnummer - 1 as nr into s;
  n := s.prefix || to_char(f.factuurdatum, 'YYYY') || '-' || lpad(s.nr::text, 4, '0');
  update public.mtf_facturen set nummer = n, status = 'open', definitief_op = now(), updated_at = now(), afzender = p_afzender where id = p_id;
  return n;
end $$;
revoke all on function public.mtf_factuur_definitief(uuid, jsonb) from public, anon, authenticated;
