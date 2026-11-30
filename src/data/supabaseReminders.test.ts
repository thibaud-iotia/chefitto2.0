import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_REMINDERS } from '../domain/reminders';
import { REMINDERS_MESSAGE, SupabaseRepository } from './supabaseRepository';

const user = { id: 'u1', email: 'toto@cuisine.fr' };
const KEYS = { endpoint: 'https://web.push.apple.com/1', p256dh: 'P', auth: 'A' };

type Resp = { data: unknown; error: { message: string; code?: string } | null };
let response: Resp;
let calls: unknown[][];
let repo: SupabaseRepository;

beforeEach(() => {
  response = { data: null, error: null };
  calls = [];
  const builder: Record<string, unknown> = {};
  for (const op of ['select', 'upsert', 'delete', 'eq'])
    builder[op] = (...args: unknown[]) => {
      calls.push([op, ...args]);
      return builder;
    };
  builder.maybeSingle = async () => response;
  builder.then = (ok: (v: Resp) => unknown) => Promise.resolve(response).then(ok);
  const client = {
    from: (table: string) => {
      calls.push(['from', table]);
      return builder;
    },
    rpc: async (...args: unknown[]) => {
      calls.push(['rpc', ...args]);
      return response;
    },
  };
  repo = new SupabaseRepository(client as unknown as SupabaseClient);
});

describe('réglages des rappels', () => {
  it('aucune ligne : valeurs par défaut', async () => {
    expect(await repo.getReminders(user)).toEqual(DEFAULT_REMINDERS);
    expect(calls).toContainEqual(['eq', 'user_id', 'u1']);
  });
  it('lecture (heures Postgres) et écriture', async () => {
    response.data = { lunch_on: false, lunch_at: '11:30:00', dinner_on: true, dinner_at: '19:00:00', time_zone: 'Europe/Paris' };
    const settings = await repo.getReminders(user);
    expect(settings).toEqual({ meals: [{ on: false, at: '11:30' }, { on: true, at: '19:00' }], timeZone: 'Europe/Paris' });
    await repo.saveReminders(user, settings);
    expect(calls.at(-1)).toEqual([
      'upsert',
      { user_id: 'u1', lunch_on: false, lunch_at: '11:30', dinner_on: true, dinner_at: '19:00', time_zone: 'Europe/Paris' },
    ]);
  });
});

describe('appareils', () => {
  it('abonnement par la fonction SQL (changement de propriétaire), suppression du sien', async () => {
    await repo.savePushSubscription(user, KEYS);
    expect(calls).toEqual([['rpc', 'save_push_subscription', { p_endpoint: KEYS.endpoint, p_p256dh: 'P', p_auth: 'A' }]]);
    calls.length = 0;
    await repo.removePushSubscription(user, KEYS.endpoint);
    expect(calls).toEqual([['from', 'push_subscriptions'], ['delete'], ['eq', 'user_id', 'u1'], ['eq', 'endpoint', KEYS.endpoint]]);
  });
});

describe('widget', () => {
  it('lecture, remplacement, suppression', async () => {
    expect(await repo.getWidget(user)).toBeNull();
    response.data = { created_at: '2026-11-30T10:00:00Z' };
    expect(await repo.getWidget(user)).toBe('2026-11-30T10:00:00Z');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 1) });
    await repo.saveWidget(user, 'abc');
    vi.useRealTimers();
    expect(calls.at(-1)).toEqual(['upsert', { user_id: 'u1', token_hash: 'abc', created_at: '2026-12-01T00:00:00.000Z' }]);
    await repo.deleteWidget(user);
    expect(calls.slice(-3)).toEqual([['from', 'widget_tokens'], ['delete'], ['eq', 'user_id', 'u1']]);
  });
});

describe('base pas encore migrée', () => {
  it.each([
    { message: 'Could not find the table', code: 'PGRST205' },
    { message: 'relation does not exist', code: '42P01' },
    { message: 'Could not find the function', code: 'PGRST202' },
  ])('message clair ($code)', async (error) => {
    response.error = error;
    for (const call of [
      repo.getReminders(user),
      repo.saveReminders(user, DEFAULT_REMINDERS),
      repo.savePushSubscription(user, KEYS),
      repo.removePushSubscription(user, KEYS.endpoint),
      repo.getWidget(user),
      repo.saveWidget(user, 'abc'),
      repo.deleteWidget(user),
    ])
      await expect(call).rejects.toThrow(REMINDERS_MESSAGE);
  });
  it('une autre erreur reste une vraie erreur', async () => {
    response.error = { message: 'permission denied', code: '42501' };
    await expect(repo.getReminders(user)).rejects.toThrow('permission denied');
  });
});
