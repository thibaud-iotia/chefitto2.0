/** Abonnement de cet appareil aux notifications (Web Push). */

export interface PushKeys {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * - `ready` : notifications possibles (autorisation accordée ou à demander) ;
 * - `install` : iPhone, hors de l'écran d'accueil (Safari ne propose pas les notifications dans un onglet) ;
 * - `denied` : refusées dans les réglages du téléphone ;
 * - `unsupported` : navigateur sans Web Push ;
 * - `unconfigured` : clé publique VAPID absente du build.
 */
export type PushSupport = 'ready' | 'install' | 'denied' | 'unsupported' | 'unconfigured';

export interface PushDevice {
  support(): PushSupport;
  /** Autorisation déjà accordée : on peut se réabonner sans rien demander. */
  granted(): boolean;
  /** Abonnement actif, créé avec la clé actuelle du serveur. */
  current(): Promise<PushKeys | null>;
  /** Demande l'autorisation si besoin (à appeler directement dans un geste de l'utilisateur) puis abonne l'appareil. */
  subscribe(): Promise<PushKeys>;
  unsubscribe(): Promise<void>;
}

/** Appareil sans notifications (tests, rendu hors navigateur). */
export const noPushDevice: PushDevice = {
  support: () => 'unconfigured',
  granted: () => false,
  current: async () => null,
  subscribe: () => Promise.reject(new Error('Notifications indisponibles')),
  unsubscribe: async () => undefined,
};

function decodeKey(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  // iPadOS se présente comme un Mac : on le reconnaît à l'écran tactile.
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return (navigator as { standalone?: boolean }).standalone === true || !!window.matchMedia?.('(display-mode: standalone)').matches;
}

/** Service worker actif. `ready` n'aboutit jamais s'il n'y en a pas (dev, navigation privée). */
async function registration(timeoutMs = 8000): Promise<ServiceWorkerRegistration> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('L’appli n’est pas encore prête : fermez-la, rouvrez-la puis réessayez.')), timeoutMs);
  });
  try {
    return await Promise.race([navigator.serviceWorker.ready, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function toKeys(sub: PushSubscription): PushKeys {
  const { endpoint, keys } = sub.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) throw new Error('Abonnement aux notifications incomplet');
  return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/** Abonnement créé avec une autre clé VAPID (clés régénérées) : le serveur ne pourrait plus s'en servir. */
function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const used = sub.options?.applicationServerKey;
  if (!used) return true; // non exposée par le navigateur
  const bytes = new Uint8Array(used);
  return bytes.length === key.length && bytes.every((b, i) => b === key[i]);
}

export function browserPushDevice(vapidPublicKey: string | undefined): PushDevice {
  if (!vapidPublicKey) return noPushDevice;
  const key = decodeKey(vapidPublicKey);

  const support = (): PushSupport => {
    const capable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    if (!capable) return isIos() && !isStandalone() ? 'install' : 'unsupported';
    return Notification.permission === 'denied' ? 'denied' : 'ready';
  };
  const existing = async () => {
    const reg = await navigator.serviceWorker?.getRegistration();
    return (await reg?.pushManager?.getSubscription()) ?? null;
  };

  return {
    support,
    granted: () => 'Notification' in window && Notification.permission === 'granted',
    async current() {
      const sub = await existing();
      return sub && sameKey(sub, key) ? toKeys(sub) : null;
    },
    async subscribe() {
      // Premier `await` = la demande d'autorisation : iOS l'ignore en dehors du geste de l'utilisateur.
      if ((await Notification.requestPermission()) !== 'granted') {
        throw new Error('Notifications refusées : autorisez-les dans les réglages du téléphone.');
      }
      const reg = await registration();
      const old = await reg.pushManager.getSubscription();
      if (old && !sameKey(old, key)) await old.unsubscribe();
      else if (old) return toKeys(old);
      return toKeys(await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
    },
    async unsubscribe() {
      await (await existing())?.unsubscribe();
    },
  };
}
