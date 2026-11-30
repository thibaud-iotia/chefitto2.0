import { describe, expect, it } from 'vitest';
import {
  sameFood,
  foodKey,
  recipeToForm,
  withoutRecipes,
  EMPTY_FORM,
  badgeTone,
  buildRecipeDraft,
  capitalize,
  cookableCount,
  dayHasMeal,
  filterRecipes,
  formatTime,
  groupFridge,
  hasIngredient,
  haveCount,
  initials,
  matchPct,
  mealHistory,
  matchScore,
  moveItem,
  normalize,
  datedPlan,
  parsePlanKey,
  planKey,
  plannedCount,
  rankBySuggestion,
  removeStep,
  ringTone,
  splitList,
  upcomingCount,
  validateAuth,
} from './logic';
import type { FridgeItem, Recipe } from './types';

const fridge: FridgeItem[] = [
  { id: 'f1', name: 'Tomate', category: 'Légume' },
  { id: 'f2', name: 'Oignon', category: 'Légume' },
  { id: 'f3', name: 'Citron', category: 'Fruit' },
  { id: 'f4', name: 'Œuf', category: 'Autre' },
];

const r = (id: string, ingredients: string[], extra: Partial<Recipe> = {}): Recipe => ({
  id,
  name: `Recette ${id}`,
  category: 'Plats',
  price: '—',
  timeMin: 10,
  servings: 4,
  level: 'Facile',
  description: '',
  ingredients,
  steps: ['a'],
  ...extra,
});

describe('normalize', () => {
  it('retire accents, ligatures, casse et espaces', () => {
    expect(normalize('  Œuf  Brouillé ')).toBe('oeuf brouille');
    expect(normalize('Crème Fraîche')).toBe('creme fraiche');
  });
});

describe('hasIngredient', () => {
  it('match dans les deux sens et sans accents', () => {
    expect(hasIngredient(fridge, 'Tomates cerises')).toBe(true);
    expect(hasIngredient([{ name: 'Tomates cerises' }], 'tomate')).toBe(true);
    expect(hasIngredient(fridge, 'Oeuf')).toBe(true);
  });
  it('rejette les absents et les chaînes vides', () => {
    expect(hasIngredient(fridge, 'Poisson')).toBe(false);
    expect(hasIngredient(fridge, '   ')).toBe(false);
    expect(hasIngredient([{ name: '' }], 'Tomate')).toBe(false);
  });
});

describe('scores', () => {
  const recipe = r('1', ['Tomate', 'Oignon', 'Poisson', 'Piment']);
  it('calcule score, pourcentage et compte', () => {
    expect(matchScore(recipe, fridge)).toBe(0.5);
    expect(matchPct(recipe, fridge)).toBe(50);
    expect(haveCount(recipe, fridge)).toBe(2);
  });
  it('vaut 0 sans ingrédients', () => {
    expect(matchScore(r('x', []), fridge)).toBe(0);
  });
  it('tons selon seuils 70 / 40', () => {
    expect([badgeTone(70), badgeTone(69), badgeTone(40), badgeTone(39)]).toEqual(['success', 'warning', 'warning', 'neutral']);
    expect([ringTone(100), ringTone(50), ringTone(0)]).toEqual(['accent', 'amber', 'brand']);
  });
});

describe('rankBySuggestion / cookableCount', () => {
  const list = [r('a', ['Poisson']), r('b', ['Tomate', 'Oignon']), r('c', ['Tomate', 'Poisson']), r('d', ['Citron'])];
  it('trie par score décroissant, stable', () => {
    expect(rankBySuggestion(list, fridge).map((x) => x.id)).toEqual(['b', 'd', 'c', 'a']);
  });
  it('compte les recettes ≥ 70 %', () => {
    expect(cookableCount(list, fridge)).toBe(2);
  });
});

describe('filterRecipes', () => {
  const list = [r('1', [], { name: 'Salade de tomate', category: 'Entrées' }), r('2', [], { name: 'Mousse', category: 'Desserts' })];
  it('filtre par catégorie, favoris et recherche', () => {
    expect(filterRecipes(list, { category: 'all', query: '', favorites: [] })).toHaveLength(2);
    expect(filterRecipes(list, { category: 'Desserts', query: '', favorites: [] }).map((x) => x.id)).toEqual(['2']);
    expect(filterRecipes(list, { category: 'fav', query: '', favorites: ['1'] }).map((x) => x.id)).toEqual(['1']);
    expect(filterRecipes(list, { category: 'all', query: 'TOMATE', favorites: [] }).map((x) => x.id)).toEqual(['1']);
  });
});

describe('groupFridge', () => {
  it('groupe dans l’ordre des catégories et omet les vides', () => {
    const g = groupFridge(fridge);
    expect(g.map((x) => x.category)).toEqual(['Légume', 'Fruit', 'Autre']);
    expect(g[0]!.items).toHaveLength(2);
  });
});

describe('helpers', () => {
  it('formatTime / capitalize / initials / splitList', () => {
    expect(formatTime(25)).toBe('25 min');
    expect(capitalize('  poivron ')).toBe('Poivron');
    expect(capitalize('  ')).toBe('');
    expect(initials('Toto  Lacuisine Chef')).toBe('TL');
    expect(initials('')).toBe('');
    expect(splitList(' a, ,b ,c')).toEqual(['a', 'b', 'c']);
    // Une ligne par élément : les virgules internes (« 1,5 l ») sont conservées.
    expect(splitList('1,5 l de lait\r\n\n sel, poivre \n')).toEqual(['1,5 l de lait', 'sel, poivre']);
  });
});

describe('planning', () => {
  const plan = {
    [planKey('2026-11-16', 0)]: 'a',
    [planKey('2026-11-16', 1)]: 'b',
    [planKey('2026-11-18', 1)]: 'zz',
    [planKey('2026-11-24', 0)]: 'a',
  };
  const week = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];

  it('clé datée, aller-retour', () => {
    expect(planKey('2026-11-16', 1)).toBe('2026-11-16:1');
    expect(parsePlanKey('2026-11-16:1')).toEqual({ date: '2026-11-16', meal: 1 });
    expect(parsePlanKey('2026-11-16:2')).toBeNull();
    expect(parsePlanKey('2026-02-30:0')).toBeNull();
    expect(parsePlanKey('1-0')).toBeNull();
  });
  it('compte les créneaux d’une semaine, filtre les recettes supprimées', () => {
    expect(plannedCount(plan, week)).toBe(3);
    expect(plannedCount(plan, week, new Set(['a', 'b']))).toBe(2);
    expect(plannedCount(plan, ['2026-11-24'])).toBe(1);
    expect(plannedCount(plan, [])).toBe(0);
  });
  it('compte les repas à venir (aujourd’hui inclus)', () => {
    expect(upcomingCount(plan, '2026-11-18')).toBe(2);
    expect(upcomingCount(plan, '2026-11-18', new Set(['a']))).toBe(1);
    expect(upcomingCount({ ...plan, 'clé-inconnue': 'a' }, '2026-01-01')).toBe(4);
  });
  it('détecte un jour planifié', () => {
    expect(dayHasMeal(plan, '2026-11-16')).toBe(true);
    expect(dayHasMeal(plan, '2026-11-18')).toBe(true);
    expect(dayHasMeal(plan, '2026-11-17')).toBe(false);
  });
  it('convertit l’ancienne semaine type en repas datés', () => {
    const legacy = { '0-0': 'a', '6-1': 'b', '2026-11-30:0': 'c', '7-0': 'x', '0-2': 'y', 'n/a': 'z', '1-0': '' };
    expect(datedPlan(legacy, '2026-11-16')).toEqual({ '2026-11-16:0': 'a', '2026-11-22:1': 'b', '2026-11-30:0': 'c' });
    // Une date déjà présente l'emporte sur la semaine type.
    expect(datedPlan({ '0-0': 'old', '2026-11-16:0': 'new' }, '2026-11-16')).toEqual({ '2026-11-16:0': 'new' });
    expect(datedPlan({ '2026-11-16:0': 'new', '0-0': 'old' }, '2026-11-16')).toEqual({ '2026-11-16:0': 'new' });
  });
});

describe('buildRecipeDraft', () => {
  it('exige un nom', () => {
    expect(buildRecipeDraft({ ...EMPTY_FORM, name: '  ' })).toEqual({ ok: false, error: 'Donnez un nom au plat' });
  });
  it('construit avec valeurs par défaut', () => {
    const res = buildRecipeDraft({ ...EMPTY_FORM, name: ' Pizza ', steps: ['', ' '] });
    expect(res.ok && res.draft).toMatchObject({
      name: 'Pizza',
      timeMin: 10,
      ingredients: ['—'],
      steps: ['Bon appétit !'],
      description: 'Ma recette.',
    });
  });
  it('temps = 10 min par étape', () => {
    const res = buildRecipeDraft({ ...EMPTY_FORM, name: 'X', ingredients: 'a, b', steps: ['1', '2', '3'] });
    expect(res.ok && res.draft.timeMin).toBe(30);
    expect(res.ok && res.draft.ingredients).toEqual(['a', 'b']);
  });
  it('reprend temps, niveau et prix d’une recette importée', () => {
    const meta = { timeMin: 25, level: 'Moyen' as const, price: '€', source: { name: 'marmiton.org', url: 'https://www.marmiton.org/x' } };
    const res = buildRecipeDraft({ ...EMPTY_FORM, name: 'Risotto', ingredients: '4 verres de riz\n1,5 l de bouillon', steps: ['a'], meta });
    expect(res.ok && res.draft).toMatchObject({ timeMin: 25, level: 'Moyen', price: '€', ingredients: ['4 verres de riz', '1,5 l de bouillon'] });
  });
  it('nombre de personnes : celui du formulaire, sinon la taille du foyer, sinon 4', () => {
    const servings = (form: number | null, household?: number) => {
      const res = buildRecipeDraft({ ...EMPTY_FORM, name: 'X', servings: form }, household);
      return res.ok ? res.draft.servings : 'erreur';
    };
    expect(servings(6, 2)).toBe(6);
    expect(servings(null, 2)).toBe(2);
    expect(servings(null)).toBe(4);
    expect(servings(0, 3)).toBe(3); // hors bornes : ignoré
    expect(servings(null, 999)).toBe(4);
  });
  it('reprend la photo importée si elle est sûre', () => {
    const draft = (imageUrl: string | null) => {
      const res = buildRecipeDraft({ ...EMPTY_FORM, name: 'X', imageUrl });
      return res.ok ? res.draft.imageUrl : 'erreur';
    };
    expect(draft('https://img.test/a.webp')).toBe('https://img.test/a.webp');
    expect(draft('javascript:alert(1)')).toBeNull();
    expect(draft(null)).toBeNull();
  });
});

describe('moveItem / removeStep', () => {
  it('déplace et ignore les bornes', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(['a', 'b', 'c'], 2, -1)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 0, -1)).toEqual(['a', 'b']);
    expect(moveItem(['a', 'b'], 5, 1)).toEqual(['a', 'b']);
  });
  it('garde toujours une étape', () => {
    expect(removeStep(['a', 'b'], 0)).toEqual(['b']);
    expect(removeStep(['a'], 0)).toEqual(['']);
  });
});

describe('validateAuth', () => {
  it('valide email, longueur et confirmation', () => {
    expect(validateAuth('login', { email: 'x', password: '123456' })).toBe('Email invalide');
    expect(validateAuth('login', { email: 'a@b.fr', password: '123' })).toMatch(/6 caractères/);
    expect(validateAuth('signup', { email: 'a@b.fr', password: '123456', confirm: '1234567' })).toMatch(/correspondent/);
    expect(validateAuth('signup', { email: 'a@b.fr', password: '123456', confirm: '123456' })).toBeNull();
  });
});

describe('sameFood', () => {
  it('ignore casse, accents et pluriel, sans confondre les préfixes', () => {
    expect(sameFood('Tomates', 'tomate')).toBe(true);
    expect(sameFood('Poireaux', 'Poireau')).toBe(true);
    expect(sameFood('Crème fraîche', 'creme fraiche')).toBe(true);
    expect(sameFood('Lait', 'Laitue')).toBe(false);
    expect(sameFood('Riz', 'Ri')).toBe(false);
    expect(sameFood('', '')).toBe(false);
  });
});

describe('foodKey', () => {
  it('normalise et met chaque mot au singulier (mots de plus de 3 lettres)', () => {
    expect(foodKey('Pommes de Terre')).toBe('pomme de terre');
    expect(foodKey('Choux  Fleurs')).toBe('chou fleur');
    expect(foodKey('Riz')).toBe('riz');
    expect(foodKey('')).toBe('');
  });
});

describe('recipeToForm (modification)', () => {
  const recipe = {
    id: 'r1',
    name: 'Tarte',
    category: 'Desserts' as const,
    price: '€€',
    timeMin: 45,
    level: 'Moyen' as const,
    description: 'Fondante',
    ingredients: ['200 g de farine', '3 pommes'],
    steps: ['Pétrir', 'Cuire'],
    servings: 6,
    imageUrl: 'https://img.test/tarte.webp',
  };

  it('pré-remplit le formulaire et conserve temps, niveau, coût et photo', () => {
    expect(recipeToForm(recipe)).toEqual({
      name: 'Tarte',
      category: 'Desserts',
      ingredients: '200 g de farine\n3 pommes',
      description: 'Fondante',
      steps: ['Pétrir', 'Cuire'],
      meta: { timeMin: 45, level: 'Moyen', price: '€€', source: null },
      servings: 6,
      imageUrl: 'https://img.test/tarte.webp',
    });
  });

  it('aller-retour sans perte via buildRecipeDraft', () => {
    const res = buildRecipeDraft(recipeToForm(recipe));
    expect(res).toEqual({ ok: true, draft: { ...recipe, id: undefined } });
  });

  it('vide les valeurs de remplissage et garde une étape vide', () => {
    const form = recipeToForm({ ...recipe, ingredients: ['—'], description: 'Ma recette.', steps: [], imageUrl: 'javascript:x' });
    expect(form).toMatchObject({ ingredients: '', description: '', steps: [''], imageUrl: null });
  });
});

describe('withoutRecipes', () => {
  it('retire les recettes supprimées du planning et des favoris', () => {
    const out = withoutRecipes({ '2026-11-16:0': 'a', '2026-11-16:1': 'b', '2026-12-03:1': 'c' }, ['a', 'c', 'd'], new Set(['a', 'c']));
    expect(out).toEqual({ plan: { '2026-11-16:1': 'b' }, favorites: ['d'] });
  });
});

describe('mealHistory', () => {
  it('repas d’avant aujourd’hui, par semaine, du plus récent au plus ancien', () => {
    const plan = {
      '2026-11-30:0': 'a', // aujourd'hui : pas encore passé
      '2026-12-02:1': 'a',
      '2026-11-16:0': 'a',
      '2026-11-28:0': 'b',
      '2026-11-28:1': 'a',
      '2026-11-29:0': 'supprimée',
      '2025-01-01:1': 'b',
      'clé inconnue': 'a',
    };
    expect(mealHistory(plan, '2026-11-30', new Set(['a', 'b']))).toEqual([
      {
        week: '2026-11-23',
        meals: [
          { date: '2026-11-28', meal: 1, recipeId: 'a' },
          { date: '2026-11-28', meal: 0, recipeId: 'b' },
        ],
      },
      { week: '2026-11-16', meals: [{ date: '2026-11-16', meal: 0, recipeId: 'a' }] },
      { week: '2024-12-30', meals: [{ date: '2025-01-01', meal: 1, recipeId: 'b' }] },
    ]);
    expect(mealHistory({}, '2026-11-30', new Set(['a']))).toEqual([]);
  });
});
