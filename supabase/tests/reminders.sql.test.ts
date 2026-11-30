// @vitest-environment node
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Exécute `supabase/schema.sql` et `reminders-cron.sql` dans un vrai Postgres (PGlite, WASM), avec les rôles, privilèges
 * par défaut et `auth.uid()` de Supabase : fuseaux horaires, RLS et droits ne se simulent pas.
 */
const schema = readFileSync('supabase/schema.sql', 'utf8');
const cron = readFileSync('supabase/reminders-cron.sql', 'utf8');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const endpoint = (n: number | string) => `https://web.push.apple.com/device-${n}`;
const P256DH = 'B'.repeat(87);
const AUTH = 'a'.repeat(22);

let db: PGlite;

async function rows<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows;
}

/** Exécute `fn` comme le ferait PostgREST pour l'utilisateur `sub` (ou sans compte). */
async function as<T>(role: 'anon' | 'authenticated' | 'service_role', sub: string | null, fn: () => Promise<T>): Promise<T> {
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [sub ?? '']);
  await db.exec(`set role ${role}`);
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}

const subscribe = (sub: string | null, url: string, role: 'anon' | 'authenticated' = 'authenticated') =>
  as(role, sub, () => db.query('select public.save_push_subscription($1, $2, $3)', [url, P256DH, AUTH]));

const settings = (sub: string, s: { lunch?: string; dinner?: string; zone?: string }) =>
  as('authenticated', sub, () =>
    db.query(
      `insert into public.reminder_settings (lunch_on, lunch_at, dinner_on, dinner_at, time_zone)
       values ($1, $2, $3, $4, $5)
       on conflict (user_id) do update set lunch_on = excluded.lunch_on, lunch_at = excluded.lunch_at,
         dinner_on = excluded.dinner_on, dinner_at = excluded.dinner_at, time_zone = excluded.time_zone`,
      [!!s.lunch, s.lunch ?? '11:00', !!s.dinner, s.dinner ?? '18:00', s.zone ?? 'Europe/Paris'],
    ),
  );

async function recipe(sub: string, name: string): Promise<string> {
  const [r] = await rows<{ id: string }>(
    `insert into public.recipes (user_id, name, category, time_min) values ($1, $2, 'Plats', 35) returning id`,
    [sub, name],
  );
  return r!.id;
}

const plan = (sub: string, date: string, meal: number, recipeId: string) =>
  db.query('insert into public.planned_meals (user_id, meal_date, meal, recipe_id) values ($1, $2, $3, $4)', [sub, date, meal, recipeId]);

interface Claim {
  user_id: string;
  meal: number;
  recipe_name: string;
  time_min: number;
  subscriptions: { endpoint: string; p256dh: string; auth: string }[];
}
const claim = (at: string) =>
  as('service_role', null, () => rows<Claim>('select * from public.claim_due_reminders($1::timestamptz)', [at]));
const due = async (at: string) => (await rows('select * from public.due_reminders($1::timestamptz)', [at])).length;

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  `);
  await db.exec(schema);
}, 60_000);

beforeEach(async () => {
  await db.query(`insert into auth.users (id, email) values ($1, 'a@test.fr'), ($2, 'b@test.fr')`, [A, B]);
});
afterEach(async () => {
  await db.exec('delete from auth.users'); // tout le reste suit (on delete cascade)
});

describe('schema.sql', () => {
  it('se ré-exécute sans erreur et sans perdre de données', async () => {
    await settings(A, { dinner: '18:30' });
    await subscribe(A, endpoint(1));
    await db.exec(schema);
    expect(await rows('select dinner_at::text from public.reminder_settings')).toEqual([{ dinner_at: '18:30:00' }]);
    expect(await rows('select endpoint from public.push_subscriptions')).toHaveLength(1);
  });
});

describe('due_reminders : heure du rappel', () => {
  beforeEach(async () => {
    await subscribe(A, endpoint(1));
    await settings(A, { lunch: '11:00', dinner: '18:00' });
    await plan(A, '2026-12-01', 1, await recipe(A, 'Risotto'));
  });

  it('à l’heure locale pile, jusqu’à 15 min après, jamais avant ni au-delà', async () => {
    expect(await due('2026-12-01T17:59:59+01:00')).toBe(0);
    expect(await due('2026-12-01T18:00:00+01:00')).toBe(1);
    expect(await due('2026-12-01T18:14:59+01:00')).toBe(1);
    expect(await due('2026-12-01T18:15:00+01:00')).toBe(0);
  });

  it('rien si le créneau est vide ou un autre jour', async () => {
    expect(await due('2026-12-01T11:00:00+01:00')).toBe(0); // midi : rien de prévu
    expect(await due('2026-12-02T18:00:00+01:00')).toBe(0); // lendemain
  });

  it('rappel désactivé ou aucun appareil abonné : rien', async () => {
    await settings(A, { lunch: '11:00' });
    expect(await due('2026-12-01T18:00:00+01:00')).toBe(0);
    await settings(A, { dinner: '18:00' });
    expect(await due('2026-12-01T18:00:00+01:00')).toBe(1);
    await db.exec('delete from public.push_subscriptions');
    expect(await due('2026-12-01T18:00:00+01:00')).toBe(0);
  });

  it('suit le passage à l’heure d’été (18 h à Paris : 17 h UTC l’hiver, 16 h UTC l’été)', async () => {
    const id = await recipe(A, 'Salade');
    await plan(A, '2027-03-27', 1, id); // veille du changement
    await plan(A, '2027-03-28', 1, id); // jour du changement
    expect(await due('2027-03-27T16:00:00Z')).toBe(0);
    expect(await due('2027-03-27T17:00:00Z')).toBe(1);
    expect(await due('2027-03-28T16:00:00Z')).toBe(1);
    expect(await due('2027-03-28T17:00:00Z')).toBe(0);
  });

  it('date locale de l’utilisateur, pas celle du serveur', async () => {
    await settings(A, { dinner: '20:00', zone: 'America/Montreal' });
    expect(await due('2026-12-02T01:00:00Z')).toBe(1); // le 2 en UTC, encore le 1er à Montréal
    await settings(A, { dinner: '08:00', zone: 'Pacific/Noumea' });
    expect(await due('2026-11-30T21:00:00Z')).toBe(1); // le 30 en UTC, déjà le 1er à Nouméa
  });

  it('une recette d’un autre compte citée dans le planning n’est jamais révélée', async () => {
    const secret = await recipe(B, 'Recette secrète de B');
    await as('authenticated', A, () => plan(A, '2026-12-05', 1, secret));
    expect(await due('2026-12-05T18:00:00+01:00')).toBe(0);
  });
});

describe('claim_due_reminders', () => {
  const NOW = '2026-12-01T18:00:30+01:00';
  beforeEach(async () => {
    await subscribe(A, endpoint(1));
    await subscribe(A, endpoint(2));
    await settings(A, { dinner: '18:00' });
    await plan(A, '2026-12-01', 1, await recipe(A, 'Risotto'));
  });

  it('renvoie le plat et les appareils, une seule fois', async () => {
    const [c, ...rest] = await claim(NOW);
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ user_id: A, meal: 1, recipe_name: 'Risotto', time_min: 35 });
    expect(c!.subscriptions.map((s) => s.endpoint).sort()).toEqual([endpoint(1), endpoint(2)]);
    expect(c!.subscriptions[0]).toMatchObject({ p256dh: P256DH, auth: AUTH });
    expect(await claim(NOW)).toEqual([]);
    expect(await claim('2026-12-01T18:05:00+01:00')).toEqual([]);
  });

  it('réservation rendue (échec d’envoi) : redonné au passage suivant', async () => {
    expect(await claim(NOW)).toHaveLength(1);
    await as('service_role', null, () => db.exec('delete from public.reminder_log'));
    expect(await claim('2026-12-01T18:02:00+01:00')).toHaveLength(1);
  });

  it('heure changée dans la journée : un nouveau rappel à la nouvelle heure', async () => {
    expect(await claim(NOW)).toHaveLength(1);
    await settings(A, { dinner: '19:00' });
    expect(await claim('2026-12-01T19:00:00+01:00')).toHaveLength(1);
  });

  it('chaque utilisateur ne reçoit que son repas, sur ses appareils', async () => {
    await subscribe(B, endpoint('b'));
    await settings(B, { dinner: '18:00' });
    await plan(B, '2026-12-01', 1, await recipe(B, 'Soupe'));
    const claims = await claim(NOW);
    expect(claims.find((c) => c.user_id === B)).toMatchObject({ recipe_name: 'Soupe', subscriptions: [{ endpoint: endpoint('b') }] });
    expect(claims.find((c) => c.user_id === A)!.subscriptions).toHaveLength(2);
  });
});

describe('droits et RLS', () => {
  it('fonctions serveur et journal inaccessibles aux clients', async () => {
    for (const role of ['anon', 'authenticated'] as const) {
      for (const sql of ['public.due_reminders()', 'public.claim_due_reminders()', 'public.reminder_log'])
        await expect(as(role, A, () => db.query(`select * from ${sql}`)), `${role} ${sql}`).rejects.toThrow(/permission denied/);
    }
    await expect(subscribe(null, endpoint(1), 'anon')).rejects.toThrow(/permission denied/);
    await expect(subscribe(null, endpoint(1))).rejects.toThrow(/Connexion requise/);
  });

  it('chacun ne voit et ne supprime que ses réglages, appareils et jeton de widget', async () => {
    const tables = ['reminder_settings', 'push_subscriptions', 'widget_tokens'];
    await settings(A, { dinner: '18:00' });
    await subscribe(A, endpoint(1));
    await as('authenticated', A, () => db.query('insert into public.widget_tokens (token_hash) values ($1)', ['a'.repeat(64)]));
    await as('authenticated', B, async () => {
      for (const table of tables) {
        expect(await rows(`select * from public.${table}`)).toEqual([]);
        await db.exec(`delete from public.${table}`);
      }
      await expect(
        db.query('insert into public.widget_tokens (user_id, token_hash) values ($1, $2)', [A, 'b'.repeat(64)]),
      ).rejects.toThrow(/row-level security/);
      await expect(db.query('update public.push_subscriptions set user_id = $1', [B])).rejects.toThrow(/permission denied/);
    });
    for (const table of tables) expect(await rows(`select * from public.${table}`)).toHaveLength(1);
  });
});

describe('save_push_subscription', () => {
  it('téléphone partagé : l’appareil passe au dernier compte connecté', async () => {
    await subscribe(A, endpoint(1));
    await subscribe(B, endpoint(1));
    expect(await rows('select user_id from public.push_subscriptions')).toEqual([{ user_id: B }]);
  });

  it('10 appareils au plus, les plus récents', async () => {
    for (let i = 0; i < 12; i++) await subscribe(A, endpoint(i));
    const kept = (await rows<{ endpoint: string }>('select endpoint from public.push_subscriptions')).map((r) => r.endpoint);
    expect(kept).toHaveLength(10);
    expect(kept).not.toContain(endpoint(0));
    expect(kept).toContain(endpoint(11));
  });

  it.each([
    'http://web.push.apple.com/x',
    'https://evil.test/web.push.apple.com/',
    'https://web.push.apple.com.evil.test/x',
    'https://user@evil.test/https://web.push.apple.com/',
    'https://169.254.169.254/latest',
    'https://push.services.mozilla.com.test/x',
  ])('refuse une adresse qui n’est pas un service de push : %s', async (url) => {
    await expect(subscribe(A, url)).rejects.toThrow(/check constraint/);
  });

  it.each([
    'https://web.push.apple.com/QGuQyavXutnMH',
    'https://fcm.googleapis.com/fcm/send/abc:def',
    'https://updates.push.services.mozilla.com/wpush/v2/gAAA',
    'https://wns2-par02p.notify.windows.com/w/?token=BQ',
  ])('accepte les vrais services : %s', async (url) => {
    await subscribe(A, url);
    expect(await rows('select 1 from public.push_subscriptions')).toHaveLength(1);
  });
});

describe('reminder_settings', () => {
  it('refuse un fuseau inconnu (il bloquerait les rappels de tous)', async () => {
    await expect(settings(A, { dinner: '18:00', zone: 'Mars/Olympus' })).rejects.toThrow(/time zone/);
    expect(await due('2026-12-01T18:00:00+01:00')).toBe(0);
  });
});

describe('reminders-cron.sql', () => {
  beforeAll(async () => {
    // pg_cron, pg_net et Vault n'existent pas dans PGlite : doublures qui enregistrent les appels.
    await db.exec(`
      create schema cron; create schema net; create schema vault;
      create table cron.job (name text primary key, schedule text, command text);
      create table cron.job_run_details (end_time timestamptz);
      create function cron.schedule(n text, s text, c text) returns bigint language sql as
        $$ insert into cron.job values (n, s, c) on conflict (name) do update set schedule = s, command = c returning 1::bigint $$;
      create table net.calls (url text, headers jsonb, body jsonb);
      create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds int) returns bigint language sql as
        $$ insert into net.calls values ($1, $2, $3) returning 1::bigint $$;
      create table vault.decrypted_secrets (name text, decrypted_secret text);
    `);
  });
  const runCron = () => db.exec(cron.replace(/^create extension.*$/gm, ''));

  it('appelle la fonction seulement s’il y a un rappel, avec le secret ; ré-exécutable', async () => {
    await runCron();
    await runCron();
    expect(await rows('select name, schedule from cron.job order by name')).toEqual([
      { name: 'chefitto-cleanup', schedule: '17 3 * * *' },
      { name: 'chefitto-meal-reminders', schedule: '* * * * *' },
    ]);
    const tick = async () => {
      for (const { command } of await rows<{ command: string }>('select command from cron.job order by name')) await db.exec(command);
    };
    await tick();
    expect(await rows('select * from net.calls')).toEqual([]);

    // Un rappel dû « maintenant » : heure et date courantes en UTC.
    await subscribe(A, endpoint(1));
    const [now] = await rows<{ d: string; t: string }>(
      `select (now() at time zone 'UTC')::date::text as d, date_trunc('minute', now() at time zone 'UTC')::time::text as t`,
    );
    await settings(A, { dinner: now!.t, zone: 'UTC' });
    await plan(A, now!.d, 1, await recipe(A, 'Risotto'));
    await expect(tick()).rejects.toThrow(/Secrets Vault/);
    await db.exec(
      `insert into vault.decrypted_secrets values ('chefitto_functions_url', 'https://x.supabase.co/functions/v1'), ('chefitto_cron_secret', 's3cret')`,
    );
    await tick();
    expect(await rows('select * from net.calls')).toEqual([
      {
        url: 'https://x.supabase.co/functions/v1/meal-reminders',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': 's3cret' },
        body: { action: 'send' },
      },
    ]);
  });

  it('non exécutable par les clients', async () => {
    await runCron();
    await expect(as('authenticated', A, () => db.query('select public.trigger_meal_reminders()'))).rejects.toThrow(/permission denied/);
  });
});
