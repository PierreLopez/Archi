# Socle technique

## Stack retenue

| Couche | Technologie | Responsabilité |
|---|---|---|
| Web | Next.js, React, TypeScript, pnpm | Interface française responsive, formulaires, visualisation et export |
| API | FastAPI, Python 3.11+, Pydantic | Validation et calcul métier, historique, génération des exports |
| Données et identité | Supabase Postgres et Auth | Persistance, authentification email/mot de passe sur invitation, isolation par architecte |
| Tests | ESLint, TypeScript, pytest, Playwright, tests SQL Supabase | Contrôles par couche et parcours connectés |
| CI | GitHub Actions | Vérifications reproductibles sur les PR |

Le monorepo cible reprend les conventions de Five. Les versions exactes des dépendances seront verrouillées lors du scaffold.

## Organisation cible

- `apps/web` pour Next.js App Router.
- `apps/api` pour FastAPI et le moteur de calcul Python.
- `supabase/migrations` et `supabase/tests` pour le schéma et les tests SQL/RLS.
- `.codex/agents` et `.codex/skills` pour les rôles et procédures.
- `.github/workflows` pour la CI.

## Responsabilités

Le moteur Python est la source de vérité des calculs. Le navigateur envoie les critères et affiche le résultat renvoyé par l’API. Un aperçu interactif éventuel doit rester cohérent avec ce moteur. Les montants sont calculés avec Decimal. Le prix au m², le budget HT et la TVA sont arrondis au centime en demi supérieur avant la somme TTC.

Supabase Auth gère les sessions. L’API vérifie les jetons et transmet l’identité de l’utilisateur aux accès aux données protégés par RLS. Les clés privilégiées restent côté serveur. Les migrations sont versionnées et testées sur une base locale ou jetable.

L’invitation est requise pour créer un compte. Un administrateur Supabase émet les invitations. Le lien d’activation ouvre Archi, où le compte invité définit son mot de passe. La session sur le web utilise un cookie HttpOnly de même site.

## Données

Prévoir des tables pour les projets, estimations et versions, lots et postes, jeux de règles versionnés, réglages propres à chaque architecte et références historiques. Les données de devis et de coûts finaux peuvent alimenter les références, sans workflow de facturation.

Les règles par défaut sont stockées en base. Les réglages personnels restent privés. Une version d’estimation conserve les valeurs des règles utilisées et les sources de comparaison. Les corrections créent des versions, avec commentaires facultatifs. Les changements de règles ne recalculent pas les anciennes estimations sans action explicite.

Une restauration ajoute une version qui reprend le résultat et les entrées de calcul historiques. Elle conserve les informations actuelles du projet. Les modifications de cette estimation se fondent sur la surface restaurée jusqu’à un nouveau calcul sur les critères du projet.

Le propriétaire peut nommer une version et désigner une version du même projet comme budget validé. Le nom et le choix de référence sont indépendants du calcul, qui reste immuable. L’aperçu compare le budget courant au budget HT de cette référence. Une restauration ou un recalcul ne déplace pas la référence.

Les suggestions de règles conservent leurs éléments de justification et nécessitent une validation de l’architecte. Les références utilisent le coût final disponible, puis les devis, puis l’estimation retenue. La V1 ne fait pas d’indexation temporelle.

## Calcul

Le prix provisoire au m² combine la grille et les chantiers similaires selon une pondération configurable. La similarité tient compte du type de travaux, de la gamme, de la surface, de l’état et de la localisation. Sans comparable, utiliser la grille. Sans tarif, proposer une saisie ponctuelle ou une règle par défaut.

Le budget initial est la surface multipliée par le prix au m². Les lots sont initialisés à partir des comparables disponibles ou de pourcentages de secours. Les honoraires dépendent de la surface et de la mission. Les calculs utilisent des montants HT. La TVA des travaux utilise le taux du poste, du lot ou du projet, dans cet ordre. Les postes d’un lot chiffré globalement sont conservés en historique. La TVA est arrondie par taux avant d’être additionnée au HT. Les taux choisis et le détail du calcul sont conservés dans la version d’estimation.

Les hypothèses initiales de l’US 3 sont stockées dans `default_rules`. La grille comporte 36 combinaisons, avec une TVA par défaut de 20 %. Le calcul applique 70 % de la grille et 30 % des comparables lorsque ceux-ci sont utilisables. Il utilise la grille seule en leur absence et permet un tarif manuel par projet. Les valeurs sont à calibrer avec l’architecte.

La sélection des comparables suit les scores de l’US 7. Le calcul déduit la commune et le département d’une adresse contenant un code postal suivi de la commune. Le critère de localisation est partiel ou nul quand les données manquent. Il ne fait aucun appel à un service de géocodage. La saisie et l’import des chantiers de référence relèvent de l’US 7.

La consultation du résultat initialise un calcul lorsque le brouillon est complet. Une modification de sa surface, de son adresse ou de ses critères déclenche un nouveau calcul à la prochaine consultation. Les résultats déjà calculés conservent leurs entrées, tarifs, règles et sources. Un changement de règles seul ne relance pas le calcul. Les honoraires sont calculés après choix d’une mission. La grille de l’US 4 applique à l’intégralité du budget travaux HT le taux de la tranche de surface, sans minimum. Un taux personnalisé et un forfait HT sont possibles. La TVA de l’estimation s’applique aussi aux honoraires. Quand le budget change, le taux de grille ou le taux personnalisé s’applique au nouveau budget. Un forfait exige une décision explicite avant d’être repris ou remplacé par le taux automatique. Chaque résultat conserve le mode, la mission et la grille utilisée.

L’étape Estimation propose la grille atelier sur le premier calcul d’un projet. Elle applique un taux de mission complète au budget retenu HT, puis calcule la part de la mission et ajoute les suppléments piscine et terrasse. Les taux proposés de 11 % et 12 % et la part de permis de 30 % sont ajustables dans le détail. Les réglages utilisés et les montants sont enregistrés avec chaque version. Les estimations déjà calculées et la grille par surface restent disponibles. Pour un forfait, le retour au calcul automatique reprend la grille choisie précédemment.

## Livraison proposée

1. Scaffold exécutable, migrations initiales, configuration d’authentification et CI.
2. Projets privés et brouillons, puis caractérisation du projet.
3. Calcul initial et honoraires, sauvegarde des corrections et versions.
4. Lots détaillés, références et import, Settings.
5. PDF, gestion des projets et comparaison/restauration.
6. Suggestions de règles avec validation humaine.

Chaque tranche se vérifie avec des tests métier, des tests d’accès et les parcours navigateur concernés.

## Questions restantes

Calibrer les hypothèses initiales avec l’architecte. Préciser les seuils d’honoraires, les critères minimaux de suggestion et les doublons d’import. Clarifier également le devenir des références lors d’une suppression définitive.
