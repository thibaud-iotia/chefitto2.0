// Génère les clés des notifications (VAPID) et le secret du cron. À lancer une seule fois : `npm run vapid`.
// Régénérer les clés invalide les abonnements existants (chaque téléphone se réabonne à l'ouverture de l'appli).
// Affichés seulement : rien n'est écrit sur le disque. Ne mettez jamais la clé privée dans git ni dans une variable VITE_.
import { webcrypto as crypto } from 'node:crypto';

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = b64(await crypto.subtle.exportKey('raw', pair.publicKey));
const { d: privateKey } = await crypto.subtle.exportKey('jwk', pair.privateKey);
const cronSecret = b64(crypto.getRandomValues(new Uint8Array(32)));

console.log(`
1) GitHub › Settings › Secrets and variables › Actions (clé publique, utilisée au build) :
   VITE_VAPID_PUBLIC_KEY = ${publicKey}

2) Secrets Supabase (remplacer <ref> et l'URL de contact, https: ou mailto:) :
   npx supabase secrets set --project-ref <ref> VAPID_PUBLIC_KEY=${publicKey} VAPID_PRIVATE_KEY=${privateKey} VAPID_SUBJECT=https://<ton-user>.github.io/<repo>/ CRON_SECRET=${cronSecret}

3) Supabase › SQL editor (une fois), puis exécuter supabase/reminders-cron.sql :
   select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'chefitto_functions_url');
   select vault.create_secret('${cronSecret}', 'chefitto_cron_secret');
`);
