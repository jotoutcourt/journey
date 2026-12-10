-- Chasse au Kraken : « J'écris la réponse » (gains doublés) sur les questions solo (question, spécialité, raccourci) et le combat final,
-- seulement quand la bonne réponse est courte. Codage dans ans : 0..3 = proposition, 10 + bonne réponse = écrite juste, 20 = écrite fausse.
create extension if not exists fuzzystrmatch with schema extensions;
create extension if not exists unaccent with schema extensions;

create or replace function public.tq_norm(t text) returns text language sql immutable set search_path = public, extensions as $$
  select regexp_replace(lower(extensions.unaccent(replace(replace(replace(replace(coalesce(t, ''), '♀', 'f'), '♂', 'm'), 'œ', 'oe'), 'Œ', 'oe'))), '[^a-z0-9]', '', 'g')
$$;
-- même tolérance que dans l'appli : 0 faute jusqu'à 3 lettres, 1 jusqu'à 5, 2 jusqu'à 9, 3 au-delà
create or replace function public.tq_text_ok(p_typed text, p_answer text) returns boolean language sql immutable set search_path = public, extensions as $$
  select case when tq_norm(p_typed) = '' or tq_norm(p_answer) = '' then false
    when tq_norm(p_typed) = tq_norm(p_answer) then true
    else extensions.levenshtein(tq_norm(p_typed), tq_norm(p_answer)) <= case when length(tq_norm(p_answer)) <= 3 then 0 when length(tq_norm(p_answer)) <= 5 then 1 when length(tq_norm(p_answer)) <= 9 then 2 else 3 end end
$$;
-- une réponse est juste : proposition choisie ou réponse écrite juste
create or replace function public.tq_hit(a jsonb, c int) returns boolean language sql immutable as $$
  select coalesce((a ->> 0)::int >= 0 and (a ->> 0)::int < 20 and (a ->> 0)::int % 10 = c, false)
$$;
create or replace function public.tq_wrote(a jsonb) returns boolean language sql immutable as $$
  select coalesce((a ->> 0)::int >= 10, false)
$$;
-- la question en cours peut-elle s'écrire ?
create or replace function public.tq_writable(p_game uuid) returns boolean language plpgsql stable set search_path = public as $$
declare g traque_games; d jsonb; it jsonb; q jsonb; ans text;
begin
  select * into g from traque_games where id = p_game;
  d := g.data;
  if g.phase <> 'quiz' then return false; end if;
  if not (d ->> 'kind' = 'final' or (d ->> 'kind' = 'solo' and coalesce(d -> 'ctx' ->> 'reason', 'general') in ('general', 'own', 'shortcut'))) then return false; end if;
  it := d -> 'items' -> (d ->> 'idx')::int;
  q := g.pool -> (it ->> 'topic') -> ((it ->> 'qi')::int);
  ans := q -> 'o' ->> ((q ->> 'c')::int);
  return ans is not null and length(ans) <= 22 and array_length(regexp_split_to_array(trim(ans), '\s+'), 1) <= 3
    and ans !~* '(toutes|aucune|les deux|tous les|^vrai$|^faux$|^oui$|^non$)' and q ->> 'q' !~ '\[photo:';
end $$;

create or replace function public.traque_write(p_game uuid, p_idx int, p_text text) returns json language plpgsql security definer set search_path = public as $$
declare s int := tq_my_seat(p_game); g traque_games; it jsonb; q jsonb; c int;
begin
  select * into g from traque_games where id = p_game for update;
  if s is not null and g.phase = 'quiz' and (g.data ->> 'idx')::int = p_idx and tq_writable(p_game) and length(coalesce(p_text, '')) <= 40 then
    it := g.data -> 'items' -> p_idx; q := g.pool -> (it ->> 'topic') -> ((it ->> 'qi')::int); c := (q ->> 'c')::int;
    perform tq_put_answer(p_game, s, case when tq_text_ok(p_text, q -> 'o' ->> c) then 10 + c else 20 end);
    -- on garde ce qui a été écrit, pour l'afficher à la révélation
    update traque_games set data = jsonb_set(data, '{typed}', coalesce(data -> 'typed', '{}'::jsonb) || jsonb_build_object(s::text || ':' || p_idx, left(trim(p_text), 40))) where id = p_game;
  end if;
  perform traque_tick(p_game);
  return traque_view(p_game, current_player());
end $$;
revoke all on function public.traque_write(uuid, int, text) from public, anon;
grant execute on function public.traque_write(uuid, int, text) to authenticated;
revoke all on function public.tq_writable(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tq_quiz_done(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
declare w boolean; g traque_games; d jsonb; kind text; s int; ok int; okb int; ta int; tb int; a int; b int; win int; lose int; n int; i int; seat_ int; nm text; reason text;
begin
  select * into g from traque_games where id = p_game;
  d := g.data; kind := d ->> 'kind';
  if kind = 'solo' then
    s := (d -> 'seats' ->> 0)::int; nm := tq_name(p_game, s); reason := d -> 'ctx' ->> 'reason';
    ok := case when tq_hit(d -> 'ans' -> s::text -> 0, (g.pool -> (d -> 'items' -> 0 ->> 'topic') -> ((d -> 'items' -> 0 ->> 'qi')::int) ->> 'c')::int) then 1 else 0 end; w := ok = 1 and tq_wrote(d -> 'ans' -> s::text -> 0);
    if reason = 'general' then
      if ok = 1 then update traque_players set pearls = pearls + case when w then 4 else 2 end where game_id = p_game and seat = s;
        perform tq_event(p_game, case when w then '✍️ ' || nm || ' écrit la bonne réponse : +4 perles !' else '✅ ' || nm || ' répond juste : +2 perles' end, jsonb_build_object('pearls', case when w then 4 else 2 end, 'seat', s, 'wrote', w));
      else perform tq_shift(p_game, s, -1);
        perform tq_event(p_game, '❌ ' || nm || ' se trompe et recule d''une case', jsonb_build_object('move', -1, 'seat', s)); end if;
    elsif reason = 'own' then
      if ok = 1 then update traque_players set pearls = pearls + case when w then 6 else 3 end where game_id = p_game and seat = s;
        if tq_shift(p_game, s, case when w then 6 else 3 end) >= tq_cells(p_game) - 1 then perform tq_final(p_game, s); return; end if;
        perform tq_event(p_game, case when w then '✍️⭐ ' || nm || ' écrit la réponse de sa spécialité : +6 cases et +6 perles !' else '⭐ ' || nm || ' brille dans sa spécialité : +3 cases et +3 perles' end, jsonb_build_object('move', case when w then 6 else 3 end, 'seat', s, 'wrote', w));
      else perform tq_event(p_game, '😬 ' || nm || ' rate une question de sa propre spécialité…', '{}'::jsonb); end if;
    elsif reason = 'shark' then
      ok := 0;
      for i in 0 .. jsonb_array_length(d -> 'items') - 1 loop
        if tq_hit(d -> 'ans' -> s::text -> i, (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int) then ok := ok + 1; end if;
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
        if w then update traque_players set pearls = pearls + 5 where game_id = p_game and seat = s; end if;
        if tq_shift(p_game, s, 5) >= tq_cells(p_game) - 1 then perform tq_final(p_game, s); return; end if;
        perform tq_event(p_game, case when w then '✍️🚪 ' || nm || ' écrit la réponse et emprunte le raccourci : +5 cases et +5 perles !' else '🚪 ' || nm || ' emprunte le raccourci : +5 cases !' end, jsonb_build_object('move', 5, 'seat', s, 'wrote', w));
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
      if tq_hit(d -> 'ans' -> s::text -> i, (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int) then ok := greatest(0, ok - case when tq_wrote(d -> 'ans' -> s::text -> i) then 2 else 1 end);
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
      if tq_hit(d -> 'ans' -> s::text -> i, (g.pool -> (d -> 'items' -> i ->> 'topic') -> ((d -> 'items' -> i ->> 'qi')::int) ->> 'c')::int) then ok := ok + case when tq_wrote(d -> 'ans' -> s::text -> i) then 2 else 1 end; end if;
    end loop;
    if ok >= 4 then perform tq_finish(p_game, s);
    else
      perform tq_shift(p_game, s, -6);
      perform tq_event(p_game, '🐙 Le Kraken recrache ' || tq_name(p_game, s) || ' (' || least(ok, 5) || '/5) : 6 cases en arrière !', jsonb_build_object('move', -6, 'seat', s));
    end if;
  end if;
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
            -- question à écrire : les robots tentent parfois l'écriture (gains doublés)
            if tq_writable(p_game) and random() < lvl * 0.4 then
              perform tq_put_answer(p_game, s.seat, case when random() < lvl then 10 + c else 20 end);
            else
              perform tq_put_answer(p_game, s.seat, case when random() < lvl then c else (c + 1 + floor(random() * 3)::int) % 4 end);
            end if;
            select * into g from traque_games where id = p_game; d := g.data;
          end if;
        end loop;
        select bool_and(d -> 'ans' -> seat::text -> idx is not null) into all_in from traque_players
          where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats') and status in ('joined', 'bot');
        if coalesce(all_in, true) or due then
          -- révélation ; pendant une trêve, chaque bonne réponse remplit le trésor
          if d ->> 'kind' = 'truce' then
            c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
            select count(*) filter (where tq_hit(d -> 'ans' -> seat::text -> idx, c)), count(*) into ok, n
              from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
            update traque_games set treasure = treasure + ok + case when ok = n and n > 0 then 2 else 0 end where id = p_game;
          elsif d ->> 'kind' = 'boarding' then
            c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
            select count(*) filter (where not tq_hit(d -> 'ans' -> seat::text -> idx, c)) into n
              from traque_players where game_id = p_game and to_jsonb(seat) <@ (d -> 'seats');
            update traque_games set treasure = greatest(0, treasure - n) where id = p_game;
          end if;
          c := (g.pool -> (d -> 'items' -> idx ->> 'topic') -> ((d -> 'items' -> idx ->> 'qi')::int) ->> 'c')::int;
          update traque_players set stats = jsonb_set(jsonb_set(coalesce(stats, '{}'::jsonb), '{ok}', to_jsonb(coalesce((stats ->> 'ok')::int, 0)
              + case when tq_hit(d -> 'ans' -> seat::text -> idx, c) then 1 else 0 end)),
              '{ko}', to_jsonb(coalesce((stats ->> 'ko')::int, 0) + case when not tq_hit(d -> 'ans' -> seat::text -> idx, c) then 1 else 0 end))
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
    'pause', g.pause, 'back', g.back, 'paused_at', g.paused_at, 'map', g.map, 'flood', g.flood,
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
