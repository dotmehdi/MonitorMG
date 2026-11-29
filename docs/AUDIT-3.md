# Audit n° 3 de MonitorMG 2.3.1

Audit réalisé le 29 novembre 2026 sur la version 2.3.1 (commit `89fc617`). Périmètre : tout le code livré, soit environ 9 400 lignes de Rust (6 840) et de JavaScript (2 540), plus le CSS (2 050 lignes) et le HTML (350), la configuration Tauri (CSP, capacités), l'installateur NSIS, le script de publication et les trois workflows. Les audits précédents (`AUDIT.md`, `AUDIT-2.md`) et les choix de `DEVELOPPEMENT.md` ne sont pas rouverts.

## Méthode

| Axe | Référentiel | Preuves |
| --- | --- | --- |
| 1. Optimisation | Coût des chemins fréquents (état de l'interface, menu, raccourcis, panneau), travail répété, rendus du DOM. Pas de micro-optimisation sans gain mesurable. | Test de mesure temporaire compilé en `--release`, lancé sur la machine réelle (AORUS FO32U2 et BenQ EW3270U derrière le dock USB4 : `QueryDisplayConfig(QDC_ALL_PATHS)` y renvoie 420 chemins) ; `performance.now()` dans l'aperçu. |
| 2. Sécurité | Guide de sécurité de Tauri 2, moindre privilège, RustSec, npm. | Lecture de chaque `#[tauri::command]`, de `update.rs`, `hooks.nsh`, des blocs `unsafe`, de la CSP et des capacités ; `cargo audit` 0.22.2, `cargo tree --target x86_64-pc-windows-msvc`, `npm audit` ; workflows. |
| 3. Commentaires et documentation | Un en-tête par module, un commentaire de documentation en français (le pourquoi) sur chaque élément public et chaque fonction non triviale ; documentation conforme au code. | Relevé automatique des fonctions sans `///`, relecture de `docs/`, des README, du CHANGELOG et de l'aide de la ligne de commande. |
| 4. Interface | WCAG 2.1 AA, règles « craft », typographie française, traductions complètes. | Aperçu (`dev/serve.js`) : scénarios `dock`, `desk`, `clone`, `empty`, `update`, `portable`, en français et en anglais, thèmes clair et sombre, fenêtre minimale (900 × 620) et par défaut (1120 × 740), panneau (360 px), confirmation, identification ; axe-core 4.14.1 (règles `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `best-practice`) ; script de contrôle des clés de traduction et de la typographie. |

Gravité : **Critique** (peut figer l'application ou perdre des données), **Élevée** (comportement faux dans un usage normal), **Moyenne** (gêne visible ou coût réel, dans un cas courant), **Faible** (finition, risque limité), **Remarque** (constat sans action, ou piste écartée avec sa raison).

Le prompt prévoyait une capture d'écran d'un défaut de l'interface ; elle n'a pas été jointe au départ, et les défauts de l'axe 4 ont été cherchés directement. Reçue ensuite, elle montre la carte d'identification de deux HP 527pq dupliqués : le « | » entre « 1 » et « 2 » descend sur le nom. C'est A3-03, déjà relevé ; la même famille de défaut a été cherchée ailleurs et trouvée dans la tuile du plan (voir A3-03).

### Mesures de départ

| Mesure (release, machine réelle) | Valeur |
| --- | --- |
| `display::monitors()` | 7,3 ms, dont 4,3 ms et 2,5 ms pour le mode natif des deux écrans (`DisplayConfigGetDeviceInfo`, `GET_PREFERRED_MODE`) |
| `QueryDisplayConfig(QDC_ALL_PATHS)` / `display::name()` | 0,18 ms / 0,27 ms |
| `display::seen()` / `targets()` | 0,34 ms / 0,82 ms |
| `Store::by_key()` (3 écrans, 45 codes annoncés chacun) | 4,4 µs |
| Rendu complet de la fenêtre (aperçu) | 4,3 ms (Disposition), 10,5 ms (DDC/CI), 3,7 ms (Paramètres) |
| `cargo test` / `cargo clippy --all-targets` / `npm run test:ui` | 52 réussis, 1 ignoré / 0 avertissement / 5 réussis |
| `cargo audit` / `npm audit` | 2 vulnérabilités (url, cookie), 7 avertissements (dépendances Linux) / 0 |
| axe-core | 0 violation en français et en thème sombre à 900 × 620 ; 2 en anglais (voir A3-10) ; 1 à 1120 × 740 avec des écrans dupliqués (voir A3-31) |

## Synthèse

Le code reste sain : aucun constat critique ni élevé, Clippy et les tests sont au vert, la surface d'attaque n'a pas grandi (aucune insertion de HTML, CSP stricte, capacités fenêtre par fenêtre, mise à jour vérifiée par empreinte et adresse construite localement). Les blocs `unsafe` relus sont corrects (structures CCD sans octets de remplissage, tampons bornés, poignées refermées).

| Axe | État | Points prioritaires |
| --- | --- | --- |
| 1. Optimisation | Un vrai gain : `monitors()` passe 93 % de son temps à relire le mode natif des écrans, à chaque rafraîchissement de la fenêtre, du panneau et du menu | A3-01, A3-04, A3-05 |
| 2. Sécurité | Bon. Deux dépendances à monter d'une version corrective, trois contrôles de défense en profondeur | A3-06 à A3-09 |
| 3. Documentation | Bonne dans l'ensemble ; `DEVELOPPEMENT.md` donne une méthode d'essai qui ne marche plus, trois en-têtes et une vingtaine de fonctions longues sont à compléter | A3-14 à A3-16 |
| 4. Interface | Accessible (0 violation en français), mais deux défauts visibles : rangées écrasées en fenêtre étroite, carte d'identification des écrans dupliqués ; typographie française incomplète | A3-02, A3-03, A3-10 à A3-13 |

Des trois pistes connues, une seule se confirme, sous une autre forme : `display::name()` ne coûte que 0,27 ms par message du journal, mais `state` l'appelle pour chaque profil, chaque réglage et chaque écran (A3-04). `Store::by_key()` (4,4 µs) et `follow_screens` à chaque branchement (0,34 ms, nécessaire au cas du dock) sont écartées (A3-20, A3-21).

## Tableau des constats

| Id | Axe | Gravité | Où | Constat | Preuve | Correction proposée | Statut |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A3-01 | Optimisation | Moyenne | `src/display.rs:521` | `monitors()` relit le mode natif de chaque écran (`GET_PREFERRED_MODE`) à chaque appel. Il est appelé par `state` (fenêtre et panneau), le menu de notification, chaque appui sur un raccourci de luminosité, les voiles, les automatismes. | Mesure : 7,3 ms par appel, dont 6,8 ms pour ces deux lectures ; tout le reste de `monitors()` prend 0,5 ms. Le mode natif ne change qu'au branchement. | Le garder avec les modes du pilote (`MODES`), vidé au même moment (`forget_modes`). | Corrigé |
| A3-02 | Interface | Moyenne | `ui/style.css:1068`, `ui/app.js:372` | Fenêtre étroite (900 px, la largeur minimale) : dans l'inspecteur, la liste « Mise à l'échelle » garde sa largeur et écrase son libellé (deux lignes) et son aide (trois lignes) ; en anglais, « 150% (recommended) » passe sur deux lignes dans la liste. La rangée voisine s'étire d'autant. | Aperçu, scénario `dock`, 900 × 620, français et anglais. Cause : `.row` est une rangée flexible sans retour à la ligne, et `select` a une largeur minimale de 176 px qui grandit avec son texte. | Laisser la rangée passer à la ligne quand la place manque, la commande à droite, comme dans les Paramètres de Windows. Même famille : toutes les `.row` (vue DDC/CI, dialogues). | Corrigé |
| A3-03 | Interface | Moyenne | `ui/style.css:1532`, `ui/style.css:1557`, `ui/app.js:207` | Carte d'identification d'écrans dupliqués : le séparateur « \| », dessiné comme un caractère de 88 px, descend sur la ligne du nom (c'est la capture jointe au prompt). La carte n'a pas de marge intérieure : un nom long touche ses bords. Même famille : la tuile « 1 \| 2 » du plan, dès qu'elle est assez haute pour montrer le nom. | Aperçu `identify.html`, 300 × 220 : avec « AORUS FO32U2 », la barre traverse le nom ; avec un nom de 45 caractères, le texte commence à 0 px du bord. Tuile, scénario `clone`, 1120 × 740 : à 56 px, le « \| » descend de 14 px sous la ligne de base, 9 px sous sa ligne, et chevauche le nom de 7 px (mesure `measureText`). | Séparateur tracé comme une bordure, à la hauteur des chiffres, commun à la carte et à la tuile ; marge intérieure ; nom centré, deux lignes au plus. | Corrigé |
| A3-04 | Optimisation | Faible | `src/main.rs:881` | `state` nomme les écrans des réglages de chaque profil par `display::name()`, qui relance chaque fois `QueryDisplayConfig(QDC_ALL_PATHS)`. | 0,27 ms par appel ; 4 profils de 2 écrans, 3 réglages chacun : 24 appels, 6,5 ms par `state`, alors que `state` vient de lire ces noms (`monitors`). | Passer à `stored` les noms déjà lus. | Corrigé |
| A3-05 | Optimisation | Faible | `ui/flyout.js:213`, `ui/flyout.js:261` | Profil appliqué depuis le panneau : le panneau se recharge deux fois (événement `changed` émis par `act()`, puis `load()` explicite), sans regroupement. Chaque rechargement relance `state`, reconstruit le panneau et relit en DDC/CI chaque réglage affiché. | Lecture : `act()` appelle `changed()` (`src/main.rs:931`) avant de rendre la main ; `listen("changed", () => load())` n'est pas temporisé, contrairement à `refreshSoon` dans `app.js`. | Regrouper les rechargements du panneau, comme dans la fenêtre. | Corrigé |
| A3-06 | Sécurité | Faible | `Cargo.lock:515`, `Cargo.lock:4144` | `url` 2.5.8 (RUSTSEC-2026-0592, débordement de pile sur des URL `blob:` imbriquées) et `cookie` 0.18.2 (RUSTSEC-2026-0594, nonces répétés après `fork`) sont compilés pour Windows. | `cargo audit` ; `cargo tree --target x86_64-pc-windows-msvc -i url` et `-i cookie` (Tauri). Non exploitable ici : pas de `fork` sous Windows, aucune URL distante chargée. | `cargo update -p url -p cookie` (versions correctives, aucune nouvelle dépendance). | Corrigé |
| A3-07 | Sécurité | Faible | `src/update.rs:67`, `src/update.rs:271` | Le numéro de version lu dans la réponse de GitHub peut contenir `+`, des espaces ou des zéros en tête (`" 2.4.0"`, `"+2.4.0"` sont acceptés par `version()`) ; le commentaire affirme « des chiffres et des points, rien d'autre ». L'hôte de l'adresse ne peut pas changer, mais l'adresse peut être malformée. | Lecture : `str::parse::<u32>` accepte `+` ; `version()` découpe après `trim()`, la chaîne gardée ne l'est pas. | N'accepter que des chiffres et des points, trois nombres. Test. | Corrigé |
| A3-08 | Sécurité | Faible | `src/main.rs:398`, `src/hotkeys.rs:27` | `set_screen` et `input_hotkey` acceptent n'importe quelle clé d'écran venue de l'interface : une clé inconnue crée une entrée dans `config.json`. | Lecture : `Store::id` rend la clé elle-même hors de `here`, `screen_mut` crée l'entrée. | Refuser une clé qui ne désigne pas un écran branché. Test. | Corrigé |
| A3-09 | Sécurité | Faible | `src/display.rs:467` | `apply_scale` ne vérifie pas que l'échelle demandée ne dépasse pas le maximum de l'écran. Cas réel : un profil enregistré sur l'AORUS (200 %) appliqué à la main au bureau, où un HP occupe le même connecteur du dock. Ce que Windows fait d'une valeur hors bornes : à vérifier. | Lecture : `rel = idx + d.min` est envoyé sans comparaison à `d.max`. | Refuser une échelle au-delà de `d.max` (fonction pure, testée). | Corrigé |
| A3-10 | Interface | Faible | `ui/app.js:201`, `ui/app.js:711`, `ui/app.js:1170` | WCAG 2.5.3 (nom accessible contenant le texte visible) : la tuile d'écrans dupliqués affiche « 1 \| 2 » mais s'annonce « Écran 1 et 2 » ; les boutons de raccourci affichent « Ctrl Alt K » mais s'annoncent « Ctrl+Alt+K ». | axe-core, `label-content-name-mismatch`, scénario `clone` et vue DDC/CI. | Reprendre le texte visible dans le nom accessible. | Corrigé |
| A3-11 | Interface | Faible | `ui/app.js:686` | Tiret cadratin « — » comme choix vide des listes d'entrées (bascule d'entrée), interdit par les règles du projet. | Script de contrôle typographique. | « Aucune » (« None »). | Corrigé |
| A3-12 | Interface | Faible | `ui/*.js`, `ui/*.html`, `src/*.rs` | Typographie française : les textes mettent une espace ordinaire avant « : ; ! ? » et entre un nombre et son unité (« 15 s ») ; seule « % » a son espace fine insécable. Une ponctuation peut donc commencer une ligne. | Script de contrôle : aucune espace insécable avant ces signes dans `app.js`, `flyout.js`, `index.html`, `confirm.html` et les textes Rust. | Espace insécable avant « : », fine insécable avant « ; ! ? », insécable entre nombre et unité, dans les textes français seulement, clés de traduction comprises. | Corrigé |
| A3-13 | Interface | Faible | `ui/app.js:855` | Liste des profils, fenêtre étroite : la combinaison d'un raccourci long est tronquée (« Ctrl+Alt+Shif… ») et son infobulle dit seulement « Raccourci clavier ». | Aperçu, 900 × 620. | Combinaison complète dans l'infobulle. | Corrigé |
| A3-14 | Documentation | Faible | `docs/DEVELOPPEMENT.md:87`, `:96`, `:101` | La version d'essai se construit avec `TAURI_CONFIG`, que Tauri CLI ignore (il faut `tauri build --config`) ; « 35 tests » (il y en a 52) ; scénarios de l'aperçu incomplets. | Comparaison avec le code et `cargo test`. | Mettre à jour. | Corrigé |
| A3-15 | Documentation | Faible | `src/main.rs:1`, `src/display.rs:1`, `src/store.rs:1` | `main.rs` n'a pas d'en-tête de module ; ceux de `display.rs` (ni luminosité, ni DDC/CI, ni WMI, ni EDID) et de `store.rs` (ni préférences par identité d'écran, ni panneau, ni mises à jour) sont restés à leur version d'origine. | Lecture. | Compléter. | Corrigé |
| A3-16 | Documentation | Faible | `src/*.rs` | Fonctions non triviales sans commentaire de documentation, entre autres `display::monitors` (64 lignes), `targets`, `set_brightness`, `capture`, `query`, `enabled_config` ; `main::state`, `apply_profile`, `note_with` ; `tray::tray_menu` (86 lignes), `menu_action`, `refresh_tray` ; `store::load`, `save` ; `watch::watch_proc` ; `auto::State::brightness`. `Keys` se dit « stable », ce qu'elle n'est plus depuis la 2.2.2. | Relevé automatique : 169 fonctions sans `///`, dont une vingtaine de plus de dix lignes ; les autres sont des commandes Tauri ou des accesseurs dont le nom suffit. | Commentaire de documentation sur les fonctions longues ou au comportement non évident. | Corrigé |
| A3-17 | Documentation | Remarque | `src/views.rs:314`, `src/journal.rs:61`, `src/store.rs:510` | Le fondu de l'identification compte « environ 50 ms » par écriture DDC/CI (93 ms mesurées) ; la ligne du journal se termine par un saut de ligne littéral dans la chaîne ; une variable `ms` contient des secondes. | Lecture. | `\n`, nom et commentaire justes. | Corrigé |
| A3-18 | Interface | Remarque | `ui/identify.html:2` | La fenêtre d'identification garde `lang="fr"` en anglais (elle ne charge pas `i18n.js`). | Lecture. | Langue posée d'après `window.LANG`. | Corrigé |
| A3-19 | Optimisation | Remarque | `src/update.rs:367` | La vérification quotidienne attend 24 h par `thread::sleep`. Depuis Windows 8, une attente ne compte pas le temps passé en veille : un portable mis en veille chaque soir vérifierait moins d'une fois par jour. | À vérifier : documentation de `Sleep` ; la std de Rust passe par un minuteur relatif, dont le comportement en veille n'est pas documenté. | Réveil chaque heure et comparaison avec l'heure de la dernière vérification. | Corrigé par précaution |
| A3-20 | Optimisation | Remarque | `src/store.rs:559` | Piste « `by_key()` copie toutes les préférences ». | 4,4 µs par appel, face à 93 ms par écriture DDC/CI. | Aucune. | Écarté : gain non mesurable |
| A3-21 | Optimisation | Remarque | `src/watch.rs:79` | Piste « `follow_screens` à chaque appel de `plugged` ». | 0,34 ms par rafale de messages d'affichage (regroupés à 500 ms). Nécessaire : un dock rend les mêmes connecteurs à d'autres écrans, l'ensemble des clés peut ne pas changer. | Aucune. | Écarté : nécessaire |
| A3-22 | Optimisation | Remarque | `src/display.rs:1368` | `set_brightness` énumère les écrans deux fois (`targets`, puis `on_screen`). | 2 × 0,82 ms face à 93 ms par écriture : moins de 2 %. | Aucune. | Écarté : gain négligeable |
| A3-23 | Optimisation | Remarque | `ui/app.js:82` | La fenêtre se reconstruit entière à chaque rafraîchissement. | 4 à 10 ms par rendu, seulement sur événement ; la saisie et le focus sont déjà protégés (audit 2, F5). | Aucune. | Écarté : sous le budget d'une image |
| A3-24 | Sécurité | Remarque | `src/update.rs:269` | L'empreinte vient de `SHA256SUMS.txt`, publié dans la même release que l'installateur : elle garantit l'intégrité du téléchargement, pas son origine. La signature Authenticode n'est pas vérifiée. | Lecture ; la signature n'est pas encore en place (`docs/SIGNATURE.md`). | Vérifier la signature (`WinVerifyTrust`) dès que les releases seront signées. | Reporté : dépend de la signature |
| A3-25 | Sécurité | Remarque | `src/update.rs:335` | Entre la seconde vérification de l'empreinte et le lancement de l'installateur, le fichier de `%TEMP%` pourrait être remplacé. | Seul un processus du même utilisateur peut écrire dans son `%TEMP%`, et il pourrait aussi bien remplacer `MonitorMG.exe`, installé pour l'utilisateur : ce n'est pas une frontière de privilèges. | Aucune. | Écarté : même utilisateur |
| A3-26 | Sécurité | Remarque | `src/update.rs:310` | Ligne `cmd /c` : chemins entre guillemets, `&`, `^` et espaces neutralisés (test). Seule une paire `%NOM%` dans un chemin serait développée par `cmd`. | Un nom d'utilisateur ne contient pas `"` ; deux `%` encadrant une variable définie y sont improbables. | Aucune. | Écarté : cas improbable |
| A3-27 | Sécurité | Remarque | `.github/workflows/release.yml:37` | `${{ github.ref_name }}` est recopié dans un script PowerShell. | Seul le propriétaire du dépôt peut pousser un tag ou lancer le workflow. Actions figées par empreinte, permissions minimales. | Aucune. | Écarté : entrée de confiance |
| A3-28 | Sécurité | Remarque | `src/display.rs:1269`, `:1325` | La lecture WMI de l'écran intégré attend sans limite (`WBEM_INFINITE`) en tenant le verrou du bus DDC/CI. | À vérifier : aucun blocage de WMI constaté ; pas de portable de test. | Délai borné, réglable (5 s par défaut). | Corrigé par précaution |
| A3-29 | Interface | Remarque | `ui/style.css:559` | À la hauteur minimale (620 px), l'inspecteur prend la place du plan : les tuiles font environ 60 × 35 px. | Aperçu. | Inspecteur défilant, plan d'au moins 288 px (choix retenu). | Corrigé |
| A3-30 | Interface | Remarque | `ui/index.html:261` | axe-core (`region`, bonne pratique) : les éléments du menu des profils sont hors des repères. | Le menu est un `popover` de rôle `menu`, dans la couche supérieure : motif standard. | Aucune. | Écarté |
| A3-31 | Interface | Faible | `ui/style.css:877` | Trouvé pendant la vérification d'A3-03 : sur la tuile choisie, assez haute pour montrer sa résolution, le gris tertiaire n'a que 4,35:1 sur le fond teinté, en thème sombre (4,5:1 requis). | axe-core, `color-contrast`, scénario `clone`, 1120 × 740. Antérieur à cet audit : la résolution n'apparaît qu'au-dessus de 72 px de hauteur. | Gris secondaire sur la tuile choisie. | Corrigé |

## Points relus sans constat

- Commandes Tauri : bornes de `set_brightness`, `set_confirm`, `set_identify`, `set_panel`, `set_schedule`, `profile_triggers`, `profile_move` ; liste blanche de `set_topology`, `open_main`, `set_tray_icon`, `profile_include`, `action_hotkey` ; codes de commande VCP refusés et valeurs à choix vérifiées (`Screen::checked`, `allows`) ; noms nettoyés (`clean_name`).
- `config.json` abîmé ou hostile : mis de côté daté, puis valeurs réparées (`sanitized`) ; les profils passent par `unhex` (longueur exacte) avant `SetDisplayConfig`, qui valide.
- Scripts injectés dans les fenêtres : liste blanche (`START_VIEW`), nombres (`SECS`) ou JSON de `serde_json` (`ID`, `show(…)`).
- Seconde instance et ligne de commande : mêmes droits que l'utilisateur, arguments bornés (`cli::parse`).
- `windows/hooks.nsh` : `RmDir /r` porte sur `$APPDATA\${PRODUCTNAME}`, nom fixé à la compilation, jamais vide.
- Journal : ni chemin du profil utilisateur, ni titre de fenêtre (empreinte seulement), ni donnée réseau.
- Workflows : actions figées par empreinte de commit, `contents: read` pour la CI, `contents: write` seulement pour publier.
- Interface : aucun `innerHTML`, `eval` ni `document.write` ; écouteurs posés une fois ou en `once` ; aucune minuterie dans la fenêtre principale ; `prefers-reduced-motion` et `forced-colors` pris en charge ; dialogues, notifications et panneau sans violation axe-core.
- Taille : exécutable 7,9 Mo, installateur 3,8 Mo (dernière construction locale, 2.1.0) ; inchangée par cet audit.

## Corrections

Quatre lots, chacun sur sa branche partie de `main`, fusionnés en avance rapide : rapport (#18), backend (#19), interface (#20), puis interface et typographie (#21).

| Id | Correction | Vérification |
| --- | --- | --- |
| A3-01 | Mode natif gardé dans `NATIVE`, vidé avec les modes du pilote (`forget_modes`) ; un échec de lecture n'est pas gardé | Mesure en release : `monitors()` 7,3 ms avant, 0,30 ms après |
| A3-02 | `.row` passe à la ligne ; le libellé garde au moins 8rem et prend le reste, la commande reste à droite | Aperçu 900 × 620 et 1120 × 740, français et anglais : en fenêtre étroite, la commande passe sous le libellé ; à la taille par défaut, rangées inchangées (56 px) |
| A3-03 | Séparateur tracé en bordure (`span + span::before`), commun à la carte et à la tuile ; marge, nom centré sur deux lignes au plus | Carte : noms courts, de 45 caractères, trois écrans dupliqués. Tuile : le nom commence 2 px sous la ligne des chiffres, le trait reste dans cette ligne |
| A3-04 | `stored` reçoit les noms déjà lus par `state` | Test `profile_values_name_their_screens` ; 24 lectures de 0,27 ms évitées avec 4 profils de 2 écrans |
| A3-05 | `loadSoon` regroupe les rechargements du panneau | Lecture : `changed` puis fin de `profile_apply` donnent un seul `load()` |
| A3-06 | `cargo update -p url -p cookie` : url 2.5.9, cookie 0.18.3 | `cargo audit` : plus que les avertissements des dépendances Linux |
| A3-07 | `version()` n'accepte que des chiffres entre les points | Test `versions_are_compared_as_numbers` étendu (« +2.4.0 », « 2.4.0 », « 2..4 »…) |
| A3-08 | `Store::plugged`, appelé par `set_screen` et `hotkey_slot` | Test `input_hotkeys_are_listed_with_their_screen` étendu |
| A3-09 | `scale_step` borne l'échelle au maximum de l'écran | Test `scales_stay_among_those_offered` |
| A3-10 | Nom accessible repris du texte affiché ; éléments séparés par une espace (`spaced`) | axe-core : 0 violation, `clone`, `dock` et `desk`, français et anglais, clair et sombre |
| A3-11 | « Aucune » (« None ») | Script de contrôle |
| A3-12 | Script appliqué au seul contenu des chaînes, code et clés de traduction ensemble ; trois clés inutiles retirées | Script de contrôle : 0 écart typographique, aucune clé perdue ; aperçu de la confirmation en français et en anglais |
| A3-13 | Infobulle « Raccourci clavier : Ctrl+Alt+Shift+G » | Lecture |
| A3-14 | Version d'essai par `tauri build --config`, 54 tests, scénarios de l'aperçu, accès CDP | Relecture |
| A3-15, A3-16 | En-têtes de `main.rs`, `display.rs`, `store.rs` ; une centaine de commentaires de documentation ; `Keys` | `cargo clippy --all-targets -- -D warnings` |
| A3-17 | `\n`, `secs`, commentaire du fondu | Revue |
| A3-18 | `lang` posé d'après `window.LANG` | Lecture |
| A3-31 | `.tile[aria-pressed="true"] .res` en gris secondaire | axe-core, `color-contrast` |
| A3-19 | Le fil se réveille chaque heure ; `due` compare l'horloge à la dernière vérification (`LAST`, notée par toute vérification, même manuelle ou en échec) | Test `a_check_is_due_once_a_day_by_the_clock` (une nuit de veille, horloge remise en arrière) |
| A3-28 | Attente de WMI bornée (`answer`, `Next` avec délai) ; après un dépassement, `WMI_STUCK` fait échouer les appels suivants aussitôt, jusqu'à ce que le thread rende la main. Délai réglable dans Paramètres, Avancé (1 à 60 s, 5 par défaut ; liste de 2 à 30 s) | Test `a_silent_wmi_job_gives_up_and_marks_the_thread_stuck` ; aperçu de la nouvelle rangée en français et en anglais |
| A3-29 | `.view-layout` : le plan garde au moins 288 px ; l'inspecteur défile | Aperçu 900 × 620 : plan de 143 à 288 px, tuiles de 169 × 95 px, inspecteur de 265 px qui défile. 1120 × 740 : inchangé (plan 323 px, inspecteur 350 px sans défilement) |

Après correction : `cargo test` 54 réussis (1 ignoré, écriture réelle), Clippy sans avertissement, `npm run test:ui` 5 réussis, `npm audit` et `cargo audit` sans vulnérabilité pour Windows, axe-core sans violation dans les vues, dialogues, panneau et confirmation.

### Essai dans l'application réelle

Fait avec l'accord du propriétaire, le 29 novembre 2026, sur `main` (`b41abe9`), en lecture seule : ni écriture DDC/CI, ni changement d'affichage. Version d'essai à part (`app.monitormg.essai`, données « MonitorMG Essai », sans profil ni automatisme), construite par `tauri build --no-bundle --config` dans un dossier temporaire, lancée à côté de la version installée et pilotée par CDP. Écrans : AORUS FO32U2 actif, BenQ EW3270U désactivé, derrière le dock USB4, mise à l'échelle 200 %.

| Vérification | Résultat |
| --- | --- |
| Démarrage, coexistence avec la version installée | Deux instances distinctes, aucun conflit ; journal de l'essai sans erreur |
| Console de la fenêtre au rechargement | Aucune erreur ni avertissement |
| `state` appelé depuis l'interface (20 appels, IPC compris) | Médiane 1,9 ms, maximum 2,7 ms |
| Disposition, DDC/CI (capacités relues sur l'AORUS), Paramètres | Affichage conforme à l'aperçu ; « Aucune » dans les listes d'entrées |
| Identification, un écran actif (sans fondu, donc sans écriture) | Carte avec ses marges, `lang="fr"` |
| Carte des écrans dupliqués, rejouée dans la vraie fenêtre d'identification avec les noms de la capture (« HP 527pq (1) ») | Le trait s'arrête à la ligne de base, le nom est net |

Non couvert : le mode Dupliquer réel et le fondu de l'identification (ils demandent de changer la topologie et d'écrire la luminosité), le panneau (il s'ouvre depuis l'icône de notification).

A3-19, A3-28 et A3-29 ont été tranchés ensuite : les deux premiers sont corrigés par précaution, sans que le défaut ait été constaté ; le troisième selon l'option choisie (inspecteur défilant).

Reste ouvert :
- A3-24, reporté : vérifier la signature Authenticode de l'installateur quand les releases seront signées.
