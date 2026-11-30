import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import App from '../App';
import { LocalRepository } from '../data/localRepository';
import { noImageFinder, type ImageFinder } from '../data/recipeImages';
import type { FridgeScanner } from '../data/fridgeScan';
import { noPushDevice } from '../data/push';
import { createReminderService, type ReminderService } from '../data/reminders';
import { noStepVideos, type StepVideoFinder } from '../data/stepVideos';
import { useRecipeForm } from '../screens/formStore';
import { createAppStore, type AppState } from '../store/appStore';
import { StoreProvider } from '../store/context';

/** Scanner par défaut des tests : aucun appel réseau. */
const noScanner: FridgeScanner = { scan: async () => [] };

/** Réglages seulement : pas d'abonnement aux notifications, pas de serveur. */
const noReminders = (repo: LocalRepository) => createReminderService({ repo, device: noPushDevice, remindersUrl: null, widgetUrl: null });

/**
 * Monte l'app complète sur un LocalRepository, éventuellement déjà connectée.
 * Par défaut, aucune photo n'est cherchée (`images`) : les tests restent sans réseau et déterministes.
 */
export async function renderApp({
  route = '/',
  signedIn = true,
  images = noImageFinder,
  scanner = noScanner,
  videos = noStepVideos,
  reminders,
  data,
}: {
  route?: string;
  signedIn?: boolean;
  images?: ImageFinder;
  scanner?: FridgeScanner;
  /** Vidéos du mode cuisine (par défaut : aucune, sans réseau). */
  videos?: StepVideoFinder;
  /** Rappels et widget (par défaut : sans notifications ni serveur). */
  reminders?: (repo: LocalRepository) => ReminderService;
  /** Données remplaçant celles du compte de démo, appliquées avant le premier rendu. */
  data?: Partial<Pick<AppState, 'recipes' | 'fridge' | 'favorites' | 'plan' | 'profile'>>;
} = {}) {
  useRecipeForm.getState().reset();
  const repo = new LocalRepository();
  const store = createAppStore(repo, undefined, images, scanner, videos, (reminders ?? noReminders)(repo));
  await store.getState().init();
  if (signedIn) await store.getState().signIn('toto@cuisine.fr', 'secret1');
  if (data) store.setState(data);
  const user = userEvent.setup();
  const utils = render(
    <StoreProvider store={store}>
      <MemoryRouter initialEntries={[route]}>
        <App demo />
      </MemoryRouter>
    </StoreProvider>,
  );
  return { ...utils, user, store, repo };
}
