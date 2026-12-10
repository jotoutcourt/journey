-- Mode télé : la télé affiche le plateau d'une Traque, les joueurs répondent sur leur téléphone.
-- La télé (sans compte) obtient un code à 4 caractères ; un joueur de la partie le saisit pour la relier.
create table if not exists public.traque_tv (
  code text primary key,
  game_id uuid references public.traque_games(id) on delete set null,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
alter table public.traque_tv enable row level security;

create or replace function public.tv_new() returns text language plpgsql security definer set search_path = public as $$
declare c text; abc text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  delete from traque_tv where seen_at < now() - interval '2 days';
  loop
    c := (select string_agg(substr(abc, 1 + floor(random() * 32)::int, 1), '') from generate_series(1, 4));
    exit when not exists (select 1 from traque_tv where code = c);
  end loop;
  insert into traque_tv (code) values (c);
  return c;
end $$;

create or replace function public.tv_link(p_code text, p_game uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare pid uuid := current_player();
begin
  if pid is null then raise exception 'aucun joueur'; end if;
  if not exists (select 1 from traque_players where game_id = p_game and player_id = pid and status = 'joined')
    and not exists (select 1 from traque_games where id = p_game and host = pid) then raise exception 'Tu ne fais pas partie de cette partie'; end if;
  update traque_tv set game_id = p_game, seen_at = now() where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'Code télé introuvable, vérifie le code affiché sur la télé'; end if;
  return true;
end $$;

-- Vue spectateur (aucun siège : on ne voit que ce que voit un joueur qui regarde)
create or replace function public.tv_view(p_code text) returns json language plpgsql security definer set search_path = public as $$
declare t traque_tv;
begin
  select * into t from traque_tv where code = upper(p_code);
  if not found then return json_build_object('missing', true); end if;
  update traque_tv set seen_at = now() where code = t.code;
  if t.game_id is null then return json_build_object('waiting', true); end if;
  perform tq_pause_expire(t.game_id);
  perform traque_tick(t.game_id);
  return traque_view(t.game_id, null);
end $$;

revoke all on function public.tv_new(), public.tv_link(text, uuid), public.tv_view(text) from public;
grant execute on function public.tv_new(), public.tv_view(text) to anon, authenticated;
grant execute on function public.tv_link(text, uuid) to authenticated;
