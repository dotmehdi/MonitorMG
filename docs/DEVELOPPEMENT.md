# Développement

## Architecture

Rust + [Tauri 2](https://tauri.app). L'interface est en HTML, CSS et JavaScript, sans framework ni étape de build (`ui/`), rendue par WebView2. La webview n'existe que tant qu'une fenêtre est ouverte : en zone de notification, il ne reste que le processus Rust (environ 3 Mo de mémoire privée).

| Fichier | Rôle |
| --- | --- |
| `src/display.rs` | Moteur d'affichage. Topologie, disposition et profils par l'API CCD (`QueryDisplayConfig` / `SetDisplayConfig`) ; modes par `ChangeDisplaySettingsEx`, seule API qui accepte une fréquence précise ; échelle par `DisplayConfigSetDeviceInfo` (valeurs non documentées -3/-4, celles de la page Paramètres) ; HDR par `SET_HDR_STATE` (24H2) ou `SET_ADVANCED_COLOR_STATE` ; luminosité par DDC/CI (`dxva2`, code VCP 0x10 ou celui choisi, ramené à la plage de l'écran) pour les écrans externes et WMI pour l'écran intégré ; autres codes VCP et chaîne de capacités MCCS (`vcp_caps`, `parse_caps`). Toute écriture passe par un verrou unique ; tout échange DDC/CI par le verrou du bus. |
| `src/main.rs` | Commandes, pipeline des actions (`act` : sérialisation, confirmation, journal, annulation), `save_with` (modifier et enregistrer les réglages), démarrage et raccourcis bureau. |
| `src/views.rs` | Fenêtres : principale, panneau de la zone de notification, confirmation, identification. |
| `src/tray.rs` | Icône et menu de la zone de notification, reconstruits une fois le calme revenu et seulement si leur contenu change (`changed`). |
| `src/hotkeys.rs` | Raccourcis clavier globaux, extinction des écrans, raccourcis de luminosité, bascule d'entrée (`toggle_input`). |
| `src/watch.rs` | Branchements, changements d'affichage et de thème ; profils automatiques ; alimentation et sortie de veille, transmises à `auto`. |
| `src/auto.rs` | Automatismes : luminosité selon l'heure (`Schedule`), profils à heure fixe, au changement d'alimentation et au lancement d'un programme (`Triggers`). |
| `src/nightlight.rs` | Éclairage nocturne de Windows : relecture et écriture des deux valeurs du CloudStore (état, réglages) au format Bond compact, en ne changeant que les champs voulus et en faisant avancer l'horodatage ; surveillance des deux clés (`RegNotifyChangeKeyValue`). |
| `src/power.rs` | Écran et veille, boutons et capot : réglages du mode d'alimentation actif (`PowerRead/WriteAC/DCValueIndex`, puis `PowerSetActiveScheme` pour les appliquer), capacités de la machine (`GetPwrCapabilities` : batterie, capot, boutons, veille, veille prolongée). |
| `src/saver.rs` | Économiseur d'écran : réglages de Windows (`SCRNSAVE.EXE`, `SystemParametersInfo` pour l'activation, le délai et l'écran de connexion), bibliothèque (économiseurs de MonitorMG, de Windows, `.scr` ajoutés), `MonitorMG.scr` et le mode plein écran (`mode`, `run`). |
| `src/osd.rs` | Indicateur à l'écran quand un raccourci agit : fenêtre native dessinée en GDI (`paint`), créée une fois sur le thread de surveillance et seulement cachée ensuite (`sync`, minuterie de 1,6 s), en bas au centre de l'écran sous la souris (`place`). |
| `src/dim.rs` | Luminosité logicielle : voiles sombres (fenêtres en couches, traversées par les clics) posés par le thread de surveillance sur les écrans sans luminosité matérielle. |
| `src/color.rs` | Profils de couleur (ICC) par écran : profils d'écran installés (`installed`, en-têtes lus directement), profil actuel (`current`), installation d'un profil importé (`install`) et association en portée utilisateur (`assign`) par les API `ColorProfile*` de mscms, cherchées à l'exécution. |
| `src/placement.rs` | Place des fenêtres d'un profil : relevé (`EnumWindows`, `GetWindowPlacement`), association aux fenêtres ouvertes (`pair`), remise en place. |
| `src/rekey.rs` | Écrans renumérotés par Windows (pilote réinstallé ou mis à jour, écran rebranché ailleurs) : profils rattachés à l'écran branché du même modèle, sur le même adaptateur (`matches`, `run`). Identité de chaque écran branché pour ses préférences DDC/CI (`ids`), reprise des préférences rangées par connecteur avant la 2.3.1 (`adopt`). |
| `src/cli.rs` | Ligne de commande : `--profile`, `--brightness`, `--input`, `--off`, `--json`, dans l'application en marche ou seule. |
| `src/update.rs` | Mises à jour : vérification (API des releases de GitHub), téléchargement de l'installateur et de `SHA256SUMS.txt` par WinHTTP, empreinte SHA-256 par l'API de chiffrement de Windows, installation. |
| `src/store.rs` | Profils et réglages (`config.json`, réparés à la lecture), préférences DDC/CI par écran (`Screen`, `Feature`) et du panneau (`Panel`, `OffMode`, `PowerSignal`), mode portable, raccourcis bureau, couleur d'accent. |
| `src/journal.rs` | Journal d'activité : une ligne JSON par événement (`Level`), écrite en un seul appel, fichier tournant à 512 Ko. Il nourrit la vue Activité et sert au diagnostic. |
| `ui/` | Interface : `index.html` ; `app.js` (fenêtre principale : état, appels au backend, navigation, outils partagés, menus et dialogues, démarrage) et `app/`, un fichier par vue (`layout.js` disposition et inspecteur, `ddc.js`, `profiles.js`, `activity.js`, `settings.js` avec mises à jour et luminosité selon l'heure, `night.js`, `power.js`, `saver.js`, `hotkeys.js`) ; `style.css`, `i18n.js` (traduction anglaise), `savers.js` (les économiseurs de MonitorMG, partagés par l'aperçu de la page et `saver.html`, la page plein écran), `report.js` (le rapport de diagnostic, composé depuis l'état de la fenêtre, la commande `diagnostic` et le journal), `common.js` (outils partagés : `el`, envoi `latest`, aimantation `snap`), `vcp.js` (noms MCCS des codes et valeurs), le panneau de la zone de notification (`flyout.html`, `flyout.js`), plus les fenêtres de confirmation et d'identification. |
| `tests/` | Tests de l'interface (`node --test`) : fonctions pures (`ui.test.mjs`), traductions et typographie (`i18n.test.mjs`), et chaque page dans Edge sans fenêtre (`pages.test.mjs`, voir « Tests des pages »). |
| `.github/workflows/ci.yml` | Intégration continue : Clippy, tests Rust, tests de l'interface et des pages. |
| `capabilities/` | Permissions par fenêtre : la fenêtre principale appelle les commandes de l'application, le panneau celles qu'il affiche, la confirmation une seule, l'identification aucune. |
| `windows/hooks.nsh` | Désinstallation : retire le lancement avec Windows et, sur demande, les données. |

### Profils

Un profil stocke la configuration CCD brute, sérialisée en hexadécimal. Les LUID d'adaptateur changent à chaque démarrage : on mémorise le chemin de chaque adaptateur pour les retrouver. Si un écran manque, le reste est appliqué ; si Windows refuse la configuration exacte, on lui laisse choisir les timings, puis la seule topologie.

Un écran est désigné par sa clé : chemin de l'adaptateur et identifiant du connecteur (`targetInfo.id`). Windows peut renuméroter ces connecteurs, après une réinstallation ou une mise à jour du pilote graphique par exemple (constaté : 271 et 272 devenus 273 et 274). Chaque profil mémorise donc aussi le modèle de ses écrans (identifiant PnP de l'EDID, « GBT3214 »). Au démarrage, à chaque branchement et avant d'appliquer un profil, `rekey.rs` rattache chaque clé qui ne désigne plus le bon écran à l'écran branché du même modèle, sur le même adaptateur, et réécrit les profils. Pour un profil enregistré avant la 2.2.2, sans modèle, l'écran est reconnu au nom de la tuile placée à sa position. Deux écrans jumeaux sont appariés dans l'ordre de leurs connecteurs, et seulement s'ils sont branchés tous les deux. Un écran dont on ne sait rien n'est jamais rattaché. Un profil automatique ne s'applique pas si les écrans branchés sur ses connecteurs ne sont pas de ses modèles. Un seul profil automatique par ensemble d'écrans (mêmes connecteurs et, là où les deux le connaissent, même modèle : `Profile::same_screens`) : `profile_auto` refuse le second, `profile_update` retire l'option à un profil remplacé par l'affichage d'un autre, et la lecture du fichier ne la laisse qu'au premier.

Les préférences DDC/CI et le nom donné à un écran sont rangés, eux, sous son identité : modèle et numéro de série de l'EDID (« GBT3214/24440B002199 »), lus dans le registre (`Enum\DISPLAY\<modèle>\<instance>\Device Parameters\EDID`). Un dock USB4 (DisplayPort MST) donne en effet les mêmes connecteurs aux écrans de la maison et à ceux du bureau : rangées par connecteur jusqu'à la 2.3.0, les préférences d'un HP s'appliquaient à l'AORUS branché après lui. Sans numéro de série, l'identité est le modèle ; deux écrans de même identité sont numérotés dans l'ordre des connecteurs (« HPN3B03:2 ») ; sans modèle lisible, c'est la clé du connecteur. `Store::here` (non enregistré) associe chaque connecteur à l'identité de l'écran branché ; `screen`, `screen_mut` et `by_key` s'en servent, et l'interface reçoit les préférences par clé de connecteur comme avant. Les préférences rangées par connecteur avant la 2.3.1 sont reprises par l'écran dont elles portent le modèle (`adopt`) : celles de son connecteur, sinon les seules de ce modèle ; celles de deux écrans jumeaux ne sont reprises que sur leur connecteur d'origine.

### DDC/CI

Les capacités d'un écran (1 à 3 s de lecture) sont lues une fois depuis la vue DDC/CI et gardées dans ses préférences. Un code dont l'écran liste des valeurs est un réglage à choix, envoyé brut ; les autres sont continus et passent en % par leur plage. `ddc_set` n'écrit que les codes affichés dans le panneau, avec une valeur annoncée par l'écran (`Screen::allows`), et `Screen::checked` refuse les codes de commande (remise à zéro…). Les préférences sont appliquées au moteur par `retune()` : code et plage de luminosité, blocage. Les erreurs DDC/CI sont typées (`DdcError`) et ne deviennent du texte qu'à la frontière avec l'interface.

Certains écrans renvoient la réponse précédente pour un code qu'ils ne savent pas lire (BenQ EW3270U) : `read_codes` vérifie une réponse identique à la précédente en relisant le code après un code témoin.

En mode Dupliquer, plusieurs écrans partagent un même moniteur Windows (`\\.\DISPLAY1`) et `dxva2` rend leurs poignées physiques dans l'ordre de `EnumDisplayDevices` sur ce moniteur, pas dans celui des chemins CCD. `targets()` trie donc les écrans selon leur rang parmi les enfants de leur moniteur (`children`), et `with_ddc` les associe dans cet ordre à leurs poignées : chacun reçoit sa propre luminosité. L'identification les désigne à tour de rôle (`views::relay`) : l'écran désigné et les autres prennent les luminosités réglées dans les paramètres (`store::Identify`), puis chacun retrouve son niveau. Chaque changement passe par un fondu de quelques paliers (`fade`), écrits ensemble, le désigné en premier ; seul le dernier palier est réessayé en cas de raté. Un écran à luminosité logicielle n'est pas assombri, son voile couvrirait l'image commune.

L'écran intégré d'un portable passe par WMI, avec une connexion gardée dans un thread COM dédié. Chaque réponse est attendue au plus le délai réglé dans Paramètres, Avancé (5 s par défaut, `set_wmi_wait`) : l'appelant tient le verrou du bus. Après un dépassement, les appels suivants échouent aussitôt (`WMI_STUCK`) jusqu'à ce que le thread rende la main.

Le panneau (`flyout`) est créé à chaque ouverture et détruit dès qu'il perd le focus ; sa page demande sa hauteur à `flyout_fit`. Il s'ancre contre la barre des tâches principale, celle de la zone de notification, au bout où se trouvent ses icônes : à droite d'une barre horizontale, en bas d'une barre verticale (`flyout_at`, fonction pure). Le bord vient de `SHAppBarMessage(ABM_GETTASKBARPOS)`, juste même pour une barre masquée automatiquement, que comparer la zone de travail au rectangle de l'écran ne verrait pas.

### Profils de couleur

Windows range l'association d'un profil de couleur sous l'instance du périphérique de l'écran (clé de classe `{4d36e96e-…}\00NN`, celle de `DeviceKey`), pas sous l'écran. Un dock MST ou un autre port crée une nouvelle instance à chaque branchement différent (constaté : 11 instances pour un AORUS FO32U2), sans profil : la calibration est perdue. Le profil choisi dans l'inspecteur de Disposition est donc rangé sous l'identité de l'écran (`Screen::icc`, `icc_hdr` en HDR) et réassocié par `recolor`, appelé par `follow_screens` (démarrage, branchements, avant un profil), si Windows en applique un autre. « Celui de Windows » : MonitorMG ne s'en occupe plus et ne retire rien. MonitorMG n'apprend pas le profil de Windows : le pilote d'un Dell P2422H pose le sien sur chaque nouvelle instance.

Les API `ColorProfile*` (Windows 11, Windows 10 récents) visent l'adaptateur et la source CCD ; ce sont les seules qui gèrent le HDR (sous-type EXTENDED) et qui répondent quand la couleur avancée est active, les fonctions `Wcs*` disant alors « aucun profil ». Elles sont cherchées par `GetProcAddress` : le crate `windows` les lie à l'import, et MonitorMG ne démarrerait pas sur un Windows qui ne les a pas. Sans elles, la rangée n'apparaît pas. Un écran dupliqué partage sa source : il n'a pas de profil propre et n'a pas la rangée. L'association se fait en portée utilisateur, sans droits administrateur ; Windows ne la lit que si l'écran est réglé sur « utiliser mes paramètres », ce que `WcsSetUsePerUserProfiles` fait sur la `DeviceKey`. La courbe de calibration d'un profil (VCGT, MS00) est chargée par le chargeur de Windows à l'ouverture de session et à la reconnexion de la console, pas à l'association : sa tâche planifiée (« Calibration Loader ») n'est exécutable que par les administrateurs et le système (constaté : « Accès refusé »), et `InternalRefreshCalibration` (mscms) n'est pas documentée. Une courbe MHC2 est chargée par Windows dès que le profil devient celui par défaut. Essai réel sur l'AORUS (profil de l'outil d'étalonnage de Windows, courbe MS00 en gamma 1,086) : portée passée en utilisateur, profil par défaut associé, rampe gamma inchangée jusqu'à la prochaine session.

La liste des profils installés lit les en-têtes ICC du dossier des couleurs (classe « mntr ») : 2 ms, contre 300 à 600 ms pour `EnumColorProfiles`, trop lent pour chaque rafraîchissement.

Un profil importé (« Importer… », commande `color_import` avec la clé de l'écran) est choisi dans la boîte « Ouvrir » de MonitorMG (`views::pick_file`, voir plus bas), puis lu par `color::install_file`. `color::install` le vérifie (en-tête ICC, classe « mntr », signature « acsp », taille annoncée, 16 Mo au plus), nettoie son nom (ni chemin ni caractère interdit, extension `.icc` ou `.icm`), reprend un profil identique déjà installé sous ce nom, sinon numérote (« nom (2).icc ») : un profil installé n'est jamais remplacé. Il passe par un fichier temporaire, que `InstallColorProfileW` copie dans le dossier des couleurs : les utilisateurs peuvent y ajouter un fichier (droit « écriture de données » du groupe Utilisateurs), pas en remplacer un, d'où l'absence de droits d'administrateur. L'association suit ensuite le chemin de `set_color_profile`.

### Profils et raccourcis bureau

Un profil garde le niveau réel de luminosité de chaque écran, pas la position du curseur : changer la plage d'un écran ensuite ne change pas le profil. Un raccourci bureau (`--profile`) est transmis à l'instance déjà lancée par le greffon d'instance unique : elle applique le profil avec ses réglages DDC/CI, son journal et l'annulation. Si MonitorMG ne tourne pas, le processus du raccourci applique lui-même le profil, préférences DDC/CI comprises, puis quitte.

### Concurrence

Le thread principal de Tauri gère l'icône, les menus, les fenêtres et les raccourcis globaux, et il prend lui-même le verrou des réglages. Règle : **ne jamais tenir `store`, `undo` ou `pending` pendant un appel à Tauri** (création d'un élément de menu, `available_monitors`, opérations sur une fenêtre ou l'icône) : depuis un autre thread, ces appels attendent le thread principal, qui peut attendre ce verrou. Copier d'abord ce qu'il faut, relâcher, puis appeler. `save_with` applique cette règle aux modifications des réglages ; les lints Clippy `significant_drop_in_scrutinee` et `significant_drop_tightening` (dans `Cargo.toml`) signalent un verrou gardé dans un `match` ou trop longtemps, mais pas dans une fermeture : la règle reste à appliquer à la relecture.

### Automatismes

Un seul thread (`auto::start`) se réveille à chaque minute et sur `auto::wake` (réglages modifiés, sortie de veille, changement d'alimentation). La luminosité prévue vient de `Schedule::target`, fonction pure : paliers, ou interpolation jusqu'à l'étape suivante, minuit compris. À une étape, tous les écrans la suivent ; entre deux étapes, en transition douce, un écran dont la luminosité s'écarte de la dernière valeur envoyée a été réglé à la main : il est laissé tranquille jusqu'à l'étape suivante. Un tic en retard d'une ou deux minutes rattrape les échéances sautées (`due`) ; après une veille rien n'est rattrapé, mais la luminosité prévue est réappliquée, 8 s après le réveil, le temps que DDC/CI réponde.

Les déclencheurs d'un profil passent par `apply_profile`, donc par `act()` : journal, annulation, pas de boîte de dialogue. Le lancement d'un programme est détecté en comparant la liste des processus (`CreateToolhelp32Snapshot`) toutes les 5 s, seulement si un profil a ce déclencheur ; un programme déjà ouvert ne déclenche rien, sa fermeture non plus.

La bascule d'entrée (`@input|<clé d'écran>` parmi les propriétaires de raccourcis) lit le code 0x60, puis écrit l'autre entrée de la paire. Son raccourci ne s'enregistre que par `assign_hotkey` : `set_screen` garde celui du fichier, quoi qu'envoie l'interface.

### Éclairage nocturne

Windows n'a pas d'API pour l'éclairage nocturne : il le range dans deux valeurs binaires du registre (`CloudStoreStoreDefaultAccountCurrent`, état et réglages) et applique toute écriture dont l'horodatage avance. Chaque valeur est une enveloppe (horodatage en secondes Unix) autour d'une structure Bond compacte : champs numérotés dans l'ordre croissant, entiers en VLQ (en zigzag s'ils sont signés), valeurs par défaut omises. État : champ 0 présent si allumé, 10 si le changement est manuel, 20 l'heure du changement (FILETIME). Réglages : 0 planification, 10 présent pour des heures définies (absent : du coucher au lever du soleil), 20 et 30 heures de début et de fin, 40 température (1200 à 6500 K ; l'intensité de Windows en est la lecture linéaire, 4000 K par défaut). `nightlight.rs` relit toute la valeur, refuse une forme inattendue, ne remplace que les champs voulus et réécrit le reste octet pour octet (testé sur les valeurs relevées). Le format est aussi décrit par le crate sem-reg, dont le code n'est pas repris. Les deux clés sont surveillées : un changement venu de Windows (planification, page Écran) rafraîchit la fenêtre, le panneau et le menu.

### Économiseur d'écran

Windows lance l'économiseur choisi (`HKCU\Control Panel\Desktop\SCRNSAVE.EXE`, un programme en `.scr`) avec `/s` après le délai d'inactivité, `/p <fenêtre>` pour l'aperçu de sa fenêtre de réglage, `/c` pour ses réglages. MonitorMG le choisit et l'active comme cette fenêtre : valeur `SCRNSAVE.EXE` écrite ou retirée (« (Aucun) »), puis `SPI_SETSCREENSAVEACTIVE` ; le délai et l'écran de connexion passent par `SystemParametersInfo`. Une stratégie de groupe qui impose ces réglages est signalée, et les commandes sont désactivées.

Les économiseurs de MonitorMG sont des animations sur canevas (`ui/savers.js`), écrites ici : recréations de classiques, sans code ni image des originaux, chacune avec son crédit. `MonitorMG.scr` est un lien vers l'exécutable posé à côté de lui (une copie si le disque ne sait pas faire de lien, dans le dossier des données si celui de l'exécutable est en lecture seule), refait au démarrage s'il ne correspond plus. Lancé avec `/s`, l'exécutable ne démarre pas l'application : `saver::run` ouvre une fenêtre plein écran par écran actif (`saver.html`, capacité `saver` : la seule commande `saver_exit`), avec l'économiseur et ses réglages lus dans `config.json`, et quitte au premier clic, à la première touche ou dès que la souris bouge de plus de 8 px. `/p` laisse l'aperçu de Windows noir, `/c` renvoie à MonitorMG. L'aperçu lancé depuis la page passe `--saver <id>` en plus de `/s`.

Les `.scr` ajoutés sont choisis dans la boîte « Ouvrir » de MonitorMG (`saver_import`, `views::pick_file`), vérifiés (en-tête « MZ », 64 Mo au plus) et copiés dans `economiseurs\` du dossier des données, avec leurs crédits (nom, auteur, site). À la désinstallation, `MonitorMG.scr` est retiré et désélectionné ; un économiseur de la bibliothèque l'est aussi quand les données sont supprimées.

### Luminosité logicielle

`display::monitors()` donne à chaque écran actif sa luminosité matérielle (`LEVELS`) ou, à défaut, logicielle (`SOFT`, 100 % par défaut) avec `soft: true`. Le repli n'existe que dans l'application en marche (`enable_soft`) et après une première lecture matérielle : avant, tout écran paraîtrait muet. `set_brightness` note alors le niveau et demande au thread de surveillance (`WM_VEILS`) de mettre les voiles à jour ; `dim::sync` crée, déplace ou retire une fenêtre par écran d'après `display::veils()`. Un écran qui répond enfin en DDC/CI quitte `SOFT` à la relecture. Les profils n'enregistrent que la luminosité matérielle.

### Place des fenêtres

`store::capture` relève toujours les fenêtres d'application (visibles, titrées, sans propriétaire, ni outil ni masquées) ; elles ne sont remises en place que si « windows » n'est pas dans `exclude`, ce qui est le cas par défaut. Après `display::restore`, on attend `WINDOWS_SETTLE` que Windows ait fini de déplacer les fenêtres, puis `placement::restore` applique `SetWindowPlacement` ; une fenêtre agrandie est d'abord remise à sa place normale, pour s'agrandir sur le bon écran.

### Ligne de commande

`cli::parse` lit les arguments ; `main` traite `--json` et les erreurs dans le processus lancé, exécute la commande seule (`cli::alone`) si MonitorMG ne tourne pas, et laisse sinon le greffon d'instance unique la transmettre (`cli::run`). Les deux chemins partagent `brightness`, `input`, `power_down` et `switch_input`.

### Actions et annulation

Chaque modification d'affichage passe par `act()` : capture de l'état d'avant, application (sous confirmation si elle est risquée), entrée dans le journal avec sa source, mémorisation de l'état d'avant pour « Annuler ». La fenêtre de confirmation rétablit l'état d'origine si personne ne répond.

### Mises à jour

`update.rs` vérifie une fois par jour (option `updates`) ou sur demande. Une version trouvée suit les réglages `auto_update` : téléchargement de `MonitorMG-X.Y.Z-setup.exe` et de `SHA256SUMS.txt` depuis la release, gardé dans `%TEMP%\MonitorMG-maj` seulement si l'empreinte correspond ; installation ensuite, automatique ou au clic. L'adresse est construite à partir du numéro de version (chiffres et points), jamais tirée de la réponse de GitHub. Avant d'installer, l'empreinte du fichier est vérifiée à nouveau, et l'installation attend qu'aucun changement d'affichage n'attende confirmation et qu'aucune identification n'assombrisse d'écran.

L'installation passe par `cmd /c` : l'installateur NSIS (`/S` silencieux ou `/P` progression seule, `/UPDATE`, et `/FRESH` pour repartir de zéro), puis MonitorMG relancé, même si l'installation a échoué. MonitorMG se ferme aussitôt ; l'installateur, qui ferme sinon l'application par son chemin (Restart Manager), remplace les fichiers. `/FRESH` est traité par `windows/hooks.nsh` après l'installation : il efface `%APPDATA%\MonitorMG`. L'édition portable ne se met pas à jour seule : elle ouvre la page de la version.

Essai complet sans toucher à la version installée : une « MonitorMG Essai » compilée avec `MONITORMG_UPDATES=http://127.0.0.1:4600` (serveur local qui imite les releases) et `MONITORMG_DATA="MonitorMG Essai"` (son propre dossier de données), par `node_modules/.bin/tauri build --config '{"identifier":"app.monitormg.essai","productName":"MonitorMG Essai","mainBinaryName":"MonitorMGEssai","version":"X.Y.Z"}'`, avec un `CARGO_TARGET_DIR` temporaire pour ne rien mélanger à `target/`. Tauri CLI ignore la variable `TAURI_CONFIG`. Son identifiant propre en fait une instance unique distincte de `app.monitormg`, et les hooks NSIS utilisent `${PRODUCTNAME}` : ses données et son lancement avec Windows sont les siens.

Pour piloter la fenêtre d'une copie lancée hors de `target/`, `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333` ouvre WebView2 au protocole CDP.

Un programme lancé depuis l'application Claude (empaquetée en MSIX) hérite de son conteneur : ses écritures dans `%APPDATA%` et dans `HKCU` vont dans une copie privée, que Windows ne voit pas (constaté : l'éclairage nocturne allumé ainsi ne change rien à l'écran). Depuis Claude, on peut donc essayer ce qui passe par un service ou par l'écran (alimentation, que `powercfg` confirme ; fenêtres, dont l'économiseur plein écran), pas l'éclairage nocturne ni le choix de l'économiseur : ceux-là s'essaient en lançant la version d'essai depuis l'Explorateur.

### Données

`%APPDATA%\MonitorMG` : `config.json`, `logs\activite.jsonl`. En édition portable (fichier `portable` à côté de l'exécutable), tout va dans `data\` à côté, y compris les données WebView2.

## Commandes

```
cargo test                     # 70 tests ; le test réel lit la config et les écrans et fait valider chaque opération par Windows, sans rien appliquer
cargo test -- --ignored        # test réel de la luminosité, écran par écran (modifie puis rétablit)
cargo clippy --all-targets     # aucun avertissement attendu, lints de verrous compris
cargo audit                    # vulnérabilités connues des dépendances
npm ci && npm run test:ui      # fonctions de l'interface, traductions, typographie (node --test)
npm run test:pages             # chaque page dans Edge sans fenêtre : console, axe-core, débordements (environ 45 s)
node dev/serve.js ui 4517      # aperçu de l'interface dans un navigateur, avec un faux backend (dev/mock.js) ; ?s=dock, desk ou clone pour les écrans, &empty=1 sans profil, &lang=en pour l'anglais, &update=2.3.0&step=ready pour une mise à jour, &portable=1, &fast=1 pour des réponses sans délai simulé
node dev/captures.js           # captures d'écran du README (docs/screenshots/) depuis cet aperçu ; nécessite Playwright et les polices Segoe
node scripts/release.mjs       # installateur, édition portable et SHA256SUMS.txt dans dist/, avec la version de Tauri CLI figée par package-lock.json
```

## Publier une version

1. Mettre à jour `version` dans `Cargo.toml` et `tauri.conf.json`, et compléter `CHANGELOG.md`.
2. `cargo test`, `cargo clippy --all-targets`, `cargo audit`, `npm run test:ui`, `npm run test:pages` (l'intégration continue les lance aussi à chaque envoi).
3. `node scripts/release.mjs`, puis tester l'installateur sur une session propre : installation, lancement avec Windows, mise à jour par-dessus la version précédente, désinstallation.
4. Pousser le tag `vX.Y.Z`, ou, sans terminal, lancer le workflow `release` depuis l'onglet Actions sur `main` avec la case « release » cochée : il pose lui-même le tag de la version. Le workflow construit `dist/` sur un runner Windows, fait signer les exécutables si la signature est configurée ([SIGNATURE.md](SIGNATURE.md)), et crée la release en brouillon avec les trois fichiers et ses notes, tirées de `CHANGELOG.md` depuis cette version jusqu'à la dernière publiée. Lancé sans la case, il ne produit qu'un build de test, en artefact.
5. Relire le brouillon et publier : depuis la page de la release, ou depuis l'onglet Actions avec le workflow `publish` (son tag, par exemple `v2.2.1`). (Sans CI : `node scripts/release.mjs` et publier les trois fichiers de `dist/` à la main.)

### Signature

Voir [SIGNATURE.md](SIGNATURE.md) : options de signature (SignPath Foundation, Certum), intégration dans le workflow de release, et winget en complément. Le workflow `.github/workflows/release.yml` fait signer les exécutables par SignPath dès que le dépôt est configuré (secret `SIGNPATH_API_TOKEN`, variables `SIGNPATH_*`) ; sans configuration, il produit une release non signée.

### Tests des pages

`tests/pages.test.mjs` lance l'aperçu (`dev/serve.js`, faux backend `dev/mock.js` en `fast=1`) et Edge sans fenêtre (Chrome à défaut, ou `MONITORMG_BROWSER`), piloté par le protocole DevTools avec le WebSocket de Node : aucune bibliothèque de pilotage. Il ouvre la fenêtre principale dans chaque scénario d'écrans (`dock`, `desk`, `clone`), en français et en anglais, en clair et en sombre, à sa taille minimale (900 × 620), puis à sa taille par défaut et dans les états particuliers (sans profil, mise à jour, édition portable, éclairage nocturne jamais réglé, économiseur absent ou imposé, PC de bureau, sans veille) ; puis le panneau, la confirmation, l'identification et l'économiseur plein écran. Pour chaque vue : aucune erreur ni avertissement de console (ressource introuvable comprise), aucune violation d'axe-core (règles `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `best-practice`, celles des audits), aucune rangée ni bouton qui déborde ; une vue qui a des groupes repliables repasse le contrôle avec tous ses groupes ouverts. `MONITORMG_TEST_PORT` change le port de l'aperçu, pour lancer plusieurs parties du test en parallèle (`--test-name-pattern`). L'identification et l'économiseur, qui ne se parcourent pas, sont dispensés des règles de repère principal et de titre.

axe-core est la seule dépendance de développement ajoutée pour ces tests : c'est le moteur des audits d'accessibilité (version 4.14.1, figée par `package-lock.json`), sans dépendance propre, jamais livré avec l'application.

### Boîtes « Ouvrir »

Un `<input type="file">` de WebView2 ouvre la boîte « Ouvrir » dans le processus `msedgewebview2.exe` : Windows lui donne la taille qu'il retient pour ce programme (`ComDlg32\CIDSizeMRU`), partagée par toutes les applications WebView2. Une autre application peut l'avoir laissée minuscule (constaté : une simple barre de titre en bas de l'écran) ou en plein écran. MonitorMG ouvre donc lui-même ses boîtes « Ouvrir » : `views::pick_file` crée un `IFileOpenDialog` dans un thread COM dédié, rattaché à la fenêtre principale, et Windows retient sa taille pour MonitorMG seul. Les commandes `color_import`, `saver_import` et `saver_image` l'appellent, puis lisent le fichier choisi (`views::read_at_most` : rien n'est lu au-delà de la taille permise) ; l'interface n'envoie plus de fichier, seulement l'ordre de l'ouvrir.

### Indicateur à l'écran

Un raccourci (luminosité, bascule d'entrée, éclairage nocturne, profil) appelle `osd::show`, qui dépose ce qu'il faut montrer et poste `WM_OSD` à la fenêtre de surveillance : l'indicateur est une fenêtre de ce thread, qui a déjà sa boucle de messages, comme les voiles. Pas de WebView : une page web coûterait des dizaines de Mo et un temps d'ouverture. La fenêtre (popup sans activation, toujours au-dessus, hors d'Alt+Tab, coins arrondis de Windows 11 par DWM, ombre de classe) est créée au premier affichage puis seulement cachée ; une minuterie de 1,6 s, relancée à chaque appui, la cache, et le pointeur posé dessus aussi. Dessin en GDI sur un tampon : fond et texte aux couleurs des menus de Windows 11 selon le thème des applications, jauge à la couleur d'accent, glyphes de Segoe MDL2 Assets, à l'échelle de l'écran (`GetDpiForMonitor`). Pour la luminosité, il s'affiche avant les écritures DDC/CI (environ 100 ms par écran), avec le niveau de l'écran sous la souris.

Coût mesuré (test `osd::tests::cost`, ignoré par défaut, 200 affichages) : 436 Ko de mémoire privée au premier affichage, puis aucune hausse ; 3 objets GDI et 4 objets USER, stables ; environ 0,3 ms de processeur par affichage en version de débogage, rien une fois caché. `osd::tests::demo` l'affiche pour le regarder (`OSD_DEMO_S` secondes par variante).

## Conventions

- Interface en français, en chinois simplifié ou en anglais selon la langue de Windows (`GetUserDefaultUILanguage` : chinois pour la Chine et Singapour, français pour toutes ses variantes, anglais sinon ; forçable par la variable `MONITORMG_LANG=fr`, `en` ou `zh-CN`). Le texte français sert de clé : `t()` et les dictionnaires `EN` de `ui/i18n.js` et `ZH_CN` de `ui/zh-CN.js` (chargé avant `i18n.js` dans chaque page), `store::t` et `tr!` côté Rust, qui prennent les trois textes. Tout nouveau texte reçoit ses deux traductions ; `tests/i18n.test.mjs` vérifie le chinois et ses paramètres `{0}`.
- Phrases courtes, pas de tiret long, ponctuation française en français ; règles « craft » (pas de dégradé, de halo, de `transition: all`, espacements sur une base de 4 px).
- Tout nouvel appel exposé à l'interface doit être ajouté à `COMMANDS` dans `build.rs` et à la capacité de la fenêtre qui l'utilise.
- Gabarit des vues (`ui/style.css`) : le contenu s'arrête à `--page-w` dans toutes les vues sauf Disposition, un espace de travail qui prend toute la fenêtre et montre tout l'écran choisi sans défiler (deux colonnes à la taille d'ouverture, quatre dans une grande fenêtre ; vérifié par `tests/pages.test.mjs`), et sa largeur se mesure sur la vue (`--content-w`, en `cqw`) et non sur le conteneur qui défile : la barre de défilement (15 px dans WebView2) tient dans la marge et ne décale rien quand un groupe s'ouvre. Au bout d'une rangée (`.row`), une commande a l'une de deux largeurs : `--ctl` (liste, champ, raccourci, plage « 0 à 100 % ») ou `--ctl-l` (curseur, segments, paire de champs, `.pair.large`) ; un interrupteur ou un bouton garde la sienne. Des rangées indépendantes sont des cartes (`.stack`) ; un réglage et ses options, une seule carte (`.row-group`) ; une liste de plus de trois rangées secondaires, un groupe repliable (`fold()` dans `app.js`, ou `<details class="fold">` avec un id dans `index.html`), dont le titre résume le contenu et dont un avertissement ne doit jamais dépendre. L'état ouvert ou fermé est gardé par id dans le `localStorage` de la webview, hors de `config.json` : c'est une commodité d'affichage, sans valeur pour le backend. Au-delà de huit choix, une liste plutôt que des boutons.
- Pas de style en attribut (`style="…"`) : la CSP de l'application le bloque, alors que l'aperçu l'accepte. Passer par une classe ou `element.style.setProperty`.
- Les vues de la fenêtre principale (`ui/app/*.js`) sont des scripts classiques, chargés avant `app.js` et partageant sa portée : elles ne font, à leur chargement, que déclarer leurs fonctions et constantes et brancher leurs propres contrôles. Ce qui sert à plusieurs vues va dans `app.js` (« outils partagés des vues »), qui lance l'application une fois tout chargé. Une nouvelle vue s'ajoute à `index.html`, avant `app.js`.
- Une modification d'affichage passe par `act()` pour être journalisée et annulable.
- Les réglages se modifient par `save_with`, jamais en gardant le verrou pendant un appel à Tauri (voir « Concurrence »).
- Les valeurs à choix sont des `enum` (`OffMode`, `PowerSignal`, `Level`) ; une valeur inconnue dans le fichier prend la valeur par défaut au lieu de rendre tout le fichier illisible.
- Tauri CLI se met à jour volontairement : changer la version dans `package.json`, puis `npm install` pour régénérer `package-lock.json`.
