/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fridgeScanApi } from './vite-plugin-fridge-scan.ts';
import { recipeImportApi } from './vite-plugin-recipe-import.ts';
import { stepVideosApi } from './vite-plugin-step-videos.ts';

// Base relative : fonctionne sur https://<user>.github.io/<repo>/ sans connaître le nom du repo
// (le routage passe par le hash, donc toutes les URL restent sous index.html).
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    base: process.env.BASE_PATH ?? './',
    plugins: [
      react(),
      // `/api/recipe-import` en dev / preview (mode local). En production : Supabase Edge Function.
      recipeImportApi(),
      // `/api/fridge-scan` en dev / preview. Clé serveur lue dans .env.local (sans préfixe VITE_ : jamais dans le bundle).
      fridgeScanApi(env.ANTHROPIC_API_KEY),
      // `/api/step-videos` en dev / preview (vidéos du mode cuisine). Clés serveur lues dans .env.local ;
      // Claude seulement si STEP_VIDEOS_CLAUDE=1 (payant), sinon requêtes tirées du texte des étapes.
      stepVideosApi({ youtubeKey: env.YOUTUBE_API_KEY, anthropicKey: env.ANTHROPIC_API_KEY, useClaude: env.STEP_VIDEOS_CLAUDE }),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'images/*'],
        manifest: {
          name: 'Chefitto',
          short_name: 'Chefitto',
          description: 'Cuisinez ce qu’il y a déjà dans votre frigo.',
          lang: 'fr',
          start_url: './',
          scope: './',
          display: 'standalone',
          orientation: 'portrait',
          // Même couleur : pas de bande claire au-dessus d'un écran de lancement sombre.
          background_color: '#f7f7fb',
          theme_color: '#f7f7fb',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          // Notifications (rappels de repas) : public/push-sw.js, exécuté par le service worker généré.
          importScripts: ['push-sw.js'],
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          globIgnores: ['**/node_modules/**/*', 'push-sw.js'],
          navigateFallback: 'index.html',
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
              handler: 'StaleWhileRevalidate',
              options: { cacheName: 'google-fonts', expiration: { maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365 } },
            },
            {
              // Miniatures des vidéos du mode cuisine : cache à part, pour ne pas évincer les photos des recettes.
              urlPattern: ({ url }) => url.origin === 'https://i.ytimg.com',
              handler: 'CacheFirst',
              options: {
                cacheName: 'video-thumbnails',
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 7, purgeOnQuotaError: true },
              },
            },
            {
              // Photos des recettes (sites tiers, sans CORS → réponses opaques, statut 0) : dispo hors ligne.
              urlPattern: ({ request, sameOrigin }) => request.destination === 'image' && !sameOrigin,
              handler: 'CacheFirst',
              options: {
                cacheName: 'recipe-images',
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 150, maxAgeSeconds: 60 * 60 * 24 * 30, purgeOnQuotaError: true },
              },
            },
          ],
        },
      }),
    ],
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'supabase/functions/_shared/**/*.test.ts', 'supabase/tests/**/*.test.ts'],
      css: { modules: { classNameStrategy: 'non-scoped' } },
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}', 'supabase/functions/_shared/**/*.ts'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.bench.ts', 'supabase/**/*.test.ts', 'src/test/**', 'src/main.tsx', 'src/vite-env.d.ts'],
        thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
      },
    },
  };
});
