-- Annonces : lien personnalisé possible (ex. /#avent pour le calendrier de l'Avent)
alter table public.topic_announcements add column if not exists url text;
create or replace function public.send_topic_announcements() returns integer language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare a record; secret text; batch jsonb; n int := 0; total int;
begin
  select value into secret from app_secrets where name = 'push_secret';
  if secret is null then return 0; end if;
  for a in select * from topic_announcements where sent_at is null and release_at <= now() order by release_at for update skip locked loop
    total := 0;
    for batch in
      select jsonb_agg(jsonb_build_object('endpoint', endpoint, 'keys', jsonb_build_object('p256dh', p256dh, 'auth', auth)))
      from (select endpoint, p256dh, auth, (row_number() over (order by endpoint) - 1) / 10 as grp from push_subscriptions) s
      group by grp
    loop
      begin
        perform net.http_post(
          url := 'https://duelia.vercel.app/api/push',
          body := jsonb_build_object('subscriptions', batch, 'title', a.title, 'body', a.body, 'url', coalesce(a.url, '/#theme=' || a.topic_id)),
          headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', secret),
          timeout_milliseconds := 8000);
        total := total + jsonb_array_length(batch);
      exception when others then null; -- un lot raté ne bloque pas les autres
      end;
    end loop;
    update topic_announcements set sent_at = now(), sent_to = total where topic_id = a.topic_id;
    n := n + 1;
  end loop;
  return n;
end $function$;
insert into topic_announcements (topic_id, title, body, release_at, url)
values ('avent-2026', '🎄 Le calendrier de l''Avent est ouvert !', 'Une surprise t''attend chaque jour jusqu''au 24. Ouvre vite ta première case 🎁',
  '2026-12-02 21:00:00 Europe/Paris', '/#avent');
