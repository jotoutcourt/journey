-- Calendrier de l'Avent 2026 : une case par jour du 1er au 24 décembre (heure de Paris).
-- Rattrapage libre : toutes les cases jusqu'au jour J sont ouvrables. Récompenses décidées par le serveur.

alter table public.wallet_log drop constraint if exists wallet_log_reason_check;
alter table public.wallet_log add constraint wallet_log_reason_check check (reason in
  ('butin', 'bonus_jour', 'parfait', 'achat', 'cadeau', 'mise', 'gain_duel', 'remboursement', 'mission', 'traque', 'avent'));

alter table public.topic_unlocks drop constraint if exists topic_unlocks_how_check;
alter table public.topic_unlocks add constraint topic_unlocks_how_check check (how in ('achat', 'ancien', 'depart', 'avent'));

create table if not exists public.advent_claims (
  player_id uuid not null references public.players (id) on delete cascade,
  day int not null check (day between 1 and 24),
  created_at timestamptz not null default now(),
  primary key (player_id, day)
);
alter table public.advent_claims enable row level security;
revoke all on public.advent_claims from anon, authenticated;

-- Contenu des cases : { lingots } / { topic } / { decor } / { pawn } (combinables)
create or replace function public.advent_reward(p_day int) returns jsonb language sql immutable as $$
  select case p_day
    when 1 then '{"topic":"noel"}'
    when 2 then '{"lingots":5}'
    when 3 then '{"decor":"noel"}'
    when 4 then '{"lingots":5}'
    when 5 then '{"lingots":8}'
    when 6 then '{"pawn":"noel-1"}'
    when 7 then '{"lingots":8}'
    when 8 then '{"lingots":10}'
    when 9 then '{"lingots":10}'
    when 10 then '{"lingots":10}'
    when 11 then '{"lingots":12}'
    when 12 then '{"pawn":"noel-2"}'
    when 13 then '{"lingots":12}'
    when 14 then '{"lingots":15}'
    when 15 then '{"lingots":15}'
    when 16 then '{"lingots":15}'
    when 17 then '{"lingots":20}'
    when 18 then '{"pawn":"noel-3"}'
    when 19 then '{"lingots":20}'
    when 20 then '{"lingots":20}'
    when 21 then '{"lingots":25}'
    when 22 then '{"lingots":25}'
    when 23 then '{"lingots":30}'
    when 24 then '{"pawn":"noel-4","lingots":50}'
  end::jsonb
$$;

-- Dernier jour ouvrable : 0 avant le lancement (2 décembre 2026 à 21 h, sauf pour les admins), le jour du mois en décembre,
-- 24 ensuite (jusqu'au 6 janvier)
create or replace function public.advent_today() returns int language sql stable security definer set search_path = public as $$
  select case
    when (now() at time zone 'Europe/Paris') < '2026-12-02 21:00' and not coalesce(is_app_admin(), false) then 0
    when (now() at time zone 'Europe/Paris') < '2026-12-01' then 0
    when (now() at time zone 'Europe/Paris') < '2026-12-25' then extract(day from now() at time zone 'Europe/Paris')::int
    when (now() at time zone 'Europe/Paris') < '2027-01-07' then 24
    else -1 end
$$;

create or replace function public.advent_state() returns json language plpgsql security definer set search_path = public as $$
declare pid uuid := current_player();
begin
  if pid is null then return null; end if;
  return json_build_object('today', advent_today(),
    'claimed', coalesce((select json_agg(day order by day) from advent_claims where player_id = pid), '[]'::json));
end $$;

create or replace function public.advent_open(p_day int) returns json language plpgsql security definer set search_path = public as $$
declare pid uuid := current_player(); r jsonb := advent_reward(p_day); t int := advent_today();
begin
  if pid is null then raise exception 'aucun joueur'; end if;
  if p_day is null or p_day < 1 or p_day > 24 or p_day > t then raise exception 'case pas encore ouvrable'; end if;
  insert into advent_claims (player_id, day) values (pid, p_day) on conflict do nothing;
  if not found then raise exception 'case déjà ouverte'; end if;
  if r ? 'lingots' then perform wallet_credit(pid, (r->>'lingots')::int, 'avent', null); end if;
  if r ? 'topic' then insert into topic_unlocks (player_id, topic_id, how) values (pid, r->>'topic', 'avent') on conflict do nothing; end if;
  if r ? 'pawn' then insert into pawn_unlocks (player_id, pawn_id) values (pid, r->>'pawn') on conflict do nothing; end if;
  return json_build_object('day', p_day, 'reward', r, 'state', advent_state(), 'wallet', get_wallet(),
    'unlocks', get_unlocks(), 'pawns', my_pawns());
end $$;

revoke all on function public.advent_reward(int), public.advent_today() from public, anon;
revoke all on function public.advent_state(), public.advent_open(int) from public, anon;
grant execute on function public.advent_reward(int), public.advent_today(), public.advent_state(), public.advent_open(int) to authenticated;
