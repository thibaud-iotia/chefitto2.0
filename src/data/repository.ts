import type { IsoDate } from '../domain/calendar';
import type { ReminderSettings } from '../domain/reminders';
import type { FoodCategory, FridgeItem, Profile, Recipe, RecipeDraft, User, UserData } from '../domain/types';
import type { PushKeys } from './push';

/**
 * Contrat d'accès aux données. Deux implémentations :
 * - SupabaseRepository (production)
 * - LocalRepository (mode démo hors-ligne, tests e2e, tests unitaires)
 */
export interface Repository {
  readonly mode: 'local' | 'supabase';
  getUser(): Promise<User | null>;
  onAuthChange(cb: (user: User | null) => void): () => void;
  signIn(email: string, password: string): Promise<User>;
  /** Renvoie `null` si une confirmation par email est requise. */
  signUp(email: string, password: string): Promise<User | null>;
  signOut(): Promise<void>;
  resetPassword(email: string): Promise<void>;
  /** Jeton d'accès de la session (appel des Edge Functions) ; `null` en mode local. */
  getAccessToken(): Promise<string | null>;

  /** Charge toutes les données ; insère les recettes de départ au premier appel. */
  loadAll(user: User): Promise<UserData>;
  updateProfile(user: User, profile: Profile): Promise<void>;
  addRecipe(user: User, draft: RecipeDraft): Promise<Recipe>;
  /** Remplace le contenu d'une recette. Erreur si elle n'existe plus. */
  updateRecipe(user: User, recipeId: string, draft: RecipeDraft): Promise<void>;
  /** Supprime des recettes ; leurs favoris et créneaux du planning disparaissent avec elles. */
  deleteRecipes(user: User, recipeIds: readonly string[]): Promise<void>;
  /** Mémorise la photo trouvée automatiquement (`null` : plus de photo valide). */
  setRecipeImage(user: User, recipeId: string, imageUrl: string | null): Promise<void>;
  setFavorite(user: User, recipeId: string, on: boolean): Promise<void>;
  addFridgeItem(user: User, name: string, category: FoodCategory): Promise<FridgeItem>;
  /** Ajout groupé (scan photo) : une seule requête ; renvoie les aliments créés dans l'ordre reçu. */
  addFridgeItems(user: User, items: readonly { name: string; category: FoodCategory }[]): Promise<FridgeItem[]>;
  removeFridgeItem(user: User, id: string): Promise<void>;
  /** Place une recette (ou rien : `null`) au repas `meal` (0 midi, 1 soir) du jour `date`. */
  setPlanEntry(user: User, date: IsoDate, meal: number, recipeId: string | null): Promise<void>;

  /** Rappels de repas : réglages du compte (valeurs par défaut s'il n'y en a pas). */
  getReminders(user: User): Promise<ReminderSettings>;
  saveReminders(user: User, settings: ReminderSettings): Promise<void>;
  /** Abonne un appareil aux notifications du compte (il quitte l'éventuel compte précédent). */
  savePushSubscription(user: User, keys: PushKeys): Promise<void>;
  removePushSubscription(user: User, endpoint: string): Promise<void>;
  /** Date (ISO) de création du jeton du widget, ou `null`. */
  getWidget(user: User): Promise<string | null>;
  /** Remplace le jeton du widget (seule son empreinte est gardée) : l'ancien ne fonctionne plus. */
  saveWidget(user: User, tokenHash: string): Promise<void>;
  deleteWidget(user: User): Promise<void>;
}

export class RepositoryError extends Error {}

/** Traduit les erreurs Supabase courantes en messages lisibles. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login')) return 'Email ou mot de passe incorrect';
  if (m.includes('already registered') || m.includes('already exists')) return 'Un compte existe déjà avec cet email';
  if (m.includes('email not confirmed')) return 'Confirmez votre email avant de vous connecter';
  if (m.includes('rate limit')) return 'Trop de tentatives, réessayez plus tard';
  if (m.includes('network') || m.includes('fetch')) return 'Connexion réseau impossible';
  return message;
}
