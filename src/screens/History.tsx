import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { RecipeImage } from '../components/RecipeImage';
import { useBack } from '../components/hooks';
import { ChevronLeft } from '../components/icons';
import { formatDayShort, toIsoDate, weekLabel } from '../domain/calendar';
import { mealHistory, planKey } from '../domain/logic';
import { MEALS } from '../domain/types';
import { useApp } from '../store/storeContext';
import { Button, IconButton } from '../ui';
import s from './screens.module.css';

/** Semaines affichées d'abord, puis à chaque « Semaines plus anciennes » : l'ouverture reste rapide après des années. */
const WEEKS_PER_PAGE = 12;

/** Par entrée de navigation : semaines dépliées et défilement, pour revenir d'une fiche là où on en était. */
const views = new Map<string, { weeks: number; top: number }>();

export default function History() {
  const back = useBack('/planning');
  const { key } = useLocation();
  const { recipes, plan, openSheet } = useApp(useShallow((st) => ({ recipes: st.recipes, plan: st.plan, openSheet: st.openSheet })));
  const today = toIsoDate();
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const history = useMemo(() => mealHistory(plan, today, byId), [plan, today, byId]);
  const total = useMemo(() => history.reduce((n, w) => n + w.meals.length, 0), [history]);
  const [weeks, setWeeks] = useState(() => views.get(key)?.weeks ?? WEEKS_PER_PAGE);
  const main = useRef<HTMLElement>(null);
  /** Rang de la première semaine tout juste dépliée. */
  const revealed = useRef(0);

  useLayoutEffect(() => {
    if (main.current) main.current.scrollTop = views.get(key)?.top ?? 0;
  }, [key]);

  // Le focus suit le contenu ajouté : le bouton disparaît à la dernière page et le focus retomberait en haut.
  useEffect(() => {
    if (revealed.current) main.current?.querySelectorAll<HTMLElement>('h2')[revealed.current]?.focus({ preventScroll: true });
    revealed.current = 0;
  }, [weeks]);

  const showMore = () => {
    const next = weeks + WEEKS_PER_PAGE;
    revealed.current = weeks;
    views.set(key, { weeks: next, top: main.current?.scrollTop ?? 0 });
    setWeeks(next);
  };

  return (
    <main ref={main} className={s.page} onScroll={(e) => views.set(key, { weeks, top: e.currentTarget.scrollTop })}>
      <IconButton label="Retour" onClick={back}>
        <ChevronLeft />
      </IconButton>
      <div>
        <h1 className={s.title}>Historique</h1>
        <p className={s.subtitle}>
          {total} repas cuisiné{total > 1 ? 's' : ''}
        </p>
      </div>
      {total === 0 && <p className={s.empty}>Vos repas planifiés apparaîtront ici une fois leur jour passé.</p>}
      {history.slice(0, weeks).map(({ week, meals }) => (
        <section key={week} className={s.group} aria-labelledby={`week-${week}`}>
          <h2 id={`week-${week}`} className={s.overline} tabIndex={-1}>
            {weekLabel(week, today)}
          </h2>
          <ul className={s.list} style={{ gap: 10 }}>
            {meals.map(({ date, meal, recipeId }) => {
              const dish = byId.get(recipeId)!; // `mealHistory` ne garde que les recettes existantes
              return (
                <li key={planKey(date, meal)} className={`${s.card} ${s.histItem}`}>
                  <Link to={`/recipe/${dish.id}`} className={s.histLink}>
                    <RecipeImage recipe={dish} size={56} />
                    <span className={s.slotBody}>
                      <span className={s.histName}>{dish.name}</span>
                      <span className={s.histMeta}>
                        {formatDayShort(date)} · {MEALS[meal]}
                      </span>
                    </span>
                  </Link>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openSheet({ type: 'plan', recipeId: dish.id })}
                    aria-label={`Planifier ${dish.name}`}
                  >
                    Planifier
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {history.length > weeks && (
        <Button variant="outline" block onClick={showMore}>
          Semaines plus anciennes
        </Button>
      )}
    </main>
  );
}
