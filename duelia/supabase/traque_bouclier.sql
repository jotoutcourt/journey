-- Bouclier de nacre : objet passif qui bloque un échange de place lancé contre son porteur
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
  if p_item = 'bouclier' then raise exception 'le bouclier se déclenche tout seul quand on veut échanger sa place avec toi'; end if;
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
      elsif p_item = 'echange' and tg.items ? 'bouclier' then
        update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'bouclier' order by ord limit 1) where game_id = p_game and seat = p_target;
        perform tq_stat(p_game, p_target, 'shield', 1);
        perform tq_flash(p_game, 'bouclier', p_target, s, '🛡️ ' || tg.name || ' brandit son bouclier de nacre : l''échange de ' || me.name || ' échoue !');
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
end $function$
;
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
          if leader.items ? 'bouclier' then
            update traque_players set items = items - (select (ord - 1)::int from jsonb_array_elements_text(items) with ordinality e(v, ord) where v = 'bouclier' order by ord limit 1) where game_id = p_game and seat = leader.seat;
            perform tq_stat(p_game, leader.seat, 'shield', 1);
            perform tq_flash(p_game, 'bouclier', leader.seat, s.seat, '🛡️ ' || leader.name || ' brandit son bouclier de nacre : l''échange de ' || s.name || ' échoue !');
          else
          update traque_players t set pos = case when t.seat = s.seat then leader.pos else s.pos end where t.game_id = p_game and t.seat in (s.seat, leader.seat);
          perform tq_flash(p_game, 'echange', s.seat, leader.seat, '🔄 ' || s.name || ' échange sa place avec ' || leader.name || ' !');
          end if;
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
          order by array_position(array['"harpon"', '"echange"', '"bouclier"', '"ancre"', '"double"', '"vol"', '"joker"'], x::text) loop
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
end $function$
;
CREATE OR REPLACE FUNCTION public.tq_item_cost(k text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case k when 'double' then 6 when 'ancre' then 5 when 'joker' then 4 when 'vol' then 5 when 'echange' then 8 when 'harpon' then 7 when 'cle' then 5 when 'bouclier' then 4 end
$function$
;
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
      'items', (select jsonb_agg(x) from (select x from unnest(array['double', 'ancre', 'joker', 'vol', 'echange', 'harpon', 'bouclier']) x order by random() limit 3) z)));
  end loop;
  if (select map from traque_games where id = p_game) = 'epave' then cells := tq_board_epave(specs, gen); end if;
  update traque_games set status = 'playing', board = cells, flood = '{}'::jsonb, boarded = 0, topics = mt, general = to_jsonb(gen), pool = mp, used = '{}'::jsonb,
    started_at = now(), turn = -1, round = 1, treasure = 0, phase = 'event', data = jsonb_build_object('text', '🐙 La chasse commence ! Le trésor du Kraken est vide…', 'reveal', to_jsonb(gen)),
    deadline = now() + interval '13 seconds', version = version + 1
  where id = p_game;
  update traque_players set pos = 0, pearls = 5, items = '[]'::jsonb, skip = 0 where game_id = p_game;
  perform tq_log(p_game, '🐙 La chasse commence !');
  return traque_view(p_game, pid);
end $function$
;
CREATE OR REPLACE FUNCTION public.tq_board_epave(specs text[], gen text[])
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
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
        'items', (select jsonb_agg(x) from (select x from unnest(array['double', 'ancre', 'joker', 'vol', 'echange', 'cle', 'bouclier']) x order by random() limit 3) z)));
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
end $function$
;
CREATE OR REPLACE FUNCTION public.tq_cursed_open(p_game uuid, p_choice integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare g traque_games; s int; nm text; what text; it text; bag int;
begin
  select * into g from traque_games where id = p_game;
  if g.phase <> 'pick' then return; end if;
  s := (g.data ->> 'seat')::int; nm := tq_name(p_game, s);
  what := g.data -> 'box' ->> least(2, greatest(0, p_choice));
  if what = 'pearls' then
    update traque_players set pearls = pearls + 6 where game_id = p_game and seat = s;
    perform tq_event(p_game, '🎁 ' || nm || ' ouvre le bon coffre : +6 perles !', jsonb_build_object('cursed', p_choice, 'box', g.data -> 'box', 'seat', s));
  elsif what = 'item' then
    select jsonb_array_length(items) into bag from traque_players where game_id = p_game and seat = s;
    it := (array['double', 'ancre', 'joker', 'vol', 'echange', 'harpon', 'bouclier'])[1 + floor(random() * 7)::int];
    if bag < 3 then
      update traque_players set items = items || to_jsonb(it) where game_id = p_game and seat = s;
      perform tq_event(p_game, '🎁 ' || nm || ' trouve un objet dans le coffre : ' || case it when 'double' then 'le double dé' when 'ancre' then 'l''ancre' when 'joker' then 'le joker 50/50' when 'vol' then 'le vol' when 'harpon' then 'le harpon' when 'bouclier' then 'le bouclier de nacre' else 'l''échange' end || ' !', jsonb_build_object('cursed', p_choice, 'box', g.data -> 'box', 'seat', s, 'item', it));
    else
      update traque_players set pearls = pearls + 4 where game_id = p_game and seat = s;
      perform tq_event(p_game, '🎁 Un objet dans le coffre, mais le sac de ' || nm || ' est plein : +4 perles à la place.', jsonb_build_object('cursed', p_choice, 'box', g.data -> 'box', 'seat', s));
    end if;
  else
    perform tq_shift(p_game, s, -3);
    perform tq_event(p_game, '🐙 Coffre maudit ! Un tentacule en jaillit et entraîne ' || nm || ' 3 cases en arrière.', jsonb_build_object('cursed', p_choice, 'box', g.data -> 'box', 'seat', s, 'tentacle', true));
  end if;
end $function$
;
