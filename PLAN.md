# Chefitto 2.0 — Plan & journal de décisions

Source de vérité pour l'implémentation. À tenir à jour à chaque étape.

## Objectif

Application web mobile (PWA) de recettes, fidèle à la maquette Claude Design
« Chefitto Moderne », hébergée sur **GitHub Pages** et installée sur le téléphone
via « Ajouter à l'écran d'accueil » (pas de compte Apple Developer).

## Décisions (ADR courts)

| # | Décision | Pourquoi |
|---|----------|----------|
| 1 | **Vite + React 19 + TypeScript** (SPA statique) | GitHub Pages = statique. Next.js sans serveur n'apporte rien (pas de SSR / API routes) et complique basePath/images. |
| 2 | **Supabase** (Auth email/mdp + Postgres + RLS) | Vraie auth et synchro multi-appareils sans serveur à maintenir. Offre gratuite. Clé `anon` publique côté client, sécurité assurée par RLS. |
| 3 | **Couche `Repository`** (`SupabaseRepository` / `LocalRepository`) | Tests unitaires/e2e sans réseau ; mode démo local si variables Supabase absentes (`VITE_DATA_MODE=local`). |
| 4 | **HashRouter** (react-router) | GitHub Pages ne gère pas le fallback SPA ; `#/` évite les 404 au rafraîchissement. Bouton retour natif du téléphone fonctionne. |
| 5 | **Zustand** pour l'état | Léger, testable hors React, mises à jour optimistes simples. |
| 6 | **CSS Modules + tokens du design system** (copiés dans `src/styles/tokens`) | Fidélité à la maquette, zéro runtime CSS-in-JS. |
| 7 | **Composants DS portés en TSX** (`src/ui`) : Button, IconButton, Input, Tabs, Badge, Tag, Avatar, ProgressBar, ProgressRing | Le bundle DS de la maquette est un script global ; on le réécrit typé et tree-shakable. |
| 8 | **vite-plugin-pwa** | Manifest, icônes, service worker (hors-ligne), `display: standalone` pour l'effet appli native. |
| 9 | Logique métier pure dans `src/domain` | Score frigo, suggestions, planning : testés unitairement. |
| 10 | Seed Supabase via « réservation » atomique (`update … where seeded=false`) | Évite les doublons si deux chargements partent en parallèle. |
| 11 | Contrastes légèrement renforcés vs maquette (gris #7C7C95 → #5A5A72, rouge #F5254A → #D6153A sur petits textes) | Exigé par l'audit axe WCAG 2.1 AA ; rendu visuel quasi identique. |
| 12 | Image plat en WebP + fallback PNG + illustration | Le PNG d'origine fait 700 Ko ; budget 150 Ko/image. |
| 13 | Wake Lock en mode cuisine | L'écran reste allumé pendant qu'on cuisine. |
| 14 | Base Vite relative (`./`) | Marche quel que soit le nom du repo GitHub. |
| 15 | Import en ligne via **proxy** : Supabase Edge Function `recipe-import` (prod) + middleware Vite `/api/recipe-import` (dev/preview/e2e), code commun `supabase/functions/_shared/recipeScraper.ts` | GitHub Pages est statique et Marmiton ne permet pas le CORS. Un seul code testé, exécuté par Deno et Node. Fonction réservée aux utilisateurs connectés (rôle JWT `authenticated`). |
| 16 | Recherche = parsing HTML Marmiton ; import = JSON-LD `schema.org/Recipe` | Le JSON-LD est publié par quasiment tous les sites de recettes (SEO Google) : un seul parseur couvre Marmiton, 750g, CuisineAZ… Regex plutôt que DOM : pas de dépendance, même code Deno/Node. |
| 17 | Garde-fou SSRF : http(s) publics, pas d'IP littérale ni de nom local, port standard, redirections revérifiées, 10 s / 3 Mo max | Le proxy accepte des URL saisies par l'utilisateur. |
| 18 | Ingrédients : un par ligne (virgules acceptées si une seule ligne) | Les ingrédients importés contiennent des virgules (« 1,5 l de lait »). |
| 19 | **Photo par recette** = URL https en base (`recipes.image_url`), pas de copie dans Supabase Storage | Choix validé : zéro quota/config en plus. Import : photo JSON-LD de la page (à défaut, vignette du résultat de recherche). |
| 20 | Recettes sans photo (départ, saisie manuelle) : **recherche Marmiton automatique par nom**, puis par 2 premiers ingrédients ; résultat persisté | Aucune clé API (proxy d'import existant). Une tentative par recette et par session, 2 recherches simultanées max, erreurs passagères non mémorisées. |
| 21 | Photo cassée (`onerror`) → nouvelle recherche en excluant l'URL, sinon illustration | Les liens tiers peuvent disparaître ; l'app se répare seule. |
| 22 | Vignettes redimensionnées par le CDN Marmiton (`_w{n}h{n}c1`, `srcset` 1x/2x/3x) ; cache SW `recipe-images` (CacheFirst, 150 entrées, 30 j) | 10 Ko au lieu de 70 Ko par carte ; photos visibles hors ligne. `referrerPolicy=no-referrer`. |
| 23 | `image_url` filtrée (https, ≤ 2048, sans identifiants) côté client **et** par contrainte SQL ; insert sans la colonne si absente | Données tierces affichées ; front déployable avant la migration SQL. |
| 24 | **Icône** = toque de chef blanche en tracés vectoriels sur dégradé rouge ; source `public/icon.svg` carrée pleine (sans coins arrondis), `favicon.svg` = même dessin arrondi ; PNG via `node scripts/gen-assets.mjs` ; lien `apple-touch-icon` versionné (`?v=2`) | iOS applique son propre masque (l'ancienne icône montrait un double arrondi) ; pas de texte = pas de dépendance à une police absente de sharp ; iOS garde l'ancienne icône en cache sans changement d'URL. |
| 25 | **Détection d'aliments sur photo** (frigo, placard, courses, ticket) : Edge Function `fridge-scan` → Claude `claude-opus-5-5` (vision, `effort: low`, sortie structurée JSON schema, `fallbacks: "default"`) ; code commun `_shared/fridgeScan.ts` + middleware Vite `/api/fridge-scan` | Aucun modèle embarqué fiable pour des aliments variés / tickets ; un LLM vision lit aussi les étiquettes et abréviations. Clé API côté serveur uniquement (secret Supabase). Sortie structurée = JSON toujours valide. Effort bas : perception, pas de raisonnement → rapide et ~1 ct/photo. |
| 26 | Photos **redimensionnées sur le téléphone** (1568 px max, JPEG 0,82, EXIF/GPS retirés), 4 max par analyse, non stockées | Upload rapide en 4G, coût réduit, vie privée. 1568 px = taille utile maximale pour la vision Claude. |
| 27 | **Revue obligatoire** avant ajout (cocher / renommer / changer de catégorie) ; doublons « déjà au frigo » décochés (`sameFood` : casse, accents, pluriel) ; insertion groupée `addFridgeItems` (1 requête) | La détection peut se tromper ; l'utilisateur garde la main. « Lait » ≠ « Laitue » (comparaison stricte, pas par inclusion). |
| 28 | Garde-fous coût : JWT `authenticated` exigé, limiteur 30 analyses/h/utilisateur (mémoire d'instance), corps ≤ ~27 Mo, validation base64/type/taille | Inscription ouverte → éviter l'emballement de la facture API. Limiteur en mémoire = borne simple ; quota exact = table SQL si besoin. |
| 29 | `_shared/fridgeScanContract.ts` sans dépendance, seul importé par l'app ; `@anthropic-ai/sdk` résolu par `fridge-scan/deno.json` (Deno) et npm (Node) | Le SDK ne doit jamais entrer dans le bundle navigateur (vérifié : budget JS inchangé). |
| 30 | Réserve sous la barre de nav = pseudo-élément `.page::after` (112 px + safe-area), pas `padding-bottom` ; `fieldset` en `min-width: 0` | Sur iPhone, « Ajouter la recette » restait caché sous la barre : certains Safari iOS ignorent le padding de fin d'un conteneur flex scrollable. Un `fieldset` prend par défaut la largeur min-content de son contenu : le bloc « Étapes » débordait à droite sur 393 px (iPhone 16). Test e2e de non-régression. |
| 31 | **Image des aliments du frigo = emoji Unicode** (≤ Emoji 14) choisi par mot-clé : `domain/foodIcons.ts` (`foodIcon(nom, catégorie)`), mots entiers via `foodKey` (accents, pluriel), mot-clé le plus long puis le premier ; sinon emoji de la catégorie. Composant `FoodIcon` décoratif (`aria-hidden`) dans les étiquettes du frigo et la revue du scan (suit les corrections en direct) | Zéro requête, zéro octet d'image, hors ligne, rendu natif iOS/Android ; une banque de photos (API tierce) coûterait réseau, quota et CSP pour un gain faible. « Pomme de terre » ≠ pomme, « Laitue » ≠ lait. |
| 32 | **Barre d'actions de la fiche recette dans le flux** (dernier enfant flex du cadre, fond plein + bordure), plus en `position: absolute` par-dessus la page ; page en `.pageWithBar` (réserve basse 24 px) ; « Planifier » sur fond blanc | Sur iPhone 16, les ingrédients défilaient sous le dégradé semi-transparent et le bouton outline transparent (et Safari iOS peut peindre la couche scrollable au-dessus). La zone de défilement s'arrête désormais au bord de la barre : aucun chevauchement possible. Test e2e (393×852, scroll milieu/fin, `elementFromPoint`). |
| 33 | **Nombre de personnes** = entier 1–50 par recette (`recipes.servings`, défaut 4) + **taille du foyer** par profil (`profiles.household`, défaut 2). Lecture du `recipeYield` dans `_shared/servings.ts` (sans dépendance, importé par l'Edge Function et l'app) : nombre seul ou suivi d'une unité de convives (personnes, parts, portions, couverts…), plage → borne basse ; « 1 gâteau », « 12 crêpes » → `null` (reste écrit dans la description) | Un rendement en pièces n'est pas une base de calcul par personne. Un seul parseur testé pour l'import et pour relire le texte renvoyé par une ancienne Edge Function (`servingsCount` absent). |
| 34 | **Recalcul à l'affichage seulement** (`domain/servings.ts`, `scaleIngredient`) : seule la quantité de tête est modifiée (ou après « Libellé : ») ; entiers, décimales FR, `1/2`, `½`, `1 ½`, plages `2-3` / `2 à 3` ; arrondi cuisine (≥ 100 → à 5 près, ≥ 10 → entier, sinon fraction usuelle ¼ ⅓ ½ ⅔ ¾ ou décimale si l'original l'était) ; le frigo est comparé au texte d'origine | Texte libre importé : on ne réécrit jamais la recette (aller-retour sans perte). « 1 boîte de 400 g » → « 2 boîte de 400 g » (pas d'accord du nom : le français est trop irrégulier pour le deviner sans risque). |
| 35 | Fiche : s'ouvre **pour le foyer**, stepper − / + (`Stepper` dans `src/ui`, `role=group`, valeur `aria-live`), note « Quantités recalculées · recette prévue pour N » + « Revenir à N » seulement si une quantité change | Les recettes de départ n'ont pas de quantités : pas de note inutile. |
| 36 | Colonnes optionnelles (`image_url`, `servings`, `household`) : écriture réessayée **sans la colonne** si PostgREST la dit inconnue (message contenant « column ») ; lecture du profil en `select('*')` | Front déployable avant la migration SQL ; une violation de contrainte reste une vraie erreur (non masquée). |
| 37 | **Appui long sur une carte de l'accueil = sélection** (500 ms, annulé si le doigt bouge de plus de 10 px). Hook `useLongPress` (`components/hooks.ts`) : événements pointeur + `contextmenu` (clic droit, touche Menu / Maj+F10, appui long Android) ; le clic émis au relâchement est annulé en phase de capture, sauf clic clavier (`detail === 0`). CSS `-webkit-touch-callout: none` + `user-select: none` sur la carte | Geste natif attendu sur mobile (Google Photos, Gmail). Sans le callout désactivé, iOS ouvre l'aperçu du lien ; sans l'annulation du clic, le relâchement ouvrirait la recette ou décocherait la carte. Le menu contextuel donne un accès clavier / souris. |
| 38 | **Mode sélection = au moins une recette cochée** (multi-sélection) : le lien de la carte devient un bouton `aria-pressed`, le cœur une pastille ; barre d'actions contextuelle **en haut** (par-dessus l'en-tête, hors défilement) : Annuler · « N sélectionnée(s) » · Modifier (une seule recette) · Supprimer, en **icônes** 44 px avec libellés accessibles. Échap, « Annuler », décocher la dernière carte ou changer de filtre / recherche quittent la sélection ; le focus reste sur la carte à l'origine | En bas, la barre se battait avec la navigation et le bouton « + » qui dépasse. Libellés texte + compteur ne tiennent pas sur 393 px. Changer de filtre vide la sélection : on ne supprime jamais une recette qu'on ne voit plus. |
| 39 | **Suppression confirmée** (bottom sheet : « Supprimer définitivement » / « Annuler », sous-titre « retirée(s) du planning » si un repas planifié est concerné, sinon « irréversible »), optimiste avec retour arrière ; `deleteRecipes` en une requête (`delete … in (ids)`), favoris et créneaux du planning supprimés par `on delete cascade` (déjà dans le schéma) et retirés localement (`withoutRecipes`) | Action destructrice sans corbeille : une confirmation suffit (pas d'annulation différée à maintenir). Aucune migration SQL : RLS `for all` et cascades existaient déjà. |
| 40 | **Modification** = route `#/recipe/:id/edit`, même formulaire que « Nouvelle recette » (`RecipeFields`) sur un store de formulaire **propre à l'écran** (`createRecipeFormStore`, `recipeToForm`) ; temps, niveau, coût et photo conservés ; `updateRecipe` optimiste. Supabase : `update … select('id')`, 0 ligne → « Recette introuvable » ; `image_url` toujours envoyée (même `null`), colonnes optionnelles retirées si la base n'est pas migrée | Le brouillon de création (conservé pendant l'import) n'est jamais écrasé. Sans `select`, une recette supprimée sur un autre appareil serait « enregistrée » sans erreur. |
| 41 | **Planning daté** : table `planned_meals(user_id, meal_date date, meal 0-1, recipe_id)`, PK `(user_id, meal_date, meal)`, index sur `recipe_id` (cascade). Clé du store `AAAA-MM-JJ:repas` (`planKey`). Ancienne table `plan_entries` gardée (anciens clients en cache) ; `schema.sql` y **déplace** son contenu (`delete … returning` → `insert`) vers la semaine en cours, heure de Paris : ré-exécuter le script ne déplace rien deux fois | Une semaine type ne permet pas de préparer la semaine suivante. Nouvelle table plutôt que changer la PK de l'ancienne : aucun client, ancien ou nouveau, n'écrit dans un format qu'il ne comprend pas. |
| 42 | **Front déployable avant la migration** : si `planned_meals` est inconnue (`PGRST205` / `42P01` / « could not find the table »), lecture de `plan_entries` affichée comme la semaine en cours et écritures limitées à cette semaine (sinon « Mettez à jour la base… ») ; toute autre erreur reste une erreur. Mode local : anciennes clés `jour-repas` converties à la lecture (`datedPlan`) | Même principe que les colonnes optionnelles (ADR 36) : le déploiement Pages est automatique, la migration SQL est manuelle. |
| 43 | **Dates = chaînes locales `AAAA-MM-JJ`**, calculs via `Date.UTC` (`domain/calendar.ts`), libellés français écrits à la main (pas d'`Intl`) | `toISOString()` décale d'un jour le soir en France ; l'arithmétique en ms sur l'heure locale casse aux changements d'heure. Libellés déterministes quel que soit l'ICU du navigateur / de Node. |
| 44 | **Navigation semaine par semaine** (`WeekNav` : ‹ « Semaine du 23 au 29 nov. » ›, `aria-live`), puces « Lun 23 » ; **horizon = semaine en cours + 3** (`PLAN_WEEKS_AHEAD`) ; **historique sans limite** en arrière (jours passés atténués, toujours modifiables) ; « Aujourd'hui » hors de la semaine en cours ; changer de semaine garde le jour de la semaine. Flèches aux bornes en `aria-disabled` (pas `disabled`) | Choix validés. 4 semaines couvrent un mois de courses sans liste infinie. `disabled` ferait perdre le focus clavier au moment où l'on atteint la borne. |
| 45 | **« Planifier » (fiche)** : même `WeekNav` dans la feuille (semaine stockée dans `sheet.week`), créneaux à partir d'aujourd'hui seulement, « déjà prévu » si la recette y est ; toast « Ajouté au planning · lundi 23 nov. midi » **seulement si l'écriture a réussi** (`setPlanEntry` renvoie un booléen). Accueil = repas de la semaine en cours, Profil = repas à venir | Avec 56 créneaux, une liste unique serait illisible ; planifier dans le passé n'a pas de sens depuis la fiche (reste possible depuis le planning). Le toast mentionne la date : on vérifie d'un coup d'œil la bonne semaine. |
| 46 | **Feuille du bas fermée au doigt** : glisser vers le bas au-delà de 80 px, ou coup de doigt rapide (> 0,5 px/ms), la ferme ; sinon elle revient en place. Hook `useSwipeToClose` (`components/hooks.ts`), écouteurs tactiles natifs **non passifs** sur la feuille ; depuis la liste (`data-sheet-scroll`), le geste ne tire la feuille que si la liste est en haut, sinon elle défile ; `overscroll-behavior: contain`. Le clic est annulé au-delà de 10 px de glissement | Geste attendu sur iOS / Android : seul le fond permettait de fermer. Écouteurs React = passifs, `preventDefault` y est ignoré (rebond de la liste, clic sur le plat sous le doigt). |
| 47 | **Vignette de la recette** (44 px, `RecipeImage`) dans le choix du plat d'un créneau, via `SheetItem.media` (décorative, `alt=""` : le nom reste le libellé accessible) | Reconnaissance visuelle plus rapide qu'un nom seul ; même photo que l'accueil, cherchée automatiquement si absente. |
| 48 | **Score frigo indexé** : `WeakMap` frigo → noms normalisés + réponses par ingrédient (`hasIngredient`), textes d'ingrédients normalisés une fois (cache borné 5000), nom normalisé par objet recette (`WeakMap`), favoris en `Set` ; `foodIcon` mémorisé par nom (borné 2000). Les tableaux du store ne sont **jamais mutés** (nouveau tableau à chaque modification) | Le calcul naïf normalisait chaque aliment pour chaque ingrédient de chaque recette, à chaque rendu : 210 000 normalisations pour classer 1000 recettes, 61 ms pour l'accueil à 500 recettes. Désormais une normalisation par texte, 0 au re-rendu (0,19 ms). Une clé par identité de tableau suppose l'immutabilité, déjà garantie par Zustand. |
| 49 | **Mémoïsation manuelle et ciblée** (pas de React Compiler) : `React.memo` sur `DishCard`, `RecipeImage`, `FridgeTag`, `StepRow`, `SheetHost`, `Toast`, `FridgeScan` ; callbacks stables qui reçoivent l'id (`onFav(id)`…) ; données dérivées en `useMemo` (scores par recette, `Set` d'ids, groupes du frigo, compteurs du profil) ; état local déplacé au plus près (`AddFoodForm`) ; `SheetHost` abonné aux recettes / frigo / planning **seulement feuille ouverte** ; `useDeferredValue` sur la recherche et l'onglet de l'accueil. Pas de mémo sur les petits composants du DS (Button, Badge…) | Choix validé : explicite, sans dépendance ni passage Babel. Mémoïser partout coûte (comparaisons, lisibilité) ; on cible les listes. Un objet passé en prop doit être stable (`PLATE_SHADOW`). Pas de découpage du bundle (choix validé) : Lighthouse à 100, gain ~8 Ko pour des états de chargement en plus. |
| 50 | **Tests de perf en 4 niveaux** : (1) nombre de rendus (`src/perf/*Renders.test.tsx`, sondes `vi.mock` sur `RecipeImage` / `DishImage` / `FoodIcon`) ; (2) budget de calcul (`complexity.test.ts`, compte `String.prototype.normalize`) ; (3) benchmarks informatifs `npm run bench` (API `bench` de Vitest 5 = fixture de test, implémentation d'origine en référence) ; (4) e2e `npm run e2e:perf` (projet Playwright `perf`, 1 worker, CPU ×4, 300 recettes, Event Timing API = INP, seuil 200 ms) dans le job CI « Performance » | (1)(2) déterministes, bloquants en CI, insensibles à la machine. (3) sans seuil : trop variable. (4) mesure réelle, isolée pour ne pas être faussée par les tests parallèles. |
| 51 | **Vidéo par étape (mode cuisine) = recherche YouTube automatique** via Edge Function `step-videos` (code commun `_shared/stepVideos.ts`, middleware Vite `/api/step-videos`) : YouTube Data API v3 en `fetch` (`type=video`, `videoEmbeddable`, `videoSyndicated`, `safeSearch=strict`, `relevanceLanguage=fr`, `regionCode=FR`), 5 résultats par étape, **jamais la même vidéo pour deux étapes** (choix dans l'ordre des étapes) | Choix validé (plutôt qu'une liste de techniques choisies à la main ou des clips d'illustration) : couvre toutes les recettes, importées comprises. Les recettes n'ont pas de vidéo par étape (Marmiton : au mieux une par recette, dans le JSON-LD). |
| 52 | **Requêtes tirées du texte par défaut, sans IA** (`fallbackQuery`) : première proposition de l'étape, sans quantités, mots vides ni élisions, 6 mots au plus, suivis du nom du plat ; aucune recherche si l'étape commence par un verbe sans geste (servez, laissez, goûtez, réservez…) ou compte moins de 2 mots. **Option payante** `STEP_VIDEOS_CLAUDE=1` : requêtes formulées par Claude (`_shared/stepVideoQueries.ts`, `claude-opus-5-5`, `effort: low`, sortie structurée, `fallbacks: "default"`), repli sur le texte en cas d'échec | Choix validé : pas de coût d'API par défaut (un appel Claude par recette non encore en cache). YouTube cherche par mots-clés : retirer les mots vides garde les gestes et ingrédients. Seul `stepVideoQueries.ts` importe le SDK (jamais dans le bundle : vérifié). |
| 53 | **Cache partagé** `step_videos_cache(key sha256, video jsonb, created_at)` : clé = SHA-256 de recette + étape normalisées (casse, accents, espaces), vidéo gardée 30 j, « aucune vidéo » 7 j ; lu / écrit en PostgREST avec la clé `service_role` (RLS sans politique, droits retirés à anon / authenticated) ; table absente = sans cache. Échec YouTube (quota épuisé…) : `partial: true`, rien n'est mis en cache, ni côté serveur ni côté client. Client : une requête par recette et par session (`StepVideoFinder`), vidéos revérifiées (id de 11 caractères, il finit dans une URL d'iframe) | Quota gratuit ≈ 100 recherches / jour : les recettes de départ, identiques pour tous, ne coûtent qu'une fois. Une clé courte évite les URL PostgREST géantes et l'échappement de `in.(…)`. |
| 54 | **Affichage = miniature, lecture au toucher** (`StepVideo`, `<figure>` + légende titre / chaîne · YouTube) : aucun lecteur ni cookie avant le toucher ; lecteur `youtube-nocookie.com/embed/…?autoplay=1&playsinline=1&rel=0`, `referrerPolicy=strict-origin-when-cross-origin` ; remonté par étape (`key`) : changer d'étape arrête la vidéo ; miniature de l'étape suivante préchargée ; squelette 16:9 pendant la recherche ; service indisponible ou étape sans vidéo → rien. Corps du mode cuisine défilable (`.cookBody`), étape > 110 caractères en 26 px. Miniatures en cache SW à part (`video-thumbnails`, 60 entrées, 7 j) | Choix validés (mode cuisine seulement, lecture au toucher). Économise la 4G et la batterie, rien ne démarre par surprise. `playsinline` évite le plein écran forcé sur iPhone ; YouTube refuse la lecture intégrée sans référent (erreur 153). Cache à part : les miniatures n'évincent pas les photos des recettes. |
| 55 | E2E : `/api/step-videos` simulé **sur le contexte** (503 par défaut, `stubStepVideos`) ; le test vidéo bloque le service worker (`serviceWorkers: 'block'`) | Une fois le SW actif, `page.route` ne voit plus la requête, et le corps d'un POST passé par le SW n'est pas lisible par Playwright (le test restait bloqué au hasard). Les parcours n'appellent jamais YouTube ni Claude, même avec des clés dans `.env.local`. |
| 56 | **Historique** (`#/planning/history`, ouvert depuis le bas du planning) : repas d'avant aujourd'hui groupés par semaine, la plus récente en haut (`mealHistory`), année affichée si ce n'est pas celle en cours ; toucher un plat ouvre la fiche, « Planifier » ouvre la feuille existante. 12 semaines, puis « Semaines plus anciennes » (le focus suit) ; défilement et semaines dépliées retrouvés au retour d'une fiche (par `location.key`, en mémoire). Recette supprimée = retirée de l'historique (inchangé) | Choix validés. L'historique n'avait pas de limite, mais se parcourait semaine par semaine et jour par jour : impossible de s'en inspirer d'un coup d'œil. Aucune migration SQL. |
| 57 | **Planning chargé par pages de 1000** (`PLAN_PAGE`, trié par date décroissante puis repas) jusqu'à une page incomplète | PostgREST tronque à 1000 lignes **sans erreur** : au-delà de 71 semaines complètes, des repas (passés ou à venir) auraient disparu. |
| 58 | **Recherche dans le choix du plat** (`SheetSearch`, feuille « Choisir » / « Changer ») : sur le **nom**, même règle que l'accueil (`filterRecipes`) ; pas de focus automatique ; recherche vidée à chaque ouverture (liée à l'objet `sheet`) ; « Retirer ce repas » masqué pendant la recherche ; Entrée replie le clavier, Échap efface puis ferme ; nombre de résultats annoncé (`aria-live`). Feuille à **hauteur fixe** (88 %) et hauteur du clavier réservée en bas (`useKeyboardInset`, `visualViewport`) | Parcourir toutes les recettes une à une ne tient pas au-delà de quelques-unes. Ancrée en bas, une feuille qui rétrécit avec les résultats ferait descendre le champ sous le clavier ; iOS et Android recouvrent la page sans la redimensionner. |
| 59 | **Barre d'état iPhone (appli sur l'écran d'accueil) = couleur du haut de l'écran affiché** : `useStatusBar` (`components/statusBar.ts`) met à jour ensemble `theme-color` et le fond de `html` / `body` (`--app-chrome`) : clair par défaut, sombre (splash, mode cuisine), assombri sous une feuille ; la dernière demande gagne. Halos estompés en haut sur téléphone (`--status-fade-*`), barre de sélection en `--gray-50`, `background_color` du manifest = `theme_color`. Style `default` conservé | iOS 15-18 lit `theme-color` ; iOS 26 l'ignorerait pour le fond de `body` (retours de développeurs, pas de doc Apple), qui valait `#e2e2ec` contre `#f7f7fb` pour les écrans. `black-translucent` : heure et batterie toujours blanches, illisibles sur nos écrans clairs. Test E2E sur les pixels du bord haut. |
| 60 | **Rappels = Web Push** (iOS ≥ 16.4, appli sur l'écran d'accueil), une heure par repas, rien si le créneau est vide. **pg_cron chaque minute → SQL local `due_reminders` → `pg_net` vers l'Edge Function `meal-reminders` seulement s'il y a un rappel dû**. Fenêtre de rattrapage 15 min ; réservation atomique (`reminder_log`, clé jour + repas + heure : changer l'heure redonne un rappel), rendue si aucun appareil n'a pu être joint | Choix validés. Une PWA fermée ne peut pas programmer de notification locale : il faut un serveur. Filtrer en SQL évite ~43 000 appels de fonction par mois. Jamais de doublon, un échec passager est retenté. |
| 61 | **Heure locale au fuseau de l'utilisateur** (`reminder_settings.time_zone`, rafraîchi au démarrage), calculée en SQL (`at time zone`) ; fuseau inconnu refusé par un trigger | Heure d'été et voyages sans code ; un seul fuseau invalide ferait échouer les rappels de tous. |
| 62 | **Web Push écrit en WebCrypto** (`_shared/webPush.ts` : RFC 8291 + VAPID RFC 8292), sans dépendance, vérifié sur le vecteur officiel de la RFC. Destinations limitées aux services de push connus (code **et** contrainte SQL), redirections non suivies | Même code Deno / Node, testable sans réseau. L'adresse d'envoi vient du client : sans liste fermée, le serveur pourrait être dirigé vers une adresse interne (SSRF). |
| 63 | `meal-reminders` et `today-widget` déployées **`--no-verify-jwt`** : elles contrôlent elles-mêmes `x-cron-secret` (temps constant), le jeton utilisateur (Supabase Auth) ou le jeton du widget | pg_cron et Scriptable n'ont pas de JWT. `jwt.ts` (signature non vérifiée) n'y est donc **pas** utilisable. |
| 64 | **Abonnement lié à un seul compte** : RPC `save_push_subscription` (l'appareil change de propriétaire, 10 par compte), désabonnement à la déconnexion (avant la fin de session, 3 s max), réabonnement au démarrage (`sync`), abonnements expirés (404 / 410) supprimés | Téléphone partagé : on ne reçoit jamais les repas d'un autre. iOS peut renouveler un abonnement sans prévenir. |
| 65 | `public/push-sw.js` ajouté au service worker généré (`workbox.importScripts`) ; toujours une notification, même si le contenu est illisible ; ouvre seulement des routes connues | Garde `generateSW`. iOS retire l'autorisation après des push silencieux. |
| 66 | **Widget = script Scriptable** (iPhone) : une PWA ne peut pas fournir de widget. Jeton 256 bits propre au widget, en en-tête, **seule l'empreinte SHA-256 est en base**, révocable, lecture des repas à ± 1 jour seulement ; script affiché une fois ; dernière réponse du jour gardée hors réseau | Choix validé. Limite iOS : toucher le widget ouvre **Safari**, pas l'appli installée (s'y connecter une fois) ; iOS décide du moment du rafraîchissement. |
| 67 | **SQL testé dans un vrai Postgres** (PGlite, `supabase/tests`) avec rôles, privilèges par défaut et `auth.uid()` de Supabase | Fuseaux, RLS et droits ne se simulent pas. |
| 68 | **`VAPID_SUBJECT` validé côté serveur** (`vapidSubject`), repli sur l'URL du projet Supabase ; `npm run vapid` remplit lui-même contact et projet (dépôt git, projet lié). Erreur du test selon la cause : abonnement expiré (404 / 410), serveur mal configuré (401 / 403), service indisponible | La valeur d'exemple `https://<ton-user>.github.io/<repo>/` était en production : Apple répondait 403 `BadJwtToken` à tous les envois, et l'appli accusait à tort le téléphone. |
| 69 | **Toast borné à l'écran** (16 px de marge, retour à la ligne) et affiché 60 ms par caractère (1,8 s au moins) | `white-space: nowrap` : un message long débordait et disparaissait avant d'être lu. |
| 70 | **Fiche depuis le planning** : vignette + nom d'un repas prévu = lien vers `#/recipe/:id` (« Changer » reste un bouton à part, jamais imbriqué). **Jour affiché gardé dans l'état de l'historique** (`location.state.date`, `replace` à chaque changement de jour) : retrouvé au retour d'une fiche ou d'un import, et après rechargement ; la barre du bas et « Aujourd'hui » repartent du jour courant | Sans ça, revenir d'une fiche ramenait toujours à aujourd'hui. L'état d'historique plutôt qu'une `Map` par `location.key` (Historique) : l'entrée initiale du routeur a toujours la clé `default`, et l'écran d'enregistrement doit pouvoir rouvrir le planning sur le jour du créneau. Une PWA relancée part d'un historique vide : pas de jour périmé. |
| 71 | **Importer depuis le choix du plat** (choix validés : formulaire à vérifier, action toujours en bas de liste) : « Importer une recette » / « Importer « risotto » » en pied de feuille (`footer`, hors résultats : « Aucune recette » reste affiché). Créneau et recherche passés par l'état de navigation (`ImportFromPlanState`, relu et validé par `readPlanTarget`) → écran d'import (recherche pré-remplie, créneau rappelé) → formulaire « Nouvelle recette » pré-rempli (`replace`), bandeau « Pour le planning · … » retirable, bouton « Ajouter et planifier » → recette créée **puis** `setPlanEntry`, retour à l'entrée du planning (`navigate(-1)`, repli avec le jour), toast « Recette ajoutée au planning · samedi 21 nov. soir ». Échec de la planification : recette gardée, erreur du store affichée (pas écrasée) | Une recette importée se relit avant d'être enregistrée (même règle que l'import existant). Revenir en arrière plutôt que pousser `/planning` : pas de doublon dans l'historique (bouton retour Android). Aucune migration SQL, aucune nouvelle route. |

## Fiche et import depuis le planning (terminé le 2026-12-05)

Choix validés : formulaire à vérifier après l'import, action d'import toujours en bas de la liste. Détails : ADR 70-71.

- [x] Planning : vignette et nom d'un repas prévu ouvrent la fiche ; jour affiché retrouvé au retour (état d'historique)
- [x] Feuille « Choisir » : « Importer une recette » / « Importer « … » » en pied de liste
- [x] Import → formulaire pré-rempli avec le créneau (bandeau retirable) → « Ajouter et planifier »
- [x] Tests : 4 unitaires (`planTarget`), 12 d'écran, 2 parcours E2E iPhone + Android (retour navigateur, import, axe)

## Rappels de repas et widget (code terminé le 2026-11-30)

Détails : ADR 60-67. Mise en service : voir « Actions manuelles ».

- [x] SQL : `reminder_settings`, `push_subscriptions`, `reminder_log`, `widget_tokens`, fonctions, RLS ; `reminders-cron.sql`
- [x] Serveur : `webPush.ts`, `mealReminders.ts`, `todayWidget.ts`, Edge Functions, déploiement CI, `npm run vapid`
- [x] App : écran « Rappels et widget » (Profil), interrupteurs, heures, notification de test, script du widget
- [x] Tests : SQL (PGlite), chiffrement (RFC), serveur, service worker, script du widget exécuté, écran, E2E (push réel via CDP, axe)
- [x] Notification de test reçue sur un vrai iPhone (2026-11-30, après ADR 68)
- [ ] À vérifier sur un vrai iPhone : rappel automatique à l'heure d'un repas (pg_cron), widget affiché

## Vidéos du mode cuisine (terminé le 2026-11-20)

Choix validés : recherche YouTube automatique, miniature lue au toucher, mode cuisine seulement. Détails : ADR 51-55.

- [x] Contrat sans dépendance (`_shared/stepVideosContract.ts`) : `StepVideo`, bornes, URL de miniature et de lecteur
- [x] Serveur commun (`_shared/stepVideos.ts`) : validation, clé de cache SHA-256, recherche YouTube, sans doublon,
      réponse partielle, caches mémoire / PostgREST ; requêtes tirées du texte (défaut, gratuit), Claude en option
      (`STEP_VIDEOS_CLAUDE=1`, `stepVideoQueries.ts`)
- [x] Edge Function `step-videos` (JWT `authenticated`, 60 recettes/h/utilisateur) + middleware Vite + déploiement CI
- [x] SQL : table `step_videos_cache` (RLS sans politique)
- [x] Client `StepVideoFinder` (cache de session, réponse revérifiée), dépendance du store
- [x] UI : composant `StepVideo`, mode cuisine défilable, préchargement de la miniature suivante, cache SW des miniatures
- [x] Tests : 36 unitaires (serveur, Claude simulé, client, écran) + E2E iPhone / Android (lecteur simulé, 16:9, axe), doc

## Performance (terminé le 2026-11-20)

Choix validés : mémoïsation manuelle ciblée (pas de React Compiler), un seul bundle, 4 niveaux de tests de perf.
Détails : ADR 48-50.

- [x] Mesure de l'existant avant toute modification (tests de rendus / complexité écrits d'abord, en échec)
- [x] Domaine : index du frigo, caches de normalisation, `Set` des favoris, `foodIcon` mémorisé
- [x] Accueil : cartes mémoïsées, scores en `useMemo`, callbacks stables, recherche / onglet différés
- [x] Fiche, planning, profil, suggestions : dérivés en `useMemo`, `RecipeImage` mémoïsé
- [x] Frigo : formulaire isolé (`AddFoodForm`), étiquettes et scan photo mémoïsés ; formulaire de recette : étapes mémoïsées
- [x] Feuille partagée et toast : ignorent la navigation, feuille fermée non abonnée aux données
- [x] Tests : 25 tests de rendus / complexité, benchmarks, e2e de réactivité branché en CI

| Mesure | Avant | Après |
|---|---|---|
| Normalisations pour classer 1000 recettes (100 aliments) | 210 480 | ≤ 300 (0 au re-rendu) |
| Accueil, classement + scores, 500 recettes (bench) | 54-61 ms | 0,17 ms (0,40 ms frigo modifié) |
| Recherche favoris, 1000 recettes (bench) | 1,05 ms | 0,04 ms |
| Cartes redessinées par favori / repas planifié / frappe | toutes | 1 / 0 / 0 |
| Interaction la plus lente, accueil, 300 recettes, CPU ×4 | 232 ms | 48 ms |
| Interaction la plus lente, frigo (saisie + ajout), CPU ×4 | 280 ms | 48 ms |
| JS initial (gzip) | 111,4 KiB | 112,0 KiB |

## Barre d'état sur iPhone (terminé le 2026-11-30)

Détails : ADR 59.

- [x] Couleur suivie par écran (clair, sombre, feuille ouverte), dégradés raccordés, écran de lancement clair
- [x] Tests : 8 unitaires, 4 E2E (pixels du bord haut comparés à `theme-color` et au fond de `body`)
- [ ] À vérifier sur un vrai iPhone après déploiement (supprimer puis rajouter le raccourci : iOS garde l'ancien manifest)

## Recherche dans le choix du plat (terminé le 2026-11-30)

Détails : ADR 58.

- [x] Champ de recherche dans la feuille « Choisir » du planning (liste mémoïsée, filtre différé)
- [x] Feuille à hauteur fixe, hauteur du clavier virtuel réservée
- [x] Tests : 9 d'écran, 1 de rendus, 1 parcours E2E (393 px, clavier simulé, axe), 1 E2E de réactivité (300 recettes)

## Historique des repas (terminé le 2026-11-30)

Choix validés : liste par semaine, fiche + bouton « Planifier », recettes supprimées non conservées. Détails : ADR 56-57.
Les repas ne sont datés que depuis la semaine du 16 nov. 2026 : rien à récupérer avant, l'historique s'allonge avec le temps.

- [x] Domaine : `mealHistory`, `weekLabel(semaine, aujourd'hui)` avec l'année
- [x] Supabase : lecture du planning par pages
- [x] UI : écran Historique, entrée au bas du planning
- [x] Tests unitaires + E2E (393 px sans débordement, retour au même défilement, axe)

## Planning sur plusieurs semaines (terminé le 2026-11-20)

Choix validés : navigation semaine par semaine, 4 semaines planifiables (en cours + 3), historique consultable,
ancienne semaine type migrée vers la semaine en cours. Détails : ADR 41-45.

- [x] Domaine : `calendar.ts` (dates locales, semaines du lundi, horizon, libellés FR), `planKey(date, repas)`,
      `plannedCount` par dates, `upcomingCount`, `datedPlan` (conversion de la semaine type)
- [x] SQL : table `planned_meals` + RLS + index, migration idempotente depuis `plan_entries`
- [x] Repos : Supabase (table datée, repli tant que la migration n'est pas passée), local (anciennes données converties)
- [x] Store : `setPlanEntry(date, …)` → booléen ; sheet `pick` datée, sheet `plan` avec semaine
- [x] UI : `WeekNav`, écran Planning (puces datées, aujourd'hui, jours passés, « Aujourd'hui »), feuille « Planifier »
      par semaine ; puces resserrées (gap 6 px) : les 7 jours tiennent sur 393 px sans défilement
- [x] Tests unitaires (dates, changement d'heure, migration, repli Supabase, écrans à date figée) + E2E (`page.clock`), doc

## Nombre de personnes (terminé le 2026-11-18)

Choix validés : stepper − / + sur la fiche avec **recalcul des quantités affichées** (rien n'est
réécrit en base), **taille du foyer** dans le Profil (valeur de départ du formulaire et de la fiche),
pas de nombre de personnes par repas du planning (piste V2). Détails : ADR 33-36.

- [x] `_shared/servings.ts` : bornes 1–50, `parseServings` (« 4 personnes », « 4-6 parts », 6, tableau…) partagé Deno / navigateur
- [x] Import : `servingsCount` dans `ImportedRecipe` (Marmiton, 750g, tout JSON-LD) ; « Pour N personnes » retiré de la description
- [x] Client tolérant à l'ancienne Edge Function (`servingsCount` absent → `parseServings(servings)`)
- [x] Domaine : `Recipe.servings`, `Profile.household`, `scaleIngredient` (entiers, décimales, fractions, ½, plages, « Farine : 200 g »)
- [x] SQL : `recipes.servings`, `profiles.household` (+ migration idempotente) ; front tolérant tant que la migration n'est pas passée
- [x] Repos Supabase / local (anciennes données sans champ → valeurs par défaut)
- [x] UI : composant `Stepper`, fiche (stepper + quantités recalculées), formulaire, Profil
- [x] Tests unitaires + E2E, doc

## Supprimer / modifier une recette (terminé le 2026-11-18)

Choix : appui long sur une carte de l'accueil pour la sélectionner (multi-sélection), barre d'actions
contextuelle (Modifier si une seule recette, Supprimer avec confirmation). Détails : ADR 37-40.

- [x] Repository : `updateRecipe`, `deleteRecipes` (local + Supabase, cascade SQL existante, aucune migration)
- [x] Store : `updateRecipe` / `deleteRecipes` optimistes (`optimistic` renvoie désormais un booléen) ;
      « Profil mis à jour » n'est plus affiché quand l'enregistrement du profil échoue
- [x] Hook `useLongPress` (pointeur + menu contextuel, clic de relâchement annulé)
- [x] Accueil : mode sélection, barre d'actions, confirmation ; écran « Modifier la recette » (`RecipeFields` partagé)
- [x] Tests unitaires (domaine, repos, store, écrans) + E2E (vrai appui long tactile via CDP, axe), doc
- [x] Correctif : en mode sélection, le `<button>` posé sur la carte gardait le fond natif (`buttonface`) et masquait
      l'image (Chromium) ; styles natifs remis à zéro dans `.dishCardLink`, E2E vérifie le fond transparent
- [x] Correctif iPhone : l'appui long sur la carte ouvrait l'aperçu de lien de Safari (`-webkit-touch-callout`
      ne l'empêche pas sur un `<a href>`). La carte n'a plus de `href` : élément `role="link"` focusable qui
      ouvre la fiche au clic et à Entrée (on perd « ouvrir dans un onglet », sans intérêt dans la PWA)
- [x] Correctif : ouvrir la confirmation de suppression faisait remonter tout l'écran (barre de nav comprise),
      qui ne redescendait pas à la fermeture. Le `focus()` de `BottomSheet`, posé pendant que la feuille est encore
      hors écran, faisait défiler `.frame`. Correctif : `focus({ preventScroll: true })` + `.frame` en `overflow: clip`

## Tests

- **Unitaires** : Vitest + Testing Library (`npm test`). Domaine, store, composants UI, écrans.
- **E2E** : Playwright, viewport iPhone (`npm run e2e`), en mode `local` (pas de réseau ; API d'import simulée par `page.route`).
- **E2E live** (`npm run e2e:live`) : import sur vraies pages Marmiton / 750g via le middleware Vite (recherche, pagination, lien collé, page sans recette, axe, contrat API, SSRF). Job CI non bloquant.
- **Performance** : Lighthouse CI (`npm run perf`) avec budgets (perf ≥ 0.9, a11y ≥ 0.9, LCP < 2.5 s, CLS < 0.1)
  + budget de taille de bundle (`npm run size`) + tests de rendus et de complexité (`src/perf`, dans `npm test`)
  + benchmarks (`npm run bench`) + réactivité e2e (`npm run e2e:perf`, interactions < 200 ms à CPU ×4). Voir ADR 50.
- **CI** GitHub Actions : lint → typecheck → unit → build → e2e → lighthouse → déploiement Pages.

## Modèle de données (Supabase)

Voir `supabase/schema.sql`. Toutes les tables ont `user_id` + RLS `auth.uid() = user_id`.

- `profiles(id, name, email, seeded, household 1-50)`
- `recipes(id, user_id, name, category, price, time_min, level, description, ingredients text[], steps text[], servings 1-50, image_url, created_at)`
- `favorites(user_id, recipe_id)`
- `fridge_items(id, user_id, name, category, created_at)`
- `planned_meals(user_id, meal_date, meal 0-1, recipe_id)` — PK (user_id, meal_date, meal)
- `plan_entries(user_id, day 0-6, meal 0-1, recipe_id)` — ancienne semaine type, vidée par la migration (gardée pour les anciens clients)
- `reminder_settings(user_id, lunch_on, lunch_at, dinner_on, dinner_at, time_zone)` — heures des rappels
- `push_subscriptions(endpoint, user_id, p256dh, auth)` — appareils abonnés ; `reminder_log` — rappels envoyés (serveur seulement)
- `widget_tokens(user_id, token_hash)` — empreinte du jeton du widget
- `step_videos_cache(key, video, created_at)` — cache partagé des vidéos du mode cuisine, **sans `user_id`** : réservé à l'Edge Function (`service_role`), invisible des clients

Au premier login, les 8 recettes de la maquette sont insérées pour l'utilisateur (`profiles.seeded`).

## Écrans (maquette → route)

| Écran | Route | Statut |
|-------|-------|--------|
| Splash | `#/` (si non connecté) | ☑ |
| Auth (connexion / inscription) | `#/auth` | ☑ |
| Accueil | `#/home` | ☑ |
| Détail recette | `#/recipe/:id` | ☑ |
| Modifier la recette (appui long › Modifier) | `#/recipe/:id/edit` | ☑ |
| Mode cuisine (+ vidéo YouTube par étape) | `#/recipe/:id/cook` | ☑ |
| Planning | `#/planning` | ☑ |
| Historique des repas | `#/planning/history` | ☑ |
| Frigo | `#/fridge` | ☑ |
| Frigo › Remplir avec une photo (scan + revue) | `#/fridge` | ☑ |
| Suggestions | `#/suggestions` | ☑ |
| Nouvelle recette | `#/add` | ☑ |
| Importer (recherche Marmiton + lien) | `#/add/import` | ☑ |
| Profil | `#/profile` | ☑ |
| Rappels et widget | `#/profile/reminders` | ☑ |
| Bottom sheet + toast | global | ☑ |

## Étapes

1. ☑ Scaffold Vite/TS, lint, Vitest, Playwright, PWA
2. ☑ Tokens + composants UI
3. ☑ Domaine (score, suggestions, planning) + tests
4. ☑ Repository local + Supabase, store Zustand + tests
5. ☑ Écrans
6. ☑ E2E
7. ☑ Lighthouse CI + budgets
8. ☑ Workflow GitHub Actions (CI + deploy Pages)
9. ☑ Doc : config Supabase, installation sur téléphone

## Actions manuelles (toi)

- [ ] Copier `assets/dish1.png` (et `logo.png`) du projet Claude Design vers `public/images/` (le MCP ne transfère pas les binaires).
- [ ] Créer un projet Supabase, exécuter `supabase/schema.sql` dans le SQL editor.
- [ ] Base déjà créée : ré-exécuter `supabase/schema.sql` (ajoute `recipes.image_url` pour mémoriser les photos).
- [ ] Dans Supabase › Auth › URL configuration : ajouter l'URL GitHub Pages.
- [ ] Secrets GitHub du repo : `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- [ ] GitHub › Settings › Pages › Source : « GitHub Actions ».
- [ ] Détection d'aliments : créer une clé API Anthropic, puis
      `npx supabase secrets set ANTHROPIC_API_KEY=sk-ant-... --project-ref <ref>` et
      `npx supabase functions deploy fridge-scan --project-ref <ref> --use-api` (auto en CI si secrets Supabase présents).
- [ ] Déployer la fonction d'import : `npx supabase functions deploy recipe-import --project-ref <ref> --use-api`
      (ou secrets `SUPABASE_ACCESS_TOKEN` + `SUPABASE_PROJECT_REF` pour le déploiement auto en CI).
- [ ] Planning sur plusieurs semaines : ré-exécuter `supabase/schema.sql` (crée `planned_meals`, y déplace le planning
      actuel vers la semaine en cours). D'ici là l'app reste utilisable, mais seule la semaine en cours est modifiable.
- [x] Rappels : clés VAPID (secret GitHub, secrets Supabase), `supabase/schema.sql` ré-exécuté, `meal-reminders` et
      `today-widget` déployées (auto en CI). Ne pas relancer `npm run vapid` : les abonnements seraient invalidés.
- [x] Notifications : `VAPID_SUBJECT` d'exemple remplacé par la vraie adresse (2026-11-30)
- [x] Rappels automatiques : `supabase/reminders-cron.sql` exécuté ; secrets Vault créés le 2026-12-11 (ils
      manquaient : chaque rappel dû échouait sur « Secrets Vault … absents »), avec un nouveau `CRON_SECRET`.
      Contrôle : `select * from cron.job_run_details order by start_time desc limit 5;`. Détails : README.
- [x] Vidéos du mode cuisine : créer une clé YouTube Data API v3 (Google Cloud Console), puis
      `npx supabase secrets set YOUTUBE_API_KEY=... --project-ref <ref>`, ré-exécuter `supabase/schema.sql`
      (table `step_videos_cache`) et `npx supabase functions deploy step-videos --project-ref <ref> --use-api`
      (auto en CI si secrets Supabase présents). Sans clé, le mode cuisine s'affiche sans vidéo. Option payante :
      `STEP_VIDEOS_CLAUDE=1` (requêtes formulées par Claude), laissée désactivée.
- [x] Nombre de personnes : ré-exécuter `supabase/schema.sql` (ajoute `recipes.servings` et `profiles.household`),
      puis redéployer `recipe-import` (champ `servingsCount`). Sans redéploiement, l'app relit « 4 personnes » elle-même.

## Journal

- 2026-11-14 : maquette importée, choix Supabase + Vite validés.
- 2026-11-14 : V1 complète. 75 tests unitaires/intégration (98,7 % lignes), 28 E2E (iPhone + Android,
  axe 0 violation, hors-ligne OK), Lighthouse mobile perf 100 / a11y 100 / best-practices 100,
  LCP 1,4 s, CLS 0,013. JS initial 98 KiB gzip.
- 2026-11-14 : import de recettes réel (remplace les 3 modèles simulés, conservés en « Idées rapides »).
  Recherche Marmiton pendant la saisie (anti-rebond 350 ms, annulation, pagination, cache 5 min),
  import par lien (JSON-LD), temps/niveau/coût/source repris. 141 tests unitaires (97,5 % lignes),
  32 E2E hors réseau, 8 E2E live sur vraies données. Edge Function vérifiée sous Deno 2. JS initial 100,5 KiB.
- 2026-11-14 : photos par recette (ADR 19-23). Import : photo d'origine conservée ; sans photo : recherche
  Marmiton automatique par nom, persistée ; auto-réparation des liens cassés ; cache hors ligne.
  180 tests unitaires/intégration (97,8 % lignes), 36 E2E hors réseau (séquentiel), 9 E2E live. JS initial 101,5 KiB.
  Note : en parallèle (3 workers) sous Windows, quelques E2E échouent par intermittence (`ERR_ABORTED` au
  `goto`/`reload`), déjà le cas avant ce changement ; CI : 2 workers + 2 relances.

- 2026-11-17 : images des aliments sur l'écran Frigo (ADR 31) : emoji par aliment (~250 mots-clés, repli par catégorie),
  aussi dans la revue du scan photo. 234 tests unitaires, E2E frigo + axe verts (iPhone + Android). Aucun impact bundle notable.

- 2026-11-18 : nombre de personnes (ADR 33-36). Import (Marmiton, 750g, tout JSON-LD) → `servingsCount` ;
  fiche ouverte pour la taille du foyer (Profil), stepper − / + qui recalcule les quantités ; formulaire et profil réglables.
  307 tests unitaires/intégration (96,5 % lignes), 42 E2E hors réseau verts (iPhone + Android, axe sur la fiche recalculée),
  E2E live Marmiton verts. JS initial 107,9 KiB / 130.

- 2026-11-18 : supprimer / modifier une recette par appui long sur sa carte (ADR 37-40). Multi-sélection,
  barre d'actions contextuelle, confirmation, formulaire de modification partagé avec la création.
  335 tests unitaires/intégration (95,8 % lignes), 44 E2E hors réseau verts (iPhone + Android, appui long tactile réel, axe
  en mode sélection et sur le formulaire). JS initial 109,6 KiB / 130.

- 2026-11-20 : planning sur plusieurs semaines (ADR 41-45). Repas datés, navigation semaine par semaine, 4 semaines
  planifiables, historique, « Planifier » par semaine depuis la fiche ; migration SQL idempotente + repli si non migrée.
  357 tests unitaires/intégration (96 % lignes), 46 E2E hors réseau verts (iPhone + Android, date figée, axe sur le
  planning et la feuille). JS initial 110,9 KiB / 130.

- 2026-11-20 : planning — vignette de chaque recette dans le choix du plat, feuille du bas fermée en la glissant vers
  le bas (ADR 46-47). 360 tests unitaires/intégration, 48 E2E hors réseau verts (iPhone + Android, vrais événements
  tactiles via CDP). JS initial 111,4 KiB / 130.

- 2026-11-20 : passe performance (ADR 48-50). Score frigo indexé, mémoïsation ciblée, rendus différés ; tests de rendus,
  de complexité, benchmarks et e2e de réactivité (CPU ×4). 385 tests unitaires/intégration (95,8 % lignes), 48 E2E +
  2 E2E perf verts, Lighthouse 100 / 100 / 100. JS initial 112,0 KiB / 130.

- 2026-11-20 : mode cuisine — vidéo YouTube sous chaque étape (ADR 51-55). Requêtes tirées du texte des étapes
  (sans IA, gratuit ; Claude en option payante `STEP_VIDEOS_CLAUDE=1`), recherche
  YouTube côté serveur, cache partagé 30 j, miniature lue au toucher. 421 tests unitaires/intégration (96 % lignes),
  50 E2E hors réseau verts (iPhone + Android). JS initial 113,3 KiB / 130.

- 2026-11-30 : historique des repas (ADR 56-57). Liste par semaine depuis le planning, « Planifier » en un geste ;
  planning lu par pages (plus de troncature à 1000 repas). 429 tests unitaires/intégration, 54 E2E hors réseau verts
  (iPhone + Android). JS initial 114,1 KiB / 130.

- 2026-11-30 : recherche d'un plat dans le planning (ADR 58). 439 tests unitaires/intégration, 56 E2E hors réseau verts
  en séquentiel (iPhone + Android), 3 E2E perf (recherche : 32 ms, 300 recettes, CPU ×4). JS initial 114,8 KiB / 130.

- 2026-11-30 : barre d'état sur iPhone de la couleur de l'écran (ADR 59). 447 tests unitaires/intégration, 64 E2E hors
  réseau verts en séquentiel (iPhone + Android). JS initial 114,9 KiB / 130.

- 2026-11-30 : rappels de repas en notification et widget iPhone Scriptable (ADR 60-67). 652 tests unitaires/intégration
  (97,5 % lignes), 72 E2E hors réseau verts en séquentiel (iPhone + Android). JS initial 120,8 KiB / 130.

- 2026-11-30 : correction des notifications refusées (contact VAPID d'exemple en production) et du toast trop large
  (ADR 68-69). 666 tests unitaires/intégration, 74 E2E hors réseau verts en séquentiel (iPhone + Android).
  Déployé (CI verte), notification de test reçue sur iPhone.

- 2026-12-05 : fiche ouverte depuis un repas du planning, import d'une recette introuvable depuis le choix du plat
  (ADR 70-71). 682 tests unitaires/intégration (96,6 % lignes), 78 E2E hors réseau verts en séquentiel
  (iPhone + Android). JS initial 121,4 KiB / 130.

## Pistes V2

- Nombre de personnes par repas du planning (ex. mardi soir pour 6), utilisé à l'ouverture de la fiche depuis le planning.
- Liste de courses : additionner les quantités recalculées des recettes planifiées.
- Choisir / prendre sa propre photo pour une recette (upload Supabase Storage), en plus de la photo automatique.
- Liste de courses générée depuis les « À acheter ».
- Sélection : « Tout sélectionner », annulation différée (« Annuler » dans le toast) au lieu de la confirmation.
- Planning : dupliquer une semaine vers la suivante, balayage horizontal entre semaines.
- Web Share Target (PWA) : « Partager › Chefitto » depuis Marmiton ouvre directement l'import du lien.
- Limitation de débit sur l'Edge Function si l'app est ouverte à d'autres utilisateurs.
