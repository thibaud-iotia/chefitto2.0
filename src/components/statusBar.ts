import { useLayoutEffect } from 'react';

/**
 * Couleur de la barre d'état (heure, batterie) quand l'appli est ouverte depuis l'écran d'accueil de l'iPhone.
 * Cette bande est peinte par iOS, hors de la page : elle doit suivre la couleur du bord haut de l'écran affiché.
 * `light` = `--gray-50` (valeur de départ, aussi dans index.html, le manifest et global.css), `dark` = `--ink-950`,
 * `dimmed` = `light` sous le voile des feuilles (`--surface-overlay`).
 */
export const STATUS_BAR_COLORS = { light: '#f7f7fb', dark: '#08080c', dimmed: '#919197' } as const;
export type StatusBar = keyof typeof STATUS_BAR_COLORS;

/** Demandes en cours, la dernière gagne : une feuille ouverte par-dessus un écran, puis refermée, rend sa couleur à l'écran. */
let requests: { tone: StatusBar }[] = [];

function apply() {
  const color = STATUS_BAR_COLORS[requests.at(-1)?.tone ?? 'light'];
  // iOS 15 à 18, Android : `theme-color`.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
  // iOS 26 : `theme-color` est ignoré, la bande prend le fond de `body` (voir global.css).
  document.documentElement.style.setProperty('--app-chrome', color);
}

/** Donne sa couleur à la barre d'état tant que le composant est affiché ; `null` : aucune demande. */
export function useStatusBar(tone: StatusBar | null) {
  // Avant l'affichage : la bande et l'écran changent de couleur ensemble.
  useLayoutEffect(() => {
    if (!tone) return;
    const request = { tone };
    requests.push(request);
    apply();
    return () => {
      requests = requests.filter((r) => r !== request);
      apply();
    };
  }, [tone]);
}
