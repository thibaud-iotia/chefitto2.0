// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatDuration,
  handleMealReminders,
  reminderMessage,
  supabaseReminderStore,
  supabaseUserVerifier,
  TEST_MESSAGE,
  type DueReminder,
  type ReminderDeps,
  type ReminderStore,
} from './mealReminders';
import { toBase64Url, type PushTarget, type VapidKeys } from './webPush';

const P256DH = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';
const device = (n: number): PushTarget => ({ endpoint: `https://web.push.apple.com/${n}`, p256dh: P256DH, auth: 'BTBZMqHH6r4Tts7J_aSIgg' });

const reminder: DueReminder = {
  userId: 'u1',
  mealDate: '2026-12-01',
  meal: 1,
  at: '18:00:00',
  recipeId: 'r1',
  recipeName: 'Risotto au chorizo',
  timeMin: 35,
  subscriptions: [device(1), device(2)],
};

let vapid: VapidKeys;
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  vapid = {
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!,
    subject: 'https://exemple.test',
  };
});

/** Réponse du service de push, par appareil (défaut 201). */
let statuses: Record<string, number>;
const fetchImpl = vi.fn<typeof fetch>();
const store = {
  claim: vi.fn<ReminderStore['claim']>(),
  release: vi.fn<ReminderStore['release']>(),
  subscriptions: vi.fn<ReminderStore['subscriptions']>(),
  removeSubscription: vi.fn<ReminderStore['removeSubscription']>(),
};
const log = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  statuses = {};
  fetchImpl.mockImplementation(async (url) => new Response(null, { status: statuses[String(url)] ?? 201 }));
  store.claim.mockResolvedValue([reminder]);
  store.release.mockResolvedValue();
  store.subscriptions.mockResolvedValue([device(1)]);
  store.removeSubscription.mockResolvedValue();
});

const deps = (over: Partial<ReminderDeps> = {}): ReminderDeps => ({
  store,
  vapid,
  cronSecret: 's3cret',
  verifyUser: async (a) => (a === 'Bearer ok' ? 'u1' : null),
  allowTest: () => true,
  fetchImpl,
  log,
  ...over,
});
const send = (over?: Partial<ReminderDeps>, cronSecret: string | null = 's3cret') =>
  handleMealReminders({ action: 'send' }, { cronSecret, authorization: null }, deps(over));
const test = (over?: Partial<ReminderDeps>, authorization: string | null = 'Bearer ok') =>
  handleMealReminders({ action: 'test' }, { cronSecret: null, authorization }, deps(over));

describe('message', () => {
  it('repas, plat, durée, fiche à ouvrir', () => {
    expect(reminderMessage(reminder)).toEqual({
      title: 'Ce soir : Risotto au chorizo',
      body: 'C’est l’heure de préparer · 35 min. Touchez pour voir la recette.',
      path: '/recipe/r1',
      tag: 'meal-2026-12-01-1',
    });
    expect(reminderMessage({ ...reminder, meal: 0 }).title).toBe('Ce midi : Risotto au chorizo');
  });
  it.each([
    [5, '5 min'],
    [60, '1 h'],
    [65, '1 h 05'],
    [150, '2 h 30'],
  ])('durée %i → %s', (min, text) => expect(formatDuration(min)).toBe(text));
});

describe('action « send » (pg_cron)', () => {
  it('envoie à tous les appareils, pour 2 h au plus', async () => {
    expect(await send()).toEqual({ status: 200, body: { sent: 2, failed: 0 } });
    // Envois en parallèle, chacun après son chiffrement : l'ordre des requêtes n'est pas garanti.
    expect(fetchImpl.mock.calls.map(([url]) => String(url)).sort()).toEqual([device(1).endpoint, device(2).endpoint]);
    for (const [, init] of fetchImpl.mock.calls) expect(init!.headers).toMatchObject({ TTL: '7200' });
    expect(store.release).not.toHaveBeenCalled();
  });

  it('rien à envoyer', async () => {
    store.claim.mockResolvedValue([]);
    expect(await send()).toEqual({ status: 200, body: { sent: 0, failed: 0 } });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('appareil désabonné : supprimé, l’autre reçoit', async () => {
    statuses[device(1).endpoint] = 410;
    expect(await send()).toMatchObject({ body: { sent: 1, failed: 0 } });
    expect(store.removeSubscription.mock.calls).toEqual([[device(1).endpoint]]);
    expect(store.release).not.toHaveBeenCalled();
  });

  it('tout échoue : la réservation est rendue pour réessayer', async () => {
    statuses[device(1).endpoint] = 503;
    statuses[device(2).endpoint] = 500;
    expect(await send()).toEqual({ status: 200, body: { sent: 0, failed: 2 } });
    expect(store.release).toHaveBeenCalledWith(reminder);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('un appareil sur deux échoue : pas de nouvel essai (il ferait un doublon sur l’autre)', async () => {
    statuses[device(1).endpoint] = 503;
    expect(await send()).toMatchObject({ body: { sent: 1, failed: 1 } });
    expect(store.release).not.toHaveBeenCalled();
  });

  it('échec du ménage : signalé, n’empêche pas les autres envois', async () => {
    statuses[device(1).endpoint] = 503;
    statuses[device(2).endpoint] = 410;
    store.removeSubscription.mockRejectedValue(new Error('x'));
    store.release.mockRejectedValue(new Error('x'));
    expect(await send()).toMatchObject({ status: 200, body: { sent: 0, failed: 1 } });
    expect(log).toHaveBeenLastCalledWith('meal-reminders: réservation non rendue');
  });

  it.each([null, '', 'autre'])('secret %j : refusé, rien n’est réservé', async (secret) => {
    expect((await send({}, secret)).status).toBe(401);
    expect(store.claim).not.toHaveBeenCalled();
  });

  it('secret serveur absent : refusé (jamais ouvert par défaut)', async () => {
    expect((await send({ cronSecret: null }, '')).status).toBe(401);
    expect((await send({ cronSecret: '' }, '')).status).toBe(401);
  });

  it('clés VAPID absentes : 503, rien n’est réservé', async () => {
    expect((await send({ vapid: null })).status).toBe(503);
    expect(store.claim).not.toHaveBeenCalled();
  });
});

describe('action « test » (appli)', () => {
  it('envoie aux appareils de l’utilisateur', async () => {
    expect(await test()).toEqual({ status: 200, body: { sent: 1, failed: 0 } });
    expect(store.subscriptions).toHaveBeenCalledWith('u1');
    expect(TEST_MESSAGE.path).toBe('/profile/reminders');
  });
  it('jeton invalide : 401', async () => {
    expect((await test({}, 'Bearer faux')).status).toBe(401);
    expect((await test({}, null)).status).toBe(401);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
  it('limité : 429', async () => expect((await test({ allowTest: () => false })).status).toBe(429));
  it('aucun appareil : 404', async () => {
    store.subscriptions.mockResolvedValue([]);
    expect((await test()).status).toBe(404);
  });
  it.each([
    [403, 'Notifications mal configurées sur le serveur : votre téléphone n’est pas en cause.'],
    [503, 'Service de notifications indisponible : réessayez plus tard.'],
    [410, 'Abonnement expiré : désactivez puis réactivez les notifications.'],
  ])('réponse %i du service de push : 502, avec quoi faire', async (status, error) => {
    statuses[device(1).endpoint] = status;
    expect(await test()).toEqual({ status: 502, body: { error } });
  });
});

it.each([null, {}, { action: 'x' }, 'send', []])('requête invalide : %j', async (body) => {
  expect((await handleMealReminders(body, { cronSecret: 's3cret', authorization: null }, deps())).status).toBe(400);
});

describe('supabaseReminderStore', () => {
  const calls: [string, RequestInit | undefined][] = [];
  const reply = (body: unknown, status = 200) =>
    vi.fn<typeof fetch>(async (url, init) => {
      calls.push([String(url), init]);
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    });
  beforeEach(() => (calls.length = 0));

  it('claim : appelle la fonction SQL et convertit les lignes', async () => {
    const row = {
      user_id: 'u1', meal_date: '2026-12-01', meal: 1, at: '18:00:00', recipe_id: 'r1', recipe_name: 'Risotto au chorizo', time_min: 35,
      subscriptions: reminder.subscriptions,
    };
    const s = supabaseReminderStore('https://p.supabase.co/', 'eyJkey', reply([row, { ...row, subscriptions: null }]));
    expect(await s.claim()).toEqual([reminder, { ...reminder, subscriptions: [] }]);
    expect(calls[0]).toMatchObject(['https://p.supabase.co/rest/v1/rpc/claim_due_reminders', { method: 'POST', headers: { apikey: 'eyJkey', Authorization: 'Bearer eyJkey' } }]);
  });

  it('release / subscriptions / removeSubscription : filtres encodés', async () => {
    const s = supabaseReminderStore('https://p.supabase.co', 'sb_secret_x', reply([device(1)]));
    expect(await s.subscriptions('u1')).toEqual([device(1)]);
    await s.release(reminder);
    await s.removeSubscription('https://web.push.apple.com/a?b=c&d');
    expect(calls.map(([u, i]) => [i?.method, u.replace('https://p.supabase.co/rest/v1/', '')])).toEqual([
      [undefined, 'push_subscriptions?select=endpoint,p256dh,auth&user_id=eq.u1'],
      ['DELETE', 'reminder_log?user_id=eq.u1&meal_date=eq.2026-12-01&meal=eq.1&at=eq.18%3A00%3A00'],
      ['DELETE', 'push_subscriptions?endpoint=eq.https%3A%2F%2Fweb.push.apple.com%2Fa%3Fb%3Dc%26d'],
    ]);
    expect(calls[0]![1]!.headers).not.toHaveProperty('Authorization');
  });

  it('erreur de la base : signalée sans l’adresse de l’appareil', async () => {
    const s = supabaseReminderStore('https://p.supabase.co', 'k', reply({}, 500));
    await expect(s.removeSubscription('https://web.push.apple.com/secret')).rejects.toThrow('Base de données : 500 sur push_subscriptions');
  });
});

describe('supabaseUserVerifier', () => {
  it('interroge Supabase Auth', async () => {
    const f = vi.fn<typeof fetch>(async () => Response.json({ id: 'u1' }));
    expect(await supabaseUserVerifier('https://p.supabase.co', 'anon', f)('Bearer t')).toBe('u1');
    expect(f).toHaveBeenCalledWith('https://p.supabase.co/auth/v1/user', { headers: { apikey: 'anon', Authorization: 'Bearer t' } });
  });
  it('jeton absent, refusé ou réponse inattendue : null', async () => {
    const verify = (r: () => Response) => supabaseUserVerifier('https://p.supabase.co', 'anon', async () => r());
    expect(await verify(() => Response.json({ id: 'u1' }))(null)).toBeNull();
    expect(await verify(() => new Response('{}', { status: 401 }))('Bearer t')).toBeNull();
    expect(await verify(() => new Response('pas du json'))('Bearer t')).toBeNull();
  });
});
