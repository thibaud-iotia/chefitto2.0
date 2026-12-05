import { memo, useCallback, useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { PushNavigation } from './components/PushNavigation';
import { RecipeImage } from './components/RecipeImage';
import { BottomNav, BottomSheet, Frame, Loader, Toast, type SheetItem } from './components/Shell';
import { SheetSearch } from './components/SheetSearch';
import { Download } from './components/icons';
import { WeekNav } from './components/WeekNav';
import { formatDayMedium, formatDayShort, lastPlannableWeek, toIsoDate, weekDates, weekStart, type IsoDate } from './domain/calendar';
import { filterRecipes, matchPct, planKey } from './domain/logic';
import { MEALS, type FridgeItem, type Plan, type Recipe } from './domain/types';
import type { AppActions, Sheet } from './store/appStore';
import { useApp } from './store/storeContext';
import { Button } from './ui';
import AddRecipe from './screens/AddRecipe';
import Auth from './screens/Auth';
import Cook from './screens/Cook';
import Detail from './screens/Detail';
import EditRecipe from './screens/EditRecipe';
import Fridge from './screens/Fridge';
import History from './screens/History';
import Home from './screens/Home';
import ImportRecipe from './screens/ImportRecipe';
import Planning from './screens/Planning';
import type { ImportFromPlanState } from './screens/planTarget';
import Profile from './screens/Profile';
import Reminders from './screens/Reminders';
import Splash from './screens/Splash';
import Suggestions from './screens/Suggestions';
import s from './screens/screens.module.css';

const NAV_ROUTES = ['/home', '/fridge', '/planning', '/planning/history', '/profile', '/profile/reminders', '/add', '/add/import', '/suggestions'];

export default function App({ demo = false }: { demo?: boolean }) {
  const { status, error, splashSeen, reload, signOut } = useApp(
    useShallow((st) => ({ status: st.status, error: st.error, splashSeen: st.splashSeen, reload: st.reload, signOut: st.signOut })),
  );
  const { pathname } = useLocation();

  if (status === 'booting') return <Frame>{<Loader />}</Frame>;

  if (status === 'anon') {
    return (
      <Frame>
        <Routes>
          <Route path="/" element={<Splash />} />
          <Route path="/auth" element={<Auth demo={demo} />} />
          <Route path="*" element={<Navigate to={splashSeen ? '/auth' : '/'} replace />} />
        </Routes>
      </Frame>
    );
  }

  if (status === 'loading') return <Frame>{<Loader label="Chargement de vos recettes…" />}</Frame>;

  if (status === 'error') {
    return (
      <Frame>
        <main className={s.page} style={{ justifyContent: 'center' }}>
          <h1 className={s.title}>Oups.</h1>
          <p className={s.formError} role="alert">
            {error ?? 'Impossible de charger vos données.'}
          </p>
          <Button size="lg" block onClick={() => void reload()}>
            Réessayer
          </Button>
          <Button variant="ghost" block onClick={() => void signOut()}>
            Se déconnecter
          </Button>
        </main>
      </Frame>
    );
  }

  return (
    <Frame>
      <Routes>
        <Route path="/home" element={<Home />} />
        <Route path="/recipe/:id" element={<Detail />} />
        <Route path="/recipe/:id/cook" element={<Cook />} />
        <Route path="/recipe/:id/edit" element={<EditRecipe />} />
        <Route path="/planning" element={<Planning />} />
        <Route path="/planning/history" element={<History />} />
        <Route path="/fridge" element={<Fridge />} />
        <Route path="/suggestions" element={<Suggestions />} />
        <Route path="/add" element={<AddRecipe />} />
        <Route path="/add/import" element={<ImportRecipe />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/profile/reminders" element={<Reminders />} />
        <Route path="*" element={<Navigate to="/home" replace />} />
      </Routes>
      {NAV_ROUTES.includes(pathname) && <BottomNav />}
      <PushNavigation />
      <SheetHost />
      <Toast />
    </Frame>
  );
}

const NO_RECIPES: Recipe[] = [];
const NO_FRIDGE: FridgeItem[] = [];
const NO_PLAN: Plan = {};

/**
 * Bottom sheet partagé : choix d'un plat pour un créneau, ou d'un créneau pour un plat.
 * Mémoïsé (pas de props) : ne se redessine ni à chaque navigation, ni, feuille fermée, à chaque modification
 * des recettes / du frigo / du planning (il n'y est abonné que feuille ouverte).
 */
const SheetHost = memo(function SheetHost() {
  const { sheet, recipes, fridge, plan, closeSheet, openSheet, setPlanEntry, flash } = useApp(
    useShallow((st) => ({
      sheet: st.sheet,
      recipes: st.sheet ? st.recipes : NO_RECIPES,
      fridge: st.sheet?.type === 'pick' ? st.fridge : NO_FRIDGE,
      plan: st.sheet ? st.plan : NO_PLAN,
      closeSheet: st.closeSheet,
      openSheet: st.openSheet,
      setPlanEntry: st.setPlanEntry,
      flash: st.flash,
    })),
  );
  const onClose = useCallback(() => closeSheet(), [closeSheet]);
  // Recherche liée à l'ouverture en cours (`openSheet` crée un nouvel objet) : chaque ouverture repart d'un champ vide.
  const [search, setSearch] = useState<{ sheet: Sheet; query: string }>({ sheet: null, query: '' });
  const query = search.sheet === sheet ? search.query : '';
  const deferredQuery = useDeferredValue(query);
  const { title, items: all, header } = useMemo(
    () => sheetContent(sheet, recipes, fridge, plan, { openSheet, setPlanEntry, flash }),
    [sheet, recipes, fridge, plan, openSheet, setPlanEntry, flash],
  );
  const searchable = sheet?.type === 'pick' && recipes.length > 0;
  const items = useMemo(() => (searchable ? searchItems(all, recipes, deferredQuery) : all), [searchable, all, recipes, deferredQuery]);
  const navigate = useNavigate();
  // Recette introuvable : on l'importe (Marmiton ou lien), on la vérifie dans le formulaire, puis elle remplit ce créneau.
  const term = query.replace(/\s+/g, ' ').trim();
  const footer: SheetItem | undefined =
    sheet?.type === 'pick'
      ? {
          key: 'import',
          label: term ? `Importer « ${term} »` : 'Importer une recette',
          sub: 'Marmiton ou lien',
          media: (
            <span className={s.importIcon} aria-hidden="true">
              <Download />
            </span>
          ),
          onPick: () => {
            const state: ImportFromPlanState = { plan: { date: sheet.date, meal: sheet.meal }, query: term };
            closeSheet();
            navigate('/add/import', { state });
          },
        }
      : undefined;
  return (
    <BottomSheet
      open={!!sheet}
      title={title}
      header={
        searchable ? <SheetSearch label="Rechercher une recette" value={query} onChange={(q) => setSearch({ sheet, query: q })} /> : header
      }
      search={searchable ? { query, status: searchStatus(deferredQuery, items.length) } : undefined}
      items={items}
      footer={footer}
      onClose={onClose}
    />
  );
});

/**
 * Plats dont le nom contient la recherche (même règle que l'accueil : sans accents ni casse). Les éléments sont
 * repris tels quels : les vignettes qui restent ne sont pas redessinées. « Retirer ce repas » n'est proposé que sans recherche.
 */
function searchItems(items: SheetItem[], recipes: Recipe[], query: string): SheetItem[] {
  if (!query.trim()) return items;
  const ids = new Set(filterRecipes(recipes, { category: 'all', query, favorites: [] }).map((r) => r.id));
  return items.filter((i) => ids.has(i.key));
}

function searchStatus(query: string, count: number): string {
  const q = query.trim();
  if (!q) return '';
  if (count === 0) return `Aucune recette pour « ${q} ».`;
  return `${count} recette${count > 1 ? 's' : ''}`;
}

function sheetContent(
  sheet: Sheet,
  recipes: Recipe[],
  fridge: FridgeItem[],
  plan: Plan,
  { openSheet, setPlanEntry, flash }: Pick<AppActions, 'openSheet' | 'setPlanEntry' | 'flash'>,
): { title: string; items: SheetItem[]; header: ReactNode } {
  let title = '';
  const items: SheetItem[] = [];
  let header: ReactNode = null;

  if (sheet?.type === 'pick') {
    const { date, meal } = sheet;
    const sel = plan[planKey(date, meal)];
    title = `${formatDayMedium(date)} · ${MEALS[meal]}`;
    for (const d of recipes)
      items.push({
        key: d.id,
        label: d.name,
        sub: `${matchPct(d, fridge)}% frigo`,
        media: <RecipeImage recipe={d} size={44} />,
        selected: sel === d.id,
        onPick: () => void setPlanEntry(date, meal, d.id),
      });
    if (sel) items.push({ key: 'remove', label: 'Retirer ce repas', onPick: () => void setPlanEntry(date, meal, null) });
  }

  if (sheet?.type === 'plan') {
    const { recipeId } = sheet;
    const recipe = recipes.find((r) => r.id === recipeId);
    const today = toIsoDate();
    const first = weekStart(today);
    const last = lastPlannableWeek(today);
    const week: IsoDate = sheet.week && sheet.week >= first && sheet.week <= last ? sheet.week : first;
    title = `Planifier ${recipe?.name ?? ''}`;
    header = <WeekNav week={week} min={first} max={last} onChange={(w) => openSheet({ type: 'plan', recipeId, week: w })} />;
    // Pas de créneau dans le passé : on planifie à partir d'aujourd'hui.
    for (const date of weekDates(week).filter((d) => d >= today))
      MEALS.forEach((mealName, meal) => {
        const current = plan[planKey(date, meal)];
        items.push({
          key: planKey(date, meal),
          label: `${formatDayShort(date)} · ${mealName}`,
          sub: current === recipeId ? 'déjà prévu' : current ? 'occupé' : 'libre',
          subColor: current && current !== recipeId ? '#8a5300' : 'var(--green-600)',
          selected: current === recipeId,
          onPick: () => {
            void setPlanEntry(date, meal, recipeId).then(
              (ok) => ok && flash(`Ajouté au planning · ${formatDayMedium(date).toLowerCase()} ${mealName.toLowerCase()}`),
            );
          },
        });
      });
  }

  return { title, items, header };
}
