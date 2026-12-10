-- La télé suit le joueur qui l'a reliée : s'il quitte sa partie (ou si elle est annulée / finie)
-- et rejoint une autre partie, la télé bascule toute seule dessus.
alter table public.traque_tv add column if not exists linked_by uuid;

create or replace function public.tv_link(p_code text, p_game uuid) returns boolean language plpgsql security definer set search_path = public as $$
declare pid uuid := current_player();
begin
  if pid is null then raise exception 'aucun joueur'; end if;
  if not exists (select 1 from traque_players where game_id = p_game and player_id = pid and status = 'joined')
    and not exists (select 1 from traque_games where id = p_game and host = pid) then raise exception 'Tu ne fais pas partie de cette partie'; end if;
  update traque_tv set game_id = p_game, linked_by = pid, seen_at = now() where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  if not found then raise exception 'Code télé introuvable, vérifie le code affiché sur la télé'; end if;
  return true;
end $$;

create or replace function public.tv_view(p_code text) returns json language plpgsql security definer set search_path = public as $$
declare t traque_tv; g traque_games; nxt uuid; v jsonb;
begin
  select * into t from traque_tv where code = upper(p_code);
  if not found then return json_build_object('missing', true); end if;
  update traque_tv set seen_at = now() where code = t.code;
  if t.linked_by is not null then
    select * into g from traque_games where id = t.game_id;
    if t.game_id is null or g.status in ('cancelled', 'done')
      or not exists (select 1 from traque_players where game_id = t.game_id and player_id = t.linked_by and status = 'joined') then
      select x.id into nxt from traque_games x join traque_players p on p.game_id = x.id
        where p.player_id = t.linked_by and p.status = 'joined' and x.status in ('lobby', 'playing', 'paused')
          and x.id is distinct from t.game_id and x.created_at > now() - interval '1 day'
        order by x.created_at desc limit 1;
      if nxt is not null then update traque_tv set game_id = nxt where code = t.code; t.game_id := nxt; end if;
    end if;
  end if;
  if t.game_id is null then return json_build_object('waiting', true); end if;
  perform tq_pause_expire(t.game_id);
  perform traque_tick(t.game_id);
  v := traque_view(t.game_id, null)::jsonb;
  -- au salon, la version ne bouge pas quand quelqu'un est invité, arrive ou choisit son pion :
  -- on fabrique une version à partir des joueurs pour que la télé se rafraîchisse
  if v ->> 'status' in ('lobby', 'paused') then
    v := jsonb_set(v, '{version}', to_jsonb(1000000 + abs(hashtext(coalesce(v -> 'players', '[]'::jsonb)::text || (v ->> 'version')))));
  end if;
  return v::json;
end $$;

revoke all on function public.tv_link(text, uuid), public.tv_view(text) from public;
grant execute on function public.tv_view(text) to anon, authenticated;
grant execute on function public.tv_link(text, uuid) to authenticated;
