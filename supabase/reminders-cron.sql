-- Chefitto — planification des rappels de repas. À exécuter dans Supabase › SQL editor APRÈS schema.sql.
-- Ré-exécutable (les tâches du même nom sont remplacées).
--
-- 1) Une seule fois, remplacer les deux valeurs et exécuter (elles restent chiffrées dans Vault, jamais dans git) :
--
--   select vault.create_secret('https://<ref-du-projet>.supabase.co/functions/v1', 'chefitto_functions_url');
--   select vault.create_secret('<CRON_SECRET affiché par « npm run vapid »>', 'chefitto_cron_secret');
--
-- 2) Exécuter ce fichier.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Chaque minute : requête SQL locale, et appel de l'Edge Function seulement s'il y a un rappel à envoyer.
create or replace function public.trigger_meal_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.due_reminders()) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'chefitto_functions_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'chefitto_cron_secret';
  if v_url is null or v_secret is null then
    raise exception 'Secrets Vault chefitto_functions_url / chefitto_cron_secret absents';
  end if;
  perform net.http_post(
    url := v_url || '/meal-reminders',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := '{"action":"send"}'::jsonb,
    timeout_milliseconds := 20000
  );
end;
$$;
revoke execute on function public.trigger_meal_reminders() from public, anon, authenticated;

select cron.schedule('chefitto-meal-reminders', '* * * * *', 'select public.trigger_meal_reminders()');

-- Ménage quotidien : journal de pg_cron (une ligne par minute) et rappels envoyés.
select cron.schedule(
  'chefitto-cleanup',
  '17 3 * * *',
  $$
    delete from cron.job_run_details where end_time < now() - interval '2 days';
    delete from public.reminder_log where sent_at < now() - interval '7 days';
  $$
);
