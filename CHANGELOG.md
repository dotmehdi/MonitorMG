# Journal des modifications

## 2.7.0

Un raccourci clavier montre maintenant son effet à l'écran, et un profil de couleur s'importe directement depuis MonitorMG. L'interface est remise d'aplomb : tous les réglages d'un écran se lisent d'un coup d'œil dans Disposition, et les longues listes se replient.

### Nouveautés

- **Indicateur à l'écran** : quand un raccourci agit, une petite fenêtre en bas au centre de l'écran sous la souris montre l'effet, puis s'efface : niveau de luminosité (jauge et valeur), entrée choisie, éclairage nocturne allumé ou éteint, profil appliqué. Fenêtre native de Windows, sans WebView : environ 0,4 Mo de mémoire au premier affichage, puis plus rien, et aucun calcul quand elle est cachée. Désactivable dans Paramètres, Raccourcis clavier.
- **Importer un profil de couleur** : dans l'inspecteur d'un écran (Disposition), « Importer… » à côté de la liste des profils de couleur. Le fichier `.icc` ou `.icm` choisi est vérifié (un profil d'écran, rien d'autre), installé dans Windows sans droits d'administrateur, puis associé à l'écran et retenu par MonitorMG comme les autres. Un profil déjà installé n'est jamais remplacé : un autre fichier du même nom reçoit un numéro.

### Interface

- **Groupes repliables** : les longues listes se réduisent à leur titre, avec leur contenu résumé dessous, comme dans les Paramètres de Windows. Dans DDC/CI, une ligne par famille (image, couleur, son, autres) dit les réglages activés ; dans Économiseur d'écran, une ligne par origine ; dans Paramètres, les étapes de luminosité, la liste des raccourcis et les options de mise à jour. MonitorMG retient ce que vous ouvrez et fermez.
- **Des vues au même gabarit** : même largeur de contenu et même bord droit partout ; Disposition, elle, garde toute la fenêtre. La barre de défilement ne décale plus les rangées par rapport à l'en-tête. Au bout des rangées, les listes, champs et raccourcis ont tous la même largeur ; les curseurs, sélecteurs et paires de champs en partagent une seconde.
- **Disposition, tout d'un coup d'œil** : à la taille d'ouverture, tous les réglages de l'écran tiennent sans défiler ; dans une grande fenêtre, ils se rangent sur quatre colonnes et le plan des écrans y gagne en hauteur. Les fréquences restent toutes visibles, en cases égales sur une seule ligne.
- Panneau de la zone de notification : les profils s'alignent en colonnes égales, et les choix d'un écran (entrée, préréglage couleur) remplissent chaque ligne jusqu'au bord, sans rendre le panneau plus haut.
- Un nom de profil de couleur trop long pour sa liste finit par « … » au lieu de déborder sur plusieurs lignes.

### Corrections

- Les boîtes « Ouvrir » de MonitorMG (profil de couleur, économiseur `.scr`, image du logo) s'ouvrent à leur taille normale. Elles reprenaient la taille que Windows retient pour toutes les applications WebView2, parfois minuscule, au point de n'afficher qu'une barre de titre. MonitorMG les ouvre maintenant lui-même, rattachées à sa fenêtre.
- Deux profils ne peuvent plus s'appliquer au branchement des mêmes écrans : seul le premier de la liste le faisait, sans prévenir. Activer l'option sur un second est refusé, avec le nom de celui qui l'a déjà ; un profil remplacé par un affichage déjà couvert la perd, et l'activité le signale. Les profils d'un dock branché tantôt sur les écrans de la maison, tantôt sur ceux du bureau ne sont pas concernés : leurs modèles diffèrent. Un fichier de réglages qui en contenait deux garde l'option sur le premier seulement, celui qui s'appliquait déjà.

## 2.6.0

Chaque écran retrouve son profil de couleur, même quand Windows le voit revenir par un dock ou un autre port. L'interface existe aussi en chinois simplifié ; les écrans en portrait et le panneau de la zone de notification sont corrigés.

### Nouveautés

- **Profil de couleur par écran** (Disposition, inspecteur de l'écran) : choisissez le profil ICC d'un écran, en SDR et en HDR. Windows l'oublie quand l'écran revient par un dock ou un autre port, qu'il voit comme un nouvel écran ; MonitorMG le réassocie à chaque branchement. « Celui de Windows » laisse Windows décider. Windows applique la courbe de calibration du profil (VCGT, MS00) à l'ouverture de session suivante, une courbe MHC2 aussitôt. Sous Windows 11 et Windows 10 récents, sans droits administrateur.
- **Interface en chinois simplifié** : fenêtres, panneau, menu de la zone de notification, messages et installateur, quand Windows est en chinois simplifié (Chine ou Singapour). Contribution de sakamoto-king.

### Corrections

- Disposition : un écran en portrait est dessiné en portrait, même quand le pilote donne à Windows la taille du signal, non tournée (constaté avec un écran pivoté à 270°). Les aperçus des profils déjà enregistrés sont corrigés à l'affichage.
- Panneau de la zone de notification : il s'ouvre contre la barre des tâches, près des icônes de notification, quel que soit le bord où elle se trouve (en bas, en haut, à gauche, à droite), même masquée automatiquement. Il s'ouvrait toujours en bas à droite (#44).

### Projet

- Dépendances : serde_json 1.0.157, qui corrige trois failles publiées le 6 décembre (RUSTSEC-2026-0649, RUSTSEC-2026-0650, RUSTSEC-2026-0659), dont un dépassement de pile sur un JSON hostile ; MonitorMG lit en JSON la réponse de GitHub quand il cherche une mise à jour. serde, async-executor et pin-project-lite quittent des versions retirées de crates.io.

## 2.5.0

Une interface retravaillée dans le détail. La page DDC/CI montre un écran à la fois, ses réglages rangés par famille ; les textes vont à l'essentiel ; l'interface tient face aux noms longs, aux écrans nombreux et aux réglages qui ne répondent pas. Pour signaler un problème, un rapport de diagnostic se copie en un clic.

### Nouveautés

- **Rapport de diagnostic** (Paramètres, Données) : « Copier » met dans le presse-papiers la version, Windows, les cartes graphiques, chaque écran (modèle, branchement, mode, échelle, HDR, luminosité et la voie qui la règle) et les 40 dernières entrées du journal, sans numéro de série ni chemin de fichier. « Signaler un problème » ouvre le formulaire de signalement sur GitHub.
- **DDC/CI, un écran à la fois** : un sélecteur en haut de la page choisit l'écran, le même que celui sélectionné dans Disposition. Les réglages du panneau sont rangés par famille (image, couleur, son, autres), chacune dans une seule carte, avec les options d'un réglage juste dessous. La section Extinction, commune à tous les écrans, n'est plus repoussée sous la liste de chacun.

### Corrections

- Pages de réglages : les boutons de l'en-tête finissent au bord droit des rangées, et non plus à celui de la fenêtre.
- Activité : en anglais, l'heure sur 12 heures (« 10:42 PM ») ne passe plus sur deux lignes. Le bouton « Annuler » garde un libellé court ; ce qu'il annule s'affiche au survol.
- Identification : coins arrondis comme ceux des fenêtres de Windows 11.
- DDC/CI, Éclairage nocturne, Alimentation, Économiseur d'écran : le texte d'introduction tient en une phrase courte, au lieu de la même explication répétée sur trois pages.
- Panneau : un réglage dont l'écran ne donne pas la valeur affiche « Sans réponse » à la place de son curseur, au lieu d'un faux zéro et d'un texte coupé ou sur deux lignes.
- Panneau : les curseurs qui partagent une icône avec un autre réglage du même écran (gains rouge, vert et bleu, netteté, réglages du fabricant) affichent leur nom.
- Paramètres, raccourcis clavier : les touches gardent leur hauteur quand le nom du profil passe sur deux lignes.
- Disposition : une tuile très étroite (écran en portrait) n'affiche plus que son numéro, plutôt que les premières lettres du nom.

### Projet

- Formulaires de signalement sur GitHub (problème, idée), en français et en anglais, qui demandent le rapport de diagnostic.
- Tests des pages dans l'intégration continue : chaque vue de la fenêtre, le panneau et les autres fenêtres, dans Edge sans fenêtre, en français et en anglais, en clair et en sombre (erreurs de console, accessibilité par axe-core, débordements). Les traductions et la typographie sont aussi vérifiées à chaque envoi.
- Fenêtre principale : `ui/app.js` (2 150 lignes) découpé en un fichier par vue (`ui/app/`), sans changement de comportement ; les tests des pages le vérifient vue par vue.
- Six traductions anglaises en double retirées ; « Éteindre l'écran » en avait deux différentes, celle qui s'affichait (« Turn display off ») est gardée.
- Scénario « pire cas » dans le faux backend (`?s=pire` : cinq écrans, noms et textes aux limites réelles des champs), vérifié par les tests des pages en français et en anglais.
- Captures du README refaites avec l'interface actuelle : nouvelles pages dans la navigation, DDC/CI un écran à la fois, éclairage nocturne dans le panneau.

## 2.4.0

MonitorMG reprend trois autres pages des paramètres de Windows. Ce sont les réglages de Windows eux-mêmes, sans couche ajoutée : ce qui se règle dans MonitorMG se retrouve dans Windows, et inversement.

### Nouveautés

- **Éclairage nocturne** : allumé ou non, intensité, planification du coucher au lever du soleil ou à heures définies. Il a son interrupteur et son curseur d'intensité dans le panneau (masquables), un sous-menu au clic droit sur l'icône de notification (état et intensité par paliers) et un raccourci clavier global (Paramètres, Raccourcis clavier). Un changement fait dans Windows, ou par sa planification, apparaît aussitôt dans MonitorMG.
- **Alimentation** : délais avant d'éteindre l'écran, de mettre en veille et en veille prolongée, et actions de la fermeture du capot, du bouton d'alimentation et du bouton de mise en veille, sur batterie et sur secteur, pour le mode d'alimentation actif. Seules les actions possibles sur la machine sont proposées. Sans batterie, une seule colonne.
- **Économiseur d'écran** : les réglages de Windows (actif, délai, écran de connexion à la reprise) et une bibliothèque.
  - Six économiseurs de MonitorMG, avec leurs réglages et un aperçu animé. Ce sont des recréations, écrites pour MonitorMG et créditées : logo rebondissant (d'après bouncingdvdlogo.com, de tbayri ; logo DVD redessiné, MonitorMG, texte ou image), champ d'étoiles et polygones (d'après Windows 3.1), pluie de caractères (d'après « Matrix », Simon Whiteley), jeu de la vie (John H. Conway), horloge.
  - Les économiseurs fournis avec Windows, avec leur aperçu et leurs réglages.
  - Les fichiers `.scr` que vous ajoutez, copiés dans la bibliothèque avec leur auteur et leur site.

### Corrections

- La vérification quotidienne des mises à jour compte le temps passé en veille : un PC mis en veille chaque soir vérifie bien une fois par jour.
- La luminosité de l'écran intégré d'un portable n'attend plus Windows sans limite : au-delà de 5 s (réglable dans Paramètres, nouvelle section Avancé), elle est indiquée sans réponse et les autres écrans restent réglables.
- Fenêtre à sa hauteur minimale : le plan de disposition garde sa place, le panneau de l'écran choisi défile.

### Technique

- Éclairage nocturne : Windows n'ayant pas d'API pour lui, MonitorMG relit et réécrit ses deux valeurs du registre (format Bond compact), en ne changeant que les champs voulus. Aucune nouvelle dépendance.
- Alimentation : API de gestion de l'alimentation de Windows (powrprof), mode actif réactivé après chaque écriture.
- Économiseur : `MonitorMG.scr`, lien vers l'exécutable posé à côté de lui, que Windows lance avec `/s`. La désinstallation le retire et le désélectionne.
- Tests : 66 (dont lecture et réécriture à l'identique des valeurs d'éclairage nocturne relevées sur une vraie machine).
- Essai réel : alimentation (écriture confirmée par `powercfg`), économiseurs plein écran, éclairage nocturne et choix de l'économiseur.

## 2.3.2

Audit n° 3 (`docs/AUDIT-3.md`) : code, sécurité, documentation et interface.

### Interface

- Identification des écrans dupliqués : le trait entre « 1 » et « 2 » ne descend plus sur le nom de l'écran, sur la carte comme dans la tuile du plan. Les noms longs restent dans la carte, sur deux lignes au plus.
- Fenêtre étroite : une liste déroulante passe sous son libellé au lieu de l'écraser sur trois lignes (« Mise à l'échelle »).
- Le panneau se met à jour une seule fois après un profil, au lieu de relire deux fois ses réglages DDC/CI.
- Textes français : espaces insécables avant « : ; ! ? % », dans les guillemets et entre un nombre et son unité ; « Aucune » au lieu d'un tiret dans le choix des entrées.
- Accessibilité : la tuile d'un écran et les boutons de raccourci s'annoncent avec le texte affiché ; contraste de la résolution sur la tuile choisie, en thème sombre ; infobulle d'un raccourci de profil avec sa combinaison complète.

### Performances

- Liste des écrans 24 fois plus rapide (7,3 ms à 0,3 ms derrière un dock USB4) : le mode natif de chaque écran est lu une fois par branchement. Elle sert à chaque rafraîchissement de la fenêtre, du panneau et du menu, et à chaque raccourci de luminosité.
- La fenêtre nomme les écrans des réglages de profil sans réénumérer l'affichage pour chacun.

### Sécurité

- Dépendances : url 2.5.9 et cookie 0.18.3 (RUSTSEC-2026-0592, RUSTSEC-2026-0594, sans effet connu sur MonitorMG).
- Mises à jour : le numéro de version lu sur GitHub ne contient que des chiffres et des points.
- Une commande de l'interface ne crée plus de préférences pour un écran qui n'est pas branché, et une mise à l'échelle au-delà de celles de l'écran est refusée (profil d'un écran 4K appliqué à un écran plus petit, sur le même connecteur du dock).

### Technique

- En-têtes de module et commentaires de documentation complétés ; `docs/DEVELOPPEMENT.md` à jour (version d'essai construite par `tauri build --config`).
- 54 tests Rust, 5 tests de l'interface.

## 2.3.1

Correction : avec un dock utilisé à la maison et au bureau, un écran prenait le nom et les réglages DDC/CI d'un autre.

### Écrans

- Nom, réglages DDC/CI (volume, contraste, entrées…), plage et code de la luminosité, raccourci de bascule d'entrée : chaque écran a désormais les siens, reconnus à son modèle et à son numéro de série. Ils étaient rangés par connecteur, et un dock USB4 donne les mêmes connecteurs aux écrans de la maison et à ceux du bureau : l'AORUS s'appelait « HP Droit », et les HP, sans haut-parleurs, recevaient le réglage du volume de l'AORUS.
- Deux écrans identiques (deux HP 324ph) sont distingués par leur numéro de série.
- Les réglages déjà faits sont repris par l'écran dont ils portent le modèle. Ceux de deux écrans jumeaux ne le sont que si chacun est sur son connecteur d'origine ; sinon, il faut les nommer à nouveau une fois.
- Un profil appliqué au branchement ne s'applique plus si d'autres écrans occupent ses connecteurs.

### Technique

- `display::seen` lit le numéro de série dans l'EDID que Windows garde au registre ; `rekey::ids` en tire l'identité de chaque écran branché, `rekey::adopt` reprend les réglages rangés par connecteur.
- `Store::here` associe chaque connecteur à l'écran branché ; tout passe par `screen`, `screen_mut` et `by_key`. L'interface n'a pas changé.
- 52 tests Rust.

## 2.3.0

Nouveauté : MonitorMG se met à jour lui-même, depuis les releases de GitHub.

### Mises à jour

- Paramètres, « Mises à jour » : vérification, téléchargement et installation, chacun automatique ou non. Par défaut, rien ne change : vérification désactivée, téléchargement et installation au clic (« Télécharger », puis « Installer »).
- L'installateur est téléchargé depuis la release et gardé seulement si son empreinte SHA-256 est celle annoncée dans le `SHA256SUMS.txt` publié avec lui. Elle est vérifiée à nouveau juste avant l'installation.
- Installation silencieuse, ou avec une simple fenêtre de progression. MonitorMG se ferme le temps de l'installation et revient de lui-même, en arrière-plan si sa fenêtre était fermée. Si l'installation échoue, l'ancienne version revient.
- Profils, réglages et journal sont gardés. « Conserver les profils et réglages » désactivé, la nouvelle version repart de zéro ; un avertissement le rappelle sous le réglage.
- L'installation automatique attend qu'aucun changement d'affichage n'attende confirmation et qu'aucune identification n'assombrisse d'écran.
- Édition portable : vérification seulement ; la nouvelle archive se télécharge depuis la page de la version.

### winget

- Première soumission au dépôt officiel de winget (microsoft/winget-pkgs#486724), manifestes au schéma 1.28.

### Technique

- `update.rs` : requête WinHTTP générique (code HTTP vérifié, taille bornée, redirections suivies), SHA-256 par l'API de chiffrement de Windows ; commandes `download_update`, `install_update`, `set_auto_update`.
- `windows/hooks.nsh` : option `/FRESH` ; données et lancement avec Windows désignés par le nom du produit.
- Version d'essai complète, isolée de la version installée : `MONITORMG_UPDATES`, `MONITORMG_DATA` (voir `docs/DEVELOPPEMENT.md`).
- 50 tests Rust, 5 tests de l'interface. Essai de bout en bout sur une version d'essai installée : mise à jour automatique silencieuse avec données gardées, mise à jour au clic avec fenêtre de progression et données effacées, fichier corrompu refusé, vérification quotidienne avec relance en arrière-plan.

## 2.2.4

Correction : en mode Dupliquer, seul le premier écran se réglait.

### Écrans dupliqués

- La tuile commune est numérotée « 1 | 2 », comme dans Windows. Un sélecteur sous le nom de l'écran choisit celui à régler.
- Chaque écran dupliqué garde sa luminosité et son HDR. Résolution, mise à l'échelle et orientation se règlent depuis l'écran source, qui porte l'image.
- La vue DDC/CI et le panneau de la zone de notification affichent tous les écrans dupliqués, avec leurs propres réglages.
- Chaque écran reçoit désormais ses propres commandes DDC/CI. Avant, l'association reposait sur un ordre supposé et pouvait régler le mauvais écran.

### Identification

- Des écrans dupliqués partagent une carte « 1 | 2 ». Ils sont désignés à tour de rôle, 2,5 s chacun : l'écran désigné se distingue par sa luminosité, les autres s'assombrissent, puis chacun retrouve son niveau.
- La luminosité passe d'un niveau à l'autre en fondu, en 0,7 s, plutôt que d'un coup.
- Paramètres, « Identification » : luminosité de l'écran désigné (inchangée par défaut, ou 25 à 100 %) et des autres écrans (0 % par défaut, jusqu'à 50 %).
- Une seule identification à la fois : un clic pendant l'affichage est ignoré, il prendrait un écran assombri pour son vrai niveau.

### Technique

- `display::targets` range les écrans dupliqués dans l'ordre de leurs poignées physiques (`children`).
- Nouvelle commande `set_identify`, réglage `identify` dans `config.json`.
- 47 tests Rust, 5 tests de l'interface.

## 2.2.3

Correction : un profil qui laisse les écrans noirs pouvait bloquer l'affichage, même après avoir rebranché les écrans.

### Profils

- Appliquer un profil à la main (fenêtre, panneau, menu, raccourci clavier ou raccourci bureau) passe désormais par la confirmation des changements, comme une résolution ou une fréquence : sans réponse dans le délai, la disposition précédente revient. Les profils appliqués automatiquement (branchement, heure, alimentation, programme) restent sans fenêtre. La confirmation se règle toujours dans les paramètres.
- Tant que le changement n'est pas confirmé, Windows ne l'enregistre pas. Débrancher puis rebrancher les écrans rend la disposition d'avant, au lieu de réappliquer celle qui ne s'affichait pas (constaté avec une station USB4 : écrans noirs à chaque rebranchement).

### Interface

- Le mode d'extinction « Mise en veille de Windows » s'appelle désormais « Extinction de Windows » : il coupe l'affichage, il ne met pas le PC en veille.

### Technique

- `display::restore` peut appliquer sans enregistrer dans la base d'affichage de Windows ; `display::persist` enregistre la disposition gardée.
- 46 tests Rust, 5 tests de l'interface.

## 2.2.2

Correction : profils et réglages DDC/CI perdus quand Windows renumérote les connecteurs des écrans.

### Profils

- Après une réinstallation ou une mise à jour du pilote graphique, ou un écran rebranché sur un autre port, Windows peut changer l'identifiant de connecteur d'un écran (constaté : 271 et 272 devenus 273 et 274). Les profils enregistrés désignaient encore les anciens : « Aucun écran de ce profil n'est branché », alors que les écrans l'étaient.
- MonitorMG rattache désormais chaque écran d'un profil à l'écran branché du même modèle, sur le même adaptateur : au démarrage, à chaque branchement et avant d'appliquer un profil, application au branchement comprise. Le profil est réécrit avec les nouveaux identifiants et l'activité le signale.
- Les profils mémorisent le modèle de leurs écrans (identifiant tiré de l'EDID). Ceux enregistrés avant cette version sont reconnus au nom de leurs écrans.
- Deux écrans du même modèle sont appariés dans l'ordre de leurs connecteurs, et seulement s'ils sont branchés tous les deux ; un écran qu'aucune information ne permet de reconnaître n'est jamais rattaché.

### Réglages DDC/CI

- Même cause : les préférences d'un écran (plage de luminosité, code de luminosité, réglages liés, entrées et raccourci de bascule, nom, écran bloqué) ne s'appliquaient plus. Elles suivent désormais leur écran, et le raccourci de bascule d'entrée est réenregistré.
- Des réglages déjà faits sous le nouvel identifiant ne sont jamais écrasés ; des préférences vides, avec seulement les capacités lues sur l'écran, sont remplacées.

### Technique

- Nouveau module `rekey.rs` ; `display::seen`, `display::placed`, `display::rekey`.
- 45 tests Rust, 5 tests de l'interface.

## 2.2.1

Quatre compléments à la 2.2.0, jamais publiée seule : cette version la contient.

### Luminosité logicielle

- Un écran qui ne répond ni en DDC/CI ni en WMI (adaptateur, dock, téléviseur) a désormais son curseur : un voile sombre, traversé par les clics, l'assombrit. Fenêtre, panneau, menu, raccourcis et luminosité selon l'heure le règlent comme les autres.
- Le voile ne rend jamais l'écran noir, disparaît avec MonitorMG et laisse la place à la luminosité matérielle dès que l'écran répond. Il apparaît sur les captures d'écran et ne s'enregistre pas dans les profils.

### Place des fenêtres

- Un profil mémorise les fenêtres ouvertes à son enregistrement et peut les remettre en place après son application : « Réglages appliqués… », « Place des fenêtres ». Désactivé par défaut.
- Une fenêtre est reconnue par son programme, sa classe et l'empreinte de son titre ; le titre lui-même n'est jamais enregistré. Les fenêtres d'un programme lancé en administrateur restent où elles sont.

### Ligne de commande

- `--brightness <0 à 100> [--screen <numéro ou nom>]`, `--input <numéro ou nom>`, `--off`, et `--json` pour lire l'état des écrans et des profils.
- Transmises à MonitorMG s'il tourne, sinon exécutées seules : de quoi piloter les écrans depuis un script, le Planificateur de tâches ou une touche de Stream Deck (action « Ouvrir » sur un raccourci Windows).

### Mises à jour

- Paramètres, « Mises à jour » : vérification quotidienne sur option, désactivée par défaut, et bouton « Vérifier maintenant ». Une seule requête à GitHub ; rien n'est téléchargé ni installé.

### Technique

- Nouveaux modules `dim.rs`, `placement.rs`, `cli.rs`, `update.rs` ; `screens_off`, la bascule d'entrée et les réglages liés ont un cœur utilisable sans l'application.
- 35 tests Rust, 5 tests de l'interface.

## 2.2.0

Trois automatismes : la luminosité suit l'heure, les profils se déclenchent seuls, et un raccourci bascule l'entrée d'un écran.

### Luminosité selon l'heure

- Paramètres, « Luminosité selon l'heure » : jusqu'à 12 étapes (une heure, une luminosité) que tous les écrans réglables suivent chaque jour, chacun dans sa plage.
- Transition douce, minute après minute, d'une étape à la suivante ; ou paliers, d'un coup à chaque étape.
- Un réglage manuel reste en place jusqu'à l'étape suivante. Les réglages DDC/CI qui suivent la luminosité (contraste, température de couleur…) suivent aussi l'heure.
- La luminosité prévue est appliquée au démarrage et à la sortie de veille.

### Déclencheurs de profils

- Menu d'un profil, « Déclencheurs… » : chaque jour à heure fixe, au passage sur secteur ou sur batterie, au lancement d'un programme.
- Comme l'application au branchement : consignés dans l'activité (sources Planification, Alimentation, Programme), annulables, sans boîte de dialogue.
- Une horloge sur le profil rappelle ses déclencheurs.

### Bascule d'entrée par raccourci

- Vue DDC/CI : deux entrées de l'écran et une combinaison de touches. Le raccourci passe de l'une à l'autre, partout dans Windows : un écran partagé par deux machines sans boîtier KVM.
- L'entrée affichée est lue sur l'écran ; illisible, le raccourci va vers la première entrée.

### Technique

- Nouveau module `auto.rs` : un thread réveillé chaque minute, à la sortie de veille et aux changements d'alimentation ; la liste des processus n'est lue (toutes les 5 s) que si un profil attend un programme.
- 27 tests Rust, 5 tests de l'interface.

## 2.1.0

Corrections issues de l'audit du code (`docs/AUDIT-2.md`).

### Fiabilité

- Deux situations pouvaient figer toute l'application (icône, menu, fenêtres, raccourcis), sans message : un raccourci clavier, la fermeture du panneau ou de la fenêtre au moment où le menu de notification se reconstruisait ou la fenêtre s'ouvrait. Corrigé, et les lints Clippy de verrous sont activés.
- Raccourcis bureau : appliqués par MonitorMG s'il tourne déjà (journal, annulation, réglages DDC/CI), sinon directement mais avec les réglages DDC/CI. Un écran bloqué n'est plus interrogé.
- Une configuration modifiée à la main n'arrête plus la relecture de la luminosité : les valeurs hors bornes sont corrigées à la lecture.
- Un raccourci refusé par Windows ne fait plus perdre le précédent.
- Un changement de mode interrompu ne laisse plus de réglages en attente dans le registre.
- Vue DDC/CI : deux modifications rapprochées sont gardées toutes les deux, et un nom en cours de saisie n'est plus effacé par un rafraîchissement.
- « Remplacer par l'affichage actuel » ne fige plus le menu pendant la relecture des écrans, et demande confirmation.
- Bouton marche/arrêt du panneau : un état illisible propose d'allumer, jamais d'éteindre.
- Les réponses recopiées par certains écrans (BenQ EW3270U) ne s'affichent plus comme des valeurs.
- L'extinction DDC/CI ne vise que les écrans qui l'annoncent, avec leurs seules valeurs.
- Deux écrans du même modèle prennent leur numéro dans leur nom.
- Les profils gardent le niveau réel de luminosité : changer la plage d'un écran ne les modifie plus.

### Performances

- Le menu de notification n'est reconstruit qu'une fois par rafale d'événements, et seulement si son contenu change.
- Portables : la connexion WMI est gardée au lieu d'être rouverte à chaque pas du curseur.
- Un échange DDC/CI n'ouvre plus que les poignées de l'écran visé ; un seul thread suit les rafales de branchement.

### Sécurité

- Version de Tauri CLI figée (`package.json`, `package-lock.json`) : rien n'est téléchargé à la volée pendant la publication.
- Fenêtre principale réduite aux permissions d'événements ; valeurs DDC/CI à choix vérifiées par le backend.

### Code

- `main.rs` découpé en modules (`views`, `tray`, `hotkeys`, `watch`), erreurs DDC/CI typées, `enum` pour les réglages à choix, outils de l'interface partagés (`ui/common.js`).
- 19 tests Rust, 4 tests de l'interface, intégration continue (GitHub Actions).

## 2.0.3

- Avec plusieurs écrans externes, seul le premier répondait : luminosité, réglages DDC/CI et lecture des commandes échouaient sur les autres (« Cet écran ne permet pas de régler la luminosité »). Corrigé ; le test réel vérifie désormais chaque écran.
- Le panneau s'agrandit quand un message apparaît, au lieu de rogner la liste des écrans. Les messages d'erreur nomment l'écran et le réglage en cause.

## 2.0.2

- Gamma (code 0x72) affiché en valeur réelle : 1,8, 2,0, 2,2… au lieu des codes bruts.
- Mise à l'échelle de l'image (code 0x86) nommée : 1:1, Proportions, Plein écran…

## 2.0.1

- Les réglages à choix (entrée, préréglage couleur…) s'affichent avec leur vraie valeur : elle était ramenée au maximum annoncé par l'écran, ce qui montrait par exemple « DVI 1 » pour un écran en DisplayPort.
- Un réglage qui annonce un maximum nul n'est plus pris pour un écran muet.
- La température de couleur (code 0x0C) peut être ajoutée au panneau.

## 2.0.0

Toutes les commandes DDC/CI de vos écrans réunies dans MonitorMG, inspirées de Twinkle Tray.

### Panneau de la zone de notification

- Clic gauche sur l'icône : un panneau avec la luminosité de chaque écran, ses réglages DDC/CI choisis et les profils. Double clic : la fenêtre. Le clic droit garde son menu.
- Un seul curseur pour tous les écrans, d'un bouton.
- Molette sur un curseur pour l'ajuster.
- Bouton marche/arrêt par écran (code DDC/CI D6).
- Changer d'entrée demande un second clic : l'écran quitte alors ce PC.

### DDC/CI

- Nouvelle vue DDC/CI : les commandes annoncées par chaque écran (chaîne de capacités MCCS), lues une fois puis gardées.
- Réglages continus en curseur : contraste, volume, gains et niveaux de noir RVB, netteté, gamma, saturation, teinte, et tout code du fabricant.
- Réglages à choix : entrée, préréglage couleur, sourdine, mode d'affichage, langue du menu de l'écran.
- Plage par réglage, et réglages qui suivent la luminosité jusqu'au seuil choisi.
- Ajout manuel d'un code VCP ; les codes de remise à zéro sont refusés.
- Liste de tous les codes annoncés, pour le diagnostic.
- Luminosité : plage par écran pour harmoniser des écrans différents, code VCP au choix (0x10, 0x13, 0x6B), choisi seul si l'écran n'annonce pas 0x10.
- Blocage de DDC/CI pour un écran qui fige le PC quand on l'interroge.
- Nom et présence de chaque écran dans le panneau.
- « Éteindre les écrans » : veille de Windows, signal DDC/CI (veille, arrêt ou les deux), ou les deux.

### Raccourcis clavier

- Monter et baisser la luminosité de tous les écrans, avec un pas réglable. Les réglages liés suivent.

### Divers

- Nouveau logo : icône de l'application, de l'installateur et choix « Logo » dans la zone de notification. Kit complet et guide dans `brand/`.
- L'activité indique « Panneau » pour les actions lancées depuis le panneau.

## 1.0.0

Première version publique.

### Affichage

- Activer ou désactiver un écran, le placer par glisser-déposer avec aimantation ou au clavier, choisir l'écran principal.
- Résolution, fréquence, orientation, mise à l'échelle, HDR et luminosité (DDC/CI pour les écrans externes, WMI pour l'écran d'un portable).
- Préréglages de projection (Étendre, Dupliquer, Écran du PC, Second écran) et identification des écrans.
- Luminosité depuis le menu de notification : paliers de 0 à 100 % et panneau à curseurs pour le réglage précis.
- Éteindre les écrans depuis le menu de notification ou un raccourci clavier global, comme la mise en veille de l'affichage de Windows : une touche ou la souris les rallume.
- Icône de la zone de notification au choix parmi cinq, adaptée au thème de la barre des tâches.
- Confirmation des changements risqués, avec retour automatique ; délai réglable, confirmation désactivable.

### Profils

- Enregistrer l'affichage et le rappeler depuis la fenêtre, la zone de notification, un raccourci clavier global ou une icône sur le bureau.
- Application automatique au branchement d'un ensemble d'écrans (dock).
- Réglages appliqués au choix, profil par profil : mise à l'échelle, HDR et luminosité peuvent garder leur valeur actuelle.
- Luminosité enregistrée dans les profils.
- Profils robustes : écrans absents ignorés, configuration adaptée si Windows refuse les réglages exacts.

### Suivi et fiabilité

- Vue Activité : historique de chaque changement avec sa source et son résultat.
- Annulation de la dernière modification (fenêtre, `Ctrl+Z`, menu de notification).
- Journal de diagnostic tournant ; erreurs internes consignées.
- Modifications d'affichage sérialisées : jamais deux à la fois.

### Sécurité et confidentialité

- Aucune connexion réseau, aucune donnée collectée, aucun droit administrateur.
- Permissions limitées fenêtre par fenêtre, politique de contenu stricte.

### Distribution

- Installateur français et anglais, sans droits administrateur, avec WebView2 embarqué.
- Édition portable : toutes les données restent à côté de l'exécutable.
- La désinstallation retire le lancement avec Windows et, sur demande, les données.
- Logiciel libre sous licence MIT, affichée par l'installateur et jointe à l'édition portable.
