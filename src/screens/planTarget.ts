import { formatDayMedium, type IsoDate } from '../domain/calendar';
import { MEALS } from '../domain/types';

/** Créneau du planning à remplir avec la recette importée puis enregistrée. */
export interface PlanTarget {
  date: IsoDate;
  meal: number;
}

/** État de navigation de l'écran « Importer » ouvert depuis le planning. */
export interface ImportFromPlanState {
  plan: PlanTarget;
  /** Recherche en cours dans la feuille : reprise dans la recherche Marmiton. */
  query: string;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const isIsoDate = (v: unknown): v is IsoDate => typeof v === 'string' && ISO_DATE.test(v);

/** Créneau porté par l'état de navigation (`location.state`), ou `null` s'il est absent ou invalide. */
export function readPlanTarget(state: unknown): PlanTarget | null {
  const plan = (state as { plan?: Partial<PlanTarget> } | null)?.plan;
  if (!plan || !isIsoDate(plan.date) || !Number.isInteger(plan.meal) || plan.meal! < 0 || plan.meal! >= MEALS.length) return null;
  return { date: plan.date, meal: plan.meal! };
}

/** Recherche à reprendre dans l'écran « Importer ». */
export function readImportQuery(state: unknown): string {
  const query = (state as { query?: unknown } | null)?.query;
  return typeof query === 'string' ? query : '';
}

/** Jour affiché par le planning, gardé dans l'état de navigation : retrouvé au retour d'une fiche ou d'un import. */
export function readPlanningDay(state: unknown): IsoDate | null {
  const date = (state as { date?: unknown } | null)?.date;
  return isIsoDate(date) ? date : null;
}

/** « Lundi 16 nov. · Midi ». */
export const planTargetLabel = ({ date, meal }: PlanTarget) => `${formatDayMedium(date)} · ${MEALS[meal]}`;

/** « lundi 16 nov. midi », dans une phrase (toast). */
export const planTargetPhrase = ({ date, meal }: PlanTarget) => `${formatDayMedium(date)} ${MEALS[meal]}`.toLowerCase();
