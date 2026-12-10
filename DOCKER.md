# Run the admin panel locally with Docker

Runs the frontend, API, contracts, payments and capture matching on your computer. **It uses the shared Greenstand dev database and dev Keycloak**, not a bundled local database. Get the current dev connection details and CA certificate from a maintainer.

## 1. Set up

Install Docker Desktop (or Docker Engine with Compose), Git and Python 3. Start Docker, then:

```bash
git clone --branch feat/domain-admin-views --single-branch \
  https://github.com/SebastianGaertnersAI/treetracker-admin-api.git
cd treetracker-admin-api/dev/designer-demo

cp .env.local.example .env
mkdir -p secrets
chmod 700 secrets
install -m 600 runtime-secrets.example secrets/runtime.env
chmod 600 .env
```

The `dev/designer-demo` folder name is historical; it contains the Docker package used here.

## 2. Add your configuration

- **`.env`**: replace `EXPECTED_DATABASE_HOST` with the current dev database hostname. The example already uses `http://127.0.0.1:18082`.
- **`secrets/runtime.env`**: enter the dev `DATABASE_URL`. URL-encode special characters in its password; omit SSL URL parameters, because the mounted CA handles TLS. Directory and Stripe sandbox credentials are optional; their features need those credentials. For local billing tests, also set `STRIPE_RETURN_URL=http://127.0.0.1:18082/account` in this file.
- **`secrets/postgres-ca.crt`**: save the database CA certificate here and run `chmod 600 secrets/postgres-ca.crt`.
- **Keycloak**: ask a maintainer to allow `http://127.0.0.1:18082/*` as a redirect URI and `http://127.0.0.1:18082` as a web origin for your dev client. Its ID must match `KEYCLOAK_CLIENT_ID` in `.env`. Sign in using your own authorized dev account.

Secrets stay on your machine, outside the images, and must not be committed. No hosted domain, web server or Plesk configuration is needed.

## 3. Start

```bash
./bin/deploy.sh
```

Open **http://127.0.0.1:18082**.

The default is read-only. To test saving changes, set `DEMO_READ_ONLY=false` in `.env` and run `./bin/deploy.sh` again. These changes affect the shared dev database.

## 4. Update or develop

To get the latest reviewed package, from the repository root:

```bash
git pull --ff-only origin feat/domain-admin-views
cd dev/designer-demo
./bin/deploy.sh
```

Service versions are pinned in `sources.lock.json`. The script downloads those exact commits, builds the images and starts healthy containers. Existing `.env`, secrets and payment uploads are retained. Docker reuses cached build steps.

**This setup builds committed code; it has no hot reload.** To test your own changes, commit/push them to the relevant service branch, update that service's full commit SHA in `sources.lock.json`, then run `./bin/deploy.sh`. The fetch script replaces generated `sources/` folders; do not edit those copies. Changing runtime credentials requires recreating containers, not rebuilding code.

## Useful commands

Run from `dev/designer-demo`:

```bash
docker compose ps                        # Status
docker compose logs --tail=50           # Logs; keep private
docker compose down                     # Stop; retain uploaded payment evidence
./bin/deploy.sh                          # Build and start again
```

Keep the same `COMPOSE_PROJECT_NAME` to reuse payment evidence. Do not add `-v` to `down` unless you intend to delete the volumes. Database migrations and demo seeding are separate; ask a maintainer before applying schema changes. This is not a fully offline or isolated database environment.

See the [detailed Docker reference](dev/designer-demo/README.md) for service settings and migration prerequisites.
