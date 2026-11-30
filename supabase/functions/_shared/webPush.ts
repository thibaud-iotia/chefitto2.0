/**
 * Envoi de notifications Web Push (RFC 8030, 8291, 8292) avec WebCrypto seul : même code sous Deno (Edge Function)
 * et Node (tests), sans dépendance.
 */

type Bytes = Uint8Array<ArrayBuffer>;

export interface PushTarget {
  endpoint: string;
  /** Clé publique P-256 de l'appareil (base64url, 65 octets). */
  p256dh: string;
  /** Secret d'authentification de l'appareil (base64url, 16 octets). */
  auth: string;
}

export interface VapidKeys {
  publicKey: string;
  privateKey: string;
  /** Contact du serveur (`mailto:` ou `https:`), exigé par Apple. */
  subject: string;
}

const encoder = new TextEncoder();
const utf8 = (s: string): Bytes => encoder.encode(s) as Bytes;

export function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(s: string): Bytes {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '='));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Services de push connus (même liste que la contrainte SQL de `push_subscriptions`) : jamais d'autre destination (SSRF). */
const PUSH_HOSTS = [/^web\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)+push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)+notify\.windows\.com$/];

export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

async function hkdf(salt: Bytes, ikm: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

/** Clé privée P-256 (32 octets) + publique (65 octets, non compressée) → JWK. */
function ecJwk(publicKey: string, privateKey?: string): JsonWebKey {
  const pub = fromBase64Url(publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('Clé publique P-256 invalide');
  return {
    kty: 'EC',
    crv: 'P-256',
    x: toBase64Url(pub.subarray(1, 33)),
    y: toBase64Url(pub.subarray(33)),
    ...(privateKey ? { d: privateKey } : {}),
    ext: true,
  };
}

const RECORD_SIZE = 4096;
/** Contenu maximal garanti par tous les services de push (4096 octets, moins l'en-tête et le chiffrement). */
export const MAX_PAYLOAD = RECORD_SIZE - 86 - 17;

/** Clé éphémère et sel imposés : vecteur de test de la RFC 8291 uniquement. */
export interface EncryptionSeed {
  publicKey: string;
  privateKey: string;
  salt: string;
}

/** Chiffre `payload` pour un appareil (RFC 8291, encodage `aes128gcm`). */
export async function encryptPayload(payload: string, target: Pick<PushTarget, 'p256dh' | 'auth'>, seed?: EncryptionSeed): Promise<Bytes> {
  const plain = utf8(payload);
  if (plain.length > MAX_PAYLOAD) throw new Error('Notification trop longue');
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' };
  let privateKey: CryptoKey;
  let serverPublic: Bytes;
  if (seed) {
    privateKey = await crypto.subtle.importKey('jwk', ecJwk(seed.publicKey, seed.privateKey), ecdh, false, ['deriveBits']);
    serverPublic = fromBase64Url(seed.publicKey);
  } else {
    const pair = (await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])) as CryptoKeyPair;
    privateKey = pair.privateKey;
    serverPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  }
  const salt = seed ? fromBase64Url(seed.salt) : crypto.getRandomValues(new Uint8Array(16));
  const devicePublic = fromBase64Url(target.p256dh);
  const deviceKey = await crypto.subtle.importKey('raw', devicePublic, ecdh, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: deviceKey }, privateKey, 256));

  const ikm = await hkdf(fromBase64Url(target.auth), shared, concat(utf8('WebPush: info\0'), devicePublic, serverPublic), 32);
  const cek = await hkdf(salt, ikm, utf8('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, utf8('Content-Encoding: nonce\0'), 12);

  const aes = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  // Octet 0x02 : fin du dernier (et seul) enregistrement.
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(plain, new Uint8Array([2]))));

  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  return concat(header, serverPublic, cipher);
}

/** Contact VAPID bien formé. Apple répond 403 `BadJwtToken` à **tous** les envois sinon (ex. texte d'exemple non remplacé). */
export function isVapidSubject(value: string): boolean {
  if (/[<>\s]/.test(value)) return false;
  if (value.startsWith('mailto:')) return /^mailto:[^@]+@[^@]+\.[^@.]+$/.test(value);
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.');
  } catch {
    return false;
  }
}

/** Contact configuré s'il est valide, sinon `fallback` : une faute de frappe ne doit pas couper toutes les notifications. */
export function vapidSubject(configured: string, fallback: string): string {
  const value = configured.trim();
  return isVapidSubject(value) ? value : fallback;
}

/** Durée de validité des jetons VAPID (Apple refuse au-delà de 24 h). */
const VAPID_TTL_S = 12 * 60 * 60;

/** En-tête `Authorization` VAPID (RFC 8292) pour le service de push de `endpoint`. */
export async function vapidAuthorization(endpoint: string, keys: VapidKeys, now: () => number = Date.now): Promise<string> {
  const part = (o: unknown) => toBase64Url(utf8(JSON.stringify(o)));
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({
    aud: new URL(endpoint).origin,
    exp: Math.floor(now() / 1000) + VAPID_TTL_S,
    sub: keys.subject,
  })}`;
  const key = await crypto.subtle.importKey('jwk', ecJwk(keys.publicKey, keys.privateKey), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned)));
  return `vapid t=${unsigned}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

export interface SendOptions {
  /** Durée (s) pendant laquelle le service garde la notification si le téléphone est éteint ou hors réseau. */
  ttl: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/**
 * - `sent` : acceptée par le service de push ;
 * - `gone` : abonnement expiré ou révoqué, à supprimer ;
 * - `failed` : refus ou erreur passagère (`status` absent : pas de réponse).
 */
export type SendResult = { outcome: 'sent' | 'gone' } | { outcome: 'failed'; reason: string; status?: number };

export async function sendPush(target: PushTarget, payload: string, keys: VapidKeys, opts: SendOptions): Promise<SendResult> {
  if (!isPushEndpoint(target.endpoint)) return { outcome: 'gone' };
  try {
    const body = await encryptPayload(payload, target);
    const res = await (opts.fetchImpl ?? fetch)(target.endpoint, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        Authorization: await vapidAuthorization(target.endpoint, keys, opts.now),
        'Content-Encoding': 'aes128gcm',
        'Content-Type': 'application/octet-stream',
        TTL: String(opts.ttl),
        Urgency: 'high',
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
    });
    if (res.ok) return { outcome: 'sent' };
    if (res.status === 404 || res.status === 410) return { outcome: 'gone' };
    // Jamais l'adresse complète dans les journaux : c'est un secret de l'appareil.
    const detail = (await res.text().catch(() => '')).slice(0, 200);
    return { outcome: 'failed', status: res.status, reason: `${new URL(target.endpoint).hostname} ${res.status} ${detail}`.trim() };
  } catch (e) {
    return { outcome: 'failed', reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Comparaison de secrets en temps constant (empreintes de même longueur). */
export async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export async function sha256Hex(s: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(s)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}
