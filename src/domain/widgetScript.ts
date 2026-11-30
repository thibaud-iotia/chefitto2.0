import { WIDGET_TOKEN_HEADER } from '../../supabase/functions/_shared/todayWidgetContract.ts';

/**
 * Script du widget pour Scriptable (iPhone, appli gratuite) : une PWA ne peut pas fournir de widget.
 * Autonome, sans dépendance : il lit les repas du jour avec son jeton en lecture seule et garde la dernière
 * réponse pour l'afficher hors réseau.
 */
export interface WidgetScriptOptions {
  /** URL absolue de la fonction `today-widget`. */
  endpoint: string;
  token: string;
  /** URL de l'appli, ouverte en touchant un repas. */
  appUrl: string;
}

export function buildWidgetScript({ endpoint, token, appUrl }: WidgetScriptOptions): string {
  const config = JSON.stringify({ endpoint, token, app: appUrl.replace(/[?#].*$/, '') }, null, 2);
  return `// Chefitto : repas du jour (widget Scriptable).
// Contient un jeton privé : ne partagez pas ce script. Pour le révoquer : Chefitto › Profil › Rappels et widget.
const CONFIG = ${config};
const LABELS = ["Midi", "Soir"];
const ICONS = ["☀️", "🌙"];
const BRAND = new Color("#F5254A");
const TEXT = Color.dynamic(new Color("#14141C"), new Color("#FFFFFF"));
const MUTED = Color.dynamic(new Color("#5A5A72"), new Color("#B4B4C6"));
const BACK = Color.dynamic(new Color("#FFFFFF"), new Color("#1C1C26"));

function pad(n) { return String(n).padStart(2, "0"); }
const now = new Date();
const today = now.getFullYear() + "-" + pad(now.getMonth() + 1) + "-" + pad(now.getDate());

const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "chefitto-widget.json");

// Dernière réponse du jour si le réseau manque ; un widget révoqué n'affiche plus rien.
async function load() {
  try {
    const req = new Request(CONFIG.endpoint + "?date=" + today);
    req.headers = { "${WIDGET_TOKEN_HEADER}": CONFIG.token };
    req.timeoutInterval = 15;
    const body = await req.loadJSON();
    const status = req.response ? req.response.statusCode : 0;
    if (status === 200 && body && Array.isArray(body.meals)) {
      fm.writeString(cachePath, JSON.stringify(body));
      return { meals: body.meals };
    }
    if (status === 401) {
      if (fm.fileExists(cachePath)) fm.remove(cachePath);
      return { error: "Widget révoqué" };
    }
  } catch (e) {}
  try {
    const cached = JSON.parse(fm.readString(cachePath));
    if (cached.date === today) return { meals: cached.meals, offline: true };
  } catch (e) {}
  return { error: "Hors connexion" };
}

function duration(min) {
  return min < 60 ? min + " min" : Math.floor(min / 60) + " h" + (min % 60 ? " " + pad(min % 60) : "");
}
function appUrl(meal) {
  return CONFIG.app + "#" + (meal ? "/recipe/" + encodeURIComponent(meal.recipeId) : "/planning");
}
function line(parent, text, font, color, lines) {
  const t = parent.addText(text);
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines;
  t.minimumScaleFactor = 0.8;
  return t;
}

function addMeal(w, index, meal, compact) {
  const row = w.addStack();
  row.layoutVertically();
  row.url = appUrl(meal);
  line(row, ICONS[index] + " " + LABELS[index] + (meal && !compact ? " · " + duration(meal.timeMin) : ""), Font.mediumSystemFont(12), MUTED, 1);
  row.addSpacer(2);
  line(row, meal ? meal.name : "Rien de prévu", meal ? Font.semiboldSystemFont(compact ? 14 : 16) : Font.systemFont(14), meal ? TEXT : MUTED, compact ? 2 : 1);
}

// Écran verrouillé : le prochain repas seulement (le midi jusqu'à 14 h, puis le soir).
function lockScreen(w, data) {
  const next = now.getHours() < 14 ? 0 : 1;
  const meal = (data.meals || []).find((m) => m.meal === next);
  w.url = appUrl(meal);
  const head = w.addText(ICONS[next] + " " + LABELS[next]);
  head.font = Font.mediumSystemFont(12);
  const body = w.addText(data.error || (meal ? meal.name : "Rien de prévu"));
  body.font = Font.semiboldSystemFont(14);
  body.lineLimit = 2;
}

function build(data, family) {
  const w = new ListWidget();
  // iOS décide du moment exact ; demandé au plus tôt dans 30 min.
  w.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);
  if (family && family.startsWith("accessory")) {
    lockScreen(w, data);
    return w;
  }
  const compact = family === "small";
  w.backgroundColor = BACK;
  w.url = appUrl(null);
  line(w, data.offline ? "Chefitto · hors connexion" : "Aujourd'hui", Font.boldSystemFont(13), BRAND, 1);
  w.addSpacer(compact ? 6 : 10);
  if (data.error) {
    line(w, data.error, Font.systemFont(14), MUTED, 2);
  } else {
    for (let i = 0; i < 2; i++) {
      if (i) w.addSpacer(compact ? 6 : 10);
      addMeal(w, i, data.meals.find((m) => m.meal === i), compact);
    }
  }
  w.addSpacer();
  return w;
}

const data = await load();
if (config.runsInWidget || config.runsInAccessoryWidget) {
  Script.setWidget(build(data, config.widgetFamily));
} else {
  await build(data, "medium").presentMedium();
}
Script.complete();
`;
}
