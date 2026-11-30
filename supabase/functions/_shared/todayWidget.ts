/**
 * Repas d'une journée pour le widget (Scriptable), en lecture seule, avec un jeton propre au widget.
 * Code commun testé sous Node, exécuté par l'Edge Function `today-widget` (Deno).
 */
import { serviceHeaders } from './mealReminders.ts';
import { WIDGET_TOKEN_RE, type WidgetMeal, type WidgetResponse } from './todayWidgetContract.ts';
import { sha256Hex } from './webPush.ts';

export interface WidgetStore {
  userByTokenHash(hash: string): Promise<string | null>;
  meals(userId: string, date: string): Promise<WidgetMeal[]>;
}

export interface WidgetResult {
  status: number;
  body: WidgetResponse | { error: string };
}

/**
 * Date du téléphone, à ± 1 jour de la date UTC : le bon jour quel que soit le fuseau, sans ouvrir tout le planning
 * (passé et à venir) à qui aurait le jeton.
 */
export function isNearToday(date: string, now: number): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (new Date(at).toISOString().slice(0, 10) !== date) return false;
  const today = Math.floor(now / 86_400_000) * 86_400_000;
  return Math.abs(at - today) <= 86_400_000;
}

export async function handleTodayWidget(
  input: { token: string | null; date: string | null },
  deps: { store: WidgetStore; allow(tokenHash: string): boolean; now?: () => number },
): Promise<WidgetResult> {
  const denied: WidgetResult = { status: 401, body: { error: 'Widget révoqué : recréez le script dans Chefitto › Profil › Rappels et widget.' } };
  if (!input.token || !WIDGET_TOKEN_RE.test(input.token)) return denied;
  if (!input.date || !isNearToday(input.date, (deps.now ?? Date.now)())) return { status: 400, body: { error: 'Date invalide' } };
  const hash = await sha256Hex(input.token);
  if (!deps.allow(hash)) return { status: 429, body: { error: 'Trop de mises à jour : réessayez plus tard.' } };
  const userId = await deps.store.userByTokenHash(hash);
  if (!userId) return denied;
  return { status: 200, body: { date: input.date, meals: await deps.store.meals(userId, input.date) } };
}

interface MealRow {
  meal: number;
  recipes: { id: string; name: string; time_min: number };
}

export function supabaseWidgetStore(supabaseUrl: string, serviceKey: string, fetchImpl: typeof fetch = fetch): WidgetStore {
  const base = `${supabaseUrl.replace(/\/$/, '')}/rest/v1`;
  const headers = serviceHeaders(serviceKey);
  async function rows<T>(path: string): Promise<T[]> {
    const res = await fetchImpl(`${base}/${path}`, { headers });
    if (!res.ok) throw new Error(`Base de données : ${res.status} sur ${path.split('?')[0]}`);
    return (await res.json()) as T[];
  }
  return {
    async userByTokenHash(hash) {
      const [row] = await rows<{ user_id: string }>(`widget_tokens?select=user_id&token_hash=eq.${hash}`);
      return row?.user_id ?? null;
    },
    async meals(userId, date) {
      // `recipes.user_id` : jamais la recette d'un autre compte, même citée dans le planning.
      const found = await rows<MealRow>(
        `planned_meals?select=meal,recipes!inner(id,name,time_min)&user_id=eq.${userId}&meal_date=eq.${date}&recipes.user_id=eq.${userId}&order=meal`,
      );
      return found.map((r) => ({ meal: r.meal, recipeId: r.recipes.id, name: r.recipes.name, timeMin: r.recipes.time_min }));
    },
  };
}
