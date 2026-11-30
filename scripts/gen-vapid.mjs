// Génère les clés des notifications (VAPID) et le secret du cron. À lancer une seule fois : `npm run vapid`.
// Régénérer les clés invalide les abonnements existants (chaque téléphone se réabonne à l'ouverture de l'appli).
// Affichés seulement : rien n'est écrit sur le disque. Ne mettez jamais la clé privée dans git ni dans une variable VITE_.
// Contact (VAPID_SUBJECT) : déduit du dépôt GitHub, ou donné en argument : npm run vapid -- mailto:moi@exemple.fr
import { execSync } from 'node:child_process';
import { webcrypto as crypto } from 'node:crypto';
import { readFileSync } from 'node:fs';

const attempt = (fn) => {
  try {
    return fn();
  } catch {
    return null;
  }
};
// Valeurs réelles, jamais de texte à remplacer : Apple refuse tous les envois (403 BadJwtToken) si le contact est mal formé.
const pages = attempt(() => {
  const remote = execSync('git remote get-url origin', { encoding: 'utf8', stdio: 'pipe' }).trim();
  const [, owner, repo] = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/.exec(remote);
  return `https://${owner}.github.io/${repo}/`;
});
const subject = process.argv[2] ?? pages;
if (!subject || !/^(https:\/\/|mailto:)[^<>\s]+$/.test(subject)) {
  console.error('Contact introuvable ou invalide. Exemple : npm run vapid -- mailto:moi@exemple.fr');
  process.exit(1);
}
const ref = attempt(() => JSON.parse(readFileSync('supabase/.temp/linked-project.json', 'utf8')).ref) ?? '<ref>';

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = b64(await crypto.subtle.exportKey('raw', pair.publicKey));
const { d: privateKey } = await crypto.subtle.exportKey('jwk', pair.privateKey);
const cronSecret = b64(crypto.getRandomValues(new Uint8Array(32)));

console.log(`
1) GitHub › Settings › Secrets and variables › Actions (clé publique, utilisée au build) :
   VITE_VAPID_PUBLIC_KEY = ${publicKey}

2) Secrets Supabase${ref === '<ref>' ? ' (remplacer <ref>)' : ''} :
   npx supabase secrets set --project-ref ${ref} VAPID_PUBLIC_KEY=${publicKey} VAPID_PRIVATE_KEY=${privateKey} VAPID_SUBJECT=${subject} CRON_SECRET=${cronSecret}

3) Supabase › SQL editor (une fois), puis exécuter supabase/reminders-cron.sql :
   select vault.create_secret('https://${ref}.supabase.co/functions/v1', 'chefitto_functions_url');
   select vault.create_secret('${cronSecret}', 'chefitto_cron_secret');
`);
