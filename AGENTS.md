# Développement d’Archi

Lire README.md, docs/architecture.md, DESIGN.md et l’issue concernée avant de modifier le projet. Pour toute modification visuelle, lire aussi docs/design/guide.md et consulter les images de référence indiquées pour l’US.

## Rôles

- Agent principal : précise les critères d’acceptation, implémente et teste, corrige les défauts et prépare la PR.
- archi_reviewer : relit indépendamment le diff et les tests, sans modifier les fichiers ni fusionner.
- archi_qa : vérifie les comportements et les parcours concernés sur une révision stable, avec des données de test.

Utiliser au plus un agent par rôle et réutiliser les agents ouverts après correction. Aucun sous-agent ne délègue. L’agent principal seul modifie les fichiers et branches. Lancer revue et QA sur la même révision après les premiers contrôles. Si une vérification indépendante est indisponible, le signaler et garder la PR en brouillon.

## Vérifications

- Ajouter des tests automatisés pour les comportements modifiés. Couvrir les calculs, les cas limites et les erreurs.
- Pour le web, exécuter lint, TypeScript, build et les parcours Playwright concernés dès que le scaffold existe.
- Pour l’API, exécuter pytest. Vérifier les contrats et les refus d’accès.
- Pour les migrations, utiliser une instance Supabase locale ou jetable et tester les politiques RLS avec deux comptes fictifs.
- Pour les estimations, vérifier les sources des prix, les arrondis, la TVA, les versions et l’absence de recalcul implicite.
- Ne pas utiliser de données réelles ou de secrets dans les tests.

## Design Review

L’agent principal réalise la Design Review après les premiers contrôles, avec la procédure design-review disponible dans .codex/skills. La déclencher pour un nouvel écran, un parcours remanié, des composants partagés ou tokens substantiellement modifiés, une régression visuelle suspectée ou une release majeure. Elle est généralement inutile pour une modification purement documentaire, backend ou de tests sans impact visuel.

Limiter la revue aux écrans concernés. Utiliser les captures et résultats QA existants. Rapporter les constats et un backlog priorisé avec critères d’acceptation. Indiquer dans la PR le statut effectuée, non requise ou bloquée et la justification. La revue ne remplace pas les tests.

## Livraison

Travailler sur une branche dédiée. Documenter le SHA testé, les commandes, les résultats et les limites. Signaler rapidement les échecs avec le scénario et la preuve utile. Garder la PR en brouillon tant qu’un contrôle requis échoue ou manque, ou qu’un défaut bloquant demeure. La fusion appartient au mainteneur.

## Références visuelles

Utiliser les variables de docs/design/tokens.css comme référence initiale lors de leur intégration au web. Réutiliser les composants communs. Pour les écrans concernés, joindre à la PR des captures ordinateur et mobile et décrire les écarts aux maquettes. Si une capture manque, le signaler dans la PR. Les US font foi pour les données et le comportement.
