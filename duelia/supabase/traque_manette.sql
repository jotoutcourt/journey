-- Mode manette : traque_view indique si une télé reliée affiche la partie
CREATE OR REPLACE FUNCTION public.traque_view(p_game uuid, p_pid uuid)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
declare g traque_games; d jsonb; me int; idx int; it jsonb; q jsonb;
begin
  select * into g from traque_games where id = p_game;
  if not found then return null; end if;
  select seat into me from traque_players where game_id = p_game and player_id = p_pid;
  if me is null and g.host <> p_pid then return null; end if;
  d := g.data;
  if g.phase = 'intro' then
    d := d - 'items' || jsonb_build_object('count', jsonb_array_length(g.data -> 'items'), 'topic', g.data -> 'items' -> 0 ->> 'topic',
      'left_ms', greatest(0, floor(extract(epoch from (g.deadline - now())) * 1000))::int);
  elsif g.phase = 'quiz' then
    idx := (d ->> 'idx')::int; it := d -> 'items' -> idx;
    q := g.pool -> (it ->> 'topic') -> ((it ->> 'qi')::int);
    d := d - 'items' - case when (d ->> 'reveal')::boolean then '' else 'typed' end || jsonb_build_object(
      'count', jsonb_array_length(g.data -> 'items'),
      'topic', it ->> 'topic',
      'q', q ->> 'q', 'o', q -> 'o', 'write', tq_writable(p_game),
      'c', case when (d ->> 'reveal')::boolean then q -> 'c' end,
      'removed', d -> 'jokers' -> (me::text || ':' || idx),
      -- pendant la question, on ne voit que qui a répondu, pas quoi
      'ans', case when (d ->> 'reveal')::boolean then d -> 'ans'
        else (select coalesce(jsonb_object_agg(k, case when k = me::text then v else to_jsonb(array(select case when e = 'null'::jsonb then null else 'x' end from jsonb_array_elements(v) e)) end), '{}'::jsonb)
              from jsonb_each(d -> 'ans') kv(k, v)) end,
      'left_ms', greatest(0, floor(extract(epoch from (g.deadline - now())) * 1000))::int);
  else
    if g.phase = 'pick' then d := d - 'box'; end if;
    if g.phase = 'cannon' then d := d - 'guns'; end if;
    d := d || jsonb_build_object('left_ms', case when g.deadline is null then null else greatest(0, floor(extract(epoch from (g.deadline - now())) * 1000))::int end);
  end if;
  return json_build_object(
    'id', g.id, 'status', g.status, 'host', g.host = p_pid, 'me', me, 'turn', g.turn, 'round', g.round, 'phase', g.phase, 'data', d,
    'treasure', g.treasure, 'winner', g.winner, 'board', g.board, 'topics', g.topics, 'log', g.log, 'version', g.version,
    'pause', g.pause, 'back', g.back,
    -- une télé reliée et allumée : les téléphones passent en mode manette
    'tv', exists (select 1 from traque_tv where game_id = p_game and seen_at > now() - interval '10 seconds'), 'paused_at', g.paused_at, 'map', g.map, 'flood', g.flood,
    'reacts', (select coalesce(json_agg(json_build_object('id', id, 'seat', seat, 'e', emoji) order by id), '[]'::json)
      from traque_reactions where game_id = p_game and at > now() - interval '4 seconds'),
    'players', (select coalesce(json_agg(json_build_object('seat', seat, 'name', name, 'avatar', avatar, 'photo', photo, 'status', status, 'bot', bot,
        'player_id', player_id, 'pawn', pawn,
        -- au salon, les spécialités des adversaires restent secrètes (on ne voit que leur nombre)
        'topics', case when g.status = 'lobby' and seat is distinct from me and player_id is not null then (select coalesce(jsonb_agg('{}'::jsonb), '[]'::jsonb) from jsonb_array_elements(topics)) else topics end, 'pos', pos, 'pearls', pearls, 'items', items, 'skip', skip, 'bubble', bubble, 'ghost', ghost, 'stats', stats, 'reward', reward,
        'online', case when player_id is null then true else (select last_seen > now() - interval '70 seconds' from players where id = player_id) end) order by seat), '[]'::json)
      from traque_players where game_id = p_game and status <> 'declined'));
end $function$

;
