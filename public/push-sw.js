/* Notifications (rappels de repas). Importé par le service worker généré (workbox.importScripts dans vite.config.ts). */
(() => {
  /** Routes ouvrables depuis une notification : jamais une adresse externe. */
  const PATH = /^\/(recipe\/[\w-]+|planning|profile\/reminders)$/;
  const DEFAULT = { title: 'Chefitto', body: 'Un repas est à préparer.', path: '/planning', tag: 'chefitto' };

  function read(data) {
    let message = null;
    try {
      message = data ? data.json() : null;
    } catch {
      /* contenu illisible : notification par défaut */
    }
    const text = (v, fallback) => (typeof v === 'string' && v ? v : fallback);
    const m = message && typeof message === 'object' ? message : {};
    return {
      title: text(m.title, DEFAULT.title),
      body: text(m.body, DEFAULT.body),
      tag: text(m.tag, DEFAULT.tag),
      path: typeof m.path === 'string' && PATH.test(m.path) ? m.path : DEFAULT.path,
    };
  }

  self.addEventListener('push', (event) => {
    // Toujours afficher quelque chose : iOS retire l'autorisation après des notifications silencieuses.
    const { title, body, tag, path } = read(event.data);
    event.waitUntil(
      self.registration.showNotification(title, {
        body,
        tag,
        lang: 'fr',
        icon: 'icons/icon-192.png',
        badge: 'icons/icon-192.png',
        data: { path },
      }),
    );
  });

  async function open(path) {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      try {
        // Appli déjà ouverte : on la remet au premier plan et elle navigue elle-même (pas de rechargement).
        await client.focus();
        client.postMessage({ type: 'chefitto:open', path });
        return;
      } catch {
        /* fenêtre non focalisable : on essaie la suivante, sinon une nouvelle */
      }
    }
    await self.clients.openWindow(new URL(`#${path}`, self.registration.scope).href);
  }

  self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const path = event.notification.data && event.notification.data.path;
    event.waitUntil(open(typeof path === 'string' && PATH.test(path) ? path : DEFAULT.path));
  });
})();
