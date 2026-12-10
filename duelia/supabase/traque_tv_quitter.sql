-- Quitter une partie télé : le joueur qui a relié la télé la libère en quittant,
-- et la télé a son propre bouton « Quitter » (retour à l'écran du code).
CREATE OR REPLACE FUNCTION public.leave_traque(p_game uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare pid uuid := current_player(); g traque_games;
begin
  select * into g from traque_games where id = p_game;
  if not found then return; end if;
  -- la télé reliée par ce joueur revient à l'écran du code (elle suivra sa prochaine partie)
  update traque_tv set game_id = null where game_id = p_game and linked_by = pid;
  if g.status = 'lobby' then
    if g.host = pid then update traque_games set status = 'cancelled' where id = p_game;
    else delete from traque_players where game_id = p_game and player_id = pid; end if;
  else
    update traque_players set status = 'left' where game_id = p_game and player_id = pid and status = 'joined';
    -- plus aucun humain : la partie s'arrête
    if not exists (select 1 from traque_players where game_id = p_game and status = 'joined') then
      update traque_games set status = 'cancelled', phase = 'done' where id = p_game and status = 'playing';
    end if;
  end if;
end $function$;

-- depuis la télé : on se détache de la partie (et on ne suit plus personne)
create or replace function public.tv_unlink(p_code text) returns boolean language sql security definer set search_path = public as $$
  update traque_tv set game_id = null, linked_by = null where code = upper(p_code) returning true;
$$;
revoke all on function public.tv_unlink(text) from public;
grant execute on function public.tv_unlink(text) to anon, authenticated;
