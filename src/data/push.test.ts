import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserPushDevice, noPushDevice } from './push';

const VAPID = 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15';

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

function fakeSub(id = '1', key: ArrayBuffer | null = bytes(VAPID).buffer) {
  return {
    options: { applicationServerKey: key },
    toJSON: () => ({ endpoint: `https://web.push.apple.com/${id}`, keys: { p256dh: 'P', auth: 'A' } }),
    unsubscribe: vi.fn(async () => true),
  };
}
const KEYS = (id = '1') => ({ endpoint: `https://web.push.apple.com/${id}`, p256dh: 'P', auth: 'A' });

const pushManager = { getSubscription: vi.fn(), subscribe: vi.fn() };
const requestPermission = vi.fn();

function stubBrowser({ permission = 'default', capable = true, ua = IPHONE, standalone = true, ready = true } = {}) {
  vi.stubGlobal('navigator', {
    userAgent: ua,
    maxTouchPoints: 5,
    standalone,
    ...(capable
      ? {
          serviceWorker: {
            ready: ready ? Promise.resolve({ pushManager }) : new Promise(() => undefined),
            getRegistration: async () => ({ pushManager }),
          },
        }
      : {}),
  });
  if (capable) {
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { permission, requestPermission });
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  pushManager.getSubscription.mockResolvedValue(null);
  pushManager.subscribe.mockResolvedValue(fakeSub());
  requestPermission.mockResolvedValue('granted');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('support', () => {
  it('sans clé VAPID : non configuré', () => {
    stubBrowser();
    expect(browserPushDevice(undefined)).toBe(noPushDevice);
    expect(browserPushDevice('').support()).toBe('unconfigured');
  });
  it('iPhone sur l’écran d’accueil : prêt', () => {
    stubBrowser();
    expect(browserPushDevice(VAPID).support()).toBe('ready');
  });
  it('iPhone dans un onglet Safari : à installer ; iPad (se dit Mac) aussi', () => {
    stubBrowser({ capable: false, standalone: false });
    expect(browserPushDevice(VAPID).support()).toBe('install');
    stubBrowser({ capable: false, standalone: false, ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' });
    expect(browserPushDevice(VAPID).support()).toBe('install');
  });
  it('installée mais sans Web Push (iOS < 16.4), ou navigateur sans : non pris en charge', () => {
    stubBrowser({ capable: false });
    expect(browserPushDevice(VAPID).support()).toBe('unsupported');
    stubBrowser({ capable: false, standalone: false, ua: 'Mozilla/5.0 (X11; Linux)' });
    expect(browserPushDevice(VAPID).support()).toBe('unsupported');
  });
  it('refusées dans les réglages', () => {
    stubBrowser({ permission: 'denied' });
    expect(browserPushDevice(VAPID).support()).toBe('denied');
  });
  it('granted', () => {
    stubBrowser({ permission: 'granted' });
    expect(browserPushDevice(VAPID).granted()).toBe(true);
    stubBrowser();
    expect(browserPushDevice(VAPID).granted()).toBe(false);
  });
});

describe('subscribe', () => {
  it('demande l’autorisation de façon synchrone (geste iOS) puis abonne avec la clé du serveur', async () => {
    stubBrowser();
    const p = browserPushDevice(VAPID).subscribe();
    expect(requestPermission).toHaveBeenCalledTimes(1); // avant tout `await`
    expect(await p).toEqual(KEYS());
    expect(pushManager.subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: bytes(VAPID) });
  });
  it('refus : message clair, aucun abonnement', async () => {
    stubBrowser();
    requestPermission.mockResolvedValue('denied');
    await expect(browserPushDevice(VAPID).subscribe()).rejects.toThrow('Notifications refusées');
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
  it('déjà abonné avec la même clé : réutilisé', async () => {
    stubBrowser();
    pushManager.getSubscription.mockResolvedValue(fakeSub('vieux'));
    expect(await browserPushDevice(VAPID).subscribe()).toEqual(KEYS('vieux'));
    expect(pushManager.subscribe).not.toHaveBeenCalled();
  });
  it('clé du serveur changée : ancien abonnement remplacé', async () => {
    stubBrowser();
    const old = fakeSub('vieux', new Uint8Array(65).buffer);
    pushManager.getSubscription.mockResolvedValue(old);
    expect(await browserPushDevice(VAPID).subscribe()).toEqual(KEYS());
    expect(old.unsubscribe).toHaveBeenCalled();
  });
  it('abonnement incomplet : erreur', async () => {
    stubBrowser();
    pushManager.subscribe.mockResolvedValue({ ...fakeSub(), toJSON: () => ({ endpoint: 'x' }) });
    await expect(browserPushDevice(VAPID).subscribe()).rejects.toThrow('incomplet');
  });
  it('service worker jamais prêt : erreur au lieu d’une attente sans fin', async () => {
    vi.useFakeTimers();
    stubBrowser({ ready: false });
    const p = expect(browserPushDevice(VAPID).subscribe()).rejects.toThrow('pas encore prête');
    await vi.advanceTimersByTimeAsync(8000);
    await p;
  });
});

describe('current / unsubscribe', () => {
  it('abonnement actif, ignoré s’il vient d’une autre clé', async () => {
    stubBrowser();
    const device = browserPushDevice(VAPID);
    expect(await device.current()).toBeNull();
    pushManager.getSubscription.mockResolvedValue(fakeSub());
    expect(await device.current()).toEqual(KEYS());
    pushManager.getSubscription.mockResolvedValue(fakeSub('1', null)); // clé non exposée
    expect(await device.current()).toEqual(KEYS());
    pushManager.getSubscription.mockResolvedValue(fakeSub('1', new Uint8Array(3).buffer));
    expect(await device.current()).toBeNull();
  });
  it('désabonne', async () => {
    stubBrowser();
    const sub = fakeSub();
    pushManager.getSubscription.mockResolvedValue(sub);
    await browserPushDevice(VAPID).unsubscribe();
    expect(sub.unsubscribe).toHaveBeenCalled();
  });
  it('sans service worker : rien', async () => {
    stubBrowser({ capable: false });
    expect(await browserPushDevice(VAPID).current()).toBeNull();
    await browserPushDevice(VAPID).unsubscribe();
  });
});

it('noPushDevice', async () => {
  expect(noPushDevice.granted()).toBe(false);
  expect(await noPushDevice.current()).toBeNull();
  await noPushDevice.unsubscribe();
  await expect(noPushDevice.subscribe()).rejects.toThrow('indisponibles');
});
