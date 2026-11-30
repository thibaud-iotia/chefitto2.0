// @vitest-environment node
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  encryptPayload,
  fromBase64Url,
  isPushEndpoint,
  isVapidSubject,
  MAX_PAYLOAD,
  sameSecret,
  sendPush,
  sha256Hex,
  toBase64Url,
  vapidAuthorization,
  vapidSubject,
  type PushTarget,
  type VapidKeys,
} from './webPush';

/** RFC 8291 § 5 : exemple officiel (clés, sel et résultat). */
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  seed: {
    publicKey: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
    salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  },
  body: 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
const TARGET: PushTarget = { endpoint: 'https://web.push.apple.com/secret-device', p256dh: RFC.p256dh, auth: RFC.auth };

let keys: VapidKeys;
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  publicKey = pair.publicKey;
  keys = {
    publicKey: toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)).d!,
    subject: 'https://exemple.test',
  };
});

describe('encryptPayload', () => {
  it('donne exactement le résultat de la RFC 8291', async () => {
    expect(toBase64Url(await encryptPayload(RFC.plaintext, RFC, RFC.seed))).toBe(RFC.body);
  });

  it('clé éphémère et sel différents à chaque envoi', async () => {
    const [a, b] = await Promise.all([encryptPayload('x', RFC), encryptPayload('x', RFC)]);
    expect(toBase64Url(a)).not.toBe(toBase64Url(b));
    expect(a.length).toBe(86 + 1 + 17);
  });

  it('refuse un contenu trop long ou une clé invalide', async () => {
    await expect(encryptPayload('x'.repeat(MAX_PAYLOAD), RFC)).resolves.toHaveLength(4096);
    await expect(encryptPayload('x'.repeat(MAX_PAYLOAD + 1), RFC)).rejects.toThrow('trop longue');
    await expect(encryptPayload('x', { ...RFC, p256dh: 'AAAA' })).rejects.toThrow();
  });
});

describe('vapidAuthorization', () => {
  it('JWT ES256 vérifiable : audience, expiration < 24 h, contact', async () => {
    const now = Date.UTC(2026, 11, 1);
    const header = await vapidAuthorization(TARGET.endpoint, keys, () => now);
    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header)!;
    expect(match[4]).toBe(keys.publicKey);
    const json = (part: string) => JSON.parse(new TextDecoder().decode(fromBase64Url(part))) as unknown;
    expect(json(match[1]!)).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(json(match[2]!)).toEqual({ aud: 'https://web.push.apple.com', exp: now / 1000 + 12 * 3600, sub: 'https://exemple.test' });
    const ok = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      fromBase64Url(match[3]!),
      new TextEncoder().encode(`${match[1]}.${match[2]}`),
    );
    expect(ok).toBe(true);
  });

  it('refuse une clé publique mal formée', async () => {
    await expect(vapidAuthorization(TARGET.endpoint, { ...keys, publicKey: 'AAAA' })).rejects.toThrow('P-256 invalide');
  });
});

describe('contact VAPID', () => {
  it.each(['https://moi.github.io/chefitto/', 'https://exemple.test', 'mailto:moi@exemple.fr'])('accepte %s', (v) => expect(isVapidSubject(v)).toBe(true));
  it.each([
    'https://<ton-user>.github.io/<repo>/', // texte d'exemple : Apple répond 403 BadJwtToken
    'https://moi.github.io/<repo>/',
    'https://localhost',
    'http://exemple.test',
    'mailto:moi',
    'mailto: moi@exemple.fr',
    'moi@exemple.fr',
    '',
  ])('refuse « %s »', (v) => expect(isVapidSubject(v)).toBe(false));
  it('invalide : remplacé par l’adresse de repli', () => {
    expect(vapidSubject(' mailto:moi@exemple.fr\n', 'https://p.supabase.co')).toBe('mailto:moi@exemple.fr');
    expect(vapidSubject('https://<ton-user>.github.io/<repo>/', 'https://p.supabase.co')).toBe('https://p.supabase.co');
    expect(vapidSubject('', 'https://p.supabase.co')).toBe('https://p.supabase.co');
  });
});

describe('isPushEndpoint', () => {
  it.each([
    'https://web.push.apple.com/x',
    'https://fcm.googleapis.com/fcm/send/x',
    'https://updates.push.services.mozilla.com/wpush/v2/x',
    'https://wns2-par02p.notify.windows.com/w/?token=x',
  ])('accepte %s', (url) => expect(isPushEndpoint(url)).toBe(true));
  it.each([
    'http://web.push.apple.com/x',
    'https://web.push.apple.com:8443/x',
    'https://web.push.apple.com.evil.test/x',
    'https://web.push.apple.com@evil.test/x',
    'https://u:p@web.push.apple.com/x',
    'https://169.254.169.254/',
    'pas une url',
  ])('refuse %s', (url) => expect(isPushEndpoint(url)).toBe(false));
});

describe('sendPush', () => {
  const respond = (status: number, body = '') => vi.fn<typeof fetch>(async () => new Response(body || null, { status }));

  it('poste le contenu chiffré avec les en-têtes attendus, sans suivre de redirection', async () => {
    const fetchImpl = respond(201);
    expect(await sendPush(TARGET, '{"title":"x"}', keys, { ttl: 60, fetchImpl })).toEqual({ outcome: 'sent' });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe(TARGET.endpoint);
    expect(init).toMatchObject({ method: 'POST', redirect: 'manual' });
    expect(init!.headers).toMatchObject({ TTL: '60', 'Content-Encoding': 'aes128gcm', Urgency: 'high' });
    expect((init!.headers as Record<string, string>).Authorization).toMatch(/^vapid t=/);
    expect(init!.body as Uint8Array).toHaveLength(86 + 13 + 17);
  });

  it('abonnement expiré (404, 410) : à supprimer', async () => {
    for (const status of [404, 410]) expect(await sendPush(TARGET, 'x', keys, { ttl: 1, fetchImpl: respond(status) })).toEqual({ outcome: 'gone' });
  });

  it('refus ou coupure : échec, sans divulguer l’adresse de l’appareil', async () => {
    const refused = await sendPush(TARGET, 'x', keys, { ttl: 1, fetchImpl: respond(403, '{"reason":"BadJwtToken"}') });
    expect(refused).toEqual({ outcome: 'failed', status: 403, reason: 'web.push.apple.com 403 {"reason":"BadJwtToken"}' });
    const cut = await sendPush(TARGET, 'x', keys, { ttl: 1, fetchImpl: vi.fn(async () => Promise.reject(new Error('réseau'))) });
    expect(cut).toEqual({ outcome: 'failed', reason: 'réseau' });
    expect(JSON.stringify([refused, cut])).not.toContain('secret-device');
  });

  it('adresse qui n’est pas un service de push : aucune requête', async () => {
    const fetchImpl = respond(201);
    expect(await sendPush({ ...TARGET, endpoint: 'https://169.254.169.254/' }, 'x', keys, { ttl: 1, fetchImpl })).toEqual({ outcome: 'gone' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('secrets', () => {
  it('sameSecret', async () => {
    expect(await sameSecret('abc', 'abc')).toBe(true);
    expect(await sameSecret('abc', 'abd')).toBe(false);
    expect(await sameSecret('abc', '')).toBe(false);
  });
  it('sha256Hex', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});
