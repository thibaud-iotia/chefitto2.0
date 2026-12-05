import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { DishImage } from '../components/DishImage';
import { useBack } from '../components/hooks';
import { Calendar, Download } from '../components/icons';
import { buildRecipeDraft, formatTime } from '../domain/logic';
import { useApp } from '../store/storeContext';
import { useRecipeForm } from './formStore';
import { planTargetLabel, planTargetPhrase, readPlanTarget } from './planTarget';
import { RecipeFields } from './RecipeFields';
import s from './screens.module.css';

export default function AddRecipe() {
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  // Venue du planning (import d'une recette introuvable) : enregistrée, elle remplit ce créneau.
  const plan = readPlanTarget(state);
  // Le planning est l'entrée précédente : y revenir évite un doublon dans l'historique.
  const backToPlanning = useBack('/planning', plan && { date: plan.date });
  const addRecipe = useApp((st) => st.addRecipe);
  const setPlanEntry = useApp((st) => st.setPlanEntry);
  const flash = useApp((st) => st.flash);
  const household = useApp((st) => st.profile.household);
  const f = useRecipeForm();
  const { form } = f;
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    const res = buildRecipeDraft(form, household);
    if (!res.ok) return flash(res.error);
    setBusy(true);
    const recipe = await addRecipe(res.draft);
    setBusy(false);
    if (!recipe) return;
    f.reset(form.category);
    if (!plan) {
      navigate('/home', { replace: true });
      flash('Recette ajoutée');
      return;
    }
    // Retour au planning, sur le jour du créneau. En cas d'échec, le store affiche l'erreur : la recette reste ajoutée.
    backToPlanning();
    if (await setPlanEntry(plan.date, plan.meal, recipe.id)) flash(`Recette ajoutée au planning · ${planTargetPhrase(plan)}`);
  }

  return (
    <main className={s.page}>
      <h1 className={s.title}>Nouvelle recette</h1>
      <Link to="/add/import" className={s.importBanner}>
        <span className={s.importIcon} aria-hidden="true">
          <Download />
        </span>
        <span style={{ flex: 1 }}>
          <span className={s.importTitle} style={{ display: 'block' }}>
            Importer une recette
          </span>
          <span className={s.importSub}>Cherchez sur Marmiton ou collez un lien</span>
        </span>
        <span aria-hidden="true" style={{ color: 'var(--red-500)', fontWeight: 700 }}>
          ›
        </span>
      </Link>
      {plan && (
        <div className={s.planTarget}>
          <Calendar />
          <span style={{ flex: 1 }}>Pour le planning · {planTargetLabel(plan)}</span>
          <button type="button" aria-label="Ne pas ajouter au planning" onClick={() => navigate(pathname, { replace: true, state: null })}>
            ×
          </button>
        </div>
      )}
      {form.meta?.source && (
        <div className={s.importedFrom}>
          {form.imageUrl && <DishImage size={40} src={form.imageUrl} onBroken={() => f.set('imageUrl', null)} />}
          <span style={{ flex: 1 }}>
            Importée depuis{' '}
            <a href={form.meta.source.url} target="_blank" rel="noopener noreferrer">
              {form.meta.source.name}
            </a>{' '}
            · {formatTime(form.meta.timeMin)} · {form.meta.level}
          </span>
          <button type="button" aria-label="Oublier la source importée" onClick={f.clearMeta}>
            ×
          </button>
        </div>
      )}
      <RecipeFields f={f} household={household} submitLabel={plan ? 'Ajouter et planifier' : 'Ajouter la recette'} busy={busy} onSubmit={save} />
    </main>
  );
}
