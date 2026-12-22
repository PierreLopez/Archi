# Archi

Application web d’estimation de travaux et d’honoraires pour architectes. Les [13 US](https://github.com/PierreLopez/Archi/issues) décrivent la V1. La facturation et le suivi des paiements sont hors périmètre.

## Démarrer en local

Prérequis : Node.js 24, pnpm 11.25, Python 3.11+, Docker et Supabase CLI.

```sh
pnpm install --frozen-lockfile
python3 -m venv .venv
.venv/bin/python -m pip install -r apps/api/requirements.txt
supabase start
```

Copier `.env.example` dans `.env` et compléter `SUPABASE_PUBLISHABLE_KEY` avec la clé publique affichée par `supabase status`. Lancer les deux commandes suivantes dans des terminaux distincts depuis la racine.

```sh
.venv/bin/uvicorn app.main:app --app-dir apps/api --env-file .env --reload
ARCHI_API_URL=http://127.0.0.1:8000 pnpm dev:web
```

Ouvrir http://localhost:3000. Santé de l’API : http://localhost:8000/api/health. En local, créer un utilisateur fictif depuis Supabase Studio pour la connexion par mot de passe.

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

- [Vercel Archi](https://vercel.com/plop-five/archi) sert Next.js et FastAPI avec `vercel.json` à la racine. Générer un aperçu depuis la branche de PR. Les variables de l’API sont `SUPABASE_URL` et `SUPABASE_PUBLISHABLE_KEY`. En mode Services, Vercel route `/api/*` vers FastAPI.
- [Supabase Archi](https://supabase.com/dashboard/project/zuzzucpwkxwzcywqenqm) est la cible hébergée. Après validation de la migration en environnement isolé, l’appliquer au projet existant. Vérifier dans Auth la désactivation des inscriptions publiques et des connexions anonymes. Le flux d’émission des invitations reste à préciser dans l’US 12.
- Utiliser des données fictives en local et dans la CI. Le déploiement d’aperçu peut être vérifié via `/api/health` sans compte hébergé.

Le socle couvre la connexion et la lecture privée des projets. L’écran ne conserve pas le jeton après rechargement. Le calcul de diagnostic utilise des montants fournis explicitement, un arrondi au centime à mi-chemin vers le haut et un taux de TVA exprimé entre 0 et 1. Les grilles, comparables et honoraires restent dans les US métier.

## Documentation

- [Architecture et décisions](docs/architecture.md)
- [Consignes de développement](AGENTS.md)
- [Direction graphique](DESIGN.md)
