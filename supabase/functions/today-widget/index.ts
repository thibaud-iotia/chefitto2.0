// Supabase Edge Function « today-widget » (Deno).
// Repas du jour pour le widget iPhone (Scriptable), en lecture seule.
//
//   GET /functions/v1/today-widget?date=2026-12-01   + x-widget-token
//     → 200 { date, meals: [{ meal, recipeId, name, timeMin }] }   |   4xx/5xx { error }
//
// Déploiement : supabase functions deploy today-widget --project-ref <ref> --use-api --no-verify-jwt
// `--no-verify-jwt` : le widget n'a pas de session, il s'identifie par son propre jeton (révocable dans l'appli).
// Pas de CORS : appelé par Scriptable, jamais par un navigateur.

import { createRateLimiter } from '../_shared/rateLimiter.ts';
import { handleTodayWidget, supabaseWidgetStore } from '../_shared/todayWidget.ts';
import { WIDGET_TOKEN_HEADER } from '../_shared/todayWidgetContract.ts';

const store = supabaseWidgetStore(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
/** iOS rafraîchit un widget quelques dizaines de fois par jour. */
const limiter = createRateLimiter(120, 60 * 60_000);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'GET') return json(405, { error: 'Méthode non autorisée' });
  try {
    const { status, body } = await handleTodayWidget(
      { token: req.headers.get(WIDGET_TOKEN_HEADER), date: new URL(req.url).searchParams.get('date') },
      { store, allow: (hash) => limiter.take(hash) },
    );
    return json(status, body);
  } catch (e) {
    console.error('today-widget', e);
    return json(500, { error: 'Erreur inattendue' });
  }
});
