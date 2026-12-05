import { describe, expect, it } from 'vitest';
import { planTargetLabel, planTargetPhrase, readImportQuery, readPlanningDay, readPlanTarget } from './planTarget';

describe('état de navigation du planning', () => {
  it('readPlanTarget : créneau valide seulement', () => {
    expect(readPlanTarget({ plan: { date: '2026-11-16', meal: 1 }, query: 'x' })).toEqual({ date: '2026-11-16', meal: 1 });
    expect(readPlanTarget({ plan: { date: '2026-11-16', meal: 0 } })).toEqual({ date: '2026-11-16', meal: 0 });
    for (const state of [
      null,
      undefined,
      'texte',
      {},
      { plan: null },
      { plan: { date: '16/11/2026', meal: 0 } },
      { plan: { date: '2026-11-16', meal: 2 } }, // deux repas seulement
      { plan: { date: '2026-11-16', meal: -1 } },
      { plan: { date: '2026-11-16', meal: 0.5 } },
      { plan: { date: '2026-11-16', meal: '0' } },
      { plan: { meal: 0 } },
    ])
      expect(readPlanTarget(state)).toBeNull();
  });

  it('readImportQuery : texte, sinon vide', () => {
    expect(readImportQuery({ query: 'risotto' })).toBe('risotto');
    expect(readImportQuery({ query: 3 })).toBe('');
    expect(readImportQuery(null)).toBe('');
  });

  it('readPlanningDay : date ISO, sinon null', () => {
    expect(readPlanningDay({ date: '2026-11-18' })).toBe('2026-11-18');
    expect(readPlanningDay({ date: 'demain' })).toBeNull();
    expect(readPlanningDay({ plan: { date: '2026-11-18', meal: 0 } })).toBeNull();
    expect(readPlanningDay(null)).toBeNull();
  });

  it('libellés du créneau', () => {
    expect(planTargetLabel({ date: '2026-11-16', meal: 0 })).toBe('Lundi 16 nov. · Midi');
    expect(planTargetPhrase({ date: '2026-11-17', meal: 1 })).toBe('mardi 17 nov. soir');
  });
});
