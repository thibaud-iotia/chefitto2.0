import { describe, expect, it } from 'vitest';
import { buildWidgetScript } from './widgetScript';

/** Exécute le script comme le ferait Scriptable, avec des doublures de son API qui enregistrent l'affichage. */
interface Node {
  kind: string;
  text?: string;
  url?: string;
  children: Node[];
}

const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (...args: string[]) => (...args: unknown[]) => Promise<void>;

class FixedDate extends Date {
  constructor(value?: number | string) {
    super(value ?? FixedDate.current);
  }
  static current = 0;
  static override now() {
    return FixedDate.current;
  }
}

async function run({
  family = 'medium' as string | null,
  inWidget = true,
  response = { status: 200, body: { date: '2026-12-01', meals: [] as unknown[] } } as { status: number; body: unknown } | Error,
  files = new Map<string, string>(),
  at = new Date(2026, 11, 1, 10, 0),
} = {}) {
  FixedDate.current = at.getTime();
  const requests: { url: string; headers: Record<string, string> }[] = [];
  const out: { widget: Node | null; presented: boolean; completed: boolean } = { widget: null, presented: false, completed: false };
  class FakeNode implements Node {
    children: Node[] = [];
    url?: string;
    constructor(
      public kind: string,
      public text?: string,
    ) {}
    private add(kind: string, text?: string) {
      const n = new FakeNode(kind, text);
      this.children.push(n);
      return n;
    }
    addText(text: string) {
      return this.add('text', text);
    }
    addStack() {
      return this.add('stack');
    }
    addSpacer() {}
    layoutVertically() {}
    async presentMedium() {
      out.presented = true;
      out.widget = this;
    }
  }
  class FakeRequest {
    headers: Record<string, string> = {};
    timeoutInterval = 0;
    response: { statusCode: number } | null = null;
    constructor(public url: string) {}
    async loadJSON() {
      requests.push({ url: this.url, headers: this.headers });
      if (response instanceof Error) throw response;
      this.response = { statusCode: response.status };
      return response.body;
    }
  }
  const fonts = new Proxy({}, { get: () => () => ({}) });
  const globals: Record<string, unknown> = {
    Color: Object.assign(function Color() {}, { dynamic: () => ({}) }),
    Font: fonts,
    FileManager: {
      local: () => ({
        joinPath: (a: string, b: string) => `${a}/${b}`,
        documentsDirectory: () => '/docs',
        writeString: (p: string, v: string) => void files.set(p, v),
        readString: (p: string) => files.get(p),
        fileExists: (p: string) => files.has(p),
        remove: (p: string) => void files.delete(p),
      }),
    },
    Request: FakeRequest,
    ListWidget: class extends FakeNode {
      constructor() {
        super('widget');
      }
    },
    Script: { setWidget: (w: Node) => (out.widget = w), complete: () => (out.completed = true) },
    config: { runsInWidget: inWidget, runsInAccessoryWidget: false, widgetFamily: family },
    Date: FixedDate,
  };
  const script = buildWidgetScript({
    endpoint: 'https://p.supabase.co/functions/v1/today-widget',
    token: 'jeton-secret',
    appUrl: 'https://moi.github.io/chefitto/?x=1#/profile/reminders',
  });
  await new AsyncFunction(...Object.keys(globals), script)(...Object.values(globals));
  const texts = (n: Node | null): string[] => (n ? [...(n.text === undefined ? [] : [n.text]), ...n.children.flatMap(texts)] : []);
  const urls = (n: Node | null): string[] => (n ? [...(n.url ? [n.url] : []), ...n.children.flatMap(urls)] : []);
  return { ...out, texts: texts(out.widget), urls: urls(out.widget), requests, files };
}

const RISOTTO = { meal: 1, recipeId: 'r1', name: 'Risotto au chorizo', timeMin: 75 };
const SALADE = { meal: 0, recipeId: 'r2', name: 'Salade', timeMin: 10 };
const ok = (meals: unknown[]) => ({ status: 200, body: { date: '2026-12-01', meals } });

describe('script du widget', () => {
  it('demande la date locale du téléphone avec le jeton en en-tête (jamais dans l’URL)', async () => {
    const { requests, completed } = await run({ at: new Date(2026, 11, 1, 0, 30) });
    expect(requests).toEqual([
      { url: 'https://p.supabase.co/functions/v1/today-widget?date=2026-12-01', headers: { 'x-widget-token': 'jeton-secret' } },
    ]);
    expect(completed).toBe(true);
  });

  it('midi et soir avec durée, chacun ouvre sa recette', async () => {
    const { texts, urls } = await run({ response: ok([SALADE, RISOTTO]) });
    expect(texts).toEqual(['Aujourd\'hui', '☀️ Midi · 10 min', 'Salade', '🌙 Soir · 1 h 15', 'Risotto au chorizo']);
    expect(urls).toEqual(['https://moi.github.io/chefitto/#/planning', 'https://moi.github.io/chefitto/#/recipe/r2', 'https://moi.github.io/chefitto/#/recipe/r1']);
  });

  it('créneau vide : « Rien de prévu », ouvre le planning', async () => {
    const { texts, urls } = await run({ response: ok([RISOTTO]) });
    expect(texts).toContain('Rien de prévu');
    expect(urls[1]).toBe('https://moi.github.io/chefitto/#/planning');
  });

  it('petit widget : sans durée', async () => {
    expect((await run({ family: 'small', response: ok([RISOTTO]) })).texts).toContain('🌙 Soir');
  });

  it('écran verrouillé : le prochain repas', async () => {
    const response = ok([SALADE, RISOTTO]);
    expect((await run({ family: 'accessoryRectangular', response })).texts).toEqual(['☀️ Midi', 'Salade']);
    expect((await run({ family: 'accessoryRectangular', response, at: new Date(2026, 11, 1, 14, 0) })).texts).toEqual(['🌙 Soir', 'Risotto au chorizo']);
    expect((await run({ family: 'accessoryRectangular', response: ok([]) })).texts).toEqual(['☀️ Midi', 'Rien de prévu']);
  });

  it('hors réseau : dernière réponse du jour, mais pas celle de la veille', async () => {
    const { files } = await run({ response: ok([RISOTTO]) });
    const offline = await run({ response: new Error('réseau'), files });
    expect(offline.texts).toEqual(expect.arrayContaining(['Chefitto · hors connexion', 'Risotto au chorizo']));
    const tomorrow = await run({ response: new Error('réseau'), files, at: new Date(2026, 11, 2, 8) });
    expect(tomorrow.texts).toContain('Hors connexion');
    expect(tomorrow.texts).not.toContain('Risotto au chorizo');
  });

  it('jeton révoqué : plus rien n’est affiché, même depuis le cache', async () => {
    const { files } = await run({ response: ok([RISOTTO]) });
    const revoked = await run({ response: { status: 401, body: { error: 'x' } }, files });
    expect(revoked.texts).toContain('Widget révoqué');
    expect(files.size).toBe(0);
  });

  it('erreur du serveur : dernière réponse du jour', async () => {
    const { files } = await run({ response: ok([RISOTTO]) });
    expect((await run({ response: { status: 500, body: {} }, files })).texts).toContain('Risotto au chorizo');
  });

  it('lancé dans l’appli Scriptable : aperçu', async () => {
    const { presented, texts } = await run({ inWidget: false, family: null, response: ok([SALADE]) });
    expect(presented).toBe(true);
    expect(texts).toContain('Salade');
  });

  it('valeurs échappées dans le script', () => {
    const script = buildWidgetScript({ endpoint: 'https://x.test/"; evil(); "', token: 't', appUrl: 'https://x.test/' });
    expect(script).toContain('"endpoint": "https://x.test/\\"; evil(); \\""');
  });
});
