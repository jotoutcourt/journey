-- Défis ouverts à tous : on peut défier (différé ou en direct) n'importe quel joueur, ami ou non (ex. depuis un classement)
CREATE OR REPLACE FUNCTION public.send_challenge(p_to uuid, p_topic_id text, p_topic jsonb, p_questions jsonb, p_answers jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid := current_player(); cid uuid; me_name text;
begin
  if pid is null or p_to = pid or not exists (select 1 from players where id = p_to) then raise exception 'joueur introuvable'; end if;
  if not valid_questions(p_questions) or not valid_answers(p_answers, jsonb_array_length(p_questions)) or not valid_topic_meta(p_topic) then
    raise exception 'défi invalide';
  end if;
  if (select count(*) from friend_challenges where from_player = pid and created_at > now() - interval '1 day') >= 100 then
    raise exception 'trop de défis aujourd''hui';
  end if;
  insert into friend_challenges (from_player, to_player, topic_id, topic, questions, from_answers, from_score)
  values (pid, p_to, p_topic_id, p_topic, p_questions, p_answers, score_answers(p_questions, p_answers)) returning id into cid;
  select name into me_name from players where id = pid;
  perform notify_player(p_to, 'Nouveau défi !', me_name || ' te défie sur « ' || (p_topic ->> 'name') || ' »', '/#defis');
  return cid;
end $function$
;
CREATE OR REPLACE FUNCTION public.invite_live(p_to uuid, p_topic_id text, p_topic jsonb, p_questions jsonb, p_stake integer DEFAULT 0)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid := current_player(); iid uuid; me_name text; other record; mid uuid; stake int := greatest(0, least(coalesce(p_stake, 0), 1000));
begin
  if pid is null or p_to = pid or not exists (select 1 from players where id = p_to) then raise exception 'joueur introuvable'; end if;
  if not valid_questions(p_questions) or not valid_topic_meta(p_topic) then raise exception 'invitation invalide'; end if;
  if stake > 0 and coalesce((select lingots from wallets where player_id = pid), 0) < stake then raise exception 'pas assez de lingots'; end if;
  perform pg_advisory_xact_lock(hashtext('live:' || least(pid, p_to)::text || greatest(pid, p_to)::text));
  delete from live_invites where created_at < now() - interval '1 day';
  update live_invites set status = 'cancelled' where from_player = pid and status = 'pending';

  -- invitations croisées : l'ami m'a déjà invité il y a moins de 2 minutes → on rejoint son duel (avec sa mise)
  select * into other from live_invites
    where from_player = p_to and to_player = pid and status = 'pending' and created_at > now() - interval '2 minutes'
    order by created_at desc limit 1 for update;
  if found then
    insert into matches (topic_id, p1, p2, questions, stake) values (other.topic_id, other.from_player, pid, other.questions, other.stake) returning id into mid;
    if escrow_stakes(other.from_player, pid, other.stake, mid) then
      update live_invites set status = 'accepted', match_id = mid where id = other.id;
      insert into live_invites (from_player, to_player, topic_id, topic, questions, status, match_id, stake)
        values (pid, p_to, other.topic_id, other.topic, other.questions, 'accepted', mid, other.stake)
        returning id into iid;
      return iid;
    end if;
    delete from matches where id = mid; -- pas assez de lingots pour sa mise : on envoie notre propre invitation
  end if;

  insert into live_invites (from_player, to_player, topic_id, topic, questions, stake) values (pid, p_to, p_topic_id, p_topic, p_questions, stake)
  returning id into iid;
  select name into me_name from players where id = pid;
  perform notify_player(p_to, 'Duel en direct !', me_name || ' t''attend sur « ' || (p_topic ->> 'name') || ' »'
    || case when stake > 0 then ' · mise : ' || stake || ' lingots' else '' end, '/#defis');
  return iid;
end $function$
;
