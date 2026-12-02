-- Plateau 2 « L'Épave du Léviathan » : choix du plateau (réservé aux admins pour l'instant), 66 cases,
-- cases canon / écoutille / cale / équipage fantôme / voie d'eau, boss aux 3 yeux, abordage tous les 5 tours.
alter table public.traque_games add column if not exists map text not null default 'recif';
alter table public.traque_games drop constraint if exists traque_games_map_check;
alter table public.traque_games add constraint traque_games_map_check check (map in ('recif', 'epave'));
alter table public.traque_games add column if not exists flood jsonb not null default '{}'::jsonb;
alter table public.traque_games add column if not exists boarded int not null default 0;

create or replace function public.am_admin() returns boolean language sql stable security definer set search_path = public as $$ select coalesce(is_app_admin(), false) $$;
revoke all on function public.am_admin() from public, anon;
grant execute on function public.am_admin() to authenticated;

-- nombre de cases du plateau de la partie (départ et antre compris)
create or replace function public.tq_cells(p_game uuid) returns int language sql stable as $$
  select coalesce(jsonb_array_length(board), 83) from traque_games where id = p_game
$$;

create or replace function public.tq_item_cost(k text) returns integer language sql immutable as $$
  select case k when 'double' then 6 when 'ancre' then 5 when 'joker' then 4 when 'vol' then 5 when 'echange' then 8 when 'harpon' then 7 when 'cle' then 5 end
$$;

create or replace function public.set_traque_map(p_game uuid, p_map text) returns json language plpgsql security definer set search_path = public as $$
declare pid uuid := current_player();
begin
  if p_map not in ('recif', 'epave') then raise exception 'plateau inconnu'; end if;
  if p_map <> 'recif' and not coalesce(is_app_admin(), false) then raise exception 'plateau pas encore disponible'; end if;
  update traque_games set map = p_map, version = version + 1 where id = p_game and host = pid and status = 'lobby';
  return traque_view(p_game, pid);
end $$;
revoke all on function public.set_traque_map(uuid, text) from public, anon;
grant execute on function public.set_traque_map(uuid, text) to authenticated;

-- Plateau de l'épave : départ (0), 64 cases, antre du Léviathan (65) ; boutiques devant les 2 échoppes (25 et 44)
create or replace function public.tq_board_epave(specs text[], gen text[]) returns jsonb language plpgsql as $$
declare types text[]; cells jsonb; i int; t text; n int := 0;
begin
  types := array_fill('general'::text, array[62]);
  -- beaucoup d'action : 56 cases spéciales sur 62, dont 7 propres à l'épave (grappin, rhum, ancre, mutinerie, courant, sirène, poisson-lanterne)
  types := array[]::text[]
    || array_fill('spec'::text, array[8]) || array_fill('truce'::text, array[4]) || array_fill('chest'::text, array[3]) || array_fill('cargo'::text, array[5])
    || array_fill('cannon'::text, array[4]) || array_fill('hatch'::text, array[4]) || array_fill('hold'::text, array[3]) || array_fill('crew'::text, array[3])
    || array_fill('leak'::text, array[3]) || array_fill('tentacle'::text, array[2]) || array_fill('cursed'::text, array[2])
    || array_fill('grapple'::text, array[2]) || array_fill('rum'::text, array[3]) || array_fill('anchor'::text, array[2]) || array_fill('mutiny'::text, array[2])
    || array_fill('current'::text, array[2]) || array_fill('siren'::text, array[2]) || array_fill('lantern'::text, array[2]);
  types := types || array_fill('general'::text, array[62 - cardinality(types)]);
  select array_agg(x order by random()) into types from unnest(types) x;
  cells := jsonb_build_array(jsonb_build_object('t', 'start'));
  for i in 1 .. 64 loop
    if i in (25, 44) then
      cells := cells || jsonb_build_array(jsonb_build_object('t', 'shop', 'k', case when i = 25 then 0 else 2 end,
        'items', (select jsonb_agg(x) from (select x from unnest(array['double', 'ancre', 'joker', 'vol', 'echange', 'cle']) x order by random() limit 3) z)));
      continue;
    end if;
    t := types[1]; types := types[2:];
    if t = 'spec' then
      cells := cells || jsonb_build_array(jsonb_build_object('t', 'spec', 'topic', specs[1 + (n % cardinality(specs))])); n := n + 1;
    elsif t = 'general' then
      cells := cells || jsonb_build_array(jsonb_build_object('t', t, 'topic', gen[1 + floor(random() * cardinality(gen))::int]));
    else cells := cells || jsonb_build_array(jsonb_build_object('t', t)); end if;
  end loop;
  return cells || jsonb_build_array(jsonb_build_object('t', 'lair'));
end $$;

-- Reprend le tour du joueur courant (après un abordage)
create or replace function public.tq_resume_turn(p_game uuid) returns void language plpgsql as $$
declare g traque_games; s traque_players;
begin
  select * into g from traque_games where id = p_game;
  select * into s from traque_players where game_id = p_game and seat = g.turn;
  update traque_games set phase = case when s.ghost then 'haunt' else 'roll' end,
    data = case when s.ghost then jsonb_build_object('seat', g.turn) else '{}'::jsonb end,
    deadline = now() + make_interval(secs => case when s.bot is not null or s.status = 'left' then 2 else tq_const('roll') end),
    version = version + 1 where id = p_game;
end $$;

-- Canon : le tireur choisit sa cible (temps écoulé ou robot : le joueur en tête)
create or replace function public.tq_aim(p_game uuid, p_target int) returns void language plpgsql as $$
declare g traque_games; s int; tg int;
begin
  select * into g from traque_games where id = p_game;
  if g.phase <> 'aim' then return; end if;
  s := (g.data ->> 'seat')::int;
  select seat into tg from traque_players where game_id = p_game and seat = p_target and seat <> s and not ghost and status in ('joined', 'bot', 'left');
  if tg is null then
    select seat into tg from traque_players where game_id = p_game and seat <> s and not ghost and status in ('joined', 'bot', 'left') order by pos desc, random() limit 1;
  end if;
  if tg is null then perform tq_event(p_game, '💣 Le canon tire dans le vide…', '{}'::jsonb); return; end if;
  -- 3 canons fermés : 1, 2 ou 3 boulets (un dé par boulet)
  update traque_games set phase = 'cannon', data = jsonb_build_object('seat', s, 'target', tg,
      'guns', (select jsonb_agg(x order by random()) from unnest(array[1, 2, 3]) x)),
    deadline = now() + make_interval(secs => case when (select bot is not null or status = 'left' from traque_players where game_id = p_game and seat = s) then 2 else 15 end),
    version = version + 1 where id = p_game;
  perform tq_log(p_game, '💣 ' || tq_name(p_game, s) || ' vise ' || tq_name(p_game, tg) || ' : quel canon va-t-il choisir ?');
end $$;

create or replace function public.tq_fire(p_game uuid, p_choice int) returns void language plpgsql as $$
declare g traque_games; s int; tg int; n int; dice jsonb := '[]'::jsonb; tot int := 0; k int; d int;
begin
  select * into g from traque_games where id = p_game;
  if g.phase <> 'cannon' then return; end if;
  s := (g.data ->> 'seat')::int; tg := (g.data ->> 'target')::int;
  n := (g.data -> 'guns' ->> greatest(0, least(2, coalesce(p_choice, 0))))::int;
  for k in 1 .. n loop d := 1 + floor(random() * 6)::int; dice := dice || to_jsonb(d); tot := tot + d; end loop;
  perform tq_shift(p_game, tg, -tot);
  perform tq_event(p_game, '💣 ' || tq_name(p_game, s) || ' tire ' || n || ' boulet' || case when n > 1 then 's' else '' end || ' sur ' || tq_name(p_game, tg)
    || ' : ' || (select string_agg(x, ' + ') from jsonb_array_elements_text(dice) x) || ' = ' || tot || ' case' || case when tot > 1 then 's' else '' end || ' en arrière !',
    jsonb_build_object('cannon', true, 'volley', dice, 'balls', n, 'move', -tot, 'seat', tg, 'by', s, 'guns', g.data -> 'guns', 'pick', p_choice));
  -- le temps de voir rouler chaque dé et reculer la cible
  update traque_games set deadline = now() + make_interval(secs => 3 + 2 * n + tot * 0.2) where id = p_game;
end $$;
create or replace function public.traque_fire(p_game uuid, p_choice int) returns json language plpgsql security definer set search_path = public as $$
declare s int := tq_my_seat(p_game); g traque_games;
begin
  select * into g from traque_games where id = p_game for update;
  if g.phase = 'cannon' and (g.data ->> 'seat')::int = s then perform tq_fire(p_game, p_choice); end if;
  perform traque_tick(p_game);
  return traque_view(p_game, current_player());
end $$;
revoke all on function public.traque_fire(uuid, int) from public, anon;
grant execute on function public.traque_fire(uuid, int) to authenticated;
create or replace function public.traque_aim(p_game uuid, p_target int) returns json language plpgsql security definer set search_path = public as $$
declare s int := tq_my_seat(p_game); g traque_games;
begin
  select * into g from traque_games where id = p_game for update;
  if g.phase = 'aim' and (g.data ->> 'seat')::int = s then perform tq_aim(p_game, p_target); end if;
  perform traque_tick(p_game);
  return traque_view(p_game, current_player());
end $$;

-- Équipage fantôme : les autres votent (avancer ou reculer de 2), majorité ; égalité : au hasard
create or replace function public.tq_crew_done(p_game uuid) returns void language plpgsql as $$
declare g traque_games; s int; up int; dn int; n int;
begin
  select * into g from traque_games where id = p_game;
  if g.phase <> 'vote' then return; end if;
  s := (g.data ->> 'seat')::int;
  select count(*) filter (where v::boolean), count(*) filter (where not v::boolean) into up, dn from jsonb_each_text(g.data -> 'votes') e(k, v);
  n := case when up > dn then 2 when dn > up then -2 when random() < 0.5 then 2 else -2 end;
  if tq_shift(p_game, s, n) >= tq_cells(p_game) - 1 then perform tq_final(p_game, s); return; end if;
  perform tq_event(p_game, '👻 L''équipage fantôme a voté (' || up || ' pour, ' || dn || ' contre) : ' || tq_name(p_game, s)
    || case when n > 0 then ' avance de 2 cases !' else ' recule de 2 cases !' end, jsonb_build_object('crew', true, 'move', n, 'seat', s, 'up', up, 'down', dn));
end $$;
create or replace function public.traque_vote(p_game uuid, p_up boolean) returns json language plpgsql security definer set search_path = public as $$
declare s int := tq_my_seat(p_game); g traque_games;
begin
  select * into g from traque_games where id = p_game for update;
  if g.phase = 'vote' and s is not null and s <> (g.data ->> 'seat')::int and not (g.data -> 'votes' ? s::text) then
    update traque_games set data = jsonb_set(data, array['votes', s::text], to_jsonb(p_up)), version = version + 1 where id = p_game;
  end if;
  perform traque_tick(p_game);
  return traque_view(p_game, current_player());
end $$;
revoke all on function public.traque_aim(uuid, int), public.traque_vote(uuid, boolean) from public, anon;
grant execute on function public.traque_aim(uuid, int), public.traque_vote(uuid, boolean) to authenticated;

CREATE OR REPLACE FUNCTION public.tq_land(p_game uuid, p_seat integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; me traque_players; cell jsonb; typ text; other int; owner int; topic text; n int; ev text; r float; tps text[]; t2 text;
begin
  select * into g from traque_games where id = p_game;
  select * into me from traque_players where game_id = p_game and seat = p_seat;
  if me.pos >= tq_cells(p_game) - 1 then perform tq_final(p_game, p_seat); return; end if;
  cell := g.board -> me.pos; typ := cell ->> 't'; topic := cell ->> 'topic';
  -- Deux joueurs sur la même case : duel
  select seat into other from traque_players where game_id = p_game and seat <> p_seat and pos = me.pos and me.pos > 0
    and status in ('joined', 'bot', 'left') and not ghost order by random() limit 1;
  if other is not null then
    perform tq_log(p_game, '⚔️ ' || me.name || ' rejoint ' || tq_name(p_game, other) || ' : duel !');
    perform tq_quiz(p_game, 'duel', array[p_seat, other],
      array[coalesce(topic, tq_general(p_game)), coalesce(topic, tq_general(p_game)), coalesce(topic, tq_general(p_game))],
      jsonb_build_object('a', p_seat, 'b', other, 'topic', topic));
    return;
  end if;
  if typ = 'general' then
    perform tq_quiz(p_game, 'solo', array[p_seat], array[topic], jsonb_build_object('reason', 'general'));
  elsif typ = 'spec' then
    if exists (select 1 from jsonb_array_elements(me.topics) x where x ->> 'id' = topic) then
      perform tq_quiz(p_game, 'solo', array[p_seat], array[topic], jsonb_build_object('reason', 'own'), true);
    else
      select seat into owner from traque_players p, jsonb_array_elements(p.topics) x
        where p.game_id = p_game and p.seat <> p_seat and x ->> 'id' = topic order by random() limit 1;
      if owner is null then
        perform tq_quiz(p_game, 'solo', array[p_seat], array[topic], jsonb_build_object('reason', 'general'));
      else
        perform tq_log(p_game, '⚔️ ' || me.name || ' entre sur le territoire de ' || tq_name(p_game, owner) || ' : duel !');
        perform tq_quiz(p_game, 'duel', array[p_seat, owner], array[topic, topic, topic], jsonb_build_object('a', p_seat, 'b', owner, 'topic', topic));
      end if;
    end if;
  elsif typ = 'shortcut' then
    perform tq_quiz(p_game, 'solo', array[p_seat], array[coalesce(topic, tq_general(p_game))], jsonb_build_object('reason', 'shortcut'), true);
  elsif typ = 'truce' then
    perform tq_log(p_game, '🤝 Trêve ! Tout le monde remplit le trésor ensemble.');
    perform tq_quiz(p_game, 'truce', (select array_agg(seat order by seat) from traque_players where game_id = p_game and status in ('joined', 'bot', 'left')),
      array[tq_general(p_game), tq_general(p_game), tq_general(p_game), tq_general(p_game), tq_general(p_game)], jsonb_build_object('t0', g.treasure));
  elsif typ = 'chest' then
    n := 3 + floor(random() * 5)::int;
    update traque_players set pearls = pearls + n where game_id = p_game and seat = p_seat;
    perform tq_stat(p_game, p_seat, 'chest', n);
    perform tq_event(p_game, '💰 ' || me.name || ' trouve un coffre : +' || n || ' perles', jsonb_build_object('pearls', n, 'seat', p_seat));
  elsif typ = 'current' then
    n := case when random() < 0.5 then 2 else -2 end;
    perform tq_shift(p_game, p_seat, n);
    perform tq_event(p_game, '🌊 Un courant emporte ' || me.name || (case when n > 0 then ' de 2 cases en avant' else ' de 2 cases en arrière' end),
      jsonb_build_object('move', n, 'seat', p_seat));
  elsif typ = 'tentacle' then
    r := random();
    if r < 0.3 then
      update traque_players set pos = greatest(0, pos - 2) where game_id = p_game and seat <> p_seat;
      ev := '🐙 Un tentacule balaie le plateau : tous les autres reculent de 2 cases !';
    elsif r < 0.55 then
      select seat into other from traque_players where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost order by random() limit 1;
      if other is not null then
        update traque_players t set pos = case when t.seat = p_seat then o.pos else me.pos end
        from (select pos from traque_players where game_id = p_game and seat = other) o
        where t.game_id = p_game and t.seat in (p_seat, other);
        ev := '🐙 Un tentacule échange ' || me.name || ' et ' || tq_name(p_game, other) || ' !';
      else ev := '🐙 Le tentacule rate sa cible.'; end if;
    elsif r < 0.8 then
      update traque_players set skip = skip + 1 where game_id = p_game and seat = p_seat;
      ev := '🐙 Un tentacule attrape ' || me.name || ' : il passe son prochain tour.';
    else
      perform tq_shift(p_game, p_seat, 3);
      ev := '🐙 Le Kraken éternue : ' || me.name || ' est projeté de 3 cases en avant !';
    end if;
    perform tq_event(p_game, ev, jsonb_build_object('tentacle', true));
  elsif typ = 'shark' then
    if me.items ? 'harpon' then
      update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'harpon' order by ord limit 1),
        pearls = pearls + 3 where game_id = p_game and seat = p_seat;
      perform tq_event(p_game, '🔱 ' || me.name || ' repousse le requin d''un coup de harpon : +3 perles !', jsonb_build_object('harpon', true, 'seat', p_seat));
    else
      -- 2 questions difficiles dans les spécialités des adversaires : une seule bonne réponse suffit
      select array_agg(t) into tps from (select x ->> 'id' t from traque_players p, jsonb_array_elements(p.topics) x
        where p.game_id = p_game and p.seat <> p_seat and x ? 'id' and g.pool ? (x ->> 'id') order by random() limit 2) z;
      while coalesce(cardinality(tps), 0) < 2 loop tps := coalesce(tps, '{}'::text[]) || tq_general(p_game); end loop;
      perform tq_log(p_game, '🦈 Un requin fonce sur ' || me.name || ' !');
      perform tq_quiz(p_game, 'solo', array[p_seat], tps, jsonb_build_object('reason', 'shark'), true);
    end if;
  elsif typ = 'crab' then
    -- Crabe farceur : échange de place avec un joueur tiré au hasard
    select seat into other from traque_players where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost order by random() limit 1;
    if other is not null then
      update traque_players t set pos = case when t.seat = p_seat then o.pos else me.pos end
      from (select pos from traque_players where game_id = p_game and seat = other) o
      where t.game_id = p_game and t.seat in (p_seat, other);
      update traque_games set board = jsonb_set(board, array[me.pos::text], jsonb_build_object('t', 'general', 'topic', tq_general(p_game))) where id = p_game;
      perform tq_event(p_game, '🦀 Le crabe farceur pince ' || me.name || ' et l''échange de place avec ' || tq_name(p_game, other) || ' !', jsonb_build_object('crab', true, 'seat', p_seat, 'other', other));
    else perform tq_event(p_game, '🦀 Le crabe farceur cherche quelqu''un à pincer… personne !', '{}'::jsonb); end if;
  elsif typ = 'bubble' then
    update traque_players set bubble = true where game_id = p_game and seat = p_seat;
    perform tq_event(p_game, '🫧 ' || me.name || ' est pris dans une bulle : son prochain dé comptera double, sans arrêt en boutique !', jsonb_build_object('bubble', true, 'seat', p_seat));
  elsif typ = 'puffer' then
    -- Poisson-ballon (une seule fois) : +2 perles pour les autres, -2 pour le joueur
    update traque_players set pearls = pearls + 2 where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left');
    update traque_players set pearls = greatest(0, pearls - 2) where game_id = p_game and seat = p_seat;
    update traque_games set board = jsonb_set(board, array[me.pos::text], jsonb_build_object('t', 'general', 'topic', tq_general(p_game))) where id = p_game;
    perform tq_event(p_game, '🐡 Le poisson-ballon explose ! Tout le monde gagne 2 perles… sauf ' || me.name || ', qui en perd 2.', jsonb_build_object('puffer', true, 'seat', p_seat));
  elsif typ = 'whirl' then
    -- Tourbillon (une seule fois) : tous les pions sont mélangés
    with a as (select seat, pos, row_number() over (order by seat) rn from traque_players where game_id = p_game and status in ('joined', 'bot', 'left') and not ghost),
         b as (select pos, row_number() over (order by random()) rn from a)
    update traque_players t set pos = b.pos from a join b using (rn) where t.game_id = p_game and t.seat = a.seat;
    update traque_games set board = jsonb_set(board, array[me.pos::text], jsonb_build_object('t', 'general', 'topic', tq_general(p_game))) where id = p_game;
    perform tq_event(p_game, '🌀 ' || me.name || ' déclenche un tourbillon : tous les pions sont mélangés !', jsonb_build_object('whirl', true));
  elsif typ = 'cursed' then
    -- Coffre maudit : 3 coffres fermés, à choisir
    update traque_games set phase = 'pick',
      data = jsonb_build_object('seat', p_seat, 'cell', me.pos, 'box', (select jsonb_agg(x order by random()) from unnest(array['pearls', 'item', 'tentacle']) x)),
      deadline = now() + make_interval(secs => case when me.bot is not null or me.status = 'left' then 2 else 15 end), version = version + 1
    where id = p_game;
    perform tq_log(p_game, '🎁 ' || me.name || ' tombe sur le coffre maudit : trois coffres, un seul choix…');
  elsif typ = 'cannon' then
    update traque_games set phase = 'aim', data = jsonb_build_object('seat', p_seat, 'cell', me.pos),
      deadline = now() + make_interval(secs => case when me.bot is not null or me.status = 'left' then 2 else 15 end), version = version + 1 where id = p_game;
    perform tq_log(p_game, '💣 ' || me.name || ' charge le canon… qui va prendre le boulet ?');
  elsif typ = 'hatch' then
    n := case when random() < 0.5 then 6 else -6 end;
    if tq_shift(p_game, p_seat, n) >= tq_cells(p_game) - 1 then perform tq_final(p_game, p_seat); return; end if;
    perform tq_event(p_game, '🪜 ' || me.name || ' ouvre l''écoutille… pile ou face : ' || case when n > 0 then 'il monte d''un pont, +6 cases !' else 'il dégringole d''un pont, -6 cases !' end,
      jsonb_build_object('hatch', true, 'move', n, 'seat', p_seat));
  elsif typ = 'hold' then
    if me.items ? 'cle' then
      update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'cle' order by ord limit 1)
        where game_id = p_game and seat = p_seat;
      if random() < 0.5 then
        update traque_players set pearls = pearls + 10 where game_id = p_game and seat = p_seat;
        perform tq_event(p_game, '🗝️ ' || me.name || ' ouvre la cale verrouillée : un coffre de 10 perles !', jsonb_build_object('pearls', 10, 'seat', p_seat, 'hold', true));
      else
        t2 := (array['echange', 'double', 'ancre'])[1 + floor(random() * 3)::int];
        update traque_players set items = items || to_jsonb(t2) where game_id = p_game and seat = p_seat;
        perform tq_event(p_game, '🗝️ ' || me.name || ' ouvre la cale verrouillée : un objet rare l''attendait !', jsonb_build_object('item', t2, 'seat', p_seat, 'hold', true));
      end if;
    else
      perform tq_event(p_game, '🔒 La cale est verrouillée… ' || me.name || ' n''a pas de clé (on en trouve en boutique).', jsonb_build_object('hold', false));
    end if;
  elsif typ = 'crew' then
    update traque_games set phase = 'vote', data = jsonb_build_object('seat', p_seat, 'cell', me.pos, 'votes', '{}'::jsonb),
      deadline = now() + interval '15 seconds', version = version + 1 where id = p_game;
    perform tq_log(p_game, '👻 L''équipage fantôme surgit : les autres votent pour faire avancer ou reculer ' || me.name || ' !');
  elsif typ = 'grapple' then
    -- Grappin : le joueur juste devant (10 cases max) est ramené sur ta case → duel
    select seat into other from traque_players where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost
      and pos > me.pos and pos <= me.pos + 10 order by pos, random() limit 1;
    if other is null then
      perform tq_event(p_game, '🪝 ' || me.name || ' lance le grappin… personne à portée !', jsonb_build_object('grapple', false));
    else
      update traque_players set pos = me.pos, updated_at = now() where game_id = p_game and seat = other;
      perform tq_log(p_game, '🪝 ' || me.name || ' harponne ' || tq_name(p_game, other) || ' et le ramène sur sa case : duel !');
      perform tq_quiz(p_game, 'duel', array[p_seat, other], array[tq_general(p_game), tq_general(p_game), tq_general(p_game)], jsonb_build_object('a', p_seat, 'b', other, 'topic', null));
    end if;
  elsif typ = 'rum' then
    perform tq_event(p_game, '🍺 ' || me.name || ' vide un tonneau de rhum et titube… il rejoue !', jsonb_build_object('rum', true, 'seat', p_seat, 'resume', true));
  elsif typ = 'anchor' then
    -- l'ancre tombe sur le meneur ; si c'est toi qui mènes, sur ton poursuivant le plus proche
    select seat into other from traque_players where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost order by pos desc, random() limit 1;
    if other is null then perform tq_event(p_game, '⚓ L''ancre tombe dans le vide.', '{}'::jsonb);
    else
      ev := case when (select pos from traque_players where game_id = p_game and seat = other) > me.pos then 'le meneur' else 'son poursuivant' end;
      update traque_players set skip = skip + 1 where game_id = p_game and seat = other;
      perform tq_event(p_game, '⚓ ' || me.name || ' jette l''ancre sur ' || tq_name(p_game, other) || ', ' || ev || ' : il passe son prochain tour !', jsonb_build_object('anchor', true, 'seat', other, 'by', p_seat));
    end if;
  elsif typ = 'mutiny' then
    -- Mutinerie : chaque pion prend la place du joueur suivant
    with a as (select seat, pos, row_number() over (order by seat) rn, count(*) over () n from traque_players
               where game_id = p_game and status in ('joined', 'bot', 'left') and not ghost)
    update traque_players t set pos = b.pos from a join a b on b.rn = (a.rn % a.n) + 1 where t.game_id = p_game and t.seat = a.seat;
    perform tq_event(p_game, '🔄 Mutinerie déclenchée par ' || me.name || ' ! Chaque pion prend la place du joueur suivant.', jsonb_build_object('mutiny', true));
  elsif typ = 'siren' then
    select string_agg(name, ', '), count(*) into ev, n from traque_players where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost
      and pos > me.pos and pos <= me.pos + 6;
    if n = 0 then perform tq_event(p_game, '🧜 La sirène chante pour ' || me.name || '… mais personne ne l''entend.', jsonb_build_object('siren', false));
    else
      update traque_players set pos = me.pos, updated_at = now() where game_id = p_game and seat <> p_seat and status in ('joined', 'bot', 'left') and not ghost
        and pos > me.pos and pos <= me.pos + 6;
      perform tq_event(p_game, '🧜 Le chant de la sirène ensorcelle ' || ev || ' : ramené' || case when n > 1 then 's' else '' end || ' sur la case de ' || me.name || ' !', jsonb_build_object('siren', true, 'seat', p_seat));
    end if;
  elsif typ = 'lantern' then
    -- Poisson-lanterne : jusqu'à la prochaine case spéciale (8 cases max), dont on déclenche l'effet
    select min(i) into n from generate_series(me.pos + 1, least(me.pos + 8, tq_cells(p_game) - 2)) i
      where g.board -> i ->> 't' not in ('general', 'lantern', 'shop', 'start', 'lair');
    if n is null then perform tq_event(p_game, '🐟 Le poisson-lanterne éclaire le chemin… rien d''intéressant devant.', jsonb_build_object('lantern', false));
    else
      update traque_players set pos = n, updated_at = now() where game_id = p_game and seat = p_seat;
      perform tq_log(p_game, '🐟 Le poisson-lanterne guide ' || me.name || ' jusqu''à la case ' || n || ' !');
      perform tq_land(p_game, p_seat);
    end if;
  elsif typ = 'cargo' then
    n := 3 + floor(random() * 4)::int;
    update traque_games set treasure = treasure + n where id = p_game;
    perform tq_event(p_game, '📦 ' || me.name || ' récupère une cargaison : +' || n || ' lingots dans le trésor !',
      jsonb_build_object('gold', n, 'treasure', g.treasure + n, 'cargo', true, 'seat', p_seat));
  elsif typ = 'leak' then
    n := coalesce((g.flood ->> me.pos::text)::int, 0);
    perform tq_event(p_game, '💧 ' || me.name || ' s''arrête sur une voie d''eau (niveau ' || n || '/3). Au 3e niveau, tout ce qui est dessus coule de 5 cases !',
      jsonb_build_object('leak', n, 'seat', p_seat));
  else
    perform tq_event(p_game, me.name || ' se repose.', '{}'::jsonb);
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.tq_roll(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; me traque_players; d1 int; d2 int := 0; tot int; np int; shop int;
begin
  select * into g from traque_games where id = p_game;
  if g.phase <> 'roll' then return; end if;
  select * into me from traque_players where game_id = p_game and seat = g.turn;
  d1 := 1 + floor(random() * 6)::int;
  if coalesce((g.data ->> 'double')::boolean, false) then d2 := 1 + floor(random() * 6)::int; end if;
  tot := d1 + d2;
  if me.bubble then tot := tot * 2; update traque_players set bubble = false where game_id = p_game and seat = g.turn; end if;
  np := least(tq_cells(p_game) - 1, me.pos + tot);
  if not me.bubble then
    select min(i) into shop from generate_series(me.pos + 1, np) i where g.board -> i ->> 't' = 'shop';
  end if;
  update traque_players set pos = coalesce(shop, np), updated_at = now() where game_id = p_game and seat = g.turn;
  perform tq_log(p_game, '🎲 ' || me.name || ' fait ' || tot || case when d2 > 0 then ' (' || d1 || ' + ' || d2 || ')' else '' end || case when me.bubble then ' : la bulle double le dé ! 🫧' else '' end);
  update traque_games set phase = 'show', data = jsonb_build_object('dice', jsonb_build_array(d1) || case when d2 > 0 then jsonb_build_array(d2) else '[]'::jsonb end,
    'from', me.pos, 'to', coalesce(shop, np), 'seat', g.turn) || case when g.data ? 'flash' then jsonb_build_object('flash', g.data -> 'flash') else '{}'::jsonb end || case when shop is not null then jsonb_build_object('shop', shop, 'rest', np - shop) else '{}'::jsonb end,
    deadline = now() + make_interval(secs => tq_const('show')), version = version + 1 where id = p_game;
end $function$;

CREATE OR REPLACE FUNCTION public.tq_shift(p_game uuid, p_seat integer, p_delta integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
declare np int;
begin
  update traque_players set pos = greatest(0, least(tq_cells(p_game) - 1, pos + p_delta)), updated_at = now()
  where game_id = p_game and seat = p_seat returning pos into np;
  if p_delta < 0 then perform tq_stat(p_game, p_seat, 'back', -p_delta); end if;
  return np;
end $function$;

CREATE OR REPLACE FUNCTION public.tq_final(p_game uuid, p_seat integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare tps text[];
begin
  select coalesce(array_agg(x ->> 'id'), '{}') into tps from traque_players, jsonb_array_elements(topics) x where game_id = p_game and seat = p_seat;
  while cardinality(tps) < 5 loop tps := tps || tq_general(p_game); end loop;
  if (select map from traque_games where id = p_game) = 'epave' then
    while cardinality(tps) < 6 loop tps := tps || tq_general(p_game); end loop;
    perform tq_log(p_game, '🐉 ' || tq_name(p_game, p_seat) || ' affronte le Léviathan : 3 yeux à crever !');
    perform tq_quiz(p_game, 'final', array[p_seat], tps[1:6], jsonb_build_object('boss', 'leviathan'), false);
    return;
  end if;
  perform tq_log(p_game, '🐙 ' || tq_name(p_game, p_seat) || ' entre dans l''antre du Kraken !');
  perform tq_quiz(p_game, 'final', array[p_seat], tps[1:5], '{}'::jsonb, false);
end $function$;

CREATE OR REPLACE FUNCTION public.tq_quiz_done(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; d jsonb; kind text; s int; ok int; okb int; ta int; tb int; a int; b int; win int; lose int; n int; i int; seat_ int; nm text; reason text;
begin
  select * into g from traque_games where id = p_game;
  d := g.data; kind := d ->> 'kind';
  if kind = 'solo' then
    s := (d -> 'seats' ->> 0)::int; nm := tq_name(p_game, s); reason := d -> 'ctx' ->> 'reason';
    ok := case when (d -> 'ans' -> s::text -> 0 ->> 0)::int = (g.pool -> (d -> 'items' -> 0 ->> 'topic') -> ((d -> 'items' -> 0 ->> 'qi')::int) ->> 'c')::int then 1 else 0 end;
    if reason = 'general' then
      if ok = 1 then update traque_players set pearls = pearls + 2 where game_id = p_game and seat = s;
        perform tq_event(p_game, '✅ ' || nm || ' répond juste : +2 perles', jsonb_build_object('pearls', 2, 'seat', s));
      else perform tq_shift(p_game, s, -1);
        perform tq_event(p_game, '❌ ' || nm || ' se trompe et recule d''une case', jsonb_build_object('move', -1, 'seat', s)); end if;
    elsif reason = 'own' then
      if ok = 1 then update traque_players set pearls = pearls + 3 where game_id = p_game and seat = s;
        if tq_shift(p_game, s, 3) >= tq_cells(p_game) - 1 then perform tq_final(p_game, s); return; end if;
        perform tq_event(p_game, '⭐ ' || nm || ' brille dans sa spécialité : +3 cases et +3 perles', jsonb_build_object('move', 3, 'seat', s));
      else perform tq_event(p_game, '😬 ' || nm || ' rate une question de sa propre spécialité…', '{}'::jsonb); end if;
    elsif reason = 'shark' then
      ok := 0;
      for i in 0 .. jsonb_array_length(d -> 'items') - 1 loop
        if (d -> 'ans' -> s::text -> i ->> 0)::int = (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int then ok := ok + 1; end if;
      end loop;
      if ok >= 1 then
        perform tq_stat(p_game, s, 'shark_ok');
        perform tq_event(p_game, '🦈 ' || nm || ' échappe au requin (' || ok || '/2) !', jsonb_build_object('shark', 'escape', 'seat', s));
      else
        update traque_players set ghost = true, bubble = false, skip = 0 where game_id = p_game and seat = s;
        perform tq_stat(p_game, s, 'eaten');
        if not exists (select 1 from traque_players where game_id = p_game and not ghost and status in ('joined', 'bot', 'left')) then
          -- plus personne en vie : le Kraken garde son trésor, chacun convertit ses perles
          update traque_players set reward = pearls / 10 where game_id = p_game;
          perform wallet_credit(player_id, pearls / 10, 'traque', null) from traque_players where game_id = p_game and player_id is not null and bot is null and pearls >= 10;
          perform tq_log(p_game, '🦈 Le requin dévore ' || nm || '… plus personne ne peut battre le Kraken !');
          update traque_games set status = 'done', phase = 'done', winner = null, deadline = null, version = version + 1 where id = p_game;
          return;
        end if;
        perform tq_event(p_game, '🦈 Le requin dévore ' || nm || ' ! Il devient un fantôme 👻 : il ne peut plus gagner, mais il hantera les autres.', jsonb_build_object('shark', 'eaten', 'seat', s));
      end if;
    elsif reason = 'shortcut' then
      if ok = 1 then
        if tq_shift(p_game, s, 5) >= tq_cells(p_game) - 1 then perform tq_final(p_game, s); return; end if;
        perform tq_event(p_game, '🚪 ' || nm || ' emprunte le raccourci : +5 cases !', jsonb_build_object('move', 5, 'seat', s));
      else perform tq_event(p_game, '🚪 Raccourci raté pour ' || nm || '.', '{}'::jsonb); end if;
    end if;
  elsif kind = 'duel' then
    a := (d -> 'ctx' ->> 'a')::int; b := (d -> 'ctx' ->> 'b')::int; ok := 0; okb := 0; ta := 0; tb := 0;
    for i in 0 .. jsonb_array_length(d -> 'items') - 1 loop
      n := (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int;
      -- départage : seul le temps des BONNES réponses compte
      if (d -> 'ans' -> a::text -> i ->> 0)::int = n then ok := ok + 1; ta := ta + coalesce((d -> 'ans' -> a::text -> i ->> 1)::int, 15000); end if;
      if (d -> 'ans' -> b::text -> i ->> 0)::int = n then okb := okb + 1; tb := tb + coalesce((d -> 'ans' -> b::text -> i ->> 1)::int, 15000); end if;
    end loop;
    if ok = okb and (ok = 0 or ta = tb) then
      perform tq_event(p_game, '🤝 Match nul ' || ok || '–' || okb || ' entre ' || tq_name(p_game, a) || ' et ' || tq_name(p_game, b) || ' : personne ne bouge.', '{}'::jsonb);
      return;
    end if;
    if ok > okb or (ok = okb and ta < tb) then win := a; lose := b; else win := b; lose := a; end if;
    update traque_players set pearls = pearls + 3 where game_id = p_game and seat = win;
    perform tq_stat(p_game, win, 'duel_won'); perform tq_stat(p_game, lose, 'duel_lost');
    perform tq_log(p_game, '⚔️ ' || tq_name(p_game, win) || ' gagne le duel ' || greatest(ok, okb) || '–' || least(ok, okb) || case when ok = okb then ' au temps' else '' end || ' (+3 perles)');
    update traque_games set phase = 'duelroll', data = jsonb_build_object('winner', win, 'loser', lose, 'score', jsonb_build_array(greatest(ok, okb), least(ok, okb)), 'tie', ok = okb, 'a', a, 'b', b),
      deadline = now() + make_interval(secs => case when (select bot is not null or status = 'left' from traque_players where game_id = p_game and seat = win) then 4 else 17 end),
      version = version + 1 where id = p_game;
  elsif kind = 'truce' then
    n := g.treasure - coalesce((d -> 'ctx' ->> 't0')::int, g.treasure);
    perform tq_event(p_game, '🤝 Fin de la trêve : +' || n || ' lingot' || case when n > 1 then 's' else '' end || ' récolté' || case when n > 1 then 's' else '' end || ' ! Le trésor contient ' || g.treasure || ' lingots.',
      jsonb_build_object('treasure', g.treasure, 'gold', n));
  elsif kind = 'boarding' then
    n := coalesce((d -> 'ctx' ->> 't0')::int, g.treasure) - g.treasure;
    perform tq_event(p_game, '🏴‍☠️ Les pirates repartent avec ' || n || ' lingot' || case when n > 1 then 's' else '' end || ' du trésor ! Il en reste ' || g.treasure || '.',
      jsonb_build_object('treasure', g.treasure, 'stolen', n, 'resume', true));
  elsif kind = 'final' and d -> 'ctx' ->> 'boss' = 'leviathan' then
    s := (d -> 'seats' ->> 0)::int; ok := 3;
    for i in 0 .. jsonb_array_length(d -> 'items') - 1 loop
      if (d -> 'ans' -> s::text -> i ->> 0)::int = (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int then ok := ok - 1;
      else ok := least(3, ok + 1); end if;
      exit when ok = 0;
    end loop;
    if ok = 0 then perform tq_finish(p_game, s);
    else
      perform tq_shift(p_game, s, -6);
      perform tq_event(p_game, '🐉 Le Léviathan garde ' || ok || case when ok > 1 then ' yeux ouverts' else ' œil ouvert' end || ' et recrache ' || tq_name(p_game, s) || ' : 6 cases en arrière !', jsonb_build_object('move', -6, 'seat', s));
    end if;
  elsif kind = 'final' then
    s := (d -> 'seats' ->> 0)::int; ok := 0;
    for i in 0 .. jsonb_array_length(d -> 'items') - 1 loop
      if (d -> 'ans' -> s::text -> i ->> 0)::int = (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int then ok := ok + 1; end if;
    end loop;
    if ok >= 4 then perform tq_finish(p_game, s);
    else
      perform tq_shift(p_game, s, -6);
      perform tq_event(p_game, '🐙 Le Kraken recrache ' || tq_name(p_game, s) || ' (' || ok || '/5) : 6 cases en arrière !', jsonb_build_object('move', -6, 'seat', s));
    end if;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION public.tq_next(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; nxt int; s record; tries int := 0; opos int; wrapped boolean := false; k text; lvl int; sunk text;
begin
  select * into g from traque_games where id = p_game;
  nxt := g.turn;
  loop
    tries := tries + 1;
    -- ordre de jeu tiré au dé en début de partie (sinon, ordre des places)
    opos := coalesce((select o.i from jsonb_array_elements_text(coalesce(g.turn_order, '[]'::jsonb)) with ordinality o(v, i) where o.v::int = nxt), 0);
    select p.seat into nxt from traque_players p
      left join jsonb_array_elements_text(coalesce(g.turn_order, '[]'::jsonb)) with ordinality o(v, i) on o.v::int = p.seat
      where p.game_id = p_game and p.status in ('joined', 'bot', 'left') and coalesce(o.i, 100 + p.seat) > case when g.turn_order is null then 100 + nxt else opos end
      order by coalesce(o.i, 100 + p.seat) limit 1;
    if nxt is null then
      select p.seat into nxt from traque_players p
        left join jsonb_array_elements_text(coalesce(g.turn_order, '[]'::jsonb)) with ordinality o(v, i) on o.v::int = p.seat
        where p.game_id = p_game and p.status in ('joined', 'bot', 'left') order by coalesce(o.i, 100 + p.seat) limit 1;
      update traque_games set round = round + 1 where id = p_game; wrapped := true;
    end if;
    select * into s from traque_players where game_id = p_game and seat = nxt;
    if s.skip > 0 and tries < 8 then
      update traque_players set skip = skip - 1 where game_id = p_game and seat = nxt;
      perform tq_log(p_game, '⚓ ' || s.name || ' est bloqué et passe son tour.');
    else exit; end if;
  end loop;
  update traque_games set turn = nxt, phase = case when s.ghost then 'haunt' else 'roll' end,
    data = case when s.ghost then jsonb_build_object('seat', nxt) else '{}'::jsonb end,
    deadline = now() + make_interval(secs => case when s.bot is not null or s.status = 'left' then 2 else tq_const('roll') end),
    version = version + 1 where id = p_game;
  -- Épave : à chaque tour de table, les voies d'eau montent ; tous les 5 tours, abordage !
  if wrapped and g.map = 'epave' then
    for k in select x::text from generate_series(1, jsonb_array_length(g.board) - 2) x where g.board -> x ->> 't' = 'leak' loop
      lvl := coalesce((g.flood ->> k)::int, 0) + 1;
      if lvl >= 3 then
        select string_agg(name, ', ') into sunk from traque_players where game_id = p_game and pos = k::int and status in ('joined', 'bot', 'left');
        update traque_players set pos = greatest(0, pos - 5) where game_id = p_game and pos = k::int and status in ('joined', 'bot', 'left');
        perform tq_log(p_game, '💧 La voie d''eau case ' || k || ' déborde' || coalesce(' : ' || sunk || ' coule de 5 cases !', ' !'));
        lvl := 0;
      end if;
      g.flood := jsonb_set(g.flood, array[k], to_jsonb(lvl));
    end loop;
    update traque_games set flood = g.flood where id = p_game;
    if (g.round + 1) % 5 = 0 and g.boarded < g.round + 1 then
      update traque_games set boarded = g.round + 1 where id = p_game;
      perform tq_log(p_game, '🏴‍☠️ Abordage ! Des pirates attaquent l''épave : chaque mauvaise réponse leur laisse 1 lingot du trésor.');
      perform tq_quiz(p_game, 'boarding', (select array_agg(seat order by seat) from traque_players where game_id = p_game and status in ('joined', 'bot', 'left')),
        array[tq_general(p_game), tq_general(p_game), tq_general(p_game)], jsonb_build_object('t0', (select treasure from traque_games where id = p_game)));
      return;
    end if;
  end if;
  perform tq_pause_check(p_game);
end $function$;

CREATE OR REPLACE FUNCTION public.traque_tick(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; d jsonb; s record; idx int; all_in boolean; n int; c int; ok int; lvl float; steps int := 0; item jsonb; leader record; due boolean;
begin
  loop
    steps := steps + 1; exit when steps > 12;
    select * into g from traque_games where id = p_game for update;
    exit when not found or g.status <> 'playing';
    d := g.data; due := g.deadline is not null and now() >= g.deadline;

    if g.phase = 'roll' then
      select * into s from traque_players where game_id = p_game and seat = g.turn;
      if s.bot is not null and now() >= g.deadline - interval '1 second' then
        -- petite stratégie des robots : bloquer ou rattraper le meneur
        select * into leader from traque_players where game_id = p_game and seat <> s.seat and status in ('joined', 'bot', 'left') and not ghost order by pos desc limit 1;
        if leader.seat is not null and leader.pos - s.pos >= 12 and s.items ? 'echange' and random() < 0.6 then
          update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'echange' order by ord limit 1) where game_id = p_game and seat = s.seat;
          update traque_players t set pos = case when t.seat = s.seat then leader.pos else s.pos end where t.game_id = p_game and t.seat in (s.seat, leader.seat);
          perform tq_flash(p_game, 'echange', s.seat, leader.seat, '🔄 ' || s.name || ' échange sa place avec ' || leader.name || ' !');
        elsif leader.seat is not null and leader.pos > s.pos and s.items ? 'ancre' and random() < 0.5 then
          update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'ancre' order by ord limit 1) where game_id = p_game and seat = s.seat;
          update traque_players set skip = skip + 1 where game_id = p_game and seat = leader.seat;
          perform tq_flash(p_game, 'ancre', s.seat, leader.seat, '⚓ ' || s.name || ' jette une ancre sur ' || leader.name || ' : tour suivant passé !');
        elsif s.items ? 'double' and random() < 0.6 then
          update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'double' order by ord limit 1) where game_id = p_game and seat = s.seat;
          update traque_games set data = data || '{"double": true}'::jsonb where id = p_game;
          perform tq_flash(p_game, 'double', s.seat, null, '🎲 ' || s.name || ' sort le double dé !');
        end if;
        perform tq_roll(p_game);
      elsif due then perform tq_roll(p_game);
      else exit; end if;

    elsif g.phase = 'show' then
      exit when not due;
      if d ? 'shop' then
        select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
        perform tq_log(p_game, '🏪 ' || s.name || ' s''arrête à la boutique' || case when (d ->> 'rest')::int = 0 then ' (pile dessus : un objet à moitié prix !)' else '' end);
        update traque_games set phase = 'shop', data = jsonb_build_object('seat', s.seat, 'cell', (d ->> 'shop')::int, 'rest', (d ->> 'rest')::int,
            'discount', (d ->> 'rest')::int = 0),
          deadline = now() + make_interval(secs => case when s.bot is not null or s.status = 'left' then 2 else 15 end), version = version + 1 where id = p_game;
      else
        perform tq_land(p_game, (d ->> 'seat')::int);
      end if;

    elsif g.phase = 'shop' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
      if s.bot is not null and now() >= g.deadline - interval '1 second' then
        -- le robot achète ce qu'il peut, en commençant par les objets les plus utiles
        for item in select x from jsonb_array_elements(g.board -> (d ->> 'cell')::int -> 'items') x
          order by array_position(array['"harpon"', '"echange"', '"ancre"', '"double"', '"vol"', '"joker"'], x::text) loop
          begin perform tq_shop_buy(p_game, s.seat, item #>> '{}'); exception when others then null; end;
        end loop;
        perform tq_shop_leave(p_game);
      elsif due then perform tq_shop_leave(p_game);
      else exit; end if;

    elsif g.phase = 'haunt' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
      -- robot ou temps écoulé : on hante le joueur en tête
      if (s.bot is not null and now() >= g.deadline - interval '1 second') or due then perform tq_haunt(p_game, -1);
      else exit; end if;

    elsif g.phase = 'aim' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
      if (s.bot is not null and now() >= g.deadline - interval '1 second') or due then perform tq_aim(p_game, -1);
      else exit; end if;

    elsif g.phase = 'cannon' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
      if (s.bot is not null and now() >= g.deadline - interval '1 second') or due then perform tq_fire(p_game, floor(random() * 3)::int);
      else exit; end if;

    elsif g.phase = 'vote' then
      -- les robots votent tout de suite ; fin quand tout le monde a voté ou au bout du délai
      for s in select * from traque_players where game_id = p_game and seat <> (d ->> 'seat')::int and status in ('bot', 'left') and not (d -> 'votes' ? seat::text) loop
        d := jsonb_set(d, array['votes', s.seat::text], to_jsonb(random() < 0.5));
      end loop;
      if d <> g.data then update traque_games set data = d, version = version + 1 where id = p_game; end if;
      if due or not exists (select 1 from traque_players where game_id = p_game and seat <> (d ->> 'seat')::int and status in ('joined', 'bot', 'left') and not (d -> 'votes' ? seat::text)) then
        perform tq_crew_done(p_game);
      else exit; end if;

    elsif g.phase = 'pick' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'seat')::int;
      if (s.bot is not null and now() >= g.deadline - interval '1 second') or due then perform tq_cursed_open(p_game, floor(random() * 3)::int);
      else exit; end if;

    elsif g.phase = 'event' then
      exit when not due;
      if g.turn = -1 and g.turn_order is null then
        update traque_games set phase = 'order', data = jsonb_build_object('rolls', '{}'::jsonb), deadline = now() + interval '60 seconds', version = version + 1 where id = p_game;
      elsif coalesce((d -> 'fx' ->> 'resume')::boolean, false) then perform tq_resume_turn(p_game);
      else perform tq_next(p_game); end if;

    elsif g.phase = 'order' then
      -- les robots lancent tout de suite ; à la fin du délai, on lance pour les retardataires
      for s in select * from traque_players where game_id = p_game and status in ('joined', 'bot', 'left') and not (d -> 'rolls' ? seat::text)
        and (bot is not null or status = 'left' or due) loop
        d := jsonb_set(d, array['rolls', s.seat::text], to_jsonb(1 + floor(random() * 6)::int));
      end loop;
      update traque_games set data = d, version = version + case when d <> g.data then 1 else 0 end where id = p_game;
      exit when exists (select 1 from traque_players where game_id = p_game and status in ('joined', 'bot', 'left') and not (d -> 'rolls' ? seat::text));
      -- tout le monde a lancé : le plus gros dé commence (égalité : au hasard)
      update traque_games set turn_order = (select jsonb_agg(p.seat order by (d -> 'rolls' ->> p.seat::text)::int desc, random())
          from traque_players p where p.game_id = p_game and p.status in ('joined', 'bot', 'left'))
        where id = p_game;
      select * into g from traque_games where id = p_game;
      perform tq_event(p_game, '🎲 Ordre de jeu : ' || (select string_agg(tq_name(p_game, o.v::int) || ' (' || (d -> 'rolls' ->> o.v) || ')', ' → ' order by o.i)
          from jsonb_array_elements_text(g.turn_order) with ordinality o(v, i)) || '.', jsonb_build_object('order', g.turn_order, 'rolls', d -> 'rolls'));

    elsif g.phase = 'duelroll' then
      select * into s from traque_players where game_id = p_game and seat = (d ->> 'winner')::int;
      exit when not due and not (s.bot is not null and now() >= g.deadline - interval '1 second');
      n := 1 + floor(random() * 6)::int;
      perform tq_shift(p_game, (d ->> 'loser')::int, -n);
      perform tq_event(p_game, '🎲 ' || s.name || ' fait ' || n || ' : ' || tq_name(p_game, (d ->> 'loser')::int) || ' recule de ' || n || ' cases !',
        jsonb_build_object('dice', jsonb_build_array(n), 'move', -n, 'seat', (d ->> 'loser')::int, 'by', (d ->> 'winner')::int, 'duel', true));

    elsif g.phase = 'intro' then
      select bool_and(to_jsonb(seat) <@ (d -> 'ready') or bot is not null or status <> 'joined') into all_in
        from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
      -- tout le monde prêt (petite pause pour lire), ou délai écoulé
      exit when not (due or (coalesce(all_in, true) and now() >= g.deadline - interval '9 seconds'));
      update traque_games set phase = 'quiz', data = data || jsonb_build_object('opened', extract(epoch from now())),
        deadline = now() + make_interval(secs => case when (d ->> 'hard')::boolean then tq_const('hard') else tq_const('answer') end),
        version = version + 1 where id = p_game;

    elsif g.phase = 'quiz' then
      idx := (d ->> 'idx')::int;
      if not (d ->> 'reveal')::boolean then
        -- les robots répondent après un petit temps de réflexion
        for s in select * from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats') and (bot is not null) loop
          if d -> 'ans' -> s.seat::text -> idx is null and extract(epoch from now()) - (d ->> 'opened')::numeric >= 2 + (abs(hashtext(p_game::text || s.seat || '-' || idx)) % 5) then
            c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
            lvl := case s.bot when 'facile' then 0.45 when 'moyen' then 0.65 else 0.85 end;
            perform tq_put_answer(p_game, s.seat, case when random() < lvl then c else (c + 1 + floor(random() * 3)::int) % 4 end);
            select * into g from traque_games where id = p_game; d := g.data;
          end if;
        end loop;
        select bool_and(d -> 'ans' -> seat::text -> idx is not null) into all_in from traque_players
          where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats') and status in ('joined', 'bot');
        if coalesce(all_in, true) or due then
          -- révélation ; pendant une trêve, chaque bonne réponse remplit le trésor
          if d ->> 'kind' = 'truce' then
            c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
            select count(*) filter (where (d -> 'ans' -> seat::text -> idx ->> 0)::int = c), count(*) into ok, n
              from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
            update traque_games set treasure = treasure + ok + case when ok = n and n > 0 then 2 else 0 end where id = p_game;
          elsif d ->> 'kind' = 'boarding' then
            c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
            select count(*) filter (where (d -> 'ans' -> seat::text -> idx ->> 0)::int is distinct from c) into n
              from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
            update traque_games set treasure = greatest(0, treasure - n) where id = p_game;
          end if;
          c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
          update traque_players set stats = jsonb_set(jsonb_set(coalesce(stats, '{}'::jsonb), '{ok}', to_jsonb(coalesce((stats ->> 'ok')::int, 0)
              + case when (d -> 'ans' -> seat::text -> idx ->> 0)::int = c then 1 else 0 end)),
              '{ko}', to_jsonb(coalesce((stats ->> 'ko')::int, 0) + case when (d -> 'ans' -> seat::text -> idx ->> 0)::int is distinct from c then 1 else 0 end))
            where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
          update traque_games set data = jsonb_set(data, '{reveal}', 'true'), deadline = now() + make_interval(secs => tq_const('reveal')), version = version + 1 where id = p_game;
        else exit; end if;
      else
        exit when not due;
        if idx + 1 < jsonb_array_length(d -> 'items') then
          update traque_games set data = data || jsonb_build_object('idx', idx + 1, 'reveal', false, 'opened', extract(epoch from now())),
            deadline = now() + make_interval(secs => case when (d ->> 'hard')::boolean then tq_const('hard') else tq_const('answer') end),
            version = version + 1 where id = p_game;
        else perform tq_quiz_done(p_game); end if;
      end if;
    else exit; end if;
  end loop;
end $function$;

CREATE OR REPLACE FUNCTION public.start_traque(p_game uuid, p_topics jsonb, p_general jsonb, p_pool jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid := current_player(); specs text[]; gen text[]; cells jsonb := '[]'::jsonb; types text[]; i int; t text; k text; n int;
  mp jsonb := p_pool; mt jsonb := p_topics; r record;
begin
  -- on complète avec les questions et les fiches des spécialités envoyées par chaque joueur (secrètes pour l'hôte)
  for r in select pool, topics from traque_players where game_id = p_game and status in ('joined', 'bot') loop
    if jsonb_typeof(r.pool) = 'object' then mp := r.pool || mp; end if;
    mt := coalesce((select jsonb_object_agg(x ->> 'id', x) from jsonb_array_elements(r.topics) x where x ? 'id'), '{}'::jsonb) || mt;
  end loop;
  if not exists (select 1 from traque_games where id = p_game and host = pid and status = 'lobby') then raise exception 'salon introuvable'; end if;
  delete from traque_players where game_id = p_game and status in ('invited', 'declined');
  if (select count(*) from traque_players where game_id = p_game and status in ('joined', 'bot')) < 2 then raise exception 'il faut au moins 2 joueurs (ou robots)'; end if;
  if exists (select 1 from traque_players where game_id = p_game and status = 'joined' and jsonb_array_length(topics) <> 3) then raise exception 'tout le monde doit choisir 3 thèmes'; end if;
  if pg_column_size(mp) > 1200000 or jsonb_typeof(mp) <> 'object' then raise exception 'questions invalides'; end if;
  for k in select jsonb_object_keys(mp) loop
    if exists (select 1 from jsonb_array_elements(mp -> k) q where jsonb_array_length(q -> 'o') <> 4 or (q ->> 'c')::int not between 0 and 3
      or char_length(q ->> 'q') > 400) then raise exception 'question invalide'; end if;
  end loop;
  select array_agg(distinct x ->> 'id') into specs from traque_players p, jsonb_array_elements(p.topics) x where p.game_id = p_game and p.status in ('joined', 'bot');
  -- thèmes généraux : l'hôte propose une liste mélangée ; on retire toutes les spécialités des joueurs et on en garde 8
  select array_agg(v order by o) into gen from jsonb_array_elements_text(p_general) with ordinality e(v, o) where v <> all (coalesce(specs, '{}'::text[]));
  gen := gen[1:8];
  if coalesce(cardinality(gen), 0) < 3 then raise exception 'thèmes généraux manquants'; end if;
  -- 81 cases entre le départ (0) et l'antre (82), posées sur les emplacements de l'illustration du plateau
  types := array_fill('general'::text, array[81]);
  -- cases spéciales : 16 spécialités, 8 trêves, 6 coffres, 5 courants, 5 tentacules, 4 raccourcis
  for i in 1 .. 16 loop types[i] := 'spec'; end loop;
  for i in 17 .. 24 loop types[i] := 'truce'; end loop;
  for i in 25 .. 30 loop types[i] := 'chest'; end loop;
  for i in 31 .. 35 loop types[i] := 'current'; end loop;
  for i in 36 .. 40 loop types[i] := 'tentacle'; end loop;
  for i in 41 .. 44 loop types[i] := 'shortcut'; end loop;
  select array_agg(x order by random()) into types from unnest(types) x;
  cells := jsonb_build_array(jsonb_build_object('t', 'start'));
  n := 0;
  for i in 1 .. 81 loop
    t := types[i];
    if t = 'spec' then
      cells := cells || jsonb_build_array(jsonb_build_object('t', 'spec', 'topic', specs[1 + (n % cardinality(specs))])); n := n + 1;
    elsif t in ('general', 'shortcut') then
      cells := cells || jsonb_build_array(jsonb_build_object('t', t, 'topic', gen[1 + floor(random() * cardinality(gen))::int]));
    else cells := cells || jsonb_build_array(jsonb_build_object('t', t)); end if;
  end loop;
  cells := cells || jsonb_build_array(jsonb_build_object('t', 'lair'));
  -- 1 requin, dans le dernier tiers du plateau
  select gs.x into n from generate_series(55, 78) gs(x) where cells -> gs.x ->> 't' = 'general' and gs.x <> 37 order by random() limit 1;
  if n is not null then cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'shark')); end if;
  -- cases loufoques, placées à des endroits stratégiques (une seule fois chacune) :
  -- poisson-ballon au milieu (tout le monde a des perles), crabe dans le dernier tiers (un échange renverse la course),
  -- tourbillon tout près de l'antre (chaos maximal) ; 2 coffres maudits et 2 ou 3 bulles au hasard
  select gs.x into n from generate_series(30, 42) gs(x) where cells -> gs.x ->> 't' = 'general' and gs.x not in (9, 37) order by random() limit 1;
  if n is not null then cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'puffer')); end if;
  select gs.x into n from generate_series(60, 68) gs(x) where cells -> gs.x ->> 't' = 'general' order by random() limit 1;
  if n is not null then cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'crab')); end if;
  select gs.x into n from generate_series(70, 77) gs(x) where cells -> gs.x ->> 't' = 'general' order by random() limit 1;
  if n is not null then cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'whirl')); end if;
  for n in select gs.x from generate_series(15, 75) gs(x) where cells -> gs.x ->> 't' = 'general' and gs.x not in (9, 37) order by random() limit 2 loop
    cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'cursed'));
  end loop;
  for n in select gs.x from generate_series(8, 70) gs(x) where cells -> gs.x ->> 't' = 'general' and gs.x not in (9, 37) order by random() limit (2 + floor(random() * 2)::int) loop
    cells := jsonb_set(cells, array[n::text], jsonb_build_object('t', 'bubble'));
  end loop;
  -- 2 boutiques, devant les deux cabanes du plateau : 3 objets tirés au hasard chacune, la seconde plus chère
  for i in 0 .. 1 loop
    cells := jsonb_set(cells, array[(array[9, 37])[i + 1]::text], jsonb_build_object('t', 'shop', 'k', i * 2,
      'items', (select jsonb_agg(x) from (select x from unnest(array['double', 'ancre', 'joker', 'vol', 'echange', 'harpon']) x order by random() limit 3) z)));
  end loop;
  if (select map from traque_games where id = p_game) = 'epave' then cells := tq_board_epave(specs, gen); end if;
  update traque_games set status = 'playing', board = cells, flood = '{}'::jsonb, boarded = 0, topics = mt, general = to_jsonb(gen), pool = mp, used = '{}'::jsonb,
    started_at = now(), turn = -1, round = 1, treasure = 0, phase = 'event', data = jsonb_build_object('text', '🐙 La chasse commence ! Le trésor du Kraken est vide…', 'reveal', to_jsonb(gen)),
    deadline = now() + interval '13 seconds', version = version + 1
  where id = p_game;
  update traque_players set pos = 0, pearls = 5, items = '[]'::jsonb, skip = 0 where game_id = p_game;
  perform tq_log(p_game, '🐙 La chasse commence !');
  return traque_view(p_game, pid);
end $function$;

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
    d := d - 'items' || jsonb_build_object(
      'count', jsonb_array_length(g.data -> 'items'),
      'topic', it ->> 'topic',
      'q', q ->> 'q', 'o', q -> 'o',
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
    'pause', g.pause, 'back', g.back, 'paused_at', g.paused_at, 'map', g.map, 'flood', g.flood,
    'reacts', (select coalesce(json_agg(json_build_object('id', id, 'seat', seat, 'e', emoji) order by id), '[]'::json)
      from traque_reactions where game_id = p_game and at > now() - interval '4 seconds'),
    'players', (select coalesce(json_agg(json_build_object('seat', seat, 'name', name, 'avatar', avatar, 'photo', photo, 'status', status, 'bot', bot,
        'player_id', player_id, 'pawn', pawn,
        -- au salon, les spécialités des adversaires restent secrètes (on ne voit que leur nombre)
        'topics', case when g.status = 'lobby' and seat is distinct from me and player_id is not null then (select coalesce(jsonb_agg('{}'::jsonb), '[]'::jsonb) from jsonb_array_elements(topics)) else topics end, 'pos', pos, 'pearls', pearls, 'items', items, 'skip', skip, 'bubble', bubble, 'ghost', ghost, 'stats', stats, 'reward', reward,
        'online', case when player_id is null then true else (select last_seen > now() - interval '70 seconds' from players where id = player_id) end) order by seat), '[]'::json)
      from traque_players where game_id = p_game and status <> 'declined'));
end $function$;

CREATE OR REPLACE FUNCTION public.traque_use(p_game uuid, p_item text, p_target integer DEFAULT NULL::integer)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare s int := tq_my_seat(p_game); g traque_games; me traque_players; tg traque_players; idx int; d jsonb; c int; wrong int[]; amount int;
begin
  select * into g from traque_games where id = p_game for update;
  select * into me from traque_players where game_id = p_game and seat = s;
  if g.status <> 'playing' or not (me.items ? p_item) then raise exception 'objet indisponible'; end if;
  if p_item = 'cle' then raise exception 'la clé s''utilise toute seule sur une cale verrouillée'; end if;
  if p_item = 'harpon' then raise exception 'le harpon s''utilise tout seul face au requin'; end if;
  if me.ghost then raise exception 'un fantôme ne peut plus utiliser d''objets'; end if;
  if p_item = 'joker' then
    d := g.data; idx := (d ->> 'idx')::int;
    if g.phase <> 'quiz' or (d ->> 'reveal')::boolean or not (to_jsonb(s) <@ (d -> 'seats')) or d ->> 'kind' in ('truce', 'boarding') then raise exception 'pas maintenant'; end if;
    c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
    select array_agg(x) into wrong from (select x from generate_series(0, 3) x where x <> c order by random() limit 2) z;
    update traque_games set data = jsonb_set(data, array['jokers', s::text || ':' || idx], to_jsonb(wrong)), version = version + 1 where id = p_game;
  else
    if g.phase <> 'roll' or g.turn <> s then raise exception 'seulement pendant ton tour, avant le dé'; end if;
    if p_item = 'double' then
      update traque_games set data = data || '{"double": true}'::jsonb where id = p_game;
      perform tq_flash(p_game, 'double', s, null, '🎲 ' || me.name || ' sort le double dé !');
    else
      select * into tg from traque_players where game_id = p_game and seat = p_target and seat <> s and status in ('joined', 'bot', 'left') and not ghost;
      if not found then raise exception 'choisis un adversaire'; end if;
      if p_item = 'ancre' then
        update traque_players set skip = skip + 1 where game_id = p_game and seat = p_target;
        perform tq_flash(p_game, 'ancre', s, p_target, '⚓ ' || me.name || ' jette une ancre sur ' || tg.name || ' : tour suivant passé !');
      elsif p_item = 'vol' then
        amount := least(5, tg.pearls);
        update traque_players set pearls = pearls - amount where game_id = p_game and seat = p_target;
        update traque_players set pearls = pearls + amount where game_id = p_game and seat = s;
        perform tq_stat(p_game, s, 'stolen', amount); perform tq_stat(p_game, p_target, 'robbed', amount);
        perform tq_flash(p_game, 'vol', s, p_target, '🪝 ' || me.name || ' vole ' || amount || ' perle' || case when amount > 1 then 's' else '' end || ' à ' || tg.name || ' !');
      elsif p_item = 'echange' then
        update traque_players t set pos = case when t.seat = s then tg.pos else me.pos end where t.game_id = p_game and t.seat in (s, p_target);
        perform tq_flash(p_game, 'echange', s, p_target, '🔄 ' || me.name || ' échange sa place avec ' || tg.name || ' !');
      end if;
    end if;
  end if;
  -- retire un exemplaire de l'objet du sac
  update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = p_item order by ord limit 1)
  where game_id = p_game and seat = s;
  update traque_games set version = version + 1 where id = p_game;
  return traque_view(p_game, current_player());
end $function$;
