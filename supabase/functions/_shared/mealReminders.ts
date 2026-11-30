/**
 * Rappels de repas : réserve les rappels dus (SQL `claim_due_reminders`) et les envoie en Web Push.
 * Code commun testé sous Node, exécuté par l'Edge Function `meal-reminders` (Deno).
 */
import { sameSecret, sendPush, type PushTarget, type SendResult, type VapidKeys } from './webPush.ts';

export interface DueReminder {
  userId: string;
  /** Date (`AAAA-MM-JJ`), repas et heure : clé de la réservation. */
  mealDate: string;
  meal: number;
  at: string;
  recipeId: string;
  recipeName: string;
  timeMin: number;
  subscriptions: PushTarget[];
}

/** Contenu reçu par le service worker (`public/push-sw.js`). */
export interface PushMessage {
  title: string;
  body: string;
  /** Écran à ouvrir (route de l'appli). */
  path: string;
  /** Une notification de même `tag` remplace la précédente. */
  tag: string;
}

export interface ReminderStore {
  claim(): Promise<DueReminder[]>;
  /** Rend une réservation : le rappel sera retenté au passage suivant. */
  release(reminder: DueReminder): Promise<void>;
  subscriptions(userId: string): Promise<PushTarget[]>;
  removeSubscription(endpoint: string): Promise<void>;
}

export interface ReminderDeps {
  store: ReminderStore;
  vapid: VapidKeys | null;
  cronSecret: string | null;
  /** Utilisateur d'un jeton d'accès (signature vérifiée), ou `null`. */
  verifyUser(authorization: string | null): Promise<string | null>;
  /** Limite des notifications de test, par utilisateur. */
  allowTest(userId: string): boolean;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

export interface ReminderResult {
  status: number;
  body: { sent: number; failed: number } | { error: string };
}

/** Au-delà, le repas est passé : le service de push jette la notification d'un téléphone resté éteint. */
export const REMINDER_TTL_S = 2 * 60 * 60;
const TEST_TTL_S = 5 * 60;

export function formatDuration(min: number): string {
  if (min < 60) return `${min} min`;
  const rest = min % 60;
  return `${Math.floor(min / 60)} h${rest ? ` ${String(rest).padStart(2, '0')}` : ''}`;
}

export function reminderMessage(r: Pick<DueReminder, 'meal' | 'mealDate' | 'recipeId' | 'recipeName' | 'timeMin'>): PushMessage {
  return {
    title: `${r.meal === 0 ? 'Ce midi' : 'Ce soir'} : ${r.recipeName}`,
    body: `C’est l’heure de préparer · ${formatDuration(r.timeMin)}. Touchez pour voir la recette.`,
    path: `/recipe/${r.recipeId}`,
    tag: `meal-${r.mealDate}-${r.meal}`,
  };
}

export const TEST_MESSAGE: PushMessage = {
  title: 'Les rappels fonctionnent 👩‍🍳',
  body: 'Vous recevrez vos repas planifiés à l’heure choisie.',
  path: '/profile/reminders',
  tag: 'test',
};

/** Envoie à tous les appareils ; les abonnements expirés sont supprimés. */
async function notify(targets: PushTarget[], message: PushMessage, ttl: number, vapid: VapidKeys, deps: ReminderDeps) {
  const payload = JSON.stringify(message);
  const results = await Promise.all(
    targets.map(async (target): Promise<SendResult> => {
      const result = await sendPush(target, payload, vapid, { ttl, fetchImpl: deps.fetchImpl });
      if (result.outcome === 'gone') await deps.store.removeSubscription(target.endpoint).catch(() => undefined);
      if (result.outcome === 'failed') deps.log?.(`meal-reminders: ${result.reason}`);
      return result;
    }),
  );
  const count = (o: SendResult['outcome']) => results.filter((r) => r.outcome === o).length;
  // 401 / 403 : jeton VAPID refusé, donc clés ou contact du serveur à corriger (le téléphone n'y peut rien).
  const misconfigured = results.some((r) => r.outcome === 'failed' && (r.status === 401 || r.status === 403));
  return { sent: count('sent'), failed: count('failed'), misconfigured };
}

async function sendDue(vapid: VapidKeys, deps: ReminderDeps): Promise<ReminderResult> {
  const reminders = await deps.store.claim();
  const totals = await Promise.all(
    reminders.map(async (r) => {
      const { sent, failed } = await notify(r.subscriptions, reminderMessage(r), REMINDER_TTL_S, vapid, deps);
      // Aucun appareil joint à cause d'une erreur : on retentera. Si un seul a reçu, pas de doublon pour lui.
      if (sent === 0 && failed > 0) await deps.store.release(r).catch(() => deps.log?.('meal-reminders: réservation non rendue'));
      return { sent, failed };
    }),
  );
  return {
    status: 200,
    body: totals.reduce((a, b) => ({ sent: a.sent + b.sent, failed: a.failed + b.failed }), { sent: 0, failed: 0 }),
  };
}

/** Aucun appareil joint : dit quoi faire selon la cause. */
function testFailure(failed: number, misconfigured: boolean): string {
  if (failed === 0) return 'Abonnement expiré : désactivez puis réactivez les notifications.';
  if (misconfigured) return 'Notifications mal configurées sur le serveur : votre téléphone n’est pas en cause.';
  return 'Service de notifications indisponible : réessayez plus tard.';
}

async function sendTest(authorization: string | null, vapid: VapidKeys, deps: ReminderDeps): Promise<ReminderResult> {
  const userId = await deps.verifyUser(authorization);
  if (!userId) return { status: 401, body: { error: 'Connectez-vous pour tester les notifications' } };
  if (!deps.allowTest(userId)) return { status: 429, body: { error: 'Trop de tests : réessayez plus tard.' } };
  const targets = await deps.store.subscriptions(userId);
  if (targets.length === 0) return { status: 404, body: { error: 'Aucun appareil abonné : réactivez les notifications.' } };
  const { sent, failed, misconfigured } = await notify(targets, TEST_MESSAGE, TEST_TTL_S, vapid, deps);
  if (sent === 0) return { status: 502, body: { error: testFailure(failed, misconfigured) } };
  return { status: 200, body: { sent, failed } };
}

/**
 * - `{ action: 'send' }` : appelé par pg_cron avec l'en-tête `x-cron-secret` ;
 * - `{ action: 'test' }` : appelé par l'appli avec le jeton de l'utilisateur.
 */
export async function handleMealReminders(
  body: unknown,
  headers: { cronSecret: string | null; authorization: string | null },
  deps: ReminderDeps,
): Promise<ReminderResult> {
  const action = (body as { action?: unknown } | null)?.action;
  if (action !== 'send' && action !== 'test') return { status: 400, body: { error: 'Requête invalide' } };
  if (action === 'send') {
    const ok = !!deps.cronSecret && !!headers.cronSecret && (await sameSecret(deps.cronSecret, headers.cronSecret));
    if (!ok) return { status: 401, body: { error: 'Non autorisé' } };
  }
  if (!deps.vapid) return { status: 503, body: { error: 'Les notifications ne sont pas configurées (clés VAPID absentes).' } };
  return action === 'send' ? sendDue(deps.vapid, deps) : sendTest(headers.authorization, deps.vapid, deps);
}

/** En-têtes PostgREST / Auth avec une clé serveur. */
export function serviceHeaders(key: string): Record<string, string> {
  const headers: Record<string, string> = { apikey: key, 'Content-Type': 'application/json' };
  // Clé historique (JWT) : aussi en Authorization. Les nouvelles clés secrètes (`sb_secret_…`) passent par `apikey` seul.
  if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
  return headers;
}

interface ClaimRow {
  user_id: string;
  meal_date: string;
  meal: number;
  at: string;
  recipe_id: string;
  recipe_name: string;
  time_min: number;
  subscriptions: PushTarget[] | null;
}

/** Accès aux tables par PostgREST avec la clé `service_role`. */
export function supabaseReminderStore(supabaseUrl: string, serviceKey: string, fetchImpl: typeof fetch = fetch): ReminderStore {
  const base = `${supabaseUrl.replace(/\/$/, '')}/rest/v1`;
  const headers = serviceHeaders(serviceKey);
  async function call(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetchImpl(`${base}/${path}`, { ...init, headers });
    if (!res.ok) throw new Error(`Base de données : ${res.status} sur ${path.split('?')[0]}`);
    return res;
  }
  const eq = (v: string | number) => `eq.${encodeURIComponent(v)}`;
  return {
    async claim() {
      const res = await call('rpc/claim_due_reminders', { method: 'POST', body: '{}' });
      return ((await res.json()) as ClaimRow[]).map((r) => ({
        userId: r.user_id,
        mealDate: r.meal_date,
        meal: r.meal,
        at: r.at,
        recipeId: r.recipe_id,
        recipeName: r.recipe_name,
        timeMin: r.time_min,
        subscriptions: r.subscriptions ?? [],
      }));
    },
    async release(r) {
      await call(`reminder_log?user_id=${eq(r.userId)}&meal_date=${eq(r.mealDate)}&meal=${eq(r.meal)}&at=${eq(r.at)}`, { method: 'DELETE' });
    },
    async subscriptions(userId) {
      const res = await call(`push_subscriptions?select=endpoint,p256dh,auth&user_id=${eq(userId)}`);
      return (await res.json()) as PushTarget[];
    },
    async removeSubscription(endpoint) {
      await call(`push_subscriptions?endpoint=${eq(endpoint)}`, { method: 'DELETE' });
    },
  };
}

/**
 * Vérifie un jeton d'accès auprès de Supabase Auth. Nécessaire ici : la fonction est déployée avec `--no-verify-jwt`
 * (pg_cron n'a pas de JWT), la passerelle ne vérifie donc pas la signature.
 */
export function supabaseUserVerifier(supabaseUrl: string, apiKey: string, fetchImpl: typeof fetch = fetch) {
  const endpoint = `${supabaseUrl.replace(/\/$/, '')}/auth/v1/user`;
  return async (authorization: string | null): Promise<string | null> => {
    if (!authorization?.startsWith('Bearer ')) return null;
    const res = await fetchImpl(endpoint, { headers: { apikey: apiKey, Authorization: authorization } });
    if (!res.ok) return null;
    const user = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return typeof user?.id === 'string' ? user.id : null;
  };
}
