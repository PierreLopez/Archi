# Archi

Application web d’estimation de travaux et d’honoraires pour architectes. Les [US](https://github.com/PierreLopez/Archi/issues) décrivent la V1. La facturation et le suivi des paiements sont hors périmètre.

## Démarrer en local

Prérequis : Node.js 24, pnpm 11.25, Python 3.11+, Docker et Supabase CLI.

```sh
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r apps/api/requirements.txt
supabase start
```

Copier `.env.example` dans `.env` et compléter `SUPABASE_PUBLISHABLE_KEY` avec la clé publique affichée par `supabase status`. Compléter aussi `SUPABASE_SERVER_KEY` avec la clé serveur de l’instance locale pour enregistrer les résultats calculés. Cette clé reste dans le processus FastAPI. Lancer les deux commandes suivantes dans des terminaux distincts depuis la racine.

```sh
.venv/bin/uvicorn app.main:app --app-dir apps/api --env-file .env --reload
ARCHI_API_URL=http://127.0.0.1:8000 pnpm dev:web
```

Ouvrir http://localhost:3000. Santé de l’API : http://localhost:8000/api/health.

### Tester une invitation en local

1. Dans Supabase Studio (port 54323), inviter un compte fictif depuis **Authentication → Users → Add user → Send invitation**.
2. Ouvrir le message dans Mailpit (port 54324), puis sélectionner **Activer mon compte**.
3. Définir un mot de passe et se connecter. Vérifier l’arrivée sur Projets, recharger la page, puis se déconnecter. Le parcours local utilise le modèle d’e-mail dans `supabase/templates/invite.html`.
4. Pour tester avec deux identités, répéter le parcours avec une seconde adresse fictive. Préparer un projet par compte dans Studio. Le lien du projet de A donne une réponse 404 pour B. Une personne déconnectée est redirigée vers Connexion et retrouve le projet demandé après authentification si elle y a accès.

## Importer des chantiers de référence

Dans **Références → Importer un fichier**, télécharger le modèle CSV, puis conserver les en-têtes de la première ligne. L’import accepte les CSV UTF-8 séparés par des points-virgules ou des virgules et la première feuille des classeurs Excel `.xlsx`. Le modèle contient les colonnes de budget HT et les coûts par lot. Seul le nom du chantier est obligatoire. Une cellule vide indique une donnée inconnue. Un zéro renseigne un montant nul.

Les dates suivent le format AAAA-MM-JJ ou JJ/MM/AAAA. Les libellés de travaux, de gamme et d’état suivent ceux du formulaire. L’import accepte jusqu’à 250 références et 3 Mo par fichier. **Analyser le fichier** affiche les montants par source, les lots, les doublons et les lignes à corriger. Les références sélectionnées sont enregistrées au clic sur **Importer**. Une référence dont la surface ou le coût global HT manque reste à compléter. Il faut la sélectionner pour l’inclure.

Pour un classeur métier organisé en plusieurs feuilles, préparer un CSV avec une ligne par chantier. Associer les lots au catalogue, consigner la feuille et la cellule de chaque montant et vérifier que le périmètre correspond à la surface renseignée. Les marchés signés peuvent alimenter la colonne devis HT. Laisser vides les coûts finaux non confirmés et les montants dont seule la valeur TTC est connue.

Les classeurs reconnaissables de suivi financier DET et d’estimation PRO peuvent aussi être analysés directement. Pour le DET, seuls les montants HT de la colonne des marchés signés alimentent les devis par lot. L’aperçu indique les cellules utilisées et demande un choix pour les associations ambiguës. Les associations confirmées peuvent être réutilisées sur le même navigateur et pour le même compte. Pour le PRO, un budget validé TTC reste visible à titre de repère. La fiche créée conserve les métadonnées disponibles et attend un montant HT. Si le format n’est pas reconnu, utiliser le modèle CSV Archi.

## Vérifier

```sh
python3 scripts/validate_foundation.py
pnpm lint
pnpm build
pnpm typecheck
pnpm --dir apps/web exec playwright install chromium
pnpm --dir apps/web exec playwright test
(cd apps/api && ../../.venv/bin/python -m pytest)
supabase test db
```

Les scénarios navigateur utilisent des réponses fictives. Les tests SQL contrôlent les autorisations avec deux identités distinctes. Les tests API couvrent le calcul décimal et le passage du jeton utilisateur à Supabase.

## Projets hébergés

- [Vercel Archi](https://vercel.com/plop-five/archi) sert Next.js et FastAPI avec `vercel.json`. Les déploiements Git automatiques sont désactivés. Tout nouveau déploiement, aperçu inclus, exige l’accord du mainteneur.
- [Supabase Archi](https://supabase.com/dashboard/project/zuzzucpwkxwzcywqenqm) est la cible hébergée. Les inscriptions publiques et anonymes restent désactivées. Pour une future mise en service de l’US 12, appliquer la migration après validation et configurer le modèle d’invitation et l’adresse du site. La disponibilité d’un modèle personnalisé dépend de la configuration mail Supabase.
- Un administrateur Supabase émet les invitations. L’application utilise la clé publiable. Les sessions de l’application expirent avec le jeton Supabase et la déconnexion retire le cookie du navigateur.

Le calcul de diagnostic utilise des montants fournis explicitement, un arrondi au centime à mi-chemin vers le haut et un taux de TVA exprimé entre 0 et 1. Les grilles, comparables et honoraires restent dans les US métier.

## Documentation

- [Architecture et décisions](docs/architecture.md)
- [Consignes de développement](AGENTS.md)
- [Direction graphique](DESIGN.md)
