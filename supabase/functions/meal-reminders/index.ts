// Supabase Edge Function « meal-reminders » (Deno).
// Envoie les rappels de repas en notification (Web Push).
//
//   POST { action: 'send' } + x-cron-secret      → appelé par pg_cron (supabase/reminders-cron.sql)
//   POST { action: 'test' } + Authorization      → notification de test aux appareils de l'utilisateur
//     → 200 { sent, failed }   |   4xx/5xx { error }
//
// Secrets (« npm run vapid » les génère) : VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, CRON_SECRET, VAPID_SUBJECT (contact
// `https:` ou `mailto:` ; absent ou mal formé : l'URL du projet Supabase)
// Déploiement : supabase functions deploy meal-reminders --project-ref <ref> --use-api --no-verify-jwt
// `--no-verify-jwt` : pg_cron n'a pas de JWT. La fonction vérifie elle-même le secret ou le jeton (Supabase Auth).

import { createRateLimiter } from '../_shared/rateLimiter.ts';
import { handleMealReminders, supabaseReminderStore, supabaseUserVerifier } from '../_shared/mealReminders.ts';
import { vapidSubject } from '../_shared/webPush.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

const env = (name: string) => Deno.env.get(name) ?? '';
const supabaseUrl = env('SUPABASE_URL');
const publicKey = env('VAPID_PUBLIC_KEY');
const privateKey = env('VAPID_PRIVATE_KEY');
const subject = vapidSubject(env('VAPID_SUBJECT'), supabaseUrl);
if (subject !== env('VAPID_SUBJECT').trim()) console.warn('meal-reminders: VAPID_SUBJECT absent ou invalide, URL du projet utilisée');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
const store = supabaseReminderStore(supabaseUrl, serviceKey);
const verifyUser = supabaseUserVerifier(supabaseUrl, env('SUPABASE_ANON_KEY') || serviceKey);
const tests = createRateLimiter(10, 60 * 60_000);

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json(405, { error: 'Méthode non autorisée' });
  if (Number(req.headers.get('Content-Length') ?? 0) > 1024) return json(413, { error: 'Requête trop longue' });
  const body = await req.json().catch(() => null);
  try {
    const { status, body: out } = await handleMealReminders(
      body,
      { cronSecret: req.headers.get('x-cron-secret'), authorization: req.headers.get('Authorization') },
      {
        store,
        vapid: publicKey && privateKey ? { publicKey, privateKey, subject } : null,
        cronSecret: env('CRON_SECRET') || null,
        verifyUser,
        allowTest: (userId) => tests.take(userId),
        log: (message) => console.error(message),
      },
    );
    return json(status, out);
  } catch (e) {
    console.error('meal-reminders', e);
    return json(500, { error: 'Erreur inattendue pendant l’envoi des rappels' });
  }
});
