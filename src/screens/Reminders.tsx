import { useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBack } from '../components/hooks';
import { ChevronLeft } from '../components/icons';
import { formatDayLong, toIsoDate } from '../domain/calendar';
import { isTime, withMealReminder, type MealReminder, type ReminderSettings } from '../domain/reminders';
import { MEALS } from '../domain/types';
import type { PushSupport } from '../data/push';
import type { ReminderState } from '../data/reminders';
import { useApp } from '../store/storeContext';
import { Button, IconButton, Switch, TextArea } from '../ui';
import s from './screens.module.css';

const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'Erreur inattendue');

/** Pourquoi les notifications ne sont pas proposées, et quoi faire. */
const SUPPORT_HELP: Record<Exclude<PushSupport, 'ready'>, string> = {
  install: 'Ajoutez d’abord Chefitto à l’écran d’accueil (Safari › Partager › Sur l’écran d’accueil), puis ouvrez-la depuis son icône.',
  denied: 'Notifications refusées. Autorisez-les dans Réglages › Notifications › Chefitto, puis rouvrez l’appli.',
  unsupported: 'Ce navigateur ne permet pas les notifications (iPhone : iOS 16.4 ou plus récent).',
  unconfigured: 'Les notifications ne sont pas configurées sur ce serveur.',
};

/** Les molettes d'heure d'iOS émettent une valeur à chaque cran : on n'enregistre que la dernière. */
const SAVE_DELAY_MS = 600;

export default function Reminders() {
  const back = useBack('/profile');
  const { user, reminders } = useApp(useShallow((st) => ({ user: st.user, reminders: st.reminders })));
  const [state, setState] = useState<ReminderState | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user) return;
    try {
      setState(await reminders.load(user));
      setError(null);
    } catch (e) {
      setError(errMsg(e));
    }
  }, [user, reminders]);
  useEffect(() => {
    void (async () => load())();
  }, [load]);

  return (
    <main className={s.page}>
      <IconButton label="Retour" onClick={back}>
        <ChevronLeft />
      </IconButton>
      <div>
        <h1 className={s.title}>Rappels et widget</h1>
        <p className={s.subtitle}>Vos repas planifiés, au bon moment</p>
      </div>
      {error && (
        <>
          <p className={s.formError} role="alert">
            {error}
          </p>
          <Button variant="outline" block onClick={() => void load()}>
            Réessayer
          </Button>
        </>
      )}
      {!error && !state && (
        <p className={s.empty} role="status">
          Chargement…
        </p>
      )}
      {state && !error && (
        <>
          <Notifications initial={state} />
          <Widget initialSince={state.widgetSince} />
        </>
      )}
    </main>
  );
}

function Notifications({ initial }: { initial: ReminderState }) {
  const { user, reminders, flash } = useApp(useShallow((st) => ({ user: st.user!, reminders: st.reminders, flash: st.flash })));
  const [settings, setSettings] = useState(initial.settings);
  const [deviceOn, setDeviceOn] = useState(initial.deviceOn);
  const [busy, setBusy] = useState(false);
  const support = reminders.device.support();

  /** Dernière version enregistrée, et version en attente d'enregistrement. */
  const saved = useRef(initial.settings);
  const pending = useRef<{ settings: ReminderSettings; timer: ReturnType<typeof setTimeout> } | null>(null);

  const flush = useCallback(async () => {
    const p = pending.current;
    if (!p) return;
    clearTimeout(p.timer);
    pending.current = null;
    try {
      await reminders.saveSettings(user, p.settings);
      saved.current = p.settings;
    } catch (e) {
      // Une modification plus récente attend : elle sera enregistrée à son tour, on ne l'efface pas.
      if (!pending.current) setSettings(saved.current);
      flash(errMsg(e));
    }
  }, [reminders, user, flash]);

  // Quitter l'écran (ou mettre l'appli en arrière-plan) ne perd pas le dernier réglage.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') void flush();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      void flush();
    };
  }, [flush]);

  function change(meal: number, patch: Partial<MealReminder>) {
    const next = withMealReminder(settings, meal, patch);
    setSettings(next);
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = { settings: next, timer: setTimeout(() => void flush(), SAVE_DELAY_MS) };
  }

  async function toggleDevice(on: boolean) {
    setBusy(true);
    try {
      if (on) {
        // Aucun `await` avant : iOS n'affiche la demande d'autorisation que dans le geste.
        const next = await reminders.enableDevice(user, settings);
        // Enregistrés avec l'abonnement : une modification encore en attente serait plus ancienne.
        if (pending.current) clearTimeout(pending.current.timer);
        pending.current = null;
        saved.current = next;
        setSettings(next);
        flash('Notifications activées');
      } else {
        await reminders.disableDevice(user);
        flash('Notifications désactivées sur cet appareil');
      }
      setDeviceOn(on);
    } catch (e) {
      flash(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function test() {
    setBusy(true);
    try {
      await reminders.sendTest();
      flash('Notification envoyée');
    } catch (e) {
      flash(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={s.group} aria-labelledby="reminders-notif">
      <h2 id="reminders-notif" className={s.overline}>
        Notifications
      </h2>
      <div className={`${s.card} ${s.settings}`}>
        <div className={s.settingRow}>
          <span className={s.histName}>Sur cet appareil</span>
          <Switch
            label="Notifications sur cet appareil"
            checked={deviceOn}
            disabled={busy || (support !== 'ready' && !deviceOn)}
            onChange={(on) => void toggleDevice(on)}
          />
        </div>
        {support !== 'ready' && <p className={s.servingsNote}>{SUPPORT_HELP[support]}</p>}
        {deviceOn && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void test()}>
            Envoyer une notification de test
          </Button>
        )}
      </div>
      <div className={`${s.card} ${s.settings}`}>
        {MEALS.map((name, meal) => {
          const m = settings.meals[meal]!;
          return (
            <div key={name} className={s.settingRow}>
              <span className={s.histName}>{name}</span>
              <span className={s.settingControls}>
                <input
                  type="time"
                  className={s.timeInput}
                  aria-label={`Heure du rappel du ${name.toLowerCase()}`}
                  value={m.at}
                  disabled={!m.on}
                  // Effacer l'heure (bouton « Réinitialiser » d'iOS) n'est pas un réglage : on garde la précédente.
                  onChange={(e) => isTime(e.target.value) && change(meal, { at: e.target.value })}
                  onBlur={() => void flush()}
                />
                <Switch label={`Rappel du ${name.toLowerCase()}`} checked={m.on} onChange={(on) => change(meal, { on })} />
              </span>
            </div>
          );
        })}
        <p className={s.servingsNote}>Rappel à cette heure si un repas est planifié ; rien sinon.</p>
      </div>
    </section>
  );
}

function Widget({ initialSince }: { initialSince: string | null }) {
  const { user, reminders, flash } = useApp(useShallow((st) => ({ user: st.user!, reminders: st.reminders, flash: st.flash })));
  const [since, setSince] = useState(initialSince);
  const [script, setScript] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
    } catch (e) {
      flash(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  const create = () =>
    run(async () => {
      setScript(await reminders.createWidget(user));
      setSince(new Date().toISOString());
    });
  const remove = () =>
    run(async () => {
      await reminders.deleteWidget(user);
      setScript(null);
      setSince(null);
      flash('Widget désactivé');
    });

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      flash('Script copié');
    } catch {
      flash('Copie impossible : sélectionnez le texte du script');
    }
  }

  return (
    <section className={s.group} aria-labelledby="reminders-widget">
      <h2 id="reminders-widget" className={s.overline}>
        Widget iPhone
      </h2>
      <div className={`${s.card} ${s.settings}`}>
        <p className={s.servingsNote}>
          Vos repas du jour sur l’écran d’accueil ou l’écran verrouillé, avec l’appli gratuite{' '}
          <a href="https://apps.apple.com/app/scriptable/id1405459188" target="_blank" rel="noreferrer">
            Scriptable
          </a>
          .
        </p>
        {!reminders.widgetAvailable && <p className={s.servingsNote}>Disponible une fois l’appli reliée à Supabase.</p>}
        {since && !script && (
          <p className={s.servingsNote}>Widget actif depuis le {formatDayLong(toIsoDate(new Date(since))).toLowerCase()}.</p>
        )}
        {script && (
          <>
            <ol className={s.widgetSteps}>
              <li>Copiez le script.</li>
              <li>Dans Scriptable, touchez +, collez, puis nommez-le « Chefitto ».</li>
              <li>Sur l’écran d’accueil, ajoutez un widget Scriptable, gardez le doigt dessus › Modifier le widget › Script : Chefitto.</li>
            </ol>
            <Button block onClick={() => void copy(script)}>
              Copier le script
            </Button>
            <TextArea
              label="Script du widget"
              hint="Il contient un accès privé à vos repas du jour : ne le partagez pas. Il ne sera plus affiché ensuite."
              readOnly
              rows={4}
              value={script}
              spellCheck={false}
              onFocus={(e) => e.currentTarget.select()}
            />
          </>
        )}
        {reminders.widgetAvailable && !script && (
          <Button variant={since ? 'outline' : 'primary'} block disabled={busy} onClick={() => void create()}>
            {since ? 'Recréer le script (remplace l’ancien)' : 'Créer le widget'}
          </Button>
        )}
        {since && (
          <Button variant="ghost" block disabled={busy} onClick={() => void remove()}>
            Désactiver le widget
          </Button>
        )}
      </div>
    </section>
  );
}
