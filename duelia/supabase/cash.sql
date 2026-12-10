-- Réponse « cash » (thème Qui est ce Pokémon ?) : le joueur tape le nom au lieu de voir les 4 propositions.
-- Codage du choix : 0..3 = proposition, 10..13 = cash juste (10 + bonne réponse), 20 = cash raté, -1 = pas de réponse.
-- Un cash juste rapporte le double des points.
alter table public.match_answers drop constraint if exists match_answers_choice_check;
alter table public.match_answers add constraint match_answers_choice_check check (choice between -1 and 3 or choice between 10 and 13 or choice = 20);

CREATE OR REPLACE FUNCTION public.live_result(p_match uuid)
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid := current_player(); m record; n int; mine int := 0; theirs int := 0; a record; pts int;
begin
  select * into m from matches where id = p_match and pid in (p1, p2);
  if not found then return null; end if;
  n := jsonb_array_length(m.questions);
  for a in select * from match_answers where match_id = p_match loop
    if a.choice >= 0 and a.choice < 20 and a.choice % 10 = (m.questions -> a.round ->> 'correct')::int then
      pts := greatest(2, ceil((10000 - a.t) / 1000.0)::int * 2) * (case when a.round = n - 1 then 2 else 1 end) * (case when a.choice >= 10 then 2 else 1 end);
      if a.player_id = pid then mine := mine + pts; else theirs := theirs + pts; end if;
    end if;
  end loop;
  if m.forfeit = pid then mine := 0; theirs := greatest(theirs, 1);
  elsif m.forfeit is not null then theirs := 0; mine := greatest(mine, 1); end if;
  return json_build_object('me', mine, 'opp', theirs, 'forfeit', case when m.forfeit is null then null when m.forfeit = pid then 'me' else 'opp' end,
    'complete', m.forfeit is not null or (select count(*) from match_answers where match_id = p_match) = 2 * n);
end $function$
;
CREATE OR REPLACE FUNCTION public.settle_match(p_match uuid)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m record; n int; s1 int := 0; s2 int := 0; a record; pts int; done boolean; winner uuid;
begin
  select * into m from matches where id = p_match for update;
  if not found then return null; end if;
  n := jsonb_array_length(m.questions);
  for a in select * from match_answers where match_id = p_match loop
    if a.choice >= 0 and a.choice < 20 and a.choice % 10 = (m.questions -> a.round ->> 'correct')::int then
      pts := greatest(2, ceil((10000 - a.t) / 1000.0)::int * 2) * (case when a.round = n - 1 then 2 else 1 end) * (case when a.choice >= 10 then 2 else 1 end);
      if a.player_id = m.p1 then s1 := s1 + pts; else s2 := s2 + pts; end if;
    end if;
  end loop;
  -- abandon : l'abandonneur perd
  if m.forfeit = m.p1 then s1 := 0; s2 := greatest(s2, 1); elsif m.forfeit = m.p2 then s2 := 0; s1 := greatest(s1, 1); end if;
  done := m.forfeit is not null or (select count(*) from match_answers where match_id = p_match) >= 2 * n;
  winner := case when s1 > s2 then m.p1 when s2 > s1 then m.p2 end;
  if m.settled_at is null and (done or m.created_at < now() - interval '4 minutes') then
    -- bonus de victoire : +2 lingots au gagnant de tout duel en direct (avec ou sans mise)
    if winner is not null and exists (select 1 from players where id = winner) then
      insert into wallets (player_id, lingots, earned) values (winner, 2, 2)
        on conflict (player_id) do update set lingots = wallets.lingots + 2, earned = wallets.earned + 2, updated_at = now();
      insert into wallet_log (player_id, delta, reason, match_id) values (winner, 2, 'gain_duel', p_match);
    end if;
    if coalesce(m.stake, 0) = 0 then null;
    elsif winner is null then
      update wallets set lingots = lingots + m.stake, updated_at = now() where player_id in (m.p1, m.p2);
      insert into wallet_log (player_id, delta, reason, match_id) values (m.p1, m.stake, 'remboursement', p_match), (m.p2, m.stake, 'remboursement', p_match);
    else
      update wallets set lingots = lingots + 2 * m.stake, earned = earned + m.stake, updated_at = now() where player_id = winner;
      insert into wallet_log (player_id, delta, reason, match_id) values (winner, 2 * m.stake, 'gain_duel', p_match);
    end if;
    update matches set settled_at = now() where id = p_match;
    m.settled_at := now();
  end if;
  return json_build_object('stake', m.stake, 'bonus', 2, 'settled', m.settled_at is not null, 'p1', s1, 'p2', s2,
    'winner', winner, 'me_won', winner = current_player(), 'draw', winner is null);
end $function$
;
CREATE OR REPLACE FUNCTION public.chat_match_event(p_match uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m record; n int; s1 int := 0; s2 int := 0; a record; pts int; t text;
begin
  select * into m from matches where id = p_match for update;
  if not found or m.chat_done or not are_friends(m.p1, m.p2) then return; end if;
  n := jsonb_array_length(m.questions);
  -- duel incomplet (quelqu'un est parti, chrono écoulé) : on clôt au bout de 4 minutes avec les points marqués
  if m.forfeit is null and (select count(*) from match_answers where match_id = p_match) < 2 * n and m.created_at > now() - interval '4 minutes' then return; end if;
  for a in select * from match_answers where match_id = p_match loop
    if a.choice >= 0 and a.choice < 20 and a.choice % 10 = (m.questions -> a.round ->> 'correct')::int then
      pts := greatest(2, ceil((10000 - a.t) / 1000.0)::int * 2) * (case when a.round = n - 1 then 2 else 1 end) * (case when a.choice >= 10 then 2 else 1 end);
      if a.player_id = m.p1 then s1 := s1 + pts; else s2 := s2 + pts; end if;
    end if;
  end loop;
  if m.forfeit = m.p1 then s1 := 0; s2 := greatest(s2, 1); elsif m.forfeit = m.p2 then s2 := 0; s1 := greatest(s1, 1); end if;
  select coalesce(i.topic ->> 'name', m.topic_id) into t from live_invites i where i.match_id = p_match limit 1;
  update matches set chat_done = true where id = p_match;
  perform chat_event(m.p1, m.p2, 'Duel en direct', jsonb_build_object('ev', 'live', 'topic', coalesce(t, m.topic_id), 'a', s1, 'b', s2,
    'forfeit', case when m.forfeit = m.p1 then 'a' when m.forfeit = m.p2 then 'b' end));
end $function$
;
CREATE OR REPLACE FUNCTION public.score_answers(p_questions jsonb, p_answers jsonb)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  select coalesce(sum(
    case when (a.v ->> 0)::int >= 0 and (a.v ->> 0)::int < 20 and (a.v ->> 0)::int % 10 = (p_questions -> (a.i - 1)::int ->> 'correct')::int
      then greatest(2, ceil((10000 - greatest(300, least(10000, (a.v ->> 1)::int))) / 1000.0)::int * 2)
           * (case when a.i = jsonb_array_length(p_questions) then 2 else 1 end) * (case when (a.v ->> 0)::int >= 10 then 2 else 1 end)
      else 0 end), 0)::int
  from jsonb_array_elements(p_answers) with ordinality as a(v, i)
$function$
;
CREATE OR REPLACE FUNCTION public.valid_answers(p_answers jsonb, n integer)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select jsonb_typeof(p_answers) = 'array' and jsonb_array_length(p_answers) = n
    and not exists (select 1 from jsonb_array_elements(p_answers) v
      where jsonb_typeof(v) <> 'array' or jsonb_typeof(v -> 0) <> 'number' or jsonb_typeof(v -> 1) <> 'number'
        or not ((v ->> 0)::int between -1 and 3 or (v ->> 0)::int between 10 and 13 or (v ->> 0)::int = 20))
$function$
;
