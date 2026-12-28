# Direction graphique d’Archi

L’interface est en français. Elle évoque un atelier d’architecture contemporain, avec des surfaces ivoire, des textes brun profond, des accents terre cuite et une grille discrète.

## Références visuelles

- [Parcours en quatre étapes](docs/design/parcours-estimation.png) — création, travaux, lots, résultat.
- [Écrans de travail](docs/design/ecrans-travail.png) — détail des lots, comparables, règles et historique.
- [Guide d’implémentation](docs/design/guide.md) — correspondance des US, composants, états et règles adaptatives.
- [Variables CSS de référence](docs/design/tokens.css) — valeurs initiales à utiliser pour les composants.

Les images guident la composition et la hiérarchie. Les critères fonctionnels des US et les règles tarifaires enregistrées prévalent pour les libellés, montants, statuts et calculs. Le nom affiché est Archi. Le résultat principal présente un montant unique conformément à l’US 3.

## Navigation

La navigation principale donne accès à Projets, Références et Paramètres. Projets s’ouvre après connexion. L’entrée Estimations des maquettes est intégrée à la fiche de chaque projet.

En consultation, la fiche affiche le retour à la liste et les onglets Aperçu, Estimation et Historique. L’aperçu s’ouvre par défaut et présente le résultat enregistré. Pendant la saisie, l’en-tête du projet accompagne le parcours par étapes avec un retour à l’aperçu. Le menu s’ouvre et se ferme sur petit écran. Son bouton indique la section active lorsque le menu est fermé.

## Principes

- Donner la priorité au budget et aux honoraires sur l’écran de résultat.
- Guider la saisie par étapes avec des libellés explicites et des choix visibles.
- Préserver les données lors du retour à une étape précédente.
- Distinguer estimation automatique, montant retenu et version courante.
- Prévoir les états de chargement, erreur, vide et sauvegarde.
- Maintenir un focus visible, des contrôles accessibles au clavier et des contrastes lisibles.
- Adapter la disposition aux petits écrans et respecter la réduction des animations.

Pour chaque écran modifié, consulter la maquette correspondante et documenter les écarts dans la PR. Voir AGENTS.md pour la vérification.
