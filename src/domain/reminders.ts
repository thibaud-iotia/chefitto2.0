export interface MealReminder {
  on: boolean;
  /** Heure locale « HH:MM ». */
  at: string;
}

export interface ReminderSettings {
  /** Midi, soir (mêmes indices que `MEALS`). */
  meals: readonly [MealReminder, MealReminder];
  /** Fuseau IANA du téléphone (« Europe/Paris »). */
  timeZone: string;
}

export const DEFAULT_TIME_ZONE = 'Europe/Paris';

export const DEFAULT_REMINDERS: ReminderSettings = {
  meals: [
    { on: false, at: '11:00' },
    { on: false, at: '18:00' },
  ],
  timeZone: DEFAULT_TIME_ZONE,
};

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const isTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);

/** « 18:00:00 » (Postgres) ou « 18:00 » → « 18:00 » ; `fallback` si illisible. */
export function readTime(value: unknown, fallback: string): string {
  const time = typeof value === 'string' ? value.slice(0, 5) : '';
  return isTime(time) ? time : fallback;
}

/** Fuseau du téléphone. */
export function localTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || DEFAULT_TIME_ZONE;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

export function withMealReminder(settings: ReminderSettings, meal: number, patch: Partial<MealReminder>): ReminderSettings {
  const [lunch, dinner] = settings.meals;
  return { ...settings, meals: meal === 0 ? [{ ...lunch, ...patch }, dinner] : [lunch, { ...dinner, ...patch }] };
}

/** Activer les notifications sans aucun repas coché ne préviendrait jamais : les deux repas sont alors activés. */
export function withSomeReminder(settings: ReminderSettings): ReminderSettings {
  if (settings.meals.some((m) => m.on)) return settings;
  return withMealReminder(withMealReminder(settings, 0, { on: true }), 1, { on: true });
}
