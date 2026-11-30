import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Charge `public/push-sw.js` dans un faux service worker. */
const code = readFileSync('public/push-sw.js', 'utf8');
const SCOPE = 'https://moi.github.io/chefitto/';

type Handler = (event: Record<string, unknown>) => void;
const handlers = new Map<string, Handler>();
const showNotification = vi.fn(async () => undefined);
const matchAll = vi.fn();
const openWindow = vi.fn(async () => null);

beforeEach(() => {
  vi.resetAllMocks();
  matchAll.mockResolvedValue([]);
  const self = {
    addEventListener: (type: string, h: Handler) => handlers.set(type, h),
    registration: { showNotification, scope: SCOPE },
    clients: { matchAll, openWindow },
  };
  new Function('self', code)(self);
});

async function fire(type: string, event: Record<string, unknown>) {
  let pending: Promise<unknown> = Promise.resolve();
  handlers.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => (pending = p) });
  await pending;
}
const push = (message: unknown) => fire('push', { data: message === undefined ? null : { json: () => message } });
const click = async (path: unknown) => {
  const close = vi.fn();
  await fire('notificationclick', { notification: { close, data: path === undefined ? null : { path } } });
  expect(close).toHaveBeenCalled();
};

describe('push', () => {
  it('affiche le rappel', async () => {
    await push({ title: 'Ce soir : Risotto', body: '35 min', path: '/recipe/r-1', tag: 'meal-2026-12-01-1' });
    expect(showNotification).toHaveBeenCalledWith(
      'Ce soir : Risotto',
      expect.objectContaining({ body: '35 min', tag: 'meal-2026-12-01-1', lang: 'fr', data: { path: '/recipe/r-1' } }),
    );
  });

  it.each([[undefined], [null], ['texte'], [{ title: 3, body: '', path: 'https://evil.test' }]])(
    'contenu inattendu (%j) : toujours une notification, vers un écran connu',
    async (message) => {
      await push(message);
      expect(showNotification).toHaveBeenCalledWith('Chefitto', expect.objectContaining({ data: { path: '/planning' } }));
    },
  );

  it('JSON illisible', async () => {
    await fire('push', {
      data: {
        json: () => {
          throw new SyntaxError('x');
        },
      },
    });
    expect(showNotification).toHaveBeenCalledWith('Chefitto', expect.anything());
  });
});

describe('notification touchée', () => {
  it('appli fermée : s’ouvre sur la recette, dans le dossier de l’appli', async () => {
    await click('/recipe/r-1');
    expect(openWindow).toHaveBeenCalledWith('https://moi.github.io/chefitto/#/recipe/r-1');
  });

  it('appli ouverte : remise au premier plan, sans nouvelle fenêtre', async () => {
    const client = { focus: vi.fn(async () => undefined), postMessage: vi.fn() };
    matchAll.mockResolvedValue([client]);
    await click('/recipe/r-1');
    expect(client.focus).toHaveBeenCalled();
    expect(client.postMessage).toHaveBeenCalledWith({ type: 'chefitto:open', path: '/recipe/r-1' });
    expect(openWindow).not.toHaveBeenCalled();
  });

  it('fenêtre non focalisable : nouvelle fenêtre', async () => {
    matchAll.mockResolvedValue([{ focus: vi.fn(async () => Promise.reject(new Error('x'))), postMessage: vi.fn() }]);
    await click('/profile/reminders');
    expect(openWindow).toHaveBeenCalledWith('https://moi.github.io/chefitto/#/profile/reminders');
  });

  it.each([undefined, 'https://evil.test', '//evil.test', '/recipe/../../x', '/recipe/a b', 42])('destination %j refusée : planning', async (path) => {
    await click(path);
    expect(openWindow).toHaveBeenCalledWith('https://moi.github.io/chefitto/#/planning');
  });
});
