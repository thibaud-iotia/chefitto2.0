/** Contrat du widget (Scriptable), sans dépendance : partagé par l'Edge Function et l'appli. */

export interface WidgetMeal {
  /** 0 = midi, 1 = soir. */
  meal: number;
  recipeId: string;
  name: string;
  timeMin: number;
}

export interface WidgetResponse {
  date: string;
  meals: WidgetMeal[];
}

/** Jeton = 32 octets aléatoires en base64url. */
export const WIDGET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const WIDGET_TOKEN_HEADER = 'x-widget-token';
