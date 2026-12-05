import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/renderApp';

/** Fige la date du jour à midi. Seul `Date` est simulé : les minuteries restent réelles (userEvent, toasts). */
function setToday(year: number, month: number, day: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(year, month - 1, day, 12));
}

/**
 * Le MemoryRouter des tests ne renseigne pas `history.state.idx` : `useBack` y retomberait toujours sur son
 * repli. On simule une navigation interne, comme dans le navigateur : « Retour » revient à l'entrée précédente.
 */
const withHistory = () => window.history.replaceState({ idx: 1 }, '');

const IMPORTED = {
  name: 'Risotto au chorizo',
  category: 'Plats',
  timeMin: 25,
  level: 'Moyen',
  price: '€',
  description: 'Source : marmiton.org.',
  ingredients: ['4 verres de riz', '1,5 l de bouillon', 'chorizo'],
  steps: ['Faire bouillir le bouillon.', 'Ajouter le riz.'],
  servings: '6 personnes',
  servingsCount: 6,
  imageUrl: null,
  sourceUrl: 'https://www.marmiton.org/recettes/recette_1.aspx',
  sourceName: 'marmiton.org',
};

const RESULT = {
  url: IMPORTED.sourceUrl,
  name: IMPORTED.name,
  imageUrl: null,
  rating: null,
  reviews: null,
  category: 'Plat principal',
  source: 'marmiton.org',
};

/** Remplace `fetch` : simule `/api/recipe-import` (recherche Marmiton et import d'une page). */
function stubImportApi() {
  const fetchMock = vi.fn(async (input: string) => {
    const params = new URL(input).searchParams;
    const body = params.get('url') ? { recipe: IMPORTED } : { results: [RESULT], page: 1, hasMore: false };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const selectedDay = () => screen.getByRole('tab', { selected: true });

/** Ouvre le choix du plat du samedi 21 novembre au soir (aujourd'hui : vendredi 20). */
async function openSaturdayEvening() {
  setToday(2026, 11, 20);
  const app = await renderApp({ route: '/planning' });
  await app.user.click(screen.getByRole('tab', { name: 'Samedi 21 novembre' }));
  await app.user.click(screen.getByRole('button', { name: /Choisir le repas du Samedi 21 novembre soir/ }));
  const sheet = screen.getByRole('dialog', { name: 'Samedi 21 nov. · Soir' });
  return { ...app, sheet };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '');
});

describe('Planning — voir la recette d’un repas prévu', () => {
  it('toucher le plat ouvre sa fiche ; « Retour » revient au même jour', async () => {
    setToday(2026, 11, 20); // vendredi
    const { user, store } = await renderApp({ route: '/planning' });
    const mousse = store.getState().recipes.find((r) => r.name === 'Mousse au chocolat')!;
    act(() => store.setState({ plan: { '2026-11-25:1': mousse.id } }));

    // Semaine suivante, mercredi : le jour n'est pas celui d'aujourd'hui.
    await user.click(screen.getByRole('button', { name: 'Semaine suivante' }));
    await user.click(screen.getByRole('tab', { name: 'Mercredi 25 novembre' }));
    expect(within(screen.getByTestId('slot-0')).queryByRole('link')).not.toBeInTheDocument(); // rien de prévu à midi
    const link = within(screen.getByTestId('slot-1')).getByRole('link', { name: 'Voir la recette Mousse au chocolat, soir' });
    expect(link).toHaveAttribute('href', `/recipe/${mousse.id}`);

    withHistory();
    await user.click(link);
    expect(screen.getByRole('heading', { level: 1, name: 'Mousse au chocolat' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ingrédients' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
    expect(selectedDay()).toHaveAccessibleName('Mercredi 25 novembre');
    expect(screen.getByText('Semaine du 23 au 29 nov.')).toBeInTheDocument();
  });

  it('« Changer » reste un bouton à part : il ouvre le choix du plat, pas la fiche', async () => {
    setToday(2026, 11, 20);
    const { user, store } = await renderApp({ route: '/planning' });
    const [a] = store.getState().recipes;
    act(() => store.setState({ plan: { '2026-11-20:0': a!.id } }));
    const slot = screen.getByTestId('slot-0');
    expect(within(slot).getByRole('link', { name: `Voir la recette ${a!.name}, midi` })).not.toContainElement(
      within(slot).getByRole('button', { name: /^Changer/ }),
    );
    await user.click(within(slot).getByRole('button', { name: /^Changer/ }));
    expect(screen.getByRole('dialog', { name: 'Vendredi 20 nov. · Midi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
  });

  it('les onglets « Planning » de la barre du bas et « Aujourd’hui » repartent du jour courant', async () => {
    setToday(2026, 11, 20);
    const { user } = await renderApp({ route: '/planning' });
    await user.click(screen.getByRole('tab', { name: 'Lundi 16 novembre' }));
    expect(selectedDay()).toHaveAccessibleName('Lundi 16 novembre');
    await user.click(screen.getByRole('link', { name: 'Planning' }));
    expect(selectedDay()).toHaveAccessibleName('Vendredi 20 novembre');
  });
});

describe('Planning — importer une recette introuvable', () => {
  const status = () => screen.getByTestId('sheet-search-status');

  it('l’action d’import est toujours en bas de la liste, et reprend la recherche', async () => {
    const { user, sheet } = await openSaturdayEvening();
    const buttons = () => within(sheet).getAllByRole('button');
    expect(buttons().at(-1)).toHaveAccessibleName(/^Importer une recette/);

    const input = within(sheet).getByRole('searchbox');
    await user.type(input, 'mousse');
    await waitFor(() => expect(status()).toHaveTextContent(/^1 recette$/)); // l'action ne compte pas comme résultat
    expect(buttons().at(-1)).toHaveAccessibleName(/^Importer « mousse »/);

    await user.clear(input);
    await user.type(input, '  risotto   chorizo ');
    expect(await within(sheet).findByText('Aucune recette pour « risotto chorizo ».')).toBeVisible();
    expect(within(sheet).getByRole('button', { name: /Importer « risotto chorizo »/ })).toBeInTheDocument();
  });

  it('sans aucune recette, l’import est proposé', async () => {
    const { user } = await renderApp({ route: '/planning', data: { recipes: [] } });
    await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: /Importer une recette/ })).toBeInTheDocument();
  });

  it('import Marmiton → formulaire à vérifier → enregistrée et placée dans le créneau', async () => {
    const fetchMock = stubImportApi();
    const { user, store, sheet } = await openSaturdayEvening();
    await user.type(within(sheet).getByRole('searchbox'), 'risotto');
    await user.click(await within(sheet).findByRole('button', { name: /Importer « risotto »/ }));

    // Écran d'import : recherche reprise, créneau rappelé, feuille fermée.
    expect(screen.getByRole('heading', { level: 1, name: 'Importer une recette' })).toBeInTheDocument();
    expect(screen.getByText('Pour le planning · Samedi 21 nov. · Soir')).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toHaveValue('risotto');
    expect(store.getState().sheet).toBeNull();
    const results = await screen.findByRole('list', { name: 'Résultats Marmiton' });
    const result = await within(results).findByRole('button', { name: /Risotto au chorizo/ });
    expect(fetchMock.mock.calls[0]![0]).toContain('q=risotto');
    await user.click(result);

    // Formulaire pré-rempli, à vérifier.
    expect(await screen.findByLabelText('Nom du plat')).toHaveValue('Risotto au chorizo');
    expect(screen.getByRole('heading', { level: 1, name: 'Nouvelle recette' })).toBeInTheDocument();
    expect(screen.getByText('Pour le planning · Samedi 21 nov. · Soir')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ajouter et planifier' }));

    expect(await screen.findByText('Recette ajoutée au planning · samedi 21 nov. soir')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
    expect(selectedDay()).toHaveAccessibleName('Samedi 21 novembre');
    expect(within(screen.getByTestId('slot-1')).getByText('Risotto au chorizo')).toBeInTheDocument();
    const recipe = store.getState().recipes[0]!;
    expect(recipe).toMatchObject({ name: 'Risotto au chorizo', servings: 6 });
    expect(store.getState().plan).toEqual({ '2026-11-21:1': recipe.id });
  });

  it('dans le vrai historique, l’enregistrement revient à l’entrée du planning (pas de doublon)', async () => {
    stubImportApi();
    const { user, store, sheet } = await openSaturdayEvening();
    await user.click(within(sheet).getByRole('button', { name: /Importer une recette/ }));
    expect(screen.getByRole('searchbox')).toHaveValue('');
    // Modèle hors ligne : même chemin que la recherche.
    await user.click(screen.getByRole('button', { name: /Tacos/ }));
    expect(await screen.findByLabelText('Nom du plat')).toHaveValue('Tacos');

    withHistory();
    await user.click(screen.getByRole('button', { name: 'Ajouter et planifier' }));
    expect(await screen.findByText('Recette ajoutée au planning · samedi 21 nov. soir')).toBeInTheDocument();
    expect(await screen.findByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
    expect(selectedDay()).toHaveAccessibleName('Samedi 21 novembre');
    expect(Object.values(store.getState().plan)).toEqual([store.getState().recipes[0]!.id]);
  });

  it('« Retour » depuis l’import : planning au même jour, rien d’ajouté', async () => {
    const { user, store, sheet } = await openSaturdayEvening();
    await user.click(within(sheet).getByRole('button', { name: /Importer une recette/ }));
    withHistory();
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Planning' })).toBeInTheDocument();
    expect(selectedDay()).toHaveAccessibleName('Samedi 21 novembre');
    expect(store.getState().plan).toEqual({});
  });

  it('arrivée directe sur l’import (repli de « Retour ») : planning au jour du créneau', async () => {
    const { user, sheet } = await openSaturdayEvening();
    await user.click(within(sheet).getByRole('button', { name: /Importer une recette/ }));
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(selectedDay()).toHaveAccessibleName('Samedi 21 novembre');
  });

  it('« Ne pas ajouter au planning » : enregistrement classique, planning inchangé', async () => {
    const { user, store, sheet } = await openSaturdayEvening();
    await user.click(within(sheet).getByRole('button', { name: /Importer une recette/ }));
    await user.click(screen.getByRole('button', { name: /Tacos/ }));
    await screen.findByLabelText('Nom du plat');

    await user.click(screen.getByRole('button', { name: 'Ne pas ajouter au planning' }));
    expect(screen.queryByText(/Pour le planning/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Nom du plat')).toHaveValue('Tacos'); // brouillon conservé
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    expect(await screen.findByText('Recette ajoutée')).toBeInTheDocument();
    expect(await screen.findByText(/Que cuisine-t-on/)).toBeInTheDocument();
    expect(store.getState().plan).toEqual({});
  });

  it('échec de la planification : la recette reste ajoutée, l’erreur s’affiche', async () => {
    const { user, store, repo, sheet } = await openSaturdayEvening();
    vi.spyOn(repo, 'setPlanEntry').mockRejectedValueOnce(new Error('Connexion réseau impossible'));
    await user.click(within(sheet).getByRole('button', { name: /Importer une recette/ }));
    await user.click(screen.getByRole('button', { name: /Tacos/ }));
    await screen.findByLabelText('Nom du plat');
    await user.click(screen.getByRole('button', { name: 'Ajouter et planifier' }));

    expect(await screen.findByText('Connexion réseau impossible')).toBeInTheDocument();
    expect(screen.queryByText(/Recette ajoutée au planning/)).not.toBeInTheDocument();
    expect(store.getState().recipes[0]!.name).toBe('Tacos');
    expect(store.getState().plan).toEqual({});
  });

  it('l’import classique (bouton +) ne parle pas de planning', async () => {
    const { user } = await renderApp({ route: '/add' });
    expect(screen.queryByText(/Pour le planning/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ajouter la recette' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /Importer une recette/ }));
    expect(screen.queryByText(/Pour le planning/)).not.toBeInTheDocument();
  });
});
