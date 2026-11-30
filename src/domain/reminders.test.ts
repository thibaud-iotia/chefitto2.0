import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REMINDERS, isTime, localTimeZone, readTime, withMealReminder, withSomeReminder } from './reminders';

describe('heures', () => {
  it.each(['00:00', '09:05', '18:30', '23:59'])('%s valide', (t) => expect(isTime(t)).toBe(true));
  it.each(['', '24:00', '9:00', '18:60', '18:00:00', null, 18])('%j refusée', (t) => expect(isTime(t)).toBe(false));
  it('lit le format Postgres, sinon la valeur de repli', () => {
    expect(readTime('18:30:00', '11:00')).toBe('18:30');
    expect(readTime('n’importe quoi', '11:00')).toBe('11:00');
    expect(readTime(null, '11:00')).toBe('11:00');
  });
});

describe('réglages', () => {
  it('modifie un seul repas, sans muter', () => {
    const next = withMealReminder(DEFAULT_REMINDERS, 1, { on: true, at: '19:15' });
    expect(next.meals).toEqual([DEFAULT_REMINDERS.meals[0], { on: true, at: '19:15' }]);
    expect(withMealReminder(next, 0, { on: true }).meals).toEqual([{ on: true, at: '11:00' }, { on: true, at: '19:15' }]);
    expect(DEFAULT_REMINDERS.meals[1].on).toBe(false);
  });
  it('aucun repas activé : les deux ; sinon le choix est respecté', () => {
    expect(withSomeReminder(DEFAULT_REMINDERS).meals.map((m) => m.on)).toEqual([true, true]);
    const dinner = withMealReminder(DEFAULT_REMINDERS, 1, { on: true });
    expect(withSomeReminder(dinner)).toBe(dinner);
  });
});

describe('localTimeZone', () => {
  it('fuseau du téléphone, Paris si indisponible', () => {
    const spy = vi.spyOn(Intl, 'DateTimeFormat');
    spy.mockReturnValueOnce({ resolvedOptions: () => ({ timeZone: 'America/Montreal' }) } as never);
    expect(localTimeZone()).toBe('America/Montreal');
    spy.mockImplementationOnce(() => {
      throw new Error('Intl absent');
    });
    expect(localTimeZone()).toBe('Europe/Paris');
    spy.mockRestore();
  });
});
