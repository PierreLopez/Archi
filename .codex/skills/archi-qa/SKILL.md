---
name: archi-qa
description: Vérification ciblée d’une PR Archi avec preuves de tests et parcours.
---

# QA Archi

Utiliser sur demande explicite pour une PR. Lire AGENTS.md, les critères d’acceptation et le diff. Identifier les SHA de base et de tête et vérifier le SHA effectivement testé par CI.

Réutiliser les preuves CI valides. Compléter uniquement les contrôles manquants dans un environnement isolé, sans secrets ni données de production. Si l’isolation ou un service manque, marquer NOT TESTED.

Vérifier selon le diff les calculs, les données manquantes, les versions, les droits et les parcours desktop et mobile. Ne pas modifier les sources, branches ou tests, ne pas approuver ni fusionner.

Utiliser references/qa-report-template.md. Distinguer inspection statique et exécution. Signaler les échecs avec étapes, résultat attendu, résultat observé et preuve.
