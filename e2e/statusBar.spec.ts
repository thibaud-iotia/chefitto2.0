import type { Page } from '@playwright/test';
import sharp from 'sharp';
import { expect, test } from './fixtures';

/**
 * Appli ouverte depuis l'écran d'accueil (iPhone) : iOS peint lui-même la bande de l'heure et de la batterie, avec
 * `theme-color` (iOS 15-18) ou le fond de `body` (iOS 26). Les deux doivent valoir la couleur du bord haut de l'écran,
 * sinon une bande d'une autre couleur apparaît. On compare donc avec les pixels réellement affichés.
 */
type Rgb = [number, number, number];

/** Écart par composante invisible à l'œil (arrondis, dégradé qui commence juste sous le bord). */
const TOLERANCE = 3;

async function colors(page: Page): Promise<{ theme: Rgb; body: Rgb; edge: Rgb[] }> {
  const { theme, body } = await page.evaluate(() => {
    const probe = document.createElement('i');
    probe.style.color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content;
    document.body.append(probe);
    const rgb = (css: string) => (css.match(/\d+/g) ?? []).slice(0, 3).map(Number);
    const res = { theme: rgb(getComputedStyle(probe).color), body: rgb(getComputedStyle(document.body).backgroundColor) };
    probe.remove();
    return res;
  });
  const { width } = page.viewportSize()!;
  const png = await page.screenshot({ clip: { x: 0, y: 0, width, height: 1 }, scale: 'css' });
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const edge: Rgb[] = [];
  // Aux deux bords et entre les deux : les halos colorés partent d'un coin.
  for (let i = 0; i <= 8; i++) {
    const o = Math.min(info.width - 1, Math.round((i * info.width) / 8)) * info.channels;
    edge.push([data[o]!, data[o + 1]!, data[o + 2]!]);
  }
  return { theme: theme as Rgb, body: body as Rgb, edge };
}

const gap = (a: Rgb, b: Rgb) => Math.max(...a.map((v, i) => Math.abs(v - b[i]!)));

/** Réessayé : fondu du voile et animations en cours. */
async function expectSeamless(page: Page, label: string) {
  await expect(async () => {
    const { theme, body, edge } = await colors(page);
    expect(body, `${label} : fond de body ≠ theme-color`).toEqual(theme);
    for (const px of edge) expect(gap(px, theme), `${label} : pixel ${px} contre ${theme}`).toBeLessThanOrEqual(TOLERANCE);
  }).toPass({ timeout: 4000 });
}

test.beforeEach(({ page }) => page.setViewportSize({ width: 393, height: 852 })); // iPhone 16

test('barre d’état : splash (sombre) puis connexion (clair)', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Commencer' })).toBeVisible();
  await expectSeamless(page, 'splash');
  await page.getByRole('button', { name: 'Commencer' }).click();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expectSeamless(page, 'connexion');
});

test('barre d’état : même couleur que le haut de chaque écran', async ({ loggedIn: page }) => {
  for (const path of ['/home', '/fridge', '/planning', '/planning/history', '/suggestions', '/add', '/add/import', '/profile']) {
    await page.goto(`./#${path}`);
    await expect(page.getByRole('main')).toBeVisible();
    await expectSeamless(page, path);
  }
});

test('barre d’état : fiche, mode cuisine (sombre), retour', async ({ loggedIn: page }) => {
  await page.getByRole('link', { name: 'Veggie tomato mix' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Veggie tomato mix' })).toBeVisible();
  await expectSeamless(page, 'fiche');
  await page.getByRole('button', { name: 'Commencer à cuisiner' }).click();
  await expect(page.getByText('ÉTAPE 1')).toBeVisible();
  await expectSeamless(page, 'mode cuisine');
  await page.getByRole('button', { name: 'Quitter' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Veggie tomato mix' })).toBeVisible();
  await expectSeamless(page, 'retour à la fiche');
});

test('barre d’état : assombrie avec l’écran sous une feuille, et en mode sélection', async ({ loggedIn: page }) => {
  await page.getByRole('link', { name: 'Veggie tomato mix' }).click({ button: 'right' }); // équivaut à l'appui long
  await expect(page.getByRole('group', { name: 'Recettes sélectionnées' })).toBeVisible();
  await expectSeamless(page, 'sélection');
  await page.getByRole('button', { name: /^Supprimer/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expectSeamless(page, 'confirmation');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expectSeamless(page, 'feuille fermée');
});
