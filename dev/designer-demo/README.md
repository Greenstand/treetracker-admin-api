# Treetracker designer demo on Plesk

For the short setup and update instructions, start with the [Docker quick start](../../DOCKER.md). This page contains the detailed reference.

This is a deployment package for the NDM admin-panel work, not a fork of its services. It builds five separate images from reviewed, pinned GitHub commits: React frontend, Admin Domain API, contract administration service, earnings/payment ledger owner, and manual Treetracker matching owner. It uses the **existing shared dev database and dev Keycloak**, with optional Stripe sandbox lookups. No production configuration or database is provisioned. It is **not yet a standalone seeded local-development environment**.

The intended hostname is `treetracker-admin-panel.esealtd.com`. Plesk owns HTTPS. Only the frontend proxy is published, on host loopback port 18082 by default. The contract container shares the API's network namespace and listens on loopback; it retains its own process, credentials and JWT authorization. It has no publicly published port. This avoids weakening the API's requirement for HTTPS to non-loopback contract services.

## What is ready and what is not

- Separate Compose project, static frontend, persistent APIs, readiness checks, bounded logs and graceful shutdown.
- Host-held secrets, mounted read-only at runtime. No credential build arguments or frontend secrets.
- Sandbox-only Stripe key validation, explicit dev Keycloak and database-name checks, database CA verification.
- Read-only designer mode defaults on. API POST/PATCH/PUT/DELETE are refused. Forms can be inspected but cannot be saved. Turn it off only for deliberately authorized testing against shared dev data.
- NDM dashboard/projects/growers/sessions/species/verification and scoped admin views use this API. Account profile and pending org-binding reads are included. Binding mutations and legacy wallet/messaging/matching APIs are not exposed by this package. Legacy API roots deliberately point to disabled local paths, never production services.
- Billing status can be read using sandbox credentials; upgrade/checkout is blocked in read-only mode. An existing sandbox webhook remains a separate deployment; this package does not host a webhook or configure Stripe/Keycloak automatically.
- No automatic schema migrations, no production DB grants, no Android ingestion implementation, and no verification event-outbox publisher. Manual matching is available when writes are enabled; automatic CaptureCreated publication/reconciliation remains pending.
- No new demo login or authorization bypass. The designer needs their own authorized dev Keycloak account. Organization roles restrict what they can view. The shared dev database contains contact/location information: choose an appropriate organization/account for sharing, or use sanitized data in a later isolated environment.

## Server prerequisites

Linux with Docker Engine, Compose supporting `depends_on.restart` and `up --wait` (Compose 2.20+ or 5.x), Git, Python 3, DNS pointing to the server, and Plesk HTTPS for the new subscription. Docker CLI deployment does not require the Plesk Docker extension. Builds can use substantial RAM/disk; build on a separate machine/CI and transfer images if this server is constrained. Do not change or restart the existing recruitment application's Docker project.

## 1. Obtain the package

Clone `SebastianGaertnersAI/treetracker-admin-api`, branch `feat/domain-admin-views`, then enter `dev/designer-demo`. The deploy script fetches the five exact commits listed in `sources.lock.json`. The default pins describe the tested manual capture-matching release, including payment ledger and contract capture attribution, rather than moving branch heads.

```bash
git clone --branch feat/domain-admin-views https://github.com/SebastianGaertnersAI/treetracker-admin-api.git
cd treetracker-admin-api/dev/designer-demo
cp .env.example .env
install -m 600 runtime-secrets.example secrets/runtime.env
```

Edit `.env` for the public hostname, unused local port, public Keycloak client and `EXPECTED_DATABASE_HOST` (the confirmed current dev hostname). Fill `secrets/runtime.env` on the server privately. Copy the current dev database CA to `secrets/postgres-ca.crt`. Do not paste private files into chat or GitHub. `DATABASE_URL` must use that same verified current endpoint and URL-encode special characters in the password. Remove `sslmode` and other SSL query parameters: the mounted CA enforces verification. Optional directory credentials require appropriate Keycloak directory permissions. Use all four **sandbox** price IDs when a sandbox Stripe key is supplied.

Keep secrets outside the image/build context. Compose's local file secrets are read-only file mounts, **not encrypted secret storage**; protect the host files and backups. Root/Docker administrators can still read them. Use separate credentials per developer/service where available. No Docker socket, unrelated application folder or host database directory is mounted. Changing private runtime files requires recreating the API/contract containers to reload them; it does not require rebuilding images.

## 2. Configure Keycloak manually

Create/use a public OIDC client for this demo. The example client ID is `treetracker-admin-demo`. Enable standard authorization-code flow and PKCE S256; disable implicit flow and direct access grants if unneeded. Configure:

| Setting | Value |
| --- | --- |
| Valid redirect URIs | `https://treetracker-admin-panel.esealtd.com/*` |
| Valid post-logout redirect URIs | `https://treetracker-admin-panel.esealtd.com/*` |
| Web origins | `https://treetracker-admin-panel.esealtd.com` |
| Organization mapper | Existing approved `organization_id` user attribute in access token |
| Roles | Existing role scope/mappers for `org`, `org-admin-saas` or `greenstand-admin` |

Change these values if the hostname changes. The API and owner require this exact token client. Do not reuse or share someone else's human login. No Keycloak settings are changed by the scripts.

## 3. Existing database migrations

The current verified dev DB already received the feature migrations during development. Startup checks basic schema dependencies and the new membership-operation column, but are not a full migration runner. Do not blindly reapply migrations or point this package at an empty PostgreSQL database. For another DB, coordinate migrations in the owning Treetracker, Stakeholder, Field Data, Herbarium and Contract service repositories first. Their open feature PRs contain the migrations; no legacy `public.trees` schema is added here.

## 4. Build and start

First check port 18082 is unused, then run:

```bash
./bin/deploy.sh
curl --fail http://127.0.0.1:18082/health/live
curl -i http://127.0.0.1:18082/api/admin-domain/context
```

The last unauthenticated request should return 401. The script only manages the named demo Compose project. It builds before replacing running containers, waits for health checks and records source commits in an ignored release JSON file. Healthy containers are not proof that browser login, directory permissions or billing credentials work; check these separately.

## 5. Plesk routing

Use the new subscription, not the main domain. Enable its HTTPS certificate and preferred domain without a `www` redirect. Route all requests for this hostname to `http://127.0.0.1:18082`, preserving the original request path and Host header. Plesk terminates TLS; the containers do not occupy host ports 80/443. Deep links such as `/login` are handled by the frontend's SPA fallback.

If using additional nginx directives, the server administrator must inspect Plesk's generated configuration first. Configure the existing root proxy location rather than blindly adding a duplicate `location /` block. Run `nginx -t` before reloading nginx. The exact Plesk directive location depends on its current Apache/nginx settings and has not been inspected on this server. No web-server configuration is changed by `deploy.sh`.

Before sharing: test public HTTPS, login/logout, organization scope, dashboard map, project/grower/session/species pages, the intended designer account and read-only refusal. For enabled write testing, check auditing and Stripe sandbox separately; all writes affect shared dev data. Do not create production payments or change the live webhook.

## Updates and rollback

An ordinary code change requires rebuilding the affected image, not reinstalling Docker. Layer caching reuses unchanged dependencies. `docker compose build` considers all services but skips cached work; containers whose image/config did not change normally stay running. The contract container is restarted if API replacement changes their shared network namespace. Deployment can cause a short interruption; this is not a rolling/zero-downtime system.

For a reviewed update: pull this deployment branch, edit `sources.lock.json` to reviewed full commit IDs, set a **new** `RELEASE_TAG` in `.env`, then run `./bin/deploy.sh`. A GitHub push alone does not deploy. No migrations run implicitly. Commit the lockfile/package changes for team review; never commit `.env` or `secrets/` contents. This script does not choose the latest feature branch automatically.

Retain the prior release's images and a private copy of its public configuration and lockfile. To roll back application code, restore the prior public config/lockfile and `RELEASE_TAG`, then use:

```bash
docker compose up -d --no-build --wait --wait-timeout 180
```

Do not prune previous images until the new release is accepted. Database rollback is separate: restoring application containers does not undo data writes or migrations. Coordinate incompatible schema changes before any rollback.

```bash
docker compose ps
docker compose logs --tail=100 api contracts web
# Recreate only server processes after editing private runtime settings:
docker compose up -d --force-recreate api contracts
```

## Sharing with a developer

Share the repository, lockfile, images and `.env.example`. Each developer supplies their own private runtime files and an approved login. These server images do not provide hot reload. A future local-development overlay can mount source and run watch processes; a fully offline seeded DB/Keycloak mode is separate work. Existing dev data remains a network dependency.

## Checks

Run `node --test tests/*.test.cjs`, `bash -n bin/*.sh`, and `docker compose --env-file .env.example config --quiet` (use temporary placeholder secret files for config validation only). An actual image build, database connectivity, Plesk routing and browser authentication must be verified on a working Docker host; see the delivery notes for which checks were executed.


## Capture-allocation release — 7 December 2026

Apply the owning Contract API migration `20261207100000-contract-capture-allocation` before updating this package. It has been rehearsed/applied only to the verified shared dev DB. The new owner startup requires the ledger. The owner worker is enabled by Compose but stays inactive while `DEMO_READ_ONLY=true`. When writes are deliberately enabled, it reconciles approved captures against signed contracts about every 30 seconds. The API/client show approved quota progress and the allocation trail; neither creates payments or earnings.

For an existing server checkout, pull the updated deployment branch as its repository owner (the original Plesk system user), use a new release tag such as `demo-20261207` in `.env`, then run `./bin/deploy.sh` as the Docker administrator. Keep the private secret files and current login settings. Do not reapply migrations blindly or reuse the previous release tag. The old images can be retained for application rollback; the ledger must not be dropped as a routine rollback.

This server uses **Apache on ports 80/443; host nginx is inactive**. Plesk's Docker proxy rule alone did not route requests. Its per-domain additional HTTP/HTTPS Apache directives proxy to `http://127.0.0.1:18082/`, preserving Host and excluding `/.well-known/acme-challenge/`. Keep that domain-specific route; do not enable host nginx or change the recruitment site's routing to deploy an application update. The nginx inside the web container remains the frontend/API proxy.


## Manual payment-ledger release

Apply owning earnings migration `20261207120000-contract-payment-ledger` before deploying this release (applied/rehearsed only on verified dev during development). Compose now includes a fourth independently authenticated payment owner, sharing API loopback networking on internal port 3008. Only the frontend's loopback host port remains published. Existing credentials work if their role grants the new earnings tables; a dedicated `PAYMENT_DATABASE_URL` is optional and belongs in the private runtime file.

Proof files live in the `payment_evidence` named volume, not the image, repository or Plesk document root. Back up that volume and corresponding database evidence metadata together; do not remove volumes during updates. Read-only mode blocks payment business mutations, while authorized proof downloads may append access audit records. No receipt is public or served as inline HTML. Existing NDM calculated liabilities are required; capture attribution is not an earnings generator. The module records external manual payments, never sends money.

Use a fresh release tag such as `demo-20261208-payments`, pull the deployment branch as its repository owner, and run the deploy script as the Docker administrator. Keep the existing private files and per-domain Apache route. Local native services/tests do not constitute a Plesk deployment or image build. Legacy financial writer/CSV compatibility and the separate Node 22 CI patch are documented in the owning earnings PR; coordinate them before any production rollout.

## Manual capture-matching release

The matching release adds a fifth owner service from pinned Treetracker source, exposing only independently authenticated `/admin/matching` routes on the shared API loopback network (3009). It publishes no public port, outbox event or token. Apply the schema-only `20261208120000-capture-matching-audit` migration in the owning Treetracker repository first; it has already been rehearsed/applied to verified dev during development. Existing private configuration defaults to DATABASE_URL, with optional MATCHING_DATABASE_URL. Read-only mode refuses matching decisions.

The screen's contextual links use organization and available session/project/capture context. Manual decisions use six metres/thirty days and strict same-org/project history, with explicit reason/version and distinct-new-tree confirmation. They do not transfer assets, reassign tree history or replace automatic publisher/legacy-writer reconciliation. Keep old automatic matchers/publishers out of this manual demo release. The private payment evidence volume is retained.

## Captures and idle-connection fix — 9 December 2026

The capture directory now uses the authenticated NDM domain endpoints for filtering, details, matching links and selected-column CSV export, without the disabled legacy API roots. Export is scoped and capped at 20,000 records. All four API/owner pool factories contain idle database socket errors instead of crashing; broken idle clients are discarded and later requests reconnect without automatically replaying mutations. Local tests and read-only shared-dev capture/export checks passed. Use release tag `demo-20261209-captures` and rebuild the pinned five services to deploy this fix. No new database migration or data rewrite is required. Existing private files, payment evidence volume and Plesk routing stay in place.

## Retired organization selectors — 9 December 2026

This release defaults organization selection to active rows and provides platform-only inactive history in Organizations. The dev backfill recreated 265 deleted empty organization UUIDs without resetting synthetic captures; those records were rechecked and retained inactive with restored-row audit snapshots in Stakeholder. The retirement audit migration was rehearsed/applied only on verified dev. No automatic cleanup or importer/scheduler change runs during deployment. Source/source audit details are in Stakeholder PR #49. Refresh local browsers to clear cached organization options; hosted panels require this API/client rebuild to honor inactive selection filtering.


## Matching proximity display — 10 December 2026

The pinned client shows a ten-segment 1–10 proximity score on every candidate before selection, plus the selected score on the capture side. It uses distance within the six-metre candidate radius; it is explicitly not image similarity or match probability. Time/project remain eligibility rules. Selection never records a decision automatically. Use a new release tag such as `demo-20261210-matching-scores` and rebuild to expose it on the hosted site; local hot reload does not update Plesk.

The separately applied shared-dev distractor fixture is documented in `../fixtures/README.md`. Deployment does not generate or reapply demo data.

The same release also includes drag-to-select (explicit confirmation still required) and optional matching notes. **Schema prerequisite:** `20261210120000-optional-matching-note` in the owning Treetracker API PR must be applied before this release; it has been rehearsed and applied to the currently verified shared dev database. It preserves all existing notes, decision/reviewer audit, and request idempotency. Deployment does not run migrations. The local running matching process must be restarted to load the changed validation.
