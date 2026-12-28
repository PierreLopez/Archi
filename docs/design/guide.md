# Guide d’implémentation visuelle

## Références par US

| US | Référence | Éléments à reprendre |
|---|---|---|
| 1 | [Parcours](parcours-estimation.png), étape 1 | Navigation latérale, progression, champs et choix du type de bien |
| 2 | [Parcours](parcours-estimation.png), étape 2 | Cartes de choix avec icône et état sélectionné |
| 3, 4, 5 | [Parcours](parcours-estimation.png), étape 4 | Budget dominant, prix au m², honoraires et répartition |
| 6 | [Parcours](parcours-estimation.png), étape 3 et [écrans de travail](ecrans-travail.png), haut gauche | Lots repliables, postes et totaux |
| 7 | [Écrans de travail](ecrans-travail.png), haut droite | Cartes de références et tableaux de coûts |
| 8 | [Écrans de travail](ecrans-travail.png), bas gauche | Onglets prix, honoraires, comparables et lots, tableaux éditables et historique en lecture seule |
| 13 | [Écrans de travail](ecrans-travail.png), bas droite | Historique, dates, statuts et comparaison |
| 14, 15 | [Parcours](parcours-estimation.png) et [écrans de travail](ecrans-travail.png) | Navigation latérale, onglets du projet et hiérarchie du budget dans l’aperçu |
| 16 | [Parcours](parcours-estimation.png) et [écrans de travail](ecrans-travail.png) | Contrôles tactiles, postes sur plusieurs lignes, montants lisibles et défilement limité aux tableaux larges |
| 11, 12, 9, 10 | [Parcours](parcours-estimation.png) et [écrans de travail](ecrans-travail.png) | Réutiliser la navigation, les champs, les tableaux et les boutons. Ces écrans ont besoin d’une composition adaptée à leurs critères propres. |

Les images présentent des données illustratives. Utiliser les choix et les calculs des US. Le nom du produit est Archi. Les plages de budget et les taux visibles sur les images ne définissent pas les règles métier. Le résultat principal affiche un montant unique.

## Composition

- Sur ordinateur, navigation latérale compacte avec les liens Projets, Références et Paramètres. Le fond terre cuite clair et le soulignement identifient la section active.
- Après connexion, Projets s’ouvre par défaut. Depuis un projet, le retour à la liste conserve la recherche dans l’onglet. En consultation, les onglets Aperçu, Estimation et Historique reprennent les contrôles de la maquette des règles d’estimation. Les écrans de saisie affichent la progression et un lien de retour à l’aperçu.
- Afficher la progression du formulaire en haut, avec étapes terminées, active et à venir. Permettre le retour aux étapes précédentes en conservant la saisie.
- Garder une largeur de lecture confortable pour les formulaires. Donner plus de largeur à la liste des projets, au résultat et à l’historique quand l’écran le permet. Aligner les champs et tableaux sur une grille commune.
- Sur petit écran, afficher un bouton de menu qui indique la section active. Tab parcourt les liens du menu ouvert. Échap le ferme et rend le focus au bouton. Permettre aux cartes de revenir à la ligne et rendre les tableaux utilisables avec défilement local si nécessaire. Éviter le défilement horizontal de la page entière.
- Réserver les traits de grille architecturale à un décor discret, masqué aux lecteurs d’écran.
- Le brouillon affiche les quatre repères de la maquette. La création mène à Travaux, puis les critères sauvegardés permettent d’ouvrir l’estimation. Le repère Lots s’ouvre une fois les critères sauvegardés. Depuis le résultat, « Affiner par lot » revient au même projet. Chaque lot se replie et présente soit un montant global, soit ses postes détaillés. Le total HT reste visible sous la liste.
- Présenter le budget HT, le prix au m² et les honoraires dans un bandeau commun. Garder la TVA et le TTC sur une ligne secondaire. Le choix de la mission dans le résultat calcule les honoraires selon la grille. Les réglages facultatifs et les sources restent dans des volets repliables.

## Couleurs et typographie

Les valeurs de [tokens.css](tokens.css) sont une interprétation initiale des maquettes. Les déclarer comme variables partagées dans le web lors de leur intégration. Le CSS actuel peut encore différer.

- Fond ivoire et surfaces claires, texte brun profond.
- Terre cuite pour les montants importants et la sélection. Brun foncé pour l’action principale.
- Police sans serif de système, titres gras et lisibles, chiffres alignés dans les tableaux. Éviter les titres en serif.
- Espacements sur une base de 4 px, bordures fines, angles légèrement arrondis.

## Composants et états

- Bouton principal rempli, secondaire bordé. Afficher le focus, le chargement et l’état désactivé.
- Champs avec libellé visible, aide et erreur associées. Afficher l’unité de surface et de prix.
- Cartes de choix avec icône, libellé et sélection perceptible au clavier et sans dépendre de la couleur.
- Tableaux avec en-têtes distincts, montants alignés à droite et totaux mis en évidence.
- Afficher les états vide, chargement, erreur et sauvegarde. Signaler une sauvegarde échouée et permettre une nouvelle tentative.
- Sur petit écran, conserver des champs de saisie d’au moins 16 px et des zones tactiles confortables. Dans l’historique, raccourcir les dates visibles tout en conservant l’horodatage complet. Le tableau de comparaison défile dans sa propre zone, accessible au clavier.

## Vérification

Pour un nouvel écran ou un parcours modifié, comparer les captures ordinateur et mobile aux références pertinentes. Vérifier la navigation clavier, le focus, les contrastes, les montants longs et les erreurs. Documenter les écarts et les captures dans la PR. Les tests fonctionnels restent requis.

Les bordures nécessaires à l’identification des champs et contrôles utilisent `--color-control-border`. Maintenir un contraste d’au moins 3:1 avec les couleurs adjacentes pour les limites nécessaires à leur identification.
