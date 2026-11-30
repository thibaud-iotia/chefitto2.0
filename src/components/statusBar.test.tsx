import { render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import html from '../../index.html?raw';
import config from '../../vite.config.ts?raw';
import { SEED_RECIPES } from '../domain/seed';
import { renderApp } from '../test/renderApp';
import { STATUS_BAR_COLORS, useStatusBar, type StatusBar } from './statusBar';

const meta = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content');
const chrome = () => document.documentElement.style.getPropertyValue('--app-chrome');
/** Les deux sources lues par iOS, selon sa version, doivent toujours concorder. */
function expectTone(tone: StatusBar) {
  expect(meta()).toBe(STATUS_BAR_COLORS[tone]);
  expect(chrome()).toBe(STATUS_BAR_COLORS[tone]);
}

beforeEach(() => {
  const el = document.createElement('meta');
  el.name = 'theme-color';
  el.content = STATUS_BAR_COLORS.light;
  document.head.append(el);
});
afterEach(() => {
  document.querySelector('meta[name="theme-color"]')?.remove();
  document.documentElement.style.removeProperty('--app-chrome');
});

function Screen({ tone }: { tone: StatusBar | null }) {
  useStatusBar(tone);
  return null;
}

describe('useStatusBar', () => {
  it('applique la couleur, puis rend la couleur claire au démontage (mode strict compris)', () => {
    const { unmount } = render(
      <StrictMode>
        <Screen tone="dark" />
      </StrictMode>,
    );
    expectTone('dark');
    unmount();
    expectTone('light');
  });

  it('la dernière demande gagne ; la précédente reprend quand elle disparaît', () => {
    const { rerender } = render(<Screen tone="dark" />);
    const sheet = render(<Screen tone="dimmed" />);
    expectTone('dimmed');
    sheet.rerender(<Screen tone={null} />);
    expectTone('dark');
    sheet.rerender(<Screen tone="dimmed" />);
    rerender(<Screen tone={null} />); // l'écran du dessous change : la feuille reste devant
    expectTone('dimmed');
    sheet.unmount();
    expectTone('light');
  });

  it('sans balise theme-color : le fond de page suit quand même', () => {
    document.querySelector('meta[name="theme-color"]')!.remove();
    render(<Screen tone="dark" />);
    expect(chrome()).toBe(STATUS_BAR_COLORS.dark);
  });
});

describe('écrans', () => {
  it('splash sombre, connexion claire', async () => {
    const { user } = await renderApp({ signedIn: false });
    expectTone('dark');
    await user.click(screen.getByRole('button', { name: 'Commencer' }));
    expectTone('light');
  });

  it('mode cuisine sombre, accueil clair à la fin', async () => {
    const recipe = SEED_RECIPES[0]!;
    const { user } = await renderApp({ route: '/home' });
    expect(meta()).toBe(STATUS_BAR_COLORS.light);
    await user.click(screen.getByRole('link', { name: recipe.name }));
    await user.click(screen.getByRole('button', { name: 'Commencer à cuisiner' }));
    expectTone('dark');
    for (let i = 1; i < recipe.steps.length; i++) await user.click(screen.getByRole('button', { name: 'Étape suivante' }));
    await user.click(screen.getByRole('button', { name: 'Terminer' }));
    expectTone('light');
  });

  it('mode cuisine d’une recette inconnue : retour à l’accueil, clair', async () => {
    await renderApp({ route: '/recipe/inconnue/cook' });
    expect(screen.getByText(/Que cuisine-t-on/)).toBeInTheDocument();
    expect(meta()).toBe(STATUS_BAR_COLORS.light);
  });

  it('assombrie tant qu’une feuille est ouverte', async () => {
    const { user } = await renderApp({ route: '/home' });
    await user.click(screen.getByRole('link', { name: SEED_RECIPES[0]!.name }));
    await user.click(screen.getByRole('button', { name: 'Planifier' }));
    expectTone('dimmed');
    await user.keyboard('{Escape}');
    expectTone('light');
  });
});

// Accord avec les couleurs CSS réellement affichées : e2e/statusBar.spec.ts (pixels).
describe('couleurs de départ', () => {
  it('index.html et le manifest démarrent en clair, en mode appli avec une barre d’état lisible', () => {
    expect(html).toContain(`<meta name="theme-color" content="${STATUS_BAR_COLORS.light}" />`);
    // Pas `black-translucent` : heure et batterie y sont toujours blanches, illisibles sur nos écrans clairs.
    expect(html).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default" />');
    expect(config).toContain(`background_color: '${STATUS_BAR_COLORS.light}'`);
    expect(config).toContain(`theme_color: '${STATUS_BAR_COLORS.light}'`);
  });
});
