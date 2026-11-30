import { sha256Hex, toBase64Url } from '../../supabase/functions/_shared/webPush.ts';
import { localTimeZone, withSomeReminder, type ReminderSettings } from '../domain/reminders';
import type { User } from '../domain/types';
import { buildWidgetScript } from '../domain/widgetScript';
import { browserPushDevice, type PushDevice } from './push';
import type { Repository } from './repository';

export interface ReminderState {
  settings: ReminderSettings;
  /** Cet appareil reçoit les notifications de ce compte. */
  deviceOn: boolean;
  /** Date (ISO) de création du jeton du widget ; `null` : pas de widget. */
  widgetSince: string | null;
}

export interface ReminderService {
  readonly device: Pick<PushDevice, 'support'>;
  /** Widget possible (appli reliée à un serveur). */
  readonly widgetAvailable: boolean;
  load(user: User): Promise<ReminderState>;
  saveSettings(user: User, settings: ReminderSettings): Promise<void>;
  /** Abonne cet appareil (à appeler dans un geste de l'utilisateur). Renvoie les réglages, avec au moins un repas activé. */
  enableDevice(user: User, settings: ReminderSettings): Promise<ReminderSettings>;
  disableDevice(user: User): Promise<void>;
  /** Au démarrage : rafraîchit l'abonnement (iOS peut le renouveler) et le fuseau horaire. Sans effet si l'appareil n'est pas abonné. */
  sync(user: User): Promise<void>;
  /** À la déconnexion : cet appareil ne doit plus recevoir les repas de ce compte. N'échoue jamais. */
  forget(user: User): Promise<void>;
  sendTest(): Promise<void>;
  /** Crée un nouveau jeton (l'ancien widget cesse de fonctionner) et renvoie le script à coller dans Scriptable. */
  createWidget(user: User): Promise<string>;
  deleteWidget(user: User): Promise<void>;
}

export interface ReminderServiceOptions {
  repo: Repository;
  device: PushDevice;
  /** Fonction `meal-reminders` (notification de test). */
  remindersUrl: string | null;
  /** Fonction `today-widget`. */
  widgetUrl: string | null;
  apiKey?: string;
  fetchImpl?: typeof fetch;
}

/** Compte auquel cet appareil est abonné. */
const DEVICE_KEY = 'chefitto:push-user';
/** La déconnexion n'attend pas plus longtemps un réseau absent. */
const FORGET_TIMEOUT_MS = 3000;

function readOwner(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}
function writeOwner(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(DEVICE_KEY, userId);
    else localStorage.removeItem(DEVICE_KEY);
  } catch {
    /* stockage indisponible : l'abonnement ne sera pas rafraîchi au démarrage */
  }
}

const absolute = (url: string) => new URL(url, document.baseURI).toString();

export function createReminderService({ repo, device, remindersUrl, widgetUrl, apiKey, fetchImpl }: ReminderServiceOptions): ReminderService {
  const withZone = (s: ReminderSettings): ReminderSettings => ({ ...s, timeZone: localTimeZone() });

  async function release(user: User) {
    const keys = await device.current().catch(() => null);
    const removed = keys ? repo.removePushSubscription(user, keys.endpoint) : Promise.resolve();
    // Désabonnement local d'abord : même hors réseau, l'adresse devient invalide et le serveur la supprimera.
    await device.unsubscribe();
    await removed;
  }

  return {
    device,
    widgetAvailable: !!widgetUrl,

    async load(user) {
      const [settings, keys, widgetSince] = await Promise.all([
        repo.getReminders(user),
        device.support() === 'ready' ? device.current().catch(() => null) : null,
        repo.getWidget(user),
      ]);
      return { settings, deviceOn: !!keys && readOwner() === user.id, widgetSince };
    },

    async saveSettings(user, settings) {
      await repo.saveReminders(user, withZone(settings));
    },

    async enableDevice(user, settings) {
      const keys = await device.subscribe();
      await repo.savePushSubscription(user, keys);
      writeOwner(user.id);
      const next = withSomeReminder(settings);
      await repo.saveReminders(user, withZone(next));
      return next;
    },

    async disableDevice(user) {
      writeOwner(null);
      await release(user);
    },

    async sync(user) {
      const owner = readOwner();
      if (!owner) return;
      if (owner !== user.id) {
        // Autre compte sur ce téléphone : il ne doit pas recevoir les repas du précédent.
        writeOwner(null);
        await device.unsubscribe();
        return;
      }
      if (device.support() !== 'ready' || !device.granted()) return;
      await repo.savePushSubscription(user, (await device.current()) ?? (await device.subscribe()));
      const settings = await repo.getReminders(user);
      if (settings.timeZone !== localTimeZone()) await repo.saveReminders(user, withZone(settings));
    },

    async forget(user) {
      if (!readOwner()) return;
      writeOwner(null);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FORGET_TIMEOUT_MS);
      });
      await Promise.race([release(user).catch(() => undefined), timeout]);
      clearTimeout(timer);
    },

    async sendTest() {
      if (!remindersUrl) throw new Error('Disponible une fois l’appli reliée à Supabase');
      const headers: Record<string, string> = { Accept: 'application/json', 'Content-Type': 'application/json' };
      if (apiKey) headers.apikey = apiKey;
      const token = await repo.getAccessToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const res = await (fetchImpl ?? fetch)(absolute(remindersUrl), { method: 'POST', headers, body: JSON.stringify({ action: 'test' }) });
      if (res.ok) return;
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      throw new Error(typeof body?.error === 'string' ? body.error : `Notification de test impossible (${res.status})`);
    },

    async createWidget(user) {
      if (!widgetUrl) throw new Error('Disponible une fois l’appli reliée à Supabase');
      const token = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      await repo.saveWidget(user, await sha256Hex(token));
      return buildWidgetScript({ endpoint: absolute(widgetUrl), token, appUrl: document.baseURI });
    },

    async deleteWidget(user) {
      await repo.deleteWidget(user);
    },
  };
}

/** Configure le service selon l'environnement de build (même logique que les vidéos du mode cuisine). */
export function defaultReminderService(repo: Repository): ReminderService {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const base = repo.mode === 'supabase' && supabaseUrl ? `${supabaseUrl.replace(/\/$/, '')}/functions/v1` : null;
  return createReminderService({
    repo,
    device: browserPushDevice(import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined),
    remindersUrl: (import.meta.env.VITE_MEAL_REMINDERS_URL as string | undefined) || (base && `${base}/meal-reminders`),
    widgetUrl: (import.meta.env.VITE_TODAY_WIDGET_URL as string | undefined) || (base && `${base}/today-widget`),
    apiKey: import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined,
  });
}
