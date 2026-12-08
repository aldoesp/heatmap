# Validation comparative des cartes RSSI de WiFi Heatmapper

26 novembre 2026 · Branche `feature/directional-extrapolation` · État de travail sur `b7ba664`

## Résumé exécutif

**Conserver Régularisé par défaut.** Directionnel reproduit un plan affine à l’erreur d’arrondi près et ses décisions géométriques sont reproductibles. Sur les 17 campagnes réelles dédupliquées, il prédit moins souvent que les deux autres méthodes dans chacune des quatre comparaisons. En retrait d’un point à 5 GHz, les trois méthodes répondent ensemble sur 626 cibles. Leur erreur absolue moyenne est de **7,52 dB pour Hybride, 7,50 pour Régularisé et 8,16 pour Directionnel**.

Le cas le plus préoccupant concerne une région retirée à 5 GHz. Directionnel estime **+51,8 dBm** pour une mesure de **−87 dBm**. Le trajet respecte la portée autorisée, mais le prolongement multiplie par 26,5 la variation de RSSI sur un profil intérieur de seulement 1,07 px. Une carte peut donc respecter toutes ses contraintes géométriques et afficher une estimation radio invraisemblable.

Sur le petit plan de performance, le premier affichage directionnel prend **385 ms** en médiane, une relecture du cache **1,4 ms** et un PNG **229 ms**. Sur le grand plan, les mesures de calcul et d’export sont détaillées plus bas. Le niveau de performance acceptable pour un appareil cible reste à définir.

## Méthodologie et population

L’extraction ouvre `backend/data/heatmap.db` en lecture seule, impose `query_only` et utilise une transaction de lecture pour obtenir un instantané cohérent, journal SQLite inclus. La base contient 666 scans `live` et 35 scans `test`. Seuls les scans `live` de points activés, avec coordonnées valides, RSSI dans [−127, 0], bande demandée et BSSID autorisé entrent dans l’analyse. Les 12 scans sans campagne sont tous en mode test.

Sur 29 campagnes inventoriées, 22 fournissent des observations admissibles. On conserve le meilleur RSSI à une même position, dans la même campagne, pour le même BSSID, la même bande et la même fréquence. Une empreinte SHA-256 du contenu ordonné (coordonnées normalisées, radio, bande, fréquence et RSSI) identifie les campagnes identiques malgré les changements d’identifiants. L’original est prioritaire devant les copies et les imports CSV. Cette règle élimine cinq copies, dont deux du jeu « 226 ». Elle conserve la géométrie et les zones de la version retenue. Un import de « 226 » utilisait un autre format de plan.

**17 campagnes, 508 positions dans les zones admises, 579 groupes radio et 5 999 cibles radio-position.** Parmi les 6 005 observations distinctes des campagnes retenues, six sont hors zone. Une position physique peut recevoir plusieurs radios. Deux plans sont sans polygone manuel. Ailleurs, chaque champ est construit pour une seule zone. Aucun chevauchement de zones n’a dupliqué une cible. L’inventaire par campagne, les exclusions, les groupes et toutes les prédictions figurent dans le [JSON brut](directional-validation.json).

### Deux retraits spatiaux

- **A, retrait d’un point.** Retirer toutes les observations à la position testée dans le groupe. Reconstruire le maillage, le support spatial et le champ exclusivement avec l’entraînement. Le résultat est comparé au RSSI retiré.
- **B, retrait d’une région.** Dans chaque zone, choisir l’axe de plus grande étendue en pixels. Diviser les sites en deux demi-plans aussi équilibrés que possible, sans séparer les ex æquo de coordonnée, avec au moins deux sites distincts par côté. Retirer chaque côté à tour de rôle. Si aucune coupe n’est possible, retirer toute la région d’au moins deux sites. La coupe utilise uniquement la géométrie. Sur une zone concave, le demi-plan retiré est contigu, mais son intersection avec le masque peut comporter plusieurs morceaux.
- **Prévention des fuites.** Retirer aussi tout site d’entraînement partageant un horodatage radio positif avec le retrait dans le groupe. Cela évite de reconnaître une même observation radio mise en cache à plusieurs positions, au prix d’un entraînement parfois fortement réduit. Les groupes isolent plan, campagne, BSSID, fréquence, bande et zone. Les trois méthodes reçoivent exactement le même entraînement et les mêmes cibles. Les positions d’AP configurées sont transmises à Hybride. Aucun pixel ancré sur une mesure voisine n’est compté comme une prédiction.
- **Pondération.** Une voix par cible radio-position. Les campagnes denses contribuent davantage. Le taux individuel est le nombre de prédictions divisé par toutes les cibles de la bande. L’intersection commune exige trois valeurs finies au même emplacement. Un écart signé positif signifie que le modèle annonce un signal trop fort. MAE, RMSE, biais, maximum absolu et p90 sont en dB. Le p90 est la valeur au rang supérieur de 0,90 × effectif.

Directionnel conserve sa portée par défaut. À chaque pli, celle-ci est la médiane des distances au plus proche voisin dans le maillage d’entraînement, en pixels du plan. Elle borne le segment extérieur IP. Les trois méthodes conservent leurs paramètres de production.

La purge d’horodatage affecte 5 618 cibles en A et 4 234 en B. Il reste moins de trois sites d’entraînement pour 2 233 cibles en A et 3 833 en B. Ces cibles restent au dénominateur. Hybride sans polygone utilise sa règle historique d’interpolation sur triangle supporté. Les performances ci-dessous reflètent ces conditions d’usage.

## Résultats sur les relevés réels

**Les colonnes d’erreur portent exclusivement sur les cibles communes.** La couverture et le nombre de `NO_DATA` portent sur toutes les cibles. Le JSON donne également tous les indicateurs sur les prédictions propres à chaque méthode.

| Retrait | GHz | Méthode | Cibles | Prédites | Couverture | NO_DATA | Communes | MAE | RMSE | Biais | Max. abs. | p90 abs. |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 2,4 | Hybride | 2252 | 219 | 9,72 % | 2033 | 125 | 8,71 | 10,90 | 0,19 | 32,11 | 18,60 |
| A | 2,4 | Régularisé | 2252 | 265 | 11,77 % | 1987 | 125 | 7,96 | 10,17 | 0,43 | 33,73 | 17,86 |
| A | 2,4 | Directionnel | 2252 | 133 | 5,91 % | 2119 | 125 | 9,09 | 11,49 | 1,82 | 32,57 | 20,00 |
| A | 5 | Hybride | 3747 | 970 | 25,89 % | 2777 | 626 | 7,52 | 10,67 | 0,58 | 45,63 | 15,18 |
| A | 5 | Régularisé | 3747 | 1057 | 28,21 % | 2690 | 626 | 7,50 | 10,08 | 0,41 | 43,29 | 15,00 |
| A | 5 | Directionnel | 3747 | 664 | 17,72 % | 3083 | 626 | 8,16 | 11,73 | 1,01 | 65,36 | 17,00 |
| B | 2,4 | Hybride | 2252 | 26 | 1,15 % | 2226 | 2 | 7,43 | 7,92 | -2,75 | 10,18 | 10,18 |
| B | 2,4 | Régularisé | 2252 | 40 | 1,78 % | 2212 | 2 | 3,70 | 3,96 | -1,41 | 5,11 | 5,11 |
| B | 2,4 | Directionnel | 2252 | 2 | 0,09 % | 2250 | 2 | 5,60 | 6,00 | 2,13 | 7,74 | 7,74 |
| B | 5 | Hybride | 3747 | 118 | 3,15 % | 3629 | 28 | 6,46 | 13,67 | 5,67 | 48,00 | 11,96 |
| B | 5 | Régularisé | 3747 | 145 | 3,87 % | 3602 | 28 | 10,14 | 14,35 | 9,22 | 45,08 | 16,57 |
| B | 5 | Directionnel | 3747 | 29 | 0,77 % | 3718 | 28 | 11,57 | 28,46 | 6,55 | 138,80 | 14,25 |

**Retrait d’un point.** Régularisé présente la plus petite MAE commune dans les deux bandes. À 5 GHz, son écart avec Hybride est de 0,02 dB. Les effectifs correspondent à des observations spatialement corrélées. Le tableau suivant donne la sensibilité de l’écart de MAE au choix des campagnes. Le rééchantillonnage tire des campagnes entières avec remise parmi celles ayant des cibles communes, 2 000 fois avec la graine 63469 du générateur Python. Les intervalles percentiles sont exploratoires.

| Retrait A, GHz | MAE Directionnel moins… | Campagnes | Écart (dB) | Intervalle exploratoire à 95 % (dB) |
| --- | --- | --- | --- | --- |
| 2,4 | Hybride | 12 | 0,37 | -0,36 à 1,21 |
| 2,4 | Régularisé | 12 | 1,13 | 0,36 à 1,93 |
| 5 | Hybride | 15 | 0,64 | 0,07 à 1,14 |
| 5 | Régularisé | 15 | 0,66 | -0,58 à 1,67 |

**Retrait d’une région.** En 2,4 GHz, les deux cibles communes proviennent d’une seule campagne. En 5 GHz, les 28 cibles communes proviennent de trois campagnes. Aucune interpolation intérieure n’est possible après ce retrait par demi-plan. Un classement général sur ces effectifs serait fragile. Les fortes baisses de couverture constituent un résultat à part entière.

### Interpolation et extrapolation

Les cellules donnent **effectif / MAE en dB**. Les deux colonnes « commune » reprennent la même sélection de cibles pour les trois méthodes. Les colonnes « disponible » montrent aussi les cas où une autre méthode s’abstient. Un tiret indique un ensemble vide.

| Retrait | GHz | Méthode | Interpolation commune | Extrapolation commune | Interpolation disponible | Extrapolation disponible |
| --- | --- | --- | --- | --- | --- | --- |
| A | 2,4 | Hybride | 26 / 7,99 | 99 / 8,90 | 26 / 7,99 | 193 / 9,13 |
| A | 2,4 | Régularisé | 26 / 7,60 | 99 / 8,05 | 26 / 7,60 | 239 / 8,36 |
| A | 2,4 | Directionnel | 26 / 8,03 | 99 / 9,36 | 26 / 8,03 | 107 / 9,48 |
| A | 5 | Hybride | 189 / 8,43 | 437 / 7,12 | 189 / 8,43 | 781 / 6,44 |
| A | 5 | Régularisé | 189 / 7,67 | 437 / 7,43 | 189 / 7,67 | 868 / 6,68 |
| A | 5 | Directionnel | 189 / 8,41 | 437 / 8,05 | 189 / 8,41 | 475 / 8,46 |
| B | 2,4 | Hybride | — | 2 / 7,43 | — | 26 / 11,55 |
| B | 2,4 | Régularisé | — | 2 / 3,70 | — | 40 / 8,41 |
| B | 2,4 | Directionnel | — | 2 / 5,60 | — | 2 / 5,60 |
| B | 5 | Hybride | — | 28 / 6,46 | — | 118 / 7,09 |
| B | 5 | Régularisé | — | 28 / 10,14 | — | 145 / 8,70 |
| B | 5 | Directionnel | — | 28 / 11,57 | — | 29 / 11,48 |

### Pourquoi une extrapolation peut dépasser la plage radio

Au point du plan **CH 103** où l’erreur atteint 138,80 dB, les trois sommets valent −40, −43 et −39 dBm. Le profil intérieur mesure seulement **1,07 px**. Son prolongement de **27,22 px** reste inférieur à la limite de **29,13 px**. Les poids barycentriques signés valent environ **11,21, −25,50 et 15,29**. Ils somment à un et conduisent bien à +51,80 dBm. Sur ce même point Hybride donne −39 dBm et Régularisé −41,92 dBm. Les trois méthodes surestiment la mesure.

Un deuxième cas, en retrait d’un point sur **ch209**, donne +22,36 dBm contre −43 dBm observés. Le facteur de prolongement y est de 3,98. Ces deux valeurs sont finies. Elles dépassent la plage des observations que l’application accepte et la couleur en haut de palette ne montre pas l’ampleur de l’écart. Les calculs de ce rapport utilisent les prédictions brutes.

## Validation mathématique sur champs connus

Huit jeux déterministes utilisent un plan de 64 × 64 px. La grille régulière combine cinq abscisses et cinq ordonnées. Le plan affine vaut −40 − x/4 − y/4 dBm. Le champ par morceaux ajoute max(0, x−32)/2. Les fluctuations ajoutent cycliquement −3, +2, +5, −6, +4, 0 et −2 dB aux mesures. Les autres jeux emploient 11 sites irréguliers, deux petits amas éloignés ou une zone en U. Les coordonnées exactes et l’ordre des observations sont dans le [générateur](../frontend/benchmarks/directional-synthetic.mjs).

Chaque combinaison jeu–méthode est évaluée sur 4 096 pixels. Pour Directionnel, les deux colonnes d’erreur ci-dessous sont les écarts absolus maximaux au champ générateur, calculés uniquement là où le moteur répond. Pour le jeu bruité, la cible est le champ affine sous-jacent.

| Jeu | Sites | Triangles du maillage | Pixels intérieurs | Pixels extrapolés | Triangles de sortie utilisés | Max. int. (dB) | Max. ext. (dB) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Constant | 25 | 32 | 2304 | 1536 | 12 | < 10⁻¹² | < 10⁻¹² |
| Affine | 25 | 32 | 2304 | 1536 | 12 | < 10⁻¹² | < 10⁻¹² |
| Par morceaux, rupture alignée | 25 | 32 | 2304 | 1536 | 12 | < 10⁻¹² | < 10⁻¹² |
| Sites irréguliers | 11 | 12 | 2344 | 1681 | 7 | < 10⁻¹² | < 10⁻¹² |
| Faible support | 5 | 3 | 10 | 73 | 1 | < 10⁻¹² | < 10⁻¹² |
| Zone en U | 21 | 18 | 1308 | 1860 | 17 | < 10⁻¹² | < 10⁻¹² |
| Fluctuations | 25 | 32 | 2304 | 1536 | 12 | 5,82 | 13,27 |
| Bords multiples, rupture oblique au maillage | 11 | 12 | 2344 | 1681 | 7 | 3,04 | 4,17 |

- **Mesures et déterminisme.** Les 148 ancrages par méthode restituent leur RSSI exact. Le renversement de l’ordre des mesures conserve les statuts des trois méthodes et tous les identifiants de triangles de sortie sélectionnés par Directionnel. Le test d’égalité de distance vérifie aussi l’ordre inverse des triangles. Les 98 304 comparaisons pixel par pixel entre raster et sonde correspondent aux valeurs attendues après palette, hachures et transparence.
- **Continuité.** Sur une arête commune, le poids du troisième sommet est nul dans chacun des triangles. Les deux interpolations se réduisent donc à la même interpolation linéaire entre les extrémités. Sur 204 arêtes partagées par méthode, deux échantillons à ±10⁻⁶ px du milieu diffèrent au maximum de 1,89 × 10⁻⁶ dB en Directionnel. Cette propriété s’applique à l’intérieur du maillage. Au-delà du bord, deux triangles différents peuvent avoir des pentes différentes et un changement de triangle sélectionné peut créer une discontinuité.
- **Unicité et limites.** Sur un triangle non dégénéré, les trois mesures définissent un seul plan affine. Deux profils sortant du même triangle au même point donnent donc le même RSSI, comme dans le test à −85 dBm. Le masque concave n’a laissé passer aucun pixel interdit. Les tests dédiés couvrent également la traversée d’une encoche, le passage derrière un autre îlot, la portée oblique, les coordonnées invalides et les supports dégénérés.
- **Résultat fini et sens physique.** Toutes les prédictions calculées sur les jeux synthétiques et réels sont finies. Avec une rupture de pente qui coupe un triangle irrégulier, Directionnel présente déjà une erreur intérieure de 3,04 dB. Avec les fluctuations, l’erreur maximale extérieure atteint 13,27 dB pour Directionnel, 12,41 pour Hybride et 5,00 pour Régularisé sur leurs supports respectifs.

## Performances

Machine Linux, Intel Core i5-7200U, environ 7,65 Gio de RAM, Node 24.22.2 et Chromium headless 156. Le scénario de référence reprend les positions, les RSSI, les AP et le polygone du [jeu historique](../frontend/benchmarks/phase2-fixture.ts). Le scénario réduit utilise ses deux premières radios, 80 sites, 160 mesures et un plan ramené à 480 × 320 px. Il sert à comparer les chemins logiciels. Les RSSI ne sont pas recalculés à la nouvelle échelle.

Une exécution de préchauffage précède cinq mesures par méthode. Sous Node, chaque méthode dispose de son processus et le GC est demandé avant chaque itération. Le champ inclut l’index des mesures. La rasterisation inclut la coloration, les masques et les isolignes éventuelles. Chaque empreinte du raster chronométré est comparée à celle du rendu intégré. Dans Chromium, les méthodes tournent dans un ordre alterné. Chaque essai part d’un cache raster neuf puis relit exactement la même clé. « Froid » s’applique à ce cache, les modules du navigateur peuvent être chauds. La sonde effectue 40 allers-retours worker par essai sur un champ déjà prêt.

| Méthode | Maillage | Champ | Raster | Cache froid | Cache chaud | Sonde p50 / p95 | PNG | ZIP 2 radios |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Hybride | 4,7 | 2,3 | 291,4 | 426,1 | 1,8 | 0,10 / 0,30 | 387,3 | 410,7 |
| Régularisé | 4,9 | 10,1 | 641,9 | 766,3 | 3,3 | 0,10 / 0,30 | 711,9 | 1164,4 |
| Directionnel | 6,2 | 4,1 | 270,6 | 384,9 | 1,4 | 0,10 / 0,30 | 228,5 | 272,4 |

Les temps sont en millisecondes. Les étapes Node et Chromium sont chronométrées dans des environnements distincts. Le PNG comprend le rendu du worker, la composition, les métadonnées et l’encodage. Le ZIP comprend deux rendus filtrés, deux PNG, leurs CRC et le manifeste en série. Les temps s’arrêtent au blob, avant écriture disque ou transfert réseau. Le produit peut utiliser des workers concurrents pour son export par lot. À ces dimensions, la limite export de 2 048 px conserve la résolution native.

| Méthode | Pic RSS du processus Node (Mio) | Variation médiane de tas pendant le calcul (Mio) | Une entrée de cache Chromium (Kio estimés) |
| --- | --- | --- | --- |
| Hybride | 85,4 | 1,09 | 635,7 |
| Régularisé | 87,4 | 2,45 | 733,0 |
| Directionnel | 85,9 | 1,16 | 635,1 |

Le pic RSS inclut le moteur JavaScript et ses dépendances. La taille du cache vient du compteur applicatif. Les instantanés de tas avant/après ne mesurent pas toutes les allocations temporaires. La fréquence CPU et la charge de fond de cette machine partagée n’étaient pas verrouillées. Les durées du scénario réduit sont des médianes, sauf le p95 de la sonde calculé sur 200 requêtes. Avec cinq répétitions, un p95 des exports serait simplement le maximum de l’échantillon.

**Jeu historique complet.** Plan de 2 400 × 1 600 px, dix BSSID et 800 mesures. Sur trois rendus chronométrés après préchauffage, le calcul d’affichage à 512 × 341 px prend en médiane **814 ms** en Hybride, **1 081 ms** en Régularisé et **991 ms** en Directionnel. Un rendu source d’export à 2 048 × 1 365 prend respectivement **13,93 s**, **14,47 s** et **14,23 s** sur un passage par méthode. Ces trois temps excluent la composition PNG. Le classement observé sur le plan réduit change avec la charge.

## Contrôle des régressions

**Deux références ont des provenances différentes.** L’état de travail juste avant la phase 1 incluait déjà des modifications locales de support spatial et de priorité aux mesures. Le commit historique et les empreintes publiées précèdent ces modifications. Le rapport distingue les résultats effectivement archivés du témoin local reconstruit.

1. **Rejeu d’un résultat enregistré avant la phase 1.** Le fichier local archivé `heatmap-rssi-final.json` conserve quatre validations sur « 209-207 ». Avec le filtrage actuel, les agrégats « toutes radios » des deux anciens modes concordent. Le nombre de cibles par radio tombe de 211 à 153. Un rejeu diagnostique en lecture seule qui réintègre les BSSID aujourd’hui blacklistés reproduit exactement les quatre objets de validation archivés, y compris les sous-ensembles communs et les statistiques arrondies. Cette variante sert exclusivement à expliquer la différence de population. Les BSSID exclus restent hors de l’évaluation scientifique principale.
2. **Empreintes historiques.** Le jeu de 800 mesures retrouve les SHA-256 publiés avec l’ancien code de rendu. Entre cette version et le témoin pré-directionnel, Hybride change 4 587 pixels, dont 7 pixels de mesure et 4 580 changements d’alpha. Régularisé change 75 pixels, tous situés aux mesures. Cela concorde avec l’ancrage des mesures et le support/confiance local déjà présents au départ. L’ancienne empreinte d’export régularisé commence par `f44a7958`, celle du témoin et de la version actuelle par `7701b4d6`. [Référence historique](phase6-final.json)
3. **Parité des chemins Hybride et Régularisé.** Faute de commit de l’état local immédiatement antérieur, le témoin réutilise les modifications préexistantes, le routage antérieur et les anciens noyaux de triangulation et de raster. Le test compare 14 combinaisons couvrant affichage, export 2 048, bande 2,4 GHz, BSSID seul, estimations masquées, absence de zone et jeu vide. **14/14** ont les mêmes octets RGBA, les mêmes isolignes, les mêmes métadonnées et les mêmes valeurs et statuts sur 713 positions de sonde par combinaison. Cette reconstruction est moins indépendante qu’un binaire d’avant-phase conservé.
4. **Exports.** Dans Chromium, pour chaque méthode, le raster d’export à résolution identique a le même SHA-256 que l’affichage. Après décodage du PNG, la zone du plan correspond pixel pour pixel au raster composé avec ses isolignes éventuelles et l’alpha du canvas. Les empreintes PNG et ZIP à date de métadonnées fixe sont stables sur les répétitions. Les archives historiques ne contiennent pas de PNG et ZIP binaires pré-phase 1 à date identique. La comparaison historique des exports porte donc sur le raster source et les tests de format.
5. **Collecte et importation.** Les 242 tests Node du frontend, les 83 tests Vitest et les 105 tests du backend passent. Le lint et le build TypeScript/Vite de production réussissent. Le rapport historique enregistrait déjà 105 tests backend réussis et 230 tests frontend réussis. Le périmètre frontend s’est enrichi depuis. Les tests API sur bases temporaires couvrent l’enregistrement et la relecture d’un scan, l’exclusion d’un point désactivé, les imports CSV, les imports et exports de campagne ZIP et les échecs avec rollback. Une nouvelle acquisition radio physique ou un import sur la base de terrain n’a pas fait partie du protocole.

**Contrôle temporel apparié.** Une seconde série de 20 rendus par version et par ancien mode, dans le même processus, alterne l’ordre des appels après préchauffage. Le p95 utilise le rang 19 sur 20.

| Méthode | Témoin p50 / p95 (ms) | Actuel p50 / p95 (ms) | Variation de médiane |
| --- | --- | --- | --- |
| Hybride | 886 / 1079 | 905 / 1113 | 2,1 % |
| Régularisé | 1007 / 1264 | 974 / 1296 | -3,2 % |

Le p95 augmente légèrement dans les deux modes. L’écart de médiane du premier essai à trois passages change de sens dans les deux cas sur la série longue. Les données ne suffisent pas à attribuer un ralentissement reproductible à l’intégration. Les chiffres enregistrés lors de la phase historique d’optimisation, sur une autre exécution et avec une autre politique de support, ne constituent pas un seuil d’acceptation.

## Pour défendre le choix devant un jury

Trois relevés Wi-Fi définissent un triangle sur le plan du bâtiment. Dans ce triangle, la valeur interpolée est une moyenne pondérée des trois mesures. En se déplaçant sur un côté, les deux triangles voisins donnent le même résultat, car ils partagent les mesures aux deux extrémités.

Directionnel prolonge à l’extérieur la pente du dernier triangle traversé. Cela fonctionne exactement si le signal réel suit cette pente. Avec un triangle très mince, une différence de quelques dB entre ses sommets peut toutefois représenter une pente très forte sur un seul pixel. La prolonger sur 27 pixels explique comment on arrive à +52 dBm dans le cas observé. Régularisé lisse les variations entre plusieurs mesures. Hybride dépend du support local et peut utiliser la position d’un AP dans une zone délimitée.

Pour défendre une comparaison, cacher des mesures avant le calcul puis demander aux trois cartes de les retrouver. Annoncer ensemble l’erreur **et** la fraction des points où la carte a répondu. Par exemple, une erreur de 5,60 dB sur seulement deux réponses parmi 2 252 retraits régionaux en 2,4 GHz apporte très peu d’information sur le reste du plan. Une zone vide signale un manque d’appui spatial. Elle ne permet pas de conclure que le réseau y est faible.

## Limites, recommandations et décision

- Les résultats décrivent ces campagnes, ces radios et ces zones. La puissance mesurée fluctue, et le RSSI retiré est lui-même une observation bruitée. Les demi-plans simulent un manque régional sévère. D’autres découpes et des campagnes externes seraient nécessaires pour généraliser.
- **Conserver Régularisé par défaut** et présenter Directionnel comme une option d’exploration locale. Pour étudier une évolution, tester séparément une borne sur le facteur AP/AI ou un critère de qualité du triangle. Choisir le seuil sur des campagnes de développement, puis mesurer de nouveau la couverture, les erreurs fortes et les abstentions sur des campagnes indépendantes. Un simple écrêtage visuel masquerait les sorties extrêmes.
- Les critères de cohérence affine, de déterminisme et de respect des zones sont satisfaits dans le périmètre testé. Le comportement applicatif observable des anciens modes est préservé dans les comparaisons appariées. La sonde et le cache chaud sont rapides sur cette machine. Le temps à froid sur un téléphone et les grands exports restent à qualifier selon un objectif de latence explicite.
- **Conclusion.** Les résultats ne justifient pas une amélioration générale de précision ou de couverture par Directionnel. Sa propriété démontrée est plus étroite et utile à expliquer : il reproduit un champ localement affine quand le dernier triangle donne une pente représentative. Le mode par défaut et les trois moteurs de production sont restés dans leur état de début de phase.

## Reproduction et lecture des données

Depuis `frontend`, exécuter `npm test` puis `node_modules/.bin/tsc -p tsconfig.bench.json` pour préparer les modules JavaScript. Depuis la racine :

```sh
node frontend/benchmarks/directional-validation.mjs > /tmp/directional-science.json
node frontend/benchmarks/directional-synthetic.mjs > /tmp/directional-synthetic.json
node --expose-gc frontend/benchmarks/directional-timings.mjs hybrid
node --expose-gc frontend/benchmarks/directional-timings.mjs regularized
node --expose-gc frontend/benchmarks/directional-timings.mjs directional
node frontend/benchmarks/directional-regression.mjs
node frontend/benchmarks/directional-regression.mjs --timings
```

Le script de régression accepte aussi le chemin absolu d’un `heatmapRender.js` de référence. Pour le scénario worker et export, lancer Vite dans `frontend`, puis ouvrir `/benchmarks/directional-browser.html` dans Chromium. La page affiche ses mesures JSON à la fin. Les tests de collecte et d’importation se lancent avec `npm test` dans `backend` sur les bases temporaires de la suite.

Le [fichier brut](directional-validation.json) contient les empreintes des sources de calcul, l’inventaire, les exclusions, les prédictions individuelles, les métriques par statut, les répétitions chronométrées et les témoins historiques. Dans `science.cases`, l’index de groupe renvoie à `science.groups`. Chaque prédiction est soit `null` pour `NO_DATA`, soit un couple formé du statut I ou E et du RSSI brut en dBm. Les identifiants radio de ce tableau sont hachés.
