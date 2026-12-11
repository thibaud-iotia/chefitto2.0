import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addDays, toIsoDate } from '../domain/calendar';
import { planKey } from '../domain/logic';
import { SEED_RECIPES } from '../domain/seed';
import { renderApp } from '../test/renderApp';

/** Fige la date du jour à midi. Seul `Date` est simulé : les minuteries restent réelles (userEvent, toasts). */
function setToday(year: number, month: number, day: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(year, month - 1, day, 12));
}

describe('Splash & Auth', () => {
  it('splash → auth → connexion → accueil', async () => {
    const { user } = await renderApp({ signedIn: false });
    expect(screen.getByRole('heading', { name: /votre frigo/i })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Commencer' }));
    expect(screen.getByRole('heading', { name: 'Content de vous revoir.' })).toBeInTheDocument();
    expect(screen.getByText(/Mode démo/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Me connecter' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Email invalide');

    await user.type(screen.getByLabelText('Email'), 'toto@cuisine.fr');
    await user.type(screen.getByLabelText('Mot de passe'), 'secret1');
    await user.click(screen.getByRole('button', { name: 'Me connecter' }));
    expect(await screen.findByText(/Que cuisine-t-on/)).toBeInTheDocument();
  });

  it('inscription : vérifie la confirmation du mot de passe', async () => {
    const { user } = await renderApp({ signedIn: false, route: '/auth' });
    await user.click(screen.getByRole('tab', { name: 'Inscription' }));
    expect(screen.getByRole('heading', { name: 'Créez votre compte.' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email'), 'a@b.fr');
    await user.type(screen.getByLabelText('Mot de passe'), 'secret1');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'autre12');
    await user.click(screen.getByRole('button', { name: "Je m'inscris" }));
    expect(screen.getByRole('alert')).toHaveTextContent('ne correspondent pas');
  });

  it('inscription avec confirmation email', async () => {
    const { user, repo } = await renderApp({ signedIn: false, route: '/auth' });
    vi.spyOn(repo, 'signUp').mockResolvedValueOnce(null as never);
    await user.click(screen.getByRole('tab', { name: 'Inscription' }));
    await user.type(screen.getByLabelText('Email'), 'a@b.fr');
    await user.type(screen.getByLabelText('Mot de passe'), 'secret1');
    await user.type(screen.getByLabelText('Confirmer le mot de passe'), 'secret1');
    await user.click(screen.getByRole('button', { name: "Je m'inscris" }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Confirmez votre email/);
  });

  it('mot de passe oublié', async () => {
    const { user } = await renderApp({ signedIn: false, route: '/auth' });
    await user.click(screen.getByRole('button', { name: 'Mot de passe oublié ?' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Saisissez votre email/);
    await user.type(screen.getByLabelText('Email'), 'a@b.fr');
    await user.click(screen.getByRole('button', { name: 'Mot de passe oublié ?' }));
    expect(await screen.findByText(/lien de réinitialisation/)).toBeInTheDocument();
  });

  it('affiche l’erreur de connexion du serveur', async () => {
    const { user, repo } = await renderApp({ signedIn: false, route: '/auth' });
    vi.spyOn(repo, 'signIn').mockRejectedValueOnce(new Error('Email ou mot de passe incorrect'));
    await user.type(screen.getByLabelText('Email'), 'a@b.fr');
    await user.type(screen.getByLabelText('Mot de passe'), 'secret1');
    await user.click(screen.getByRole('button', { name: 'Me connecter' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email ou mot de passe incorrect');
  });

  it('redirige une route inconnue vers le splash quand déconnecté', async () => {
    await renderApp({ signedIn: false, route: '/fridge' });
    expect(screen.getByRole('button', { name: 'Commencer' })).toBeInTheDocument();
  });
});

describe('Accueil', () => {
  it('filtre par catégorie, recherche et favoris', async () => {
    const { user } = await renderApp({ route: '/home' });
    const list = screen.getByRole('list', { name: 'Recettes' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(8);

    await user.click(screen.getByRole('tab', { name: 'Desserts' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);

    await user.click(screen.getByRole('tab', { name: 'Tout' }));
    await user.type(screen.getByRole('searchbox'), 'salade');
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);

    await user.click(screen.getByRole('button', { name: 'Ajouter Salade de légumes aux favoris' }));
    await user.clear(screen.getByRole('searchbox'));
    await user.click(screen.getByRole('tab', { name: /Favoris/ }));
    expect(within(screen.getByRole('list', { name: 'Recettes' })).getAllByRole('listitem')).toHaveLength(1);
  });

  it('affiche un état vide', async () => {
    const { user } = await renderApp({ route: '/home' });
    await user.type(screen.getByRole('searchbox'), 'zzzz');
    expect(screen.getByText(/Aucune recette ici/)).toBeInTheDocument();
  });

  it('le héros ouvre la meilleure recette', async () => {
    const { user } = await renderApp({ route: '/home' });
    await user.click(screen.getByRole('button', { name: /Voir la recette/ }));
    expect(screen.getByRole('heading', { level: 1, name: 'Salade de tomate' })).toBeInTheDocument();
  });

  it('navigation basse et avatar', async () => {
    const { user } = await renderApp({ route: '/home' });
    await user.click(screen.getByRole('button', { name: 'Mon profil' }));
    expect(screen.getByRole('heading', { name: 'Mon profil' })).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Frigo' }));
    expect(screen.getByRole('heading', { name: 'Mon frigo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ajouter une recette' }));
    expect(screen.getByRole('heading', { name: 'Nouvelle recette' })).toBeInTheDocument();
  });
});

describe('Détail, planification et cuisine', () => {
  afterEach(() => vi.useRealTimers());

  it('ingrédients au frigo, favori, planifier, cuisiner jusqu’au bout', async () => {
    setToday(2026, 11, 16); // lundi
    const { user, store } = await renderApp({ route: '/home' });
    await user.click(screen.getByRole('link', { name: 'Veggie tomato mix' }));
    expect(screen.getByText('4/5 au frigo')).toBeInTheDocument();
    expect(screen.getAllByText('À acheter')).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Ajouter aux favoris' }));
    expect(screen.getByRole('button', { name: 'Retirer des favoris' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    const sheet = screen.getByRole('dialog', { name: /Planifier Veggie/ });
    await user.click(within(sheet).getByRole('button', { name: /Mardi 17 · Soir/ }));
    expect(Object.keys(store.getState().plan)).toEqual(['2026-11-17:1']);
    expect(await screen.findByText('Ajouté au planning · mardi 17 nov. soir')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Commencer à cuisiner' }));
    expect(screen.getByText('ÉTAPE 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Précédent' })).toBeDisabled();
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Étape suivante' }));
    await user.click(screen.getByRole('button', { name: 'Précédent' }));
    expect(screen.getByText('ÉTAPE 3')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Étape suivante' }));
    await user.click(screen.getByRole('button', { name: 'Terminer' }));
    expect(await screen.findByText('Bon appétit !')).toBeInTheDocument();
    expect(screen.getByText(/Que cuisine-t-on/)).toBeInTheDocument();
  });

  it('« Planifier » : à partir d’aujourd’hui, sur 4 semaines, semaine par semaine', async () => {
    setToday(2026, 11, 20); // vendredi
    const { user, store } = await renderApp({ route: '/home' });
    const recipe = store.getState().recipes[0]!;
    await user.click(screen.getByRole('link', { name: recipe.name }));
    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    const sheet = screen.getByRole('dialog', { name: `Planifier ${recipe.name}` });
    const slots = () => within(sheet).getAllByRole('button', { name: / · (Midi|Soir)/ });
    const prev = () => within(sheet).getByRole('button', { name: 'Semaine précédente' });
    // Fonctions : la feuille recrée ses flèches à chaque ouverture.
    const next = () => within(sheet).getByRole('button', { name: 'Semaine suivante' });

    // Semaine en cours : vendredi, samedi, dimanche (pas de créneau dans le passé), pas de retour en arrière.
    expect(within(sheet).getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();
    expect(slots().map((b) => b.textContent)).toEqual([
      'Vendredi 20 · Midilibre',
      'Vendredi 20 · Soirlibre',
      'Samedi 21 · Midilibre',
      'Samedi 21 · Soirlibre',
      'Dimanche 22 · Midilibre',
      'Dimanche 22 · Soirlibre',
    ]);
    expect(prev()).toHaveAttribute('aria-disabled', 'true');
    await user.click(prev());
    expect(within(sheet).getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();

    // Semaine suivante : les 14 créneaux.
    await user.click(next());
    expect(within(sheet).getByText('Semaine du 23 au 29 nov.')).toBeInTheDocument();
    expect(slots()).toHaveLength(14);
    expect(next()).toHaveFocus(); // le focus reste sur la flèche
    await user.click(within(sheet).getByRole('button', { name: /Lundi 23 · Midi/ }));
    expect(store.getState().plan).toEqual({ '2026-11-23:0': recipe.id });
    expect(await screen.findByText('Ajouté au planning · lundi 23 nov. midi')).toBeInTheDocument();

    // Rouverte : semaine en cours ; le créneau choisi est marqué « déjà prévu ».
    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    expect(within(sheet).getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();
    await user.click(next());
    expect(within(sheet).getByRole('button', { name: /Lundi 23 · Midi/ })).toHaveTextContent('déjà prévu');

    // Horizon : la semaine du 7 déc. est la dernière.
    await user.click(next());
    await user.click(next());
    expect(within(sheet).getByText('Semaine du 7 au 13 déc.')).toBeInTheDocument();
    expect(next()).toHaveAttribute('aria-disabled', 'true');
    await user.click(next());
    expect(within(sheet).getByText('Semaine du 7 au 13 déc.')).toBeInTheDocument();
    await user.click(within(sheet).getByRole('button', { name: /Dimanche 13 · Soir/ }));
    expect(store.getState().plan['2026-12-13:1']).toBe(recipe.id);
  });

  it('« Planifier » : un échec n’affiche pas « Ajouté au planning »', async () => {
    const { user, store, repo } = await renderApp({ route: '/home' });
    vi.spyOn(repo, 'setPlanEntry').mockRejectedValueOnce(new Error('Connexion réseau impossible'));
    await user.click(screen.getByRole('link', { name: store.getState().recipes[0]!.name }));
    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    await user.click(within(screen.getByRole('dialog')).getAllByRole('button', { name: / · Midi/ })[0]!);
    expect(await screen.findByText('Connexion réseau impossible')).toBeInTheDocument();
    expect(screen.queryByText(/Ajouté au planning/)).not.toBeInTheDocument();
    expect(store.getState().plan).toEqual({});
  });

  it('quitter le mode cuisine revient au détail ; Échap ferme la sheet', async () => {
    const { user, store } = await renderApp({ route: '/home' });
    const id = store.getState().recipes[0]!.id;
    await user.click(screen.getByRole('link', { name: store.getState().recipes[0]!.name }));
    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    await user.keyboard('{Escape}');
    expect(store.getState().sheet).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Commencer à cuisiner' }));
    await user.click(screen.getByRole('button', { name: 'Quitter' }));
    expect(screen.getByRole('button', { name: 'Commencer à cuisiner' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(screen.getByText(/Que cuisine-t-on/)).toBeInTheDocument();
    expect(id).toBeTruthy();
  });

  it('nombre de personnes : s’ouvre pour le foyer, recalcule les quantités, revient à la recette', async () => {
    const { user, store } = await renderApp({ route: '/home' });
    await act(() =>
      store.getState().addRecipe({
        ...SEED_RECIPES[0]!,
        name: 'Crêpes',
        ingredients: ['250 g de farine', '3 oeufs', '1/2 l de lait', 'Sel'],
        servings: 4,
      }),
    );
    await user.click(screen.getAllByRole('link', { name: 'Crêpes' })[0]!);
    const stepper = screen.getByRole('group', { name: 'Nombre de personnes' });
    const ingredients = () => within(screen.getByRole('region', { name: 'Ingrédients' })).getAllByRole('listitem').map((li) => li.textContent);

    // Foyer par défaut : 2 personnes → quantités divisées par 2.
    expect(within(stepper).getByText('2 personnes')).toHaveAttribute('aria-live', 'polite');
    expect(ingredients()).toEqual([
      expect.stringContaining('125 g de farine'),
      expect.stringContaining('1 ½ oeufs'),
      expect.stringContaining('¼ l de lait'),
      expect.stringContaining('Sel'),
    ]);
    expect(screen.getByText(/Quantités recalculées · recette prévue pour 4 personnes/)).toBeInTheDocument();

    await user.click(within(stepper).getByRole('button', { name: 'Une personne de plus' }));
    await user.click(within(stepper).getByRole('button', { name: 'Une personne de plus' }));
    expect(within(stepper).getByText('4 personnes')).toBeInTheDocument();
    expect(ingredients()[0]).toContain('250 g de farine');
    expect(screen.queryByText(/Quantités recalculées/)).not.toBeInTheDocument();

    await user.click(within(stepper).getByRole('button', { name: 'Une personne de plus' }));
    expect(ingredients().slice(0, 2)).toEqual([expect.stringContaining('315 g de farine'), expect.stringContaining('3 ¾ oeufs')]);
    await user.click(screen.getByRole('button', { name: 'Revenir à 4' }));
    expect(ingredients()[0]).toContain('250 g de farine');

    const minus = within(stepper).getByRole('button', { name: 'Une personne de moins' });
    for (let i = 0; i < 3; i++) await user.click(minus);
    expect(within(stepper).getByText('1 personne')).toBeInTheDocument();
    expect(minus).toBeDisabled();
    // Le recalcul ne touche pas la recette enregistrée.
    expect(store.getState().recipes[0]).toMatchObject({ servings: 4, ingredients: ['250 g de farine', '3 oeufs', '1/2 l de lait', 'Sel'] });
  });

  it('recette inconnue → accueil', async () => {
    await renderApp({ route: '/recipe/nope' });
    expect(screen.getByText(/Que cuisine-t-on/)).toBeInTheDocument();
    await renderApp({ route: '/recipe/nope/cook' });
    expect(screen.getAllByText(/Que cuisine-t-on/).length).toBeGreaterThan(0);
  });
});

describe('Planning', () => {
  afterEach(() => vi.useRealTimers());

  it('choisir, changer puis retirer un repas (jour passé compris)', async () => {
    setToday(2026, 11, 20); // vendredi
    const { user, store } = await renderApp({ route: '/planning' });
    const friday = screen.getByRole('tab', { name: 'Vendredi 20 novembre' });
    expect(friday).toHaveAttribute('aria-selected', 'true');
    expect(friday).toHaveAttribute('aria-current', 'date');
    expect(screen.getByRole('heading', { name: 'Vendredi 20 novembre' })).toBeInTheDocument();

    const monday = screen.getByRole('tab', { name: 'Lundi 16 novembre' });
    expect(monday).toHaveAttribute('data-past');
    expect(friday).not.toHaveAttribute('data-past');
    await user.click(monday);
    await user.click(screen.getByRole('button', { name: /Choisir le repas du Lundi 16 novembre midi/ }));
    const sheet = screen.getByRole('dialog', { name: 'Lundi 16 nov. · Midi' });
    await user.click(within(sheet).getByRole('button', { name: /Mousse au chocolat/ }));
    expect(within(screen.getByTestId('slot-0')).getByText('Mousse au chocolat')).toBeInTheDocument();
    expect(screen.getByText('1 repas sur 14 cette semaine')).toBeInTheDocument();
    expect(Object.keys(store.getState().plan)).toEqual(['2026-11-16:0']);

    await user.click(screen.getByRole('button', { name: /Changer le repas du Lundi 16 novembre midi/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retirer ce repas' }));
    expect(store.getState().plan).toEqual({});
  });

  it('semaine suivante, horizon de 4 semaines, historique, retour à aujourd’hui', async () => {
    setToday(2026, 11, 20); // vendredi
    const { user, store } = await renderApp({ route: '/planning' });
    const next = screen.getByRole('button', { name: 'Semaine suivante' });
    const prev = screen.getByRole('button', { name: 'Semaine précédente' });
    expect(screen.getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: "Aujourd'hui" })).not.toBeInTheDocument();

    // Semaine prochaine : le lundi est sélectionné.
    await user.click(next);
    expect(screen.getByText('Semaine du 23 au 29 nov.')).toBeInTheDocument();
    expect(screen.getByText('0 repas sur 14 la semaine prochaine')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Lundi 23 novembre' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('tab', { name: 'Vendredi 20 novembre' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Choisir le repas du Lundi 23 novembre soir/ }));
    await user.click(within(screen.getByRole('dialog', { name: 'Lundi 23 nov. · Soir' })).getByRole('button', { name: /Mousse au chocolat/ }));
    expect(store.getState().plan).toEqual({ [`2026-11-23:1`]: expect.any(String) });
    expect(screen.getByText('1 repas sur 14 la semaine prochaine')).toBeInTheDocument();

    // Horizon : 3 semaines après la semaine en cours.
    await user.click(next);
    await user.click(next);
    expect(screen.getByText('Semaine du 7 au 13 déc.')).toBeInTheDocument();
    expect(screen.getByText('0 repas sur 14 dans 3 semaines')).toBeInTheDocument();
    expect(next).toHaveAttribute('aria-disabled', 'true');
    await user.click(next);
    expect(screen.getByText('Semaine du 7 au 13 déc.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Lundi 7 décembre' })).toHaveAttribute('aria-selected', 'true');

    // En reculant hors de la semaine en cours : le dimanche, même si un autre jour était sélectionné.
    await user.click(screen.getByRole('tab', { name: 'Mercredi 9 décembre' }));
    await user.click(prev);
    expect(screen.getByText('Semaine du 30 nov. au 6 déc.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Dimanche 6 décembre' })).toHaveAttribute('aria-selected', 'true');
    await user.click(prev);
    await user.click(prev);
    // De retour sur la semaine en cours : aujourd'hui.
    expect(screen.getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Vendredi 20 novembre' })).toHaveAttribute('aria-selected', 'true');
    await user.click(next);

    // Retour à aujourd'hui.
    await user.click(screen.getByRole('button', { name: "Aujourd'hui" }));
    expect(screen.getByText('Semaine du 16 au 22 nov.')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Vendredi 20 novembre' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('0 repas sur 14 cette semaine')).toBeInTheDocument();

    // Historique : semaines passées sans limite.
    expect(prev).toHaveAttribute('aria-disabled', 'false');
    await user.click(prev);
    expect(screen.getByText('Semaine du 9 au 15 nov.')).toBeInTheDocument();
    expect(screen.getByText('0 repas sur 14 la semaine dernière')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Dimanche 15 novembre' })).toHaveAttribute('aria-selected', 'true');
    await user.click(prev);
    expect(screen.getByText('0 repas sur 14 il y a 2 semaines')).toBeInTheDocument();
  });

  it('accueil (semaine en cours) et profil (repas à venir) ne comptent que ce qui les concerne', async () => {
    setToday(2026, 11, 20); // vendredi
    const { store, unmount } = await renderApp({ route: '/home' });
    const [a, b] = store.getState().recipes;
    await act(async () => {
      await store.getState().setPlanEntry('2026-11-16', 0, a!.id); // lundi passé, cette semaine
      await store.getState().setPlanEntry('2026-11-20', 1, b!.id); // ce soir
      await store.getState().setPlanEntry('2026-11-24', 0, a!.id); // semaine prochaine
      await store.getState().setPlanEntry('2026-11-09', 0, a!.id); // semaine dernière
    });
    expect(screen.getByRole('link', { name: /repas planifiés/ })).toHaveTextContent('2/14');
    unmount();

    await renderApp({ route: '/profile' });
    // Nouvelle instance : mêmes données locales (même utilisateur).
    expect(screen.getByText('repas à venir').previousSibling).toHaveTextContent('2');
  });

  it('clic sur le fond ferme la sheet', async () => {
    const { user, store } = await renderApp({ route: '/planning' });
    await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
    await user.click(screen.getByTestId('sheet-scrim'));
    expect(store.getState().sheet).toBeNull();
  });

  it('le choix du plat montre la photo de chaque recette', async () => {
    const { user } = await renderApp({ route: '/planning' });
    await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
    const sheet = screen.getByRole('dialog');
    const item = within(sheet).getByRole('button', { name: /Mousse au chocolat/ });
    expect(item.querySelector('img')).not.toBeNull();
  });

  /** Glisse le doigt verticalement de `from` à `to` (px) sur `el`. */
  function swipe(el: Element, from: number, to: number) {
    const at = (y: number) => [{ clientX: 100, clientY: y }];
    fireEvent.touchStart(el, { touches: at(from) });
    for (let y = from + 10; y <= to; y += 10) fireEvent.touchMove(el, { touches: at(y) });
    fireEvent.touchEnd(el, { touches: [] });
  }

  it('glisser la sheet vers le bas la ferme ; un petit glissement ne fait rien', async () => {
    const { user, store } = await renderApp({ route: '/planning' });
    await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
    const sheet = screen.getByRole('dialog');

    // Quelques pixels (sous le seuil d'appui) : la feuille revient en place.
    fireEvent.touchStart(sheet, { touches: [{ clientX: 100, clientY: 300 }] });
    fireEvent.touchMove(sheet, { touches: [{ clientX: 100, clientY: 306 }] });
    fireEvent.touchEnd(sheet, { touches: [] });
    expect(store.getState().sheet).not.toBeNull();

    // Depuis la liste (en haut de liste) : ferme.
    swipe(within(sheet).getByRole('button', { name: /Mousse au chocolat/ }), 300, 450);
    expect(store.getState().sheet).toBeNull();
  });

  it('liste déjà défilée : glisser vers le bas fait défiler, sans fermer', async () => {
    const { user, store } = await renderApp({ route: '/planning' });
    await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
    const item = within(screen.getByRole('dialog')).getByRole('button', { name: /Mousse au chocolat/ });
    item.closest<HTMLElement>('[data-sheet-scroll]')!.scrollTop = 120;
    swipe(item, 300, 450);
    expect(store.getState().sheet).not.toBeNull();
  });

  describe('recherche dans le choix du plat', () => {
    async function openPick() {
      const app = await renderApp({ route: '/planning' });
      await app.user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
      const sheet = screen.getByRole('dialog');
      return { ...app, sheet, input: within(sheet).getByRole('searchbox', { name: 'Rechercher une recette' }) };
    }
    const dishes = (sheet: HTMLElement) => within(sheet).queryAllByRole('button', { name: /% frigo/ });
    const status = () => screen.getByTestId('sheet-search-status');

    it('filtre sans accents ni casse, annonce le nombre de résultats, puis planifie le plat trouvé', async () => {
      const { user, store, sheet, input } = await openPick();
      expect(input).not.toHaveFocus(); // pas de clavier à l'ouverture
      expect(dishes(sheet)).toHaveLength(SEED_RECIPES.length);
      expect(status()).toBeEmptyDOMElement();

      await user.type(input, 'SALADE');
      await waitFor(() => expect(dishes(sheet)).toHaveLength(2));
      expect(status()).toHaveTextContent('2 recettes');
      await user.type(input, ' de legumes ');
      await waitFor(() => expect(dishes(sheet)).toHaveLength(1));
      expect(status()).toHaveTextContent(/^1 recette$/);

      await user.click(within(sheet).getByRole('button', { name: /Salade de légumes/ }));
      expect(within(screen.getByTestId('slot-0')).getByText('Salade de légumes')).toBeInTheDocument();
      expect(store.getState().sheet).toBeNull();
    });

    it('aucun résultat : message ; « Effacer » rend toute la liste et le focus', async () => {
      const { user, sheet, input } = await openPick();
      expect(within(sheet).queryByRole('button', { name: 'Effacer la recherche' })).not.toBeInTheDocument();
      await user.type(input, 'zzz');
      expect(await within(sheet).findByText('Aucune recette pour « zzz ».')).toBeVisible();
      expect(dishes(sheet)).toHaveLength(0);

      await user.click(within(sheet).getByRole('button', { name: 'Effacer la recherche' }));
      await waitFor(() => expect(dishes(sheet)).toHaveLength(SEED_RECIPES.length));
      expect(input).toHaveValue('');
      expect(input).toHaveFocus();
    });

    it('des espaces seuls ne filtrent pas', async () => {
      const { user, sheet, input } = await openPick();
      await user.type(input, '   ');
      expect(dishes(sheet)).toHaveLength(SEED_RECIPES.length);
      expect(status()).toBeEmptyDOMElement();
    });

    it('« Retirer ce repas » est masqué pendant la recherche', async () => {
      const { user, store, sheet, input } = await openPick();
      await user.click(dishes(sheet)[0]!);
      expect(Object.keys(store.getState().plan)).toHaveLength(1);
      expect(input).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: /^Changer/ }));
      const remove = () => within(screen.getByRole('dialog')).queryByRole('button', { name: 'Retirer ce repas' });
      expect(remove()).toBeInTheDocument();
      await user.type(screen.getByRole('searchbox'), 'mousse');
      await waitFor(() => expect(remove()).not.toBeInTheDocument());
      await user.clear(screen.getByRole('searchbox'));
      await waitFor(() => expect(remove()).toBeInTheDocument());
    });

    it('Entrée replie le clavier ; Échap efface la recherche puis ferme la feuille', async () => {
      const { user, store, sheet, input } = await openPick();
      await user.type(input, 'mousse{Enter}');
      expect(input).not.toHaveFocus();
      await waitFor(() => expect(dishes(sheet)).toHaveLength(1));
      expect(store.getState().sheet).not.toBeNull();

      await user.click(input);
      await user.keyboard('{Escape}');
      expect(input).toHaveValue('');
      expect(store.getState().sheet).not.toBeNull();
      await user.keyboard('{Escape}');
      expect(store.getState().sheet).toBeNull();
    });

    it('rouvrir la feuille repart d’une recherche vide', async () => {
      const { user, sheet, input } = await openPick();
      await user.type(input, 'mousse');
      await waitFor(() => expect(dishes(sheet)).toHaveLength(1));
      await user.click(screen.getByTestId('sheet-scrim'));
      await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[1]!);
      expect(screen.getByRole('searchbox')).toHaveValue('');
      expect(dishes(screen.getByRole('dialog'))).toHaveLength(SEED_RECIPES.length);
    });

    it('une nouvelle recherche revient en haut de la liste', async () => {
      const { user, sheet, input } = await openPick();
      const list = dishes(sheet)[0]!.closest<HTMLElement>('[data-sheet-scroll]')!;
      list.scrollTop = 120;
      await user.type(input, 's');
      expect(list.scrollTop).toBe(0);
    });

    it('sans recette, ou pour « Planifier » depuis la fiche : pas de recherche', async () => {
      const { user, store, unmount } = await renderApp({ route: '/planning', data: { recipes: [] } });
      await user.click(screen.getAllByRole('button', { name: /^Choisir/ })[0]!);
      expect(store.getState().sheet).not.toBeNull();
      expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
      unmount();

      const { store: other } = await renderApp({ route: '/planning' });
      act(() => other.getState().openSheet({ type: 'plan', recipeId: other.getState().recipes[0]!.id }));
      expect(within(screen.getByRole('dialog')).queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('clavier virtuel : sa hauteur est réservée en bas de la feuille, pas lors d’un zoom', async () => {
      const vv = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 });
      vi.stubGlobal('visualViewport', vv);
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: window.innerHeight } as DOMRect);
      try {
        const { user, sheet } = await openPick();
        const inset = () => sheet.style.getPropertyValue('--keyboard-inset');
        expect(inset()).toBe('0px');
        vv.height = window.innerHeight - 300;
        vv.dispatchEvent(new Event('resize'));
        expect(inset()).toBe('300px');
        vv.offsetTop = 40; // iOS décale la zone visible
        vv.dispatchEvent(new Event('scroll'));
        expect(inset()).toBe('260px');
        vv.scale = 2;
        vv.dispatchEvent(new Event('resize'));
        expect(inset()).toBe('0px');
        await user.click(screen.getByTestId('sheet-scrim'));
        expect(inset()).toBe('');
      } finally {
        rect.mockRestore();
        vi.unstubAllGlobals();
      }
    });
  });
});

describe('Historique', () => {
  afterEach(() => vi.useRealTimers());

  it('depuis le planning : repas passés par semaine, fiche et « Planifier »', async () => {
    setToday(2026, 11, 30); // lundi
    const { user, store } = await renderApp({ route: '/planning' });
    const [a, b] = store.getState().recipes;
    act(() => store.setState({ plan: { '2026-11-20:1': a!.id, '2026-11-29:0': b!.id, '2026-11-30:0': a!.id } }));
    await user.click(screen.getByRole('link', { name: /Historique/ }));

    expect(screen.getByRole('heading', { level: 1, name: 'Historique' })).toBeInTheDocument();
    expect(screen.getByText('2 repas cuisinés')).toBeInTheDocument(); // aujourd'hui exclu
    const titles = within(screen.getByRole('main')).getAllByRole('heading', { level: 2 });
    expect(titles.map((h) => h.textContent)).toEqual(['Semaine du 23 au 29 nov.', 'Semaine du 16 au 22 nov.']);
    const recent = screen.getByRole('region', { name: 'Semaine du 23 au 29 nov.' });
    expect(within(recent).getByText('Dimanche 29 · Midi')).toBeInTheDocument();

    await user.click(within(recent).getByRole('button', { name: `Planifier ${b!.name}` }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /Mardi 1 · Soir/ }));
    await waitFor(() => expect(store.getState().plan['2026-12-01:1']).toBe(b!.id));

    await user.click(within(recent).getByRole('link', { name: new RegExp(b!.name) }));
    expect(screen.getByRole('heading', { level: 1, name: b!.name })).toBeInTheDocument();
  });

  it('long historique : par paquets de 12 semaines, le focus suit', async () => {
    setToday(2026, 11, 30);
    const { user, store } = await renderApp({ route: '/planning/history' });
    const id = store.getState().recipes[0]!.id;
    const weeks = Array.from({ length: 60 }, (_, i) => [planKey(addDays('2026-11-23', -7 * i), 0), id]);
    act(() => store.setState({ plan: Object.fromEntries(weeks) }));
    expect(screen.getAllByRole('region')).toHaveLength(12);

    await user.click(screen.getByRole('button', { name: 'Semaines plus anciennes' }));
    const shown = screen.getAllByRole('region');
    expect(shown).toHaveLength(24);
    expect(within(shown[12]!).getByRole('heading')).toHaveFocus();

    for (let i = 0; i < 3; i++) await user.click(screen.getByRole('button', { name: 'Semaines plus anciennes' }));
    expect(screen.getAllByRole('region')).toHaveLength(60);
    expect(screen.queryByRole('button', { name: 'Semaines plus anciennes' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Semaine du 6 au 12 oct. 2025' })).toBeInTheDocument();
  });

  it('vide', async () => {
    await renderApp({ route: '/planning/history' });
    expect(screen.getByText('0 repas cuisiné')).toBeInTheDocument();
    expect(screen.getByText(/apparaîtront ici/)).toBeInTheDocument();
  });
});

describe('Frigo & suggestions', () => {
  it('ajoute, retire et propose des suggestions', async () => {
    const { user } = await renderApp({ route: '/fridge' });
    expect(screen.getByText(/6 aliments · 4 recettes réalisables/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ajouter au frigo' }));
    expect(await screen.findByText('Saisissez un aliment')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Poisson' }));
    await user.type(screen.getByLabelText('Nouvel aliment'), 'truite{Enter}');
    const group = await screen.findByRole('region', { name: 'Poisson' });
    expect(within(group).getByText('Truite')).toBeInTheDocument();
    expect(screen.getByLabelText('Nouvel aliment')).toHaveValue('');

    await user.click(screen.getByRole('button', { name: 'Retirer Truite' }));
    expect(screen.queryByRole('region', { name: 'Poisson' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Voir mes suggestions' }));
    expect(screen.getByRole('heading', { name: 'Suggestions' })).toBeInTheDocument();
    const first = screen.getAllByRole('link')[0]!;
    expect(first).toHaveTextContent('Salade de tomate');
    expect(first).toHaveTextContent('3/3 ingrédients');
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(screen.getByRole('heading', { name: 'Mon frigo' })).toBeInTheDocument();
  });

  it('affiche une image par aliment, masquée aux lecteurs d’écran', async () => {
    const { user } = await renderApp({ route: '/fridge' });
    const legumes = screen.getByRole('region', { name: 'Légume' });
    const tomate = within(legumes).getByText('Tomate').closest('li')!;
    expect(within(tomate).getByTestId('food-icon')).toHaveTextContent('🍅');
    expect(within(tomate).getByTestId('food-icon')).toHaveAttribute('aria-hidden', 'true');
    expect(within(tomate).getByRole('button')).toHaveAccessibleName('Retirer Tomate');
    expect(screen.getAllByTestId('food-icon')).toHaveLength(6);

    // Aliment inconnu : image de la catégorie choisie.
    await user.click(screen.getByRole('button', { name: 'Poisson' }));
    await user.type(screen.getByLabelText('Nouvel aliment'), 'espadon{Enter}');
    await user.click(screen.getByRole('button', { name: 'Viande' }));
    await user.type(screen.getByLabelText('Nouvel aliment'), 'caille{Enter}');
    const poisson = await screen.findByRole('region', { name: 'Poisson' });
    expect(within(poisson).getByTestId('food-icon')).toHaveTextContent('🐟');
    const viande = await screen.findByRole('region', { name: 'Viande' });
    expect(within(viande).getByTestId('food-icon')).toHaveTextContent('🥩');
  });

  it('frigo vide', async () => {
    const { user } = await renderApp({ route: '/fridge' });
    for (const b of screen.getAllByRole('button', { name: /^Retirer / })) await user.click(b);
    expect(screen.getByText(/Votre frigo est vide/)).toBeInTheDocument();
  });
});

describe('Nouvelle recette & import', () => {
  it('exige un nom puis crée la recette avec étapes réordonnées', async () => {
    const { user, store } = await renderApp({ route: '/add' });
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    expect(await screen.findByText('Donnez un nom au plat')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Nom du plat'), 'Pizza maison');
    await user.click(screen.getByRole('button', { name: 'Desserts' }));
    await user.type(screen.getByLabelText(/Ingrédients/), 'Pâte, Tomate');
    await user.type(screen.getByLabelText('Description'), 'Croustillante');
    await user.type(screen.getByLabelText('Étape 1'), 'Cuire');
    await user.click(screen.getByRole('button', { name: 'Ajouter une étape' }));
    await user.type(screen.getByLabelText('Étape 2'), 'Étaler');
    await user.click(screen.getByRole('button', { name: "Monter l'étape 2" }));
    await user.click(screen.getByRole('button', { name: 'Ajouter une étape' }));
    await user.click(screen.getByRole('button', { name: "Supprimer l'étape 3" }));
    await user.click(screen.getByRole('button', { name: "Descendre l'étape 1" }));
    await user.click(screen.getByRole('button', { name: "Monter l'étape 2" }));
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));

    expect(await screen.findByText('Recette ajoutée')).toBeInTheDocument();
    const r = store.getState().recipes[0]!;
    expect(r).toMatchObject({ name: 'Pizza maison', category: 'Desserts', steps: ['Étaler', 'Cuire'], ingredients: ['Pâte', 'Tomate'] });
  });

  it('nombre de personnes : la taille du foyer par défaut, réglable', async () => {
    const { user, store } = await renderApp({ route: '/add' });
    const stepper = screen.getByRole('group', { name: 'Nombre de personnes' });
    expect(within(stepper).getByText('2 personnes')).toBeInTheDocument();
    await user.click(within(stepper).getByRole('button', { name: 'Une personne de plus' }));
    await user.type(screen.getByLabelText('Nom du plat'), 'Gratin');
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    expect(store.getState().recipes[0]).toMatchObject({ name: 'Gratin', servings: 3 });
  });

  it('importe un modèle dans le formulaire', async () => {
    stubImportApi();
    const { user } = await renderApp({ route: '/add' });
    await user.click(screen.getByRole('link', { name: /Importer une recette/ }));
    expect(screen.getByRole('heading', { name: 'Idées rapides' })).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox'), 'x');
    expect(screen.getByText(/Tapez au moins 2 lettres/)).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox'), 'yz');
    expect(await screen.findByText('Aucune recette trouvée sur Marmiton pour « xyz ».')).toBeInTheDocument();
    await user.clear(screen.getByRole('searchbox'));
    await user.type(screen.getByRole('searchbox'), 'taco');
    expect(screen.getByRole('heading', { name: 'Modèles' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Tacos/ }));
    expect(await screen.findByLabelText('Nom du plat')).toHaveValue('Tacos');
    expect(screen.getByLabelText('Ingrédients')).toHaveValue('Tortilla\nPoulet\nOignon\nFromage');
    expect(screen.getByLabelText('Étape 3')).toHaveValue('Gratinez');
  });
});

/* ---------- Import en ligne (API simulée ; les vraies données sont couvertes par e2e/live.spec.ts) ---------- */

const RESULT = (n: number, name: string) => ({
  url: `https://www.marmiton.org/recettes/recette_${n}.aspx`,
  name,
  imageUrl: n === 1 ? 'https://assets.afcdn.com/recipe/1.webp' : null,
  rating: n === 1 ? 4.6 : null,
  reviews: n === 1 ? 104 : null,
  category: 'Plat principal',
  source: 'marmiton.org',
});

const IMPORTED = {
  name: 'Risotto au chorizo',
  category: 'Plats',
  timeMin: 25,
  level: 'Moyen',
  price: '€',
  description: 'Source : marmiton.org, par milou.g.',
  ingredients: ['4 verres de riz', '1,5 l de bouillon', 'chorizo'],
  steps: ['Faire bouillir le bouillon.', 'Ajouter le riz.'],
  servings: '6 personnes',
  servingsCount: 6,
  imageUrl: null,
  sourceUrl: 'https://www.marmiton.org/recettes/recette_1.aspx',
  sourceName: 'marmiton.org',
};

type Handler = (params: URLSearchParams) => { status?: number; body: unknown } | Promise<never>;

/** Remplace `fetch` : simule `/api/recipe-import` (middleware Vite / Edge Function). */
function stubImportApi(handler: Handler = () => ({ body: { results: [], page: 1, hasMore: false } })) {
  const fetchMock = vi.fn(async (input: string) => {
    const r = await handler(new URL(input).searchParams);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}


/**
 * Fin d'un import : le toast s'affiche tout de suite, mais le retour au formulaire (`navigate(-1)`)
 * passe par une transition React, de priorité plus basse. On attend donc aussi le formulaire,
 * sinon le test dépend de la vitesse de la machine (échec en CI sous instrumentation coverage).
 */
async function imported() {
  await screen.findByText('Recette importée');
  return screen.findByLabelText('Nom du plat');
}
describe('Import en ligne', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cherche sur Marmiton pendant la saisie, pagine, importe puis enregistre', async () => {
    const fetchMock = stubImportApi((p) => {
      if (p.get('url')) return { body: { recipe: IMPORTED } };
      return p.get('page') === '2'
        ? { body: { results: [RESULT(2, 'Risotto aux cèpes'), RESULT(3, 'Risotto au potiron')], page: 2, hasMore: false } }
        : { body: { results: [RESULT(1, 'Risotto au chorizo'), RESULT(2, 'Risotto aux cèpes')], page: 1, hasMore: true } };
    });
    const { user, store } = await renderApp({ route: '/add' });
    await user.click(screen.getByRole('link', { name: /Importer une recette/ }));
    await user.type(screen.getByRole('searchbox'), 'risotto');

    const results = await screen.findByRole('list', { name: 'Résultats Marmiton' });
    expect(await within(results).findByRole('button', { name: /Risotto au chorizo/ })).toHaveTextContent('★ 4,6 · 104 avis · Plat principal');
    // Anti-rebond : une seule requête pour toute la saisie.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]![0]).toContain('q=risotto');
    expect(screen.getByText('2 recette(s) trouvée(s) sur Marmiton')).toHaveAttribute('aria-live', 'polite');

    await user.click(screen.getByRole('button', { name: 'Plus de résultats' }));
    expect(await within(results).findByRole('button', { name: /Risotto au potiron/ })).toBeInTheDocument();
    expect(within(results).getAllByRole('button')).toHaveLength(3); // doublon fusionné
    expect(screen.queryByRole('button', { name: 'Plus de résultats' })).not.toBeInTheDocument();

    await user.click(within(results).getByRole('button', { name: /Risotto au chorizo/ }));
    expect(await imported()).toHaveValue('Risotto au chorizo');
    expect(screen.getByLabelText('Ingrédients')).toHaveValue('4 verres de riz\n1,5 l de bouillon\nchorizo');
    expect(screen.getByLabelText('Étape 2')).toHaveValue('Ajouter le riz.');
    expect(screen.getByRole('link', { name: 'marmiton.org' })).toHaveAttribute('href', IMPORTED.sourceUrl);
    expect(screen.getByText(/25 min · Moyen/)).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'Nombre de personnes' })).getByText('6 personnes')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    expect(await screen.findByText('Recette ajoutée')).toBeInTheDocument();
    expect(store.getState().recipes[0]).toMatchObject({
      name: 'Risotto au chorizo',
      timeMin: 25,
      level: 'Moyen',
      price: '€',
      ingredients: ['4 verres de riz', '1,5 l de bouillon', 'chorizo'],
      description: IMPORTED.description,
      servings: 6,
    });
  });

  it('importe depuis un lien collé (touche Entrée) et permet d’oublier la source', async () => {
    const fetchMock = stubImportApi((p) => ({
      // Edge Function déployée avant `servingsCount` : seul le texte « 4 personnes » est renvoyé.
      body: {
        recipe: { ...IMPORTED, servings: '4 personnes', servingsCount: undefined, name: 'Pâte pour crêpes', category: 'Desserts', sourceName: '750g.com', sourceUrl: p.get('url') },
      },
    }));
    const { user, store } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'www.750g.com/pate-a-crepes-r17175.htm');
    expect(screen.getByRole('button', { name: /Importer depuis 750g\.com/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Idées rapides' })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(await screen.findByLabelText('Nom du plat')).toHaveValue('Pâte pour crêpes');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new URL(fetchMock.mock.calls[0]![0]).searchParams.get('url')).toBe('https://www.750g.com/pate-a-crepes-r17175.htm');
    expect(screen.getByRole('button', { name: 'Desserts' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Oublier la source importée' }));
    expect(screen.queryByText(/Importée depuis/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    expect(store.getState().recipes[0]).toMatchObject({ name: 'Pâte pour crêpes', price: '—', level: 'Facile', servings: 4 });
  });

  it('affiche les erreurs de recherche, réessaie, et signale un import impossible', async () => {
    let fail = true;
    stubImportApi((p) => {
      if (p.get('url')) return { status: 422, body: { error: 'Aucune recette trouvée sur cette page' } };
      if (fail) return { status: 502, body: { error: 'Le site source est injoignable' } };
      return { body: { results: [RESULT(1, 'Tarte au citron')], page: 1, hasMore: false } };
    });
    const { user } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'tarte');
    expect(await screen.findByRole('alert')).toHaveTextContent('Le site source est injoignable');
    fail = false;
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    const item = await screen.findByRole('button', { name: /Tarte au citron/ });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(item);
    expect(await screen.findByText('Aucune recette trouvée sur cette page')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Importer une recette' })).toBeInTheDocument();
    expect(item).toBeEnabled();
  });

  it('service injoignable : message clair, les modèles restent utilisables', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    const { user } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'lasagnes');
    expect(await screen.findByRole('alert')).toHaveTextContent(/injoignable/);
    expect(screen.getByRole('button', { name: /Lasagnes/ })).toBeEnabled();
  });

  it('garde la photo de la page importée et l’enregistre avec la recette', async () => {
    stubImportApi((p) =>
      p.get('url')
        ? { body: { recipe: { ...IMPORTED, imageUrl: 'https://img.test/risotto.jpg' } } }
        : { body: { results: [RESULT(2, 'Risotto aux cèpes')], page: 1, hasMore: false } },
    );
    const { user, store } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'risotto');
    await user.click(await screen.findByRole('button', { name: /Risotto aux cèpes/ }));
    await imported();
    expect(document.querySelector('[data-photo] img')).toHaveAttribute('src', 'https://img.test/risotto.jpg');
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    expect(store.getState().recipes[0]).toMatchObject({ name: 'Risotto au chorizo', imageUrl: 'https://img.test/risotto.jpg' });
  });

  it('page sans photo : reprend la vignette du résultat ; oublier la source retire la photo', async () => {
    stubImportApi((p) =>
      p.get('url') ? { body: { recipe: IMPORTED } } : { body: { results: [RESULT(1, 'Risotto au chorizo')], page: 1, hasMore: false } },
    );
    const { user, store } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'risotto');
    await user.click(await screen.findByRole('button', { name: /Risotto au chorizo/ }));
    await imported();
    expect(document.querySelector('[data-photo] img')).toHaveAttribute('src', 'https://assets.afcdn.com/recipe/1.webp');
    await user.click(screen.getByRole('button', { name: 'Oublier la source importée' }));
    expect(document.querySelector('[data-photo]')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    expect(store.getState().recipes[0]!.imageUrl).toBeNull();
  });

  it('aperçu cassé : la photo importée est abandonnée', async () => {
    stubImportApi(() => ({ body: { recipe: { ...IMPORTED, imageUrl: 'https://img.test/casse.jpg' } } }));
    const { user, store } = await renderApp({ route: '/add/import' });
    await user.type(screen.getByRole('searchbox'), 'https://www.marmiton.org/recettes/recette_1.aspx');
    await user.keyboard('{Enter}');
    await imported();
    fireEvent.error(document.querySelector('[data-photo] img')!);
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    expect(store.getState().recipes[0]!.imageUrl).toBeNull();
  });
});

describe('Photos automatiques', () => {
  /** Photo déterministe par nom ; une photo exclue (cassée) est remplacée par une variante « -2 ». */
  const finder = () => ({
    find: vi.fn(async (r: { name: string }, exclude?: ReadonlySet<string>) => {
      const url = `https://img.test/${encodeURIComponent(r.name)}.webp`;
      return exclude?.has(url) ? url.replace('.webp', '-2.webp') : url;
    }),
  });
  const photos = () => [...document.querySelectorAll('[data-photo] img')].map((i) => i.getAttribute('src'));

  it('chaque recette reçoit une photo, cherchée une seule fois, visible sur l’accueil et le détail', async () => {
    const images = finder();
    const { user, store } = await renderApp({ images });
    const count = store.getState().recipes.length;
    // Une photo par carte + celle du héros.
    await waitFor(() => expect(photos()).toHaveLength(count + 1));
    expect(photos()).toContain('https://img.test/Mousse%20au%20chocolat.webp');
    expect(images.find).toHaveBeenCalledTimes(count);
    expect(store.getState().recipes.every((r) => r.imageUrl?.startsWith('https://img.test/'))).toBe(true);

    await user.click(screen.getByRole('link', { name: 'Mousse au chocolat' }));
    await screen.findByRole('heading', { name: 'Mousse au chocolat' });
    expect(photos()).toEqual(['https://img.test/Mousse%20au%20chocolat.webp']);
    expect(images.find).toHaveBeenCalledTimes(count);

    // La photo ne se charge plus : une autre est cherchée et affichée.
    fireEvent.error(document.querySelector('[data-photo] img')!);
    await waitFor(() => expect(photos()).toEqual(['https://img.test/Mousse%20au%20chocolat-2.webp']));
  });

  it('une recette saisie à la main reçoit une photo après l’ajout', async () => {
    const images = finder();
    const { user, store } = await renderApp({ route: '/add', images });
    await user.type(screen.getByLabelText('Nom du plat'), 'Pizza maison');
    await user.click(screen.getByRole('button', { name: 'Ajouter la recette' }));
    await screen.findByText('Recette ajoutée');
    await waitFor(() => expect(photos()).toContain('https://img.test/Pizza%20maison.webp'));
    expect(store.getState().recipes[0]).toMatchObject({ name: 'Pizza maison', imageUrl: 'https://img.test/Pizza%20maison.webp' });
  });

  it('suggestions et planning affichent aussi la photo', async () => {
    const images = finder();
    const { store } = await renderApp({ route: '/suggestions', images });
    const count = store.getState().recipes.length;
    await waitFor(() => expect(photos()).toHaveLength(count));
    cleanup();

    const again = await renderApp({ route: '/planning', images });
    const id = again.store.getState().recipes[0]!.id;
    // Le planning s'ouvre sur le jour courant.
    await act(() => again.store.getState().setPlanEntry(toIsoDate(), 1, id));
    await waitFor(() =>
      expect(screen.getByTestId('slot-1').querySelector('[data-photo] img')?.getAttribute('src')).toMatch(/^https:\/\/img\.test\//),
    );
  });
});

describe('Profil', () => {
  it('met à jour le profil et se déconnecte', async () => {
    const { user, store } = await renderApp({ route: '/profile' });
    const name = screen.getByLabelText('Nom');
    await user.clear(name);
    await user.type(name, 'Toto Lacuisine');
    const foyer = screen.getByRole('group', { name: 'Taille du foyer' });
    expect(within(foyer).getByText('2 personnes')).toBeInTheDocument();
    await user.click(within(foyer).getByRole('button', { name: 'Une personne de plus dans le foyer' }));
    await user.click(screen.getByRole('button', { name: 'Mettre à jour' }));
    await waitFor(() => expect(store.getState().profile).toMatchObject({ name: 'Toto Lacuisine', household: 3 }));
    expect(screen.getByText('Profil mis à jour')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(await screen.findByRole('button', { name: 'Commencer' })).toBeInTheDocument();
  });
});

describe('États globaux', () => {
  it('erreur de chargement : réessayer', async () => {
    const { user, store, repo } = await renderApp({ signedIn: false });
    vi.spyOn(repo, 'loadAll').mockRejectedValueOnce(new Error('Connexion réseau impossible'));
    await act(() => store.getState().signIn('a@b.fr', 'x'));
    expect(screen.getByRole('alert')).toHaveTextContent('Connexion réseau impossible');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await screen.findByText(/Que cuisine-t-on/)).toBeInTheDocument();
  });

  it('le toast disparaît après un délai', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { store } = await renderApp({ route: '/home' });
    act(() => store.getState().flash('Coucou'));
    expect(screen.getByText('Coucou')).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(screen.queryByText('Coucou')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
