// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleTodayWidget, isNearToday, supabaseWidgetStore, type WidgetStore } from './todayWidget';
import { sha256Hex } from './webPush';

const NOW = Date.UTC(2026, 11, 1, 17, 30);
const TOKEN = 'A'.repeat(43);
const MEALS = [{ meal: 1, recipeId: 'r1', name: 'Risotto', timeMin: 35 }];

const store = { userByTokenHash: vi.fn<WidgetStore['userByTokenHash']>(), meals: vi.fn<WidgetStore['meals']>() };
const allow = vi.fn<(h: string) => boolean>();
beforeEach(() => {
  vi.resetAllMocks();
  store.userByTokenHash.mockResolvedValue('u1');
  store.meals.mockResolvedValue(MEALS);
  allow.mockReturnValue(true);
});
const get = (token: string | null = TOKEN, date: string | null = '2026-12-01') => handleTodayWidget({ token, date }, { store, allow, now: () => NOW });

describe('handleTodayWidget', () => {
  it('repas du jour de l’utilisateur du jeton, retrouvé par empreinte', async () => {
    expect(await get()).toEqual({ status: 200, body: { date: '2026-12-01', meals: MEALS } });
    expect(store.userByTokenHash).toHaveBeenCalledWith(await sha256Hex(TOKEN));
    expect(store.meals).toHaveBeenCalledWith('u1', '2026-12-01');
  });

  it.each([null, '', 'court', `${'A'.repeat(42)}!`, 'A'.repeat(44)])('jeton %j : refusé sans interroger la base', async (token) => {
    expect((await get(token)).status).toBe(401);
    expect(store.userByTokenHash).not.toHaveBeenCalled();
  });

  it('jeton révoqué : 401', async () => {
    store.userByTokenHash.mockResolvedValue(null);
    expect((await get()).status).toBe(401);
    expect(store.meals).not.toHaveBeenCalled();
  });

  it('limité par jeton : 429', async () => {
    allow.mockReturnValue(false);
    expect((await get()).status).toBe(429);
    expect(store.userByTokenHash).not.toHaveBeenCalled();
  });

  it.each([null, '2026-12-03', '2026-11-29', '2026-13-01', 'hier'])('date %j : refusée', async (date) => {
    expect((await get(TOKEN, date)).status).toBe(400);
  });
});

it('isNearToday : veille, jour et lendemain (tous les fuseaux), vraies dates seulement', () => {
  for (const d of ['2026-11-30', '2026-12-01', '2026-12-02']) expect(isNearToday(d, NOW)).toBe(true);
  expect(isNearToday('2026-02-30', Date.UTC(2026, 2, 1))).toBe(false);
});

describe('supabaseWidgetStore', () => {
  const make = (body: unknown, status = 200) => {
    const f = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
    return { f, s: supabaseWidgetStore('https://p.supabase.co/', 'k', f) };
  };
  it('utilisateur du jeton', async () => {
    const { f, s } = make([{ user_id: 'u1' }]);
    expect(await s.userByTokenHash('ab')).toBe('u1');
    expect(f.mock.calls[0]![0]).toBe('https://p.supabase.co/rest/v1/widget_tokens?select=user_id&token_hash=eq.ab');
    expect(await make([]).s.userByTokenHash('ab')).toBeNull();
  });
  it('repas : seulement les recettes de l’utilisateur', async () => {
    const { f, s } = make([{ meal: 1, recipes: { id: 'r1', name: 'Risotto', time_min: 35 } }]);
    expect(await s.meals('u1', '2026-12-01')).toEqual(MEALS);
    expect(f.mock.calls[0]![0]).toContain('recipes!inner(id,name,time_min)&user_id=eq.u1&meal_date=eq.2026-12-01&recipes.user_id=eq.u1');
  });
  it('erreur de la base', async () => {
    await expect(make({}, 500).s.meals('u1', '2026-12-01')).rejects.toThrow('500 sur planned_meals');
  });
});
