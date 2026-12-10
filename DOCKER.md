# Docker quick start — development demo

This runs the admin panel, API, contracts, payments and capture matching as five containers. It connects to the **shared Greenstand dev database and dev Keycloak**. It does not create a local database.

Online demo: https://treetracker-admin-panel.esealtd.com

## First-time setup

You need Docker with Compose, Git, Python 3, dev database credentials and its CA certificate. On the Plesk server, run Docker commands as root. On a developer machine, use your normal Docker-enabled terminal.

```bash
git clone --branch feat/domain-admin-views --single-branch \
  https://github.com/SebastianGaertnersAI/treetracker-admin-api.git
cd treetracker-admin-api/dev/designer-demo

cp .env.example .env
mkdir -p secrets
chmod 700 secrets
install -m 600 runtime-secrets.example secrets/runtime.env
chmod 600 .env
```

Before starting:

- Edit `.env`: set the website address (`PUBLIC_ORIGIN`), dev database hostname, Keycloak client and release tag. For local Docker testing, use `http://127.0.0.1:18082` as the website address.
- Edit `secrets/runtime.env`: add the dev database connection and any required Keycloak directory / Stripe **sandbox** credentials. URL-encode special characters in the database password; do not add `sslmode` URL parameters, because the mounted CA handles TLS verification.
- Put the database CA certificate in `secrets/postgres-ca.crt` and run `chmod 600 secrets/postgres-ca.crt`.
- The Keycloak client must allow your website's redirect URL and origin. Use your authorized dev login.

Then start:

```bash
./bin/deploy.sh
```

Open **http://127.0.0.1:18082** locally. On Plesk, the domain's HTTPS proxy forwards to this same server-local port; use the online demo address, without `:18082`.

`DEMO_READ_ONLY=true` is the default. Set it to `false` in `.env` to enable deliberately authorized testing; saved changes affect the shared dev database.

## Update an existing installation

Run these commands from the repository root **if you installed with Git**:

```bash
git pull --ff-only origin feat/domain-admin-views
cd dev/designer-demo
```

If you installed by uploading/extracting an archive, replace its `dev/designer-demo` package with the updated version from this branch. Keep the existing `.env`, `secrets/`, `.cache/` and `sources/` folders. Do not run `git pull` in an archive-only installation.

From `dev/designer-demo`:

1. Set a fresh `RELEASE_TAG` in `.env`, for example `demo-20261210-matching-scores`.
2. Keep the existing `COMPOSE_PROJECT_NAME` so the same project and payment-evidence volume are used.
3. Run:

```bash
./bin/deploy.sh
```

The script fetches the exact service commits in `sources.lock.json`, builds images using Docker's cache, then replaces containers and checks their health. A GitHub push alone does not update the website. Code changes need an image rebuild; changing only runtime secrets needs container recreation.

## Check or troubleshoot

Run from `dev/designer-demo`:

```bash
docker compose ps
curl --fail http://127.0.0.1:18082/health/live
docker compose logs --tail=50 web api contracts payments matching
```

After deployment, open the website, sign in, and check the intended organization and views. Container health alone does not confirm login or permissions. Keep logs private; remove credentials and personal data before sharing them.

## Where things live

| Item | Location |
| --- | --- |
| Public configuration | `dev/designer-demo/.env` |
| Private credentials, outside images | `dev/designer-demo/secrets/runtime.env` |
| Database CA | `dev/designer-demo/secrets/postgres-ca.crt` |
| Exact service versions | `dev/designer-demo/sources.lock.json` |
| Uploaded payment evidence | Docker volume `payment_evidence` under the Compose project |

Never commit `.env` or private files in `secrets/`. Do not run `docker compose down -v` or delete the payment-evidence volume during updates. Deployment does not apply database migrations or recreate demo data; schema changes must be applied separately to the verified dev database before code that requires them.

For service configuration, migration prerequisites and Plesk routing details, see the [full deployment guide](dev/designer-demo/README.md).
