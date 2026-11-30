import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, login, test } from './fixtures';

const ENDPOINT = 'https://web.push.apple.com/e2e-device';

/** Abonnement simulé : en headless, Chromium n'a pas de service de push. L'état survit aux rechargements. */
async function stubPush(page: Page) {
  await page.addInitScript((endpoint) => {
    const KEY = 'e2e:push';
    const sub = () => ({
      options: { applicationServerKey: null },
      toJSON: () => ({ endpoint, keys: { p256dh: 'P', auth: 'A' } }),
      unsubscribe: async () => {
        localStorage.removeItem(KEY);
        return true;
      },
    });
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
    PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? sub() : null) as never;
    PushManager.prototype.subscribe = async (options) => {
      if (!options?.userVisibleOnly || !options.applicationServerKey) throw new Error('options manquantes');
      localStorage.setItem(KEY, '1');
      return sub() as never;
    };
  }, ENDPOINT);
}

async function axe(page: Page) {
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(res.violations, JSON.stringify(res.violations.map((v) => [v.id, v.nodes.map((n) => n.target)]), null, 2)).toEqual([]);
}

test('rappels : activer, régler l’heure, tester, persistance, déconnexion, mise en page iPhone, axe', async ({ page }) => {
  await stubPush(page);
  let sent: string | null = null;
  await page.context().route('**/api/meal-reminders', (route) => {
    sent = route.request().postData();
    return route.fulfill({ json: { sent: 1, failed: 0 } });
  });
  await page.setViewportSize({ width: 393, height: 852 }); // iPhone 16
  await login(page);
  await page.getByRole('link', { name: 'Profil', exact: true }).click();
  await page.getByRole('link', { name: /Rappels et widget/ }).click();

  const device = page.getByRole('switch', { name: 'Notifications sur cet appareil' });
  const dinner = page.getByRole('switch', { name: 'Rappel du soir' });
  const dinnerAt = page.getByLabel('Heure du rappel du soir');
  await expect(device).not.toBeChecked();
  await axe(page); // tout désactivé
  await device.click();
  await expect(page.getByText('Notifications activées')).toBeVisible();
  await expect(dinner).toBeChecked();
  await dinnerAt.fill('19:30');
  await page.getByRole('switch', { name: 'Rappel du midi' }).click();

  await page.getByRole('button', { name: 'Envoyer une notification de test' }).click();
  await expect(page.getByText('Notification envoyée')).toBeVisible();
  expect(sent).toBe('{"action":"test"}');
  await axe(page); // tout affiché

  const main = page.getByRole('main');
  expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  await page.waitForTimeout(800); // écriture différée (molette d'iOS)
  await page.reload();
  await expect(device).toBeChecked();
  await expect(dinnerAt).toHaveValue('19:30');
  await expect(page.getByRole('switch', { name: 'Rappel du midi' })).not.toBeChecked();

  // Déconnexion : ce téléphone ne reçoit plus les repas du compte.
  await page.getByRole('button', { name: 'Retour' }).click();
  await page.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(page.getByRole('button', { name: 'Me connecter' }).or(page.getByRole('button', { name: 'Commencer' }))).toBeVisible();
  expect(await page.evaluate(() => [localStorage.getItem('e2e:push'), localStorage.getItem('chefitto:push-user')])).toEqual([null, null]);
});

test('message d’erreur long : lisible en entier, sans dépasser de l’écran', async ({ page }) => {
  await stubPush(page);
  const error = 'Notifications mal configurées sur le serveur : votre téléphone n’est pas en cause.';
  await page.context().route('**/api/meal-reminders', (route) => route.fulfill({ status: 502, json: { error } }));
  await page.setViewportSize({ width: 320, height: 640 }); // le plus petit iPhone
  await login(page);
  await page.getByRole('link', { name: 'Profil', exact: true }).click();
  await page.getByRole('link', { name: /Rappels et widget/ }).click();
  await page.getByRole('switch', { name: 'Notifications sur cet appareil' }).click();
  await page.getByRole('button', { name: 'Envoyer une notification de test' }).click();

  const toast = page.getByRole('status').filter({ hasText: error });
  await expect(toast).toBeVisible();
  const box = (await toast.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(16);
  expect(box.x + box.width).toBeLessThanOrEqual(320 - 16);
  expect(await toast.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(Math.abs(box.x + box.width / 2 - 160)).toBeLessThanOrEqual(1); // centré
  // Affiché assez longtemps pour être lu.
  await page.waitForTimeout(3000);
  await expect(toast).toBeVisible();
});

test('widget : créer le script, le copier, le désactiver, sans débordement, axe', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 393, height: 852 });
  await login(page);
  await page.goto('./#/profile/reminders');
  await page.getByRole('button', { name: 'Créer le widget' }).click();
  const script = page.getByLabel('Script du widget');
  await expect(script).toHaveValue(/"endpoint": "http:\/\/localhost:4173\/api\/today-widget"/);
  await page.getByRole('button', { name: 'Copier le script' }).click();
  await expect(page.getByText('Script copié')).toBeVisible();
  // Windows : le presse-papiers convertit les fins de ligne.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(await script.inputValue());
  await axe(page);
  expect(await page.getByRole('main').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);

  // Le script n'est affiché qu'une fois : après rechargement, seule sa date reste.
  await page.reload();
  await expect(page.getByText(/Widget actif depuis le/)).toBeVisible();
  await expect(script).toHaveCount(0);
  await page.getByRole('button', { name: 'Désactiver le widget' }).click();
  await expect(page.getByRole('button', { name: 'Créer le widget' })).toBeVisible();
});

test('un vrai push livré au service worker affiche le rappel', async ({ page, context }) => {
  await page.goto('./');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Chromium headless refuse toujours les notifications : on enregistre ce que le service worker demande d'afficher.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await worker.evaluate(() => {
    const scope = self as unknown as { shown: unknown[]; registration: { showNotification: unknown } };
    scope.shown = [];
    scope.registration.showNotification = async (...args: unknown[]) => void scope.shown.push(args);
  });

  const cdp = await context.newCDPSession(page);
  const registered = new Promise<string>((resolve) => {
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const reg = registrations.find((r) => r.scopeURL.startsWith('http://localhost:4173'));
      if (reg) resolve(reg.registrationId);
    });
  });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', {
    origin: 'http://localhost:4173',
    registrationId: await registered,
    data: JSON.stringify({ title: 'Ce soir : Risotto', body: '35 min', path: '/recipe/r-1', tag: 'meal-1' }),
  });
  await expect
    .poll(() => worker.evaluate(() => (self as unknown as { shown: unknown[] }).shown))
    .toEqual([['Ce soir : Risotto', expect.objectContaining({ body: '35 min', tag: 'meal-1', data: { path: '/recipe/r-1' } })]]);
});
