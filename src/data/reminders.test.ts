import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../../supabase/functions/_shared/webPush';
import { DEFAULT_REMINDERS, localTimeZone, withMealReminder } from '../domain/reminders';
import { createAppStore } from '../store/appStore';
import { LocalRepository } from './localRepository';
import type { PushDevice, PushKeys, PushSupport } from './push';
import { createReminderService, defaultReminderService } from './reminders';

const user = { id: 'u1', email: 'toto@cuisine.fr' };
const other = { id: 'u2', email: 'autre@cuisine.fr' };
const KEYS: PushKeys = { endpoint: 'https://web.push.apple.com/1', p256dh: 'P', auth: 'A' };
const DINNER = withMealReminder(DEFAULT_REMINDERS, 1, { on: true, at: '19:00' });
const OWNER = 'chefitto:push-user';

/** Appareil simulé : `keys` = abonnement en cours. */
function fakeDevice() {
  const d = {
    keys: null as PushKeys | null,
    status: 'ready' as PushSupport,
    ok: true,
    support: () => d.status,
    granted: () => d.ok,
    current: vi.fn(async () => d.keys),
    subscribe: vi.fn(async () => (d.keys = KEYS)),
    unsubscribe: vi.fn(async () => void (d.keys = null)),
  };
  return d satisfies PushDevice;
}

let device: ReturnType<typeof fakeDevice>;
let repo: LocalRepository;
const fetchImpl = vi.fn<typeof fetch>();
const make = (over: Partial<Parameters<typeof createReminderService>[0]> = {}) =>
  createReminderService({ repo, device, remindersUrl: 'api/meal-reminders', widgetUrl: 'api/today-widget', fetchImpl, ...over });
const stored = () => JSON.parse(localStorage.getItem('chefitto:v1:reminders:u1') ?? '{}') as { devices?: PushKeys[]; widget?: { hash: string } };

beforeEach(() => {
  device = fakeDevice();
  repo = new LocalRepository();
  fetchImpl.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('réglages', () => {
  it('valeurs par défaut, puis enregistrées avec le fuseau du téléphone', async () => {
    expect(await make().load(user)).toEqual({ settings: DEFAULT_REMINDERS, deviceOn: false, widgetSince: null });
    await make().saveSettings(user, { ...DINNER, timeZone: 'Mars/Olympus' });
    expect((await make().load(user)).settings).toEqual({ ...DINNER, timeZone: localTimeZone() });
    expect((await make().load(other)).settings).toEqual(DEFAULT_REMINDERS);
  });
});

describe('abonnement de l’appareil', () => {
  it('active : abonnement enregistré, les deux repas activés si aucun ne l’était', async () => {
    const next = await make().enableDevice(user, DEFAULT_REMINDERS);
    expect(next.meals.map((m) => m.on)).toEqual([true, true]);
    expect(stored().devices).toEqual([KEYS]);
    expect(await make().load(user)).toMatchObject({ deviceOn: true, settings: { meals: next.meals } });
    expect((await make().load(other)).deviceOn).toBe(false);
  });

  it('active : respecte le repas déjà choisi', async () => {
    expect((await make().enableDevice(user, DINNER)).meals.map((m) => m.on)).toEqual([false, true]);
  });

  it('autorisation refusée : rien n’est enregistré', async () => {
    device.subscribe.mockRejectedValueOnce(new Error('refusées'));
    await expect(make().enableDevice(user, DEFAULT_REMINDERS)).rejects.toThrow('refusées');
    expect(stored().devices).toBeUndefined();
    expect(localStorage.getItem(OWNER)).toBeNull();
  });

  it('désactive : retiré du serveur et du téléphone', async () => {
    await make().enableDevice(user, DINNER);
    await make().disableDevice(user);
    expect(stored().devices).toEqual([]);
    expect(device.keys).toBeNull();
    expect((await make().load(user)).deviceOn).toBe(false);
  });

  it('abonnement perdu ou appareil incompatible : affiché désactivé', async () => {
    await make().enableDevice(user, DINNER);
    device.keys = null;
    expect((await make().load(user)).deviceOn).toBe(false);
    device.status = 'denied';
    device.current.mockClear();
    expect((await make().load(user)).deviceOn).toBe(false);
    expect(device.current).not.toHaveBeenCalled();
  });
});

describe('sync (au démarrage)', () => {
  it('appareil jamais abonné : aucun appel', async () => {
    const save = vi.spyOn(repo, 'savePushSubscription');
    await make().sync(user);
    expect(save).not.toHaveBeenCalled();
    expect(device.subscribe).not.toHaveBeenCalled();
  });

  it('abonnement renouvelé par iOS : réabonné et renvoyé au serveur', async () => {
    await make().enableDevice(user, DINNER);
    device.keys = null;
    await repo.removePushSubscription(user, KEYS.endpoint);
    await make().sync(user);
    expect(stored().devices).toEqual([KEYS]);
  });

  it('fuseau changé (voyage) : mis à jour, sinon pas d’écriture', async () => {
    await make().enableDevice(user, DINNER);
    const save = vi.spyOn(repo, 'saveReminders');
    await make().sync(user);
    expect(save).not.toHaveBeenCalled();
    await repo.saveReminders(user, { ...DINNER, timeZone: 'America/Montreal' });
    await make().sync(user);
    expect((await repo.getReminders(user)).timeZone).toBe(localTimeZone());
  });

  it('autorisation retirée entre-temps : ne redemande rien', async () => {
    await make().enableDevice(user, DINNER);
    device.subscribe.mockClear();
    device.keys = null;
    device.ok = false;
    await make().sync(user);
    expect(device.subscribe).not.toHaveBeenCalled();
  });

  it('autre compte sur le téléphone : désabonné du précédent', async () => {
    await make().enableDevice(user, DINNER);
    await make().sync(other);
    expect(device.keys).toBeNull();
    expect(localStorage.getItem(OWNER)).toBeNull();
  });
});

describe('forget (déconnexion)', () => {
  it('retire l’abonnement du compte', async () => {
    await make().enableDevice(user, DINNER);
    await make().forget(user);
    expect(stored().devices).toEqual([]);
    expect(device.keys).toBeNull();
  });
  it('hors réseau : n’échoue pas, ne bloque pas plus de 3 s, désabonne le téléphone', async () => {
    await make().enableDevice(user, DINNER);
    vi.useFakeTimers();
    vi.spyOn(repo, 'removePushSubscription').mockReturnValue(new Promise(() => undefined));
    const done = vi.fn();
    void make().forget(user).then(done);
    await vi.advanceTimersByTimeAsync(2999);
    expect(done).not.toHaveBeenCalled();
    expect(device.keys).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });
  it('erreur : ignorée', async () => {
    await make().enableDevice(user, DINNER);
    vi.spyOn(repo, 'removePushSubscription').mockRejectedValue(new Error('x'));
    await expect(make().forget(user)).resolves.toBeUndefined();
  });
  it('appareil non abonné : rien', async () => {
    await make().forget(user);
    expect(device.unsubscribe).not.toHaveBeenCalled();
  });
});

describe('notification de test', () => {
  it('appelle la fonction avec le jeton de l’utilisateur', async () => {
    vi.spyOn(repo, 'getAccessToken').mockResolvedValue('jwt');
    fetchImpl.mockResolvedValue(Response.json({ sent: 1, failed: 0 }));
    await make({ apiKey: 'anon' }).sendTest();
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/meal-reminders$/);
    expect(init).toMatchObject({ method: 'POST', body: '{"action":"test"}', headers: { apikey: 'anon', Authorization: 'Bearer jwt' } });
  });
  it('message du serveur, ou message générique', async () => {
    fetchImpl.mockResolvedValueOnce(Response.json({ error: 'Trop de tests' }, { status: 429 }));
    await expect(make().sendTest()).rejects.toThrow('Trop de tests');
    fetchImpl.mockResolvedValueOnce(new Response('oups', { status: 500 }));
    await expect(make().sendTest()).rejects.toThrow('impossible (500)');
  });
  it('sans serveur', async () => {
    await expect(make({ remindersUrl: null }).sendTest()).rejects.toThrow('Supabase');
  });
});

describe('widget', () => {
  it('seule l’empreinte du jeton est enregistrée ; recréer change de jeton', async () => {
    const token = (script: string) => /"token": "([A-Za-z0-9_-]{43})"/.exec(script)![1]!;
    const first = token(await make().createWidget(user));
    expect(stored().widget!.hash).toBe(await sha256Hex(first));
    expect(localStorage.getItem('chefitto:v1:reminders:u1')).not.toContain(first);
    const script = await make().createWidget(user);
    expect(token(script)).not.toBe(first);
    expect(stored().widget!.hash).toBe(await sha256Hex(token(script)));
    expect(script).toMatch(/"endpoint": "http:\/\/[^"]+\/api\/today-widget"/); // absolue : le script tourne hors de l'appli
    expect((await make().load(user)).widgetSince).not.toBeNull();
  });
  it('désactiver', async () => {
    await make().createWidget(user);
    await make().deleteWidget(user);
    expect((await make().load(user)).widgetSince).toBeNull();
  });
  it('sans serveur', async () => {
    expect(make({ widgetUrl: null }).widgetAvailable).toBe(false);
    await expect(make({ widgetUrl: null }).createWidget(user)).rejects.toThrow('Supabase');
  });
});

describe('defaultReminderService', () => {
  it('mode local sans configuration : ni notifications, ni widget', () => {
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '');
    const s = defaultReminderService(repo);
    expect(s.device.support()).toBe('unconfigured');
    expect(s.widgetAvailable).toBe(false);
  });
  it('Supabase : fonctions du projet', async () => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://p.supabase.co/');
    const supa = Object.assign(new LocalRepository(), { mode: 'supabase' }) as unknown as LocalRepository;
    expect(await defaultReminderService(supa).createWidget(user)).toContain('https://p.supabase.co/functions/v1/today-widget');
  });
});

describe('store', () => {
  it('synchronise à la connexion, oublie l’appareil avant la déconnexion', async () => {
    const order: string[] = [];
    const reminders = make();
    const sync = vi.spyOn(reminders, 'sync').mockRejectedValue(new Error('hors ligne')); // sans effet sur le chargement
    vi.spyOn(reminders, 'forget').mockImplementation(async () => void order.push('forget'));
    vi.spyOn(repo, 'signOut').mockImplementation(async () => void order.push('signOut'));
    const store = createAppStore(repo, undefined, undefined, undefined, undefined, reminders);
    await store.getState().signIn('toto@cuisine.fr', 'x');
    expect(store.getState().status).toBe('ready');
    expect(sync).toHaveBeenCalledWith(store.getState().user);
    await store.getState().signOut();
    expect(order).toEqual(['forget', 'signOut']);
  });
});
