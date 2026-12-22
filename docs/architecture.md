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

Le moteur Python est la source de vérité des calculs. Le navigateur envoie les critères et affiche le résultat renvoyé par l’API. Un aperçu interactif éventuel doit rester cohérent avec ce moteur. Les montants persistés utilisent une représentation décimale et une règle d’arrondi explicite à définir avant les premiers calculs.

Supabase Auth gère les sessions. L’API vérifie les jetons et transmet l’identité de l’utilisateur aux accès aux données protégés par RLS. Les clés privilégiées restent côté serveur. Les migrations sont versionnées et testées sur une base locale ou jetable.

L’invitation est requise pour créer un compte. Un administrateur Supabase émet les invitations. Le lien d’activation ouvre Archi, où le compte invité définit son mot de passe. La session sur le web utilise un cookie HttpOnly de même site.

## Données

Prévoir des tables pour les projets, estimations et versions, lots et postes, jeux de règles versionnés, réglages propres à chaque architecte et références historiques. Les données de devis et de coûts finaux peuvent alimenter les références, sans workflow de facturation.

Les règles par défaut sont stockées en base. Les réglages personnels restent privés. Une version d’estimation conserve les valeurs des règles utilisées et les sources de comparaison. Les corrections créent des versions, avec commentaires facultatifs. Les changements de règles ne recalculent pas les anciennes estimations sans action explicite.

Les suggestions de règles conservent leurs éléments de justification et nécessitent une validation de l’architecte. Les références utilisent le coût final disponible, puis les devis, puis l’estimation retenue. La V1 ne fait pas d’indexation temporelle.

## Calcul

Le prix provisoire au m² combine la grille et les chantiers similaires selon une pondération configurable. La similarité tient compte du type de travaux, de la gamme, de la surface, de l’état et de la localisation. Sans comparable, utiliser la grille. Sans tarif, proposer une saisie ponctuelle ou une règle par défaut.

Le budget initial est la surface multipliée par le prix au m². Les lots sont initialisés à partir des comparables disponibles ou de pourcentages de secours. Les honoraires dépendent de la surface et de la mission. Les calculs utilisent des montants HT avec un taux de TVA unique par estimation, configurable. Les montants TTC sont affichables et exportables.

Les valeurs chiffrées, les poids, les seuils d’honoraires et les critères de suggestion sont à définir avec l’architecte. Les exemples des issues restent illustratifs.

## Livraison proposée

1. Scaffold exécutable, migrations initiales, configuration d’authentification et CI.
2. Projets privés et brouillons, puis caractérisation du projet.
3. Calcul initial et honoraires, sauvegarde des corrections et versions.
4. Lots détaillés, références et import, Settings.
5. PDF, gestion des projets et comparaison/restauration.
6. Suggestions de règles avec validation humaine.

Chaque tranche se vérifie avec des tests métier, des tests d’accès et les parcours navigateur concernés.

## Questions restantes

Définir avec l’architecte les tarifs initiaux, le taux de TVA par défaut, les arrondis, les poids et seuils, les critères minimaux de suggestion, les doublons d’import et le fonctionnement des invitations. Clarifier également le devenir des références lors d’une suppression définitive.
