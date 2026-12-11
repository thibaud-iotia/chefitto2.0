import { useCallback, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useShallow } from 'zustand/react/shallow';
import { RecipeImage } from '../components/RecipeImage';
import { WeekNav } from '../components/WeekNav';
import { ChevronRight } from '../components/icons';
import {
  dayOnWeekChange,
  formatDayLong,
  lastPlannableWeek,
  relativeWeek,
  toIsoDate,
  weekDates,
  weekOffset,
  weekStart,
  type IsoDate,
} from '../domain/calendar';
import { dayHasMeal, planKey, plannedCount } from '../domain/logic';
import { DAYS, MEALS, SLOTS_PER_WEEK } from '../domain/types';
import { useApp } from '../store/storeContext';
import { Button } from '../ui';
import { readPlanningDay } from './planTarget';
import s from './screens.module.css';

export default function Planning() {
  const { recipes, plan, openSheet } = useApp(useShallow((st) => ({ recipes: st.recipes, plan: st.plan, openSheet: st.openSheet })));
  const today = toIsoDate();
  // Jour sélectionné ; la semaine affichée est celle qui le contient. Gardé dans l'état de navigation :
  // au retour d'une fiche ou d'un import, on retrouve le jour qu'on préparait.
  const navigate = useNavigate();
  const { pathname, state } = useLocation();
  const selected = readPlanningDay(state) ?? today;
  const setSelected = useCallback((date: IsoDate) => navigate(pathname, { replace: true, state: { date } }), [navigate, pathname]);
  const week = weekStart(selected);
  const dates = weekDates(week);
  const offset = weekOffset(week, today);
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const ids = useMemo(() => new Set(byId.keys()), [byId]);

  // Changer de semaine : aujourd'hui sur la semaine en cours, sinon lundi en avançant, dimanche en reculant.
  const goToWeek = (monday: IsoDate) => setSelected(dayOnWeekChange(monday, selected, today));

  return (
    <main className={s.page}>
      <div className={s.planHead}>
        <div>
          <h1 className={s.title}>Planning</h1>
          <p className={s.subtitle}>
            {plannedCount(plan, dates, ids)} repas sur {SLOTS_PER_WEEK} {relativeWeek(offset)}
          </p>
        </div>
        {offset !== 0 && (
          <Button size="sm" variant="outline" onClick={() => setSelected(today)}>
            Aujourd'hui
          </Button>
        )}
      </div>
      <WeekNav week={week} max={lastPlannableWeek(today)} onChange={goToWeek} />
      <div className={s.days} role="tablist" aria-label="Jours de la semaine">
        {dates.map((date, i) => {
          const on = date === selected;
          const filled = dayHasMeal(plan, date);
          return (
            <button
              key={date}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={formatDayLong(date)}
              aria-current={date === today ? 'date' : undefined}
              data-past={date < today || undefined}
              className={`${s.dayChip} ${on ? s.dayChipOn : ''}`}
              onClick={() => setSelected(date)}
            >
              {DAYS[i]!.slice(0, 3)}
              <span className={s.dayNum}>{Number(date.slice(8))}</span>
              <span className={s.dayDot} style={{ background: filled ? (on ? '#fff' : 'var(--green-400)') : 'transparent' }} />
            </button>
          );
        })}
      </div>
      <h2 className={s.h3} style={{ fontSize: 20 }}>
        {formatDayLong(selected)}
      </h2>
      {MEALS.map((meal, i) => {
        const id = plan[planKey(selected, i)];
        const dish = id ? byId.get(id) : undefined;
        return (
          <div key={meal} className={`${s.card} ${s.slot}`} data-testid={`slot-${i}`}>
            {dish ? (
              <Link to={`/recipe/${dish.id}`} className={s.slotLink} aria-label={`Voir la recette ${dish.name}, ${meal.toLowerCase()}`}>
                <RecipeImage recipe={dish} size={72} />
                <span className={s.slotBody}>
                  <span className={s.overline}>{meal}</span>
                  <span className={s.slotDish}>{dish.name}</span>
                </span>
              </Link>
            ) : (
              <>
                <div className={s.slotEmpty} aria-hidden="true">
                  +
                </div>
                <div className={s.slotBody}>
                  <p className={s.overline}>{meal}</p>
                  <p className={`${s.slotDish} ${s.slotDishNone}`}>Rien de prévu</p>
                </div>
              </>
            )}
            <Button
              size="sm"
              variant={dish ? 'outline' : 'primary'}
              onClick={() => openSheet({ type: 'pick', date: selected, meal: i })}
              aria-label={`${dish ? 'Changer' : 'Choisir'} le repas du ${formatDayLong(selected)} ${meal.toLowerCase()}`}
            >
              {dish ? 'Changer' : 'Choisir'}
            </Button>
          </div>
        );
      })}
      <Link to="/planning/history" className={`${s.card} ${s.clickable} ${s.histEntry}`}>
        <span>
          <span className={s.histName}>Historique</span>
          <span className={s.histMeta}>Retrouver des idées dans vos repas passés</span>
        </span>
        <ChevronRight />
      </Link>
    </main>
  );
}
