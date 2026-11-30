import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalRepository } from '../data/localRepository';
import type { PushKeys, PushSupport } from '../data/push';
import { createReminderService, type ReminderService } from '../data/reminders';
import { renderApp } from '../test/renderApp';

const KEYS: PushKeys = { endpoint: 'https://web.push.apple.com/1', p256dh: 'P', auth: 'A' };

let support: PushSupport;
let keys: PushKeys | null;
let subscribe: () => Promise<PushKeys>;
let service: ReminderService;
const fetchImpl = vi.fn<typeof fetch>();

beforeEach(() => {
  support = 'ready';
  keys = null;
  subscribe = async () => (keys = KEYS);
  fetchImpl.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup({ widgetUrl = 'api/today-widget' as string | null, before = (() => undefined) as (repo: LocalRepository) => void } = {}) {
  return renderApp({
    route: '/profile/reminders',
    reminders: (repo) => {
      before(repo);
      service = createReminderService({
        repo,
        device: {
          support: () => support,
          granted: () => true,
          current: async () => keys,
          subscribe: () => subscribe(),
          unsubscribe: async () => void (keys = null),
        },
        remindersUrl: 'api/meal-reminders',
        widgetUrl,
        fetchImpl,
      });
      return service;
    },
  });
}

const deviceSwitch = () => screen.findByRole('switch', { name: 'Notifications sur cet appareil' });
const mealSwitch = (meal: 'midi' | 'soir') => screen.getByRole('switch', { name: `Rappel du ${meal}` });
const time = (meal: 'midi' | 'soir') => screen.getByLabelText(`Heure du rappel du ${meal}`);

describe('accès', () => {
  it('depuis le profil, retour au profil, onglet Profil actif', async () => {
    const { user } = await renderApp({ route: '/profile' });
    await user.click(screen.getByRole('link', { name: /Rappels et widget/ }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Rappels et widget' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Profil' })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('button', { name: 'Retour' }));
    expect(await screen.findByRole('heading', { name: 'Mon profil' })).toBeInTheDocument();
  });
});

describe('notifications', () => {
  it('activer : abonne l’appareil et active midi et soir ; désactiver', async () => {
    const { user, store } = await setup();
    const sw = await deviceSwitch();
    expect(sw).not.toBeChecked();
    expect(mealSwitch('soir')).not.toBeChecked();
    expect(time('soir')).toBeDisabled();
    expect(screen.queryByRole('button', { name: /notification de test/ })).not.toBeInTheDocument();

    await user.click(sw);
    expect(await screen.findByText('Notifications activées')).toBeInTheDocument();
    expect(sw).toBeChecked();
    expect(mealSwitch('midi')).toBeChecked();
    expect(mealSwitch('soir')).toBeChecked();
    expect(await service.load(store.getState().user!)).toMatchObject({ deviceOn: true, settings: { meals: [{ on: true }, { on: true }] } });

    await user.click(sw);
    expect(await screen.findByText('Notifications désactivées sur cet appareil')).toBeInTheDocument();
    expect(sw).not.toBeChecked();
    expect(keys).toBeNull();
  });

  it('autorisation refusée : message, reste désactivé', async () => {
    subscribe = () => Promise.reject(new Error('Notifications refusées'));
    const { user } = await setup();
    await user.click(await deviceSwitch());
    expect(await screen.findByText('Notifications refusées')).toBeInTheDocument();
    expect(await deviceSwitch()).not.toBeChecked();
    expect(await deviceSwitch()).toBeEnabled();
  });

  it.each([
    ['install', /écran d’accueil/],
    ['denied', /Réglages › Notifications/],
    ['unsupported', /iOS 16.4/],
    ['unconfigured', /ne sont pas configurées/],
  ] as const)('%s : explique quoi faire, interrupteur désactivé', async (status, text) => {
    support = status;
    await setup();
    expect(await deviceSwitch()).toBeDisabled();
    expect(screen.getAllByText(text)[0]).toBeInTheDocument();
  });

  it('notification de test : succès puis erreur du serveur', async () => {
    const { user } = await setup();
    await user.click(await deviceSwitch());
    const button = await screen.findByRole('button', { name: 'Envoyer une notification de test' });
    fetchImpl.mockResolvedValueOnce(Response.json({ sent: 1, failed: 0 }));
    await user.click(button);
    expect(await screen.findByText('Notification envoyée')).toBeInTheDocument();
    fetchImpl.mockResolvedValueOnce(Response.json({ error: 'Trop de tests : réessayez plus tard.' }, { status: 429 }));
    await user.click(button);
    expect(await screen.findByText('Trop de tests : réessayez plus tard.')).toBeInTheDocument();
  });
});

describe('heures', () => {
  it('molette d’iOS : une seule écriture, la dernière valeur ; conservée au retour', async () => {
    const { user, store } = await setup();
    await deviceSwitch();
    await user.click(mealSwitch('soir'));
    const save = vi.spyOn(service, 'saveSettings');
    for (const value of ['18:10', '18:20', '19:30']) fireEvent.change(time('soir'), { target: { value } });
    fireEvent.change(time('soir'), { target: { value: '' } }); // « Réinitialiser » : ignoré
    expect(time('soir')).toHaveValue('19:30');
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect((await service.load(store.getState().user!)).settings.meals[1]).toEqual({ on: true, at: '19:30' });
  });

  it('quitter l’écran aussitôt n’oublie pas le réglage', async () => {
    const { user, store } = await setup();
    await deviceSwitch();
    await user.click(mealSwitch('midi'));
    const account = store.getState().user!;
    cleanup();
    await waitFor(async () => expect((await service.load(account)).settings.meals[0].on).toBe(true));
  });

  it('appli mise en arrière-plan : enregistré tout de suite', async () => {
    const { user } = await setup();
    await deviceSwitch();
    const save = vi.spyOn(service, 'saveSettings');
    await user.click(mealSwitch('midi'));
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
  });

  it('échec : message, retour au dernier réglage enregistré', async () => {
    const { user } = await setup();
    await deviceSwitch();
    vi.spyOn(service, 'saveSettings').mockRejectedValueOnce(new Error('Connexion réseau impossible'));
    await user.click(mealSwitch('soir'));
    expect(mealSwitch('soir')).toBeChecked();
    expect(await screen.findByText('Connexion réseau impossible', {}, { timeout: 2000 })).toBeInTheDocument();
    expect(mealSwitch('soir')).not.toBeChecked();
  });
});

describe('chargement', () => {
  it('base non migrée : message et nouvel essai', async () => {
    const { user } = await setup({
      before: (repo) => void vi.spyOn(repo, 'getReminders').mockRejectedValueOnce(new Error('Mettez à jour la base')),
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Mettez à jour la base');
    await user.click(screen.getByRole('button', { name: 'Réessayer' }));
    expect(await deviceSwitch()).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('widget', () => {
  it('créer, copier, puis désactiver', async () => {
    const { user } = await setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(await screen.findByRole('button', { name: 'Créer le widget' }));
    const script = (await screen.findByLabelText<HTMLTextAreaElement>('Script du widget')).value;
    expect(script).toContain('api/today-widget');
    await user.click(screen.getByRole('button', { name: 'Copier le script' }));
    expect(writeText).toHaveBeenCalledWith(script);
    expect(await screen.findByText('Script copié')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Désactiver le widget' }));
    expect(await screen.findByText('Widget désactivé')).toBeInTheDocument();
    expect(screen.queryByLabelText('Script du widget')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Créer le widget' })).toBeInTheDocument();
  });

  it('déjà créé : date affichée, script jamais réaffiché sans en recréer un', async () => {
    const { user } = await setup({ before: (repo) => void vi.spyOn(repo, 'getWidget').mockResolvedValue('2026-11-30T10:00:00Z') });
    expect(await screen.findByText('Widget actif depuis le lundi 30 novembre.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Script du widget')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Recréer le script (remplace l’ancien)' }));
    expect(await screen.findByLabelText('Script du widget')).toBeInTheDocument();
  });

  it('presse-papiers refusé : texte à sélectionner', async () => {
    const { user } = await setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('x'));
    await user.click(await screen.findByRole('button', { name: 'Créer le widget' }));
    await user.click(await screen.findByRole('button', { name: 'Copier le script' }));
    expect(await screen.findByText(/Copie impossible/)).toBeInTheDocument();
    const area = screen.getByLabelText<HTMLTextAreaElement>('Script du widget');
    await user.click(area);
    expect(area.selectionEnd).toBe(area.value.length);
  });

  it('échec de création : message', async () => {
    const { user } = await setup({ before: (repo) => void vi.spyOn(repo, 'saveWidget').mockRejectedValue(new Error('Connexion réseau impossible')) });
    await user.click(await screen.findByRole('button', { name: 'Créer le widget' }));
    expect(await screen.findByText('Connexion réseau impossible')).toBeInTheDocument();
    expect(screen.queryByLabelText('Script du widget')).not.toBeInTheDocument();
  });

  it('sans Supabase : indisponible', async () => {
    await setup({ widgetUrl: null });
    expect(await screen.findByText('Disponible une fois l’appli reliée à Supabase.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Créer le widget' })).not.toBeInTheDocument();
  });
});

describe('notification touchée, appli ouverte', () => {
  it('ouvre l’écran demandé ; ignore les autres messages', async () => {
    const sw = new EventTarget();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as object, { serviceWorker: sw }));
    const { store } = await renderApp({ route: '/home' });
    const id = store.getState().recipes[0]!.id;
    const send = (data: unknown) => act(() => void sw.dispatchEvent(new MessageEvent('message', { data })));
    send(null);
    send({ type: 'autre', path: '/planning' });
    send({ type: 'chefitto:open', path: 'https://evil.test' });
    expect(screen.getByText(/Que cuisine-t-on/)).toBeInTheDocument();
    send({ type: 'chefitto:open', path: `/recipe/${id}` });
    expect(await screen.findByRole('heading', { level: 1, name: store.getState().recipes[0]!.name })).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
