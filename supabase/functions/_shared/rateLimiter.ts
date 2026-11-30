/**
 * Limiteur en mémoire (fenêtre glissante) par utilisateur. Garde-fou contre l'emballement des coûts ;
 * en Edge Function, la mémoire est propre à chaque instance : c'est une borne, pas un quota exact.
 */
export function createRateLimiter(limit: number, windowMs: number, now: () => number = Date.now) {
  const hits = new Map<string, number[]>();
  return {
    /** `true` si l'appel est autorisé (et le comptabilise). */
    take(key: string): boolean {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((at) => t - at < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return false;
      }
      recent.push(t);
      hits.set(key, recent);
      if (hits.size > 5000) hits.delete(hits.keys().next().value!);
      return true;
    },
  };
}
