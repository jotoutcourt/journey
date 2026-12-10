-- Demande d'ami directe (après un duel contre un inconnu), sans connaître son code ami
create or replace function public.add_friend_id(p_player uuid) returns text language sql security definer set search_path = public as $$
  select case when p_player is null or not exists (select 1 from players where id = p_player) then 'unknown'
    else add_friend((select friend_code from players where id = p_player)) end
$$;
revoke all on function public.add_friend_id(uuid) from public, anon;
grant execute on function public.add_friend_id(uuid) to authenticated;
