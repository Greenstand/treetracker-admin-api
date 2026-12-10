# Domain administration API

The /api/admin-domain routes support organization-scoped views over the new domain model. They use the existing Keycloak bearer middleware and a bounded PostgreSQL pool. The admin API is the administration facade for these views. This implementation performs parameterized domain reads and writes in the admin API; review write ownership alongside the domain service migrations before deployment.

## Domain ownership

| Capability | Tables or source |
| --- | --- |
| Organizations and projects | stakeholder.stakeholder, stakeholder.project |
| Scoped user permissions | stakeholder.organization_user |
| Tracking and capture review | field_data.session, session_segment, raw_capture |
| Dashboard | treetracker.grower_account and treetracker.capture |
| Contracts and documents | contracts.agreement, contract, contract_document, document |
| Species | herbarium.species, species_selection, common_name |
| SaaS accounts and billing | Keycloak role members and Stripe metadata |

The API resolves numeric Keycloak organization_id claims to exactly one active Stakeholder UUID. Caller-supplied organization filters cannot override membership. Platform administration requires greenstand-admin. The org-admin-saas role receives organization administrator capabilities. Other org members default to verify_captures, with additional scoped grants in stakeholder.organization_user.

Project and species-selection writes enforce their capabilities. User-permission writes require manage_members, verify the target's approved Keycloak membership, preserve administrator capabilities, and reject stale edits. This directory manages existing approved members. Invitation and organization binding use their existing workflows. Integrating these grants with legacy verification operations is separate migration work.

## Routes

| Suffix after /api/admin-domain | Methods | Purpose |
| --- | --- | --- |
| /context | GET | Resolved organization and capabilities |
| /dashboard | GET | Counts and recent captures |
| /organizations | GET, POST | Stakeholder organization directory |
| /organizations/:id | PATCH | Edit an organization |
| /projects | GET, POST | Search and create projects |
| /projects/:id | PATCH | Versioned project edits |
| /sessions | GET | Session counts, review and segment area |
| /sessions/:id/captures | GET | Session captures, capped at 1,000 |
| /contracts | GET | Agreements and workers |
| /contracts/:id/documents | GET | Authorized documents |
| /species | GET, POST | Catalog search and creation |
| /species/:id | PATCH | Versioned catalog edits |
| /species-selection | GET, PUT | Scoped selection and inheritance |
| /organization-users | GET | Approved organization directory |
| /organization-users/:id | PUT | Scoped permission grants |
| /saas/users | GET | Platform subscription overview |
| /subscription-plans | GET | Existing tiers and allowance proposal |

Lists return rows and hasNext and accept page and size, with sizes 25, 50 or 100. Search and sort fields are allowlisted. Organization filters are UUIDs. Timestamp versions retain database microsecond precision. Species-selection replacement is transactional and serialized per scope.

Inheritance uses an explicit scope setting: project → organization → visible defaults. A custom empty list stays empty; new projects start with an empty custom list. Hiding species retains historical references. Project media uses URLs; binary upload storage is separate integration work.

## Existing Stripe tiers

These prices and tiers already exist in Stripe. This API describes their application allowances.

| Plan | USD/month | Seats | Total captures | Growers | Projects | Wallet |
| --- | --- | --- | --- | --- | --- | --- |
| Seed | 9 | 1 | 5,000 | 10 | 1 | No |
| Root | 29 | 3 | 50,000 | 100 | 5 | No |
| Base | 69 | 10 | 250,000 | 1,000 | 20 | Yes |
| Crown | 150 | 25 | 1,000,000 | 5,000 | 100 | Yes |

Prices, Seed allowances and Crown's capture allowance are confirmed. Other allowances and wallet availability are proposed. The capture basis is total managed inventory, confirmed by the user. Quota and wallet enforcement depend on agreement of the proposal and the organization subscription authorization work in admin-client #1261 and #1216.

## Deployment

Apply Stakeholder project and organization-user migrations from PR #49, Field Data session-project assignment from PR #121, and Herbarium scoped-selection and catalog-setting migrations from PR #10 first. Migration owners and the existing migration histories remain the deployment mechanism.

Configure DATABASE_URL, verified TLS through PGSSLROOTCERT where required, the Keycloak issuer and realm, and the expected frontend client. The API database role needs these domain reads and administrative writes.

User directories require KEYCLOAK_ADMIN_ID and KEYCLOAK_ADMIN_CLIENT_SECRET with user and role-membership read permission. SaaS billing requires STRIPE_SECRET_KEY with subscription and price read permission. Runtime prices, currency and billing intervals come from Stripe. The price amounts shown in the proposal below document the existing tiers; they are not entitlement rules. STRIPE_PRICE_SEED, STRIPE_PRICE_ROOT, STRIPE_PRICE_BASE and STRIPE_PRICE_CROWN can select the Stripe Price IDs for the catalog. Missing or failed Stripe access is labelled Billing unavailable; a confirmed empty result is No subscription. Stripe metadata search has indexing delay. Checkout confirmation belongs to the existing Checkout Session flow in API PR #680.

The local development secrets are held outside the tracked upstream environment file. Live Keycloak directory and Stripe lookup validation remain pending those credentials.

## Relationships

```mermaid
erDiagram
    STAKEHOLDER_ORGANIZATION ||--o{ STAKEHOLDER_PROJECT : owns
    STAKEHOLDER_ORGANIZATION ||--o{ STAKEHOLDER_ORGANIZATION_USER : scopes
    KEYCLOAK_USER ||..o{ STAKEHOLDER_ORGANIZATION_USER : identifies
    STAKEHOLDER_PROJECT |o..o{ FIELD_DATA_SESSION : groups
    FIELD_DATA_SESSION ||--o{ FIELD_DATA_RAW_CAPTURE : contains
    FIELD_DATA_SESSION ||..o{ TREETRACKER_CAPTURE : processes
    TREETRACKER_TREE |o--o{ TREETRACKER_CAPTURE : associates
    STAKEHOLDER_ORGANIZATION ||..o{ HERBARIUM_SPECIES_SELECTION : configures
    STAKEHOLDER_PROJECT |o..o{ HERBARIUM_SPECIES_SELECTION : overrides
    HERBARIUM_SPECIES ||--o{ HERBARIUM_SPECIES_SELECTION : selects
```

Cross-schema and external identity references are checked by the API. Dev validation uses the known dev cluster and synthetic QA records. Production migration and deployment remain pending.

## Hosted subscription actions

GET /billing returns the selected organization's actual Stripe subscription status. POST /billing/session accepts an approved organization scope, a configured tier name and a UUID requestId. Organization administrators and platform administrators can open this flow.

A first subscription opens Stripe Checkout with server-resolved organization metadata. An existing subscription opens the customer portal confirmation flow for the selected price. A pending checkout is reused for the same tier. Conflicting pending flows or multiple customers/subscriptions require reconciliation. The API serializes billing operations per organization and uses Stripe idempotency keys. Payment and plan-change confirmation take place on Stripe.

Configure STRIPE_RETURN_URL to the trusted panel subscription page. The key needs Customer read/write, Subscription read, Price read, Checkout Session read/write, and Billing Portal Session write. Configure the existing Stripe portal to permit the current tier products and prices. These operational settings have been deferred at the user's request. Live payment actions have not been exercised.

A manually assigned subscriber_seed role is a Keycloak marker. The billing UI derives paid status from Stripe. The existing PHP webhook reconciles roles after actual subscription changes.

The sanitized PHP provisioning prototype is versioned at examples/stripe-keycloak-webhook.php. It is deployed separately on the existing PHP host. Supply secrets through its environment or private host configuration. It is a reference for the existing webhook behavior and is independent of the Node API runtime.

## Species names and empty selections

Organization-local names reuse herbarium.common_name and herbarium.organization_species. The global catalog excludes organization-linked name records; /species-selection returns a scoped localNames library. PUT accepts localNames as species_id/name entries and keeps one selected local_name per species and scope. Names are saved transactionally and cannot cross organization boundaries.

The Herbarium migration 20261122090000-species-selection-options adds species_selection_scope so an explicitly empty custom list remains empty. New callers send inherit:false for custom lists, including empty ones; inherit:true restores the parent/default list. Older empty-array callers retain their previous inheritance behavior. No legacy public schema is extended.

~~~mermaid
erDiagram
    HERBARIUM_SPECIES ||--o{ HERBARIUM_COMMON_NAME : names
    HERBARIUM_COMMON_NAME ||--o{ HERBARIUM_ORGANIZATION_SPECIES : scopes
    STAKEHOLDER_ORGANIZATION ||..o{ HERBARIUM_ORGANIZATION_SPECIES : owns
    STAKEHOLDER_ORGANIZATION ||..o{ HERBARIUM_SPECIES_SELECTION_SCOPE : configures
    STAKEHOLDER_PROJECT |o..o{ HERBARIUM_SPECIES_SELECTION_SCOPE : overrides
    HERBARIUM_SPECIES ||--o{ HERBARIUM_SPECIES_SELECTION : selects
~~~

New projects created through this API atomically receive an empty project species scope. Species start unselected until explicitly allocated. Editing existing projects does not change their selections. Users can explicitly restore organization/default inheritance.

## On-demand session map preview

GET /api/admin-domain/sessions/:id/map checks the same organization ownership boundary as capture details. It returns only an approximate outer convex envelope as GeoJSON, using field_data.session_segment geometry first and valid raw_capture / treetracker.capture coordinates as fallback. Capture records and photos are not transferred. Point / line geometries are supported when too few distinct locations exist. Missing geometry returns null. This endpoint is read-only and adds no database fields.

GET /api/admin-domain/growers/:id reads treetracker.grower_account with organization authorization, projects from stakeholder.project_grower or explicitly organization-linked session activity, and last-uploaded app version from field_data.device_configuration. Project results distinguish assignment from observed session activity, include ended assignments, and are capped at 100. No project memberships are inferred solely from organization membership. Unauthorized accounts return 404 before project/device queries.

## Growers list migration

GET /api/admin-domain/growers replaces the local panel's legacy planter list with treetracker.grower_account reads. Organization boundaries include the account's organization, active stakeholder.project_grower assignments and explicitly scoped field_data.session activity. Server-side search, whitelisted sorts and pagination are supported. Capture metrics combine linked raw verification states and active processed captures without double-counting capture IDs; unavailable review state is explicit. GET /sessions supports a UUID growerId filter for account session history. No public.planter/entity tables or schema extensions are used.

## NDM verification and grower membership audit

`GET /verification` reads `field_data.raw_capture` in its session's resolved Stakeholder organization. `POST /verification` checks `verify_captures`, locks the batch, checks exact capture versions, and records the authenticated reviewer in `field_data.capture_verification`. Approval creates `treetracker.capture` plus NDM tags and a raised `CaptureCreated` domain event. Rejection requires a reason. Requests are idempotent and a conflict rolls back the whole batch. No legacy tree writes occur.

**Matching limitation:** the local integration records a raised event but does not publish it to the capture-created queue. Deployment still requires an outbox publisher/service integration. Approval alone does not set `tree_id` or create a tree.

`GET /sessions?sessionId=<UUID>` returns exact, organization-scoped session statistics for the verification sidebar. Counts cover the entire session, independent of the queue's page and status filter; captures present in both raw and processed tables are counted once. Missing review status is reported separately. Capture span is the first-to-last capture interval; area comes from session segment geometry.

`GET /projects/:id/growers` lists current/former project members and eligible organization growers. `POST /projects/:id/growers/:growerId` accepts `action` (`assign`/`remove`), `joined_at` (exact version or null for never assigned), `reason`, and `requestId`. Requires `manage_projects`; organization membership must be primary or an active `grower_account_org` link. A session-only association is insufficient. New assignments require an active project. Removing a grower sets `left_at`; reassignment starts a new membership interval. It never changes historical session/capture ownership or other project memberships.

`GET /projects/:id/grower-history` pages the append-only application trail: actor UUID/name, timestamp, action, reason, previous membership dates, and source. Original memberships have no invented historical actor. The `stakeholder.project_grower_event` migration is required before enabling writes.

Platform-only `POST /growers/:id/organization` adds or reactivates an organization membership. It preserves the legacy primary organization, other organization memberships and all project enrollments. The authenticated actor and mandatory reason are retained in the operation audit. Captures and sessions change only through a separately confirmed project-allocation request; contracts, payments, Keycloak users and Stripe associations are unchanged. Membership operations lock the grower before membership rows so additions and assignments serialize.

Required schema migrations: Field Data `20261122100000-capture-verification-audit`, Treetracker `20261122110000-grower-organization-transfer-audit`, Stakeholder `20261122120000-project-grower-audit`. Applied and exercised with disposable fixtures in dev; no production migration has been run.

```mermaid
erDiagram
    stakeholder_project ||--o{ project_grower : current_membership
    treetracker_grower_account ||--o{ project_grower : participates
    stakeholder_project ||--o{ project_grower_event : history
    treetracker_grower_account ||--o{ project_grower_event : subject
    treetracker_grower_account ||--o{ grower_organization_transfer : transfers
    field_data_raw_capture ||--o{ capture_verification : review_history
    field_data_session ||--o{ field_data_raw_capture : contains
    field_data_raw_capture ||--o| treetracker_capture : approved_as
```

Keycloak directory access uses server-only service-account credentials; human `greenstand-admin` grants app access but does not automatically grant the backend Keycloak Admin API permissions. Directory failures return an explicit service error, not an empty user list.

## Session project allocation corrections

`GET /sessions/:id/project` returns the session's actual NDM project allocation, latest allocation-event UUID and paged correction history (`page`, `size`). `POST` on the same URL accepts nullable `project_id`, `expected_project_id`, `expected_event_id`, a required `reason` and `requestId`. Requires `greenstand-admin`; `manage_projects` alone is insufficient. Assign/reassign accepts only active projects in that organization; null clears the allocation. The session is locked, current allocation and event version checked, and the update/audit insert committed atomically. Retries with the same request replay safely; a stale change—including a project changed away and back—is rejected.

The existing `field_data.session.project_id` is the canonical allocation for the entire session. Capture project reporting derives from its session. These corrections do not change grower project enrollment, capture review status or tree associations. The first correction stores the previous app/initial value; the initial actor is not fabricated. `field_data.session_project_event` stores previous/new project UUID, actor UUID/name, time, reason, organization and request hash. Apply migration `20261122130000-session-project-audit` before enabling these routes, plus session project column migration in Field Data #121.

**App integration gap:** the current Field Data `sessionPostSchema` rejects unknown fields and does not accept `project_id`; `SessionModel` also omits it from responses. Automatic app allocation needs an explicit selected project in the upload contract and validation against the session organization. A grower may have multiple projects, so enrollment alone cannot determine the session project. Upload retries must preserve existing admin corrections. The admin correction feature is implemented independently of that mobile/ingestion work.

```mermaid
erDiagram
    stakeholder_project |o..o{ field_data_session : allocated_to
    field_data_session ||--o{ session_project_event : correction_history
    field_data_session ||--o{ field_data_raw_capture : contains
    field_data_session ||--o{ treetracker_capture : contains
```

NDM verification does not offer legacy leaf/tree classification categories or remembered form choices. New submissions send only explicitly entered optional text tags; no classification tag is added automatically. The form resets after successful review.

## Batched verification and scoped capture-tag dictionary

`GET /capture-tags` requires a resolved organization and verification permission. There is no all-organization dictionary for platform callers. Active `treetracker.tag` rows owned by the Stakeholder UUID are offered; a legacy unowned public name is offered only with proven usage on that organization's active NDM captures. Another organization's tag is never offered, even if marked public. Optional `projectId` must belong to the organization and narrows results to usage on the project's session captures. Names are searched and reused case-insensitively. New tags are organization-owned/private. `treetracker.capture_tag` remains the link table; project usage follows `capture.session_id → session.project_id`.

Verification locks/version-checks the entire selected batch, checks processed IDs/references once, bulk-inserts approved captures, resolves tag names once per organization, bulk-links tags, writes matching events and review audits in bulk, and updates raw status in one statement. Timestamp values are preserved in SQL. It retains all-or-nothing rollback, real reviewer IDs and payload-hash replay protection. No legacy public/tag/tree writes and no automatic matching publication.

Measured in dev on disposable fixtures (25 captures, two tags): 258 transaction statements / 74.49 seconds before; 13 / 4.12 seconds after. New lookup indexes are in Treetracker migration `20261122140000-scoped-capture-tag-lookups`. Ownership already exists in `tag.owner_id`; no new ownership columns are needed. Scoped API and writer enforce ownership. Legacy `/tags` reads `public.tag`; remaining legacy callers require separate migration to this scoped endpoint before they can meet these visibility rules. No blanket copying of unowned global names.

## Subscription resource usage

`GET /subscription-usage` requires an active, resolved organization, including for platform administrators. It returns numeric `projects`, `captures`, `growers`, `organizationId`, and `asOf`. It is read-only and independent of Stripe availability; no migration or new quota fields are required.

- Projects: all organization projects, including archived projects.
- Captures: total managed raw captures in organization sessions plus active NDM captures owned by the organization; UUID union counts raw/approved copies once. Pending and rejected captures are included. This is not a monthly upload counter.
- Growers: unique existing grower accounts visible through active organization membership, legacy primary association, current project enrollment, or organization-session wallet registration, matching the Growers list.

Subscription plans combine these counts with the current Stripe-resolved tier and the configured plan catalog. Usage strictly above a limit is over quota; exactly at it is at quota. Unknown subscription/failed usage reads do not invent zero values or enforce an unknown quota. This adds usage presentation and upgrade guidance; server-side quota enforcement remains separate work.

Dev disposable fixtures verified pending/rejected capture accounting, deduplication after approval, archived project counts, grower-link deduplication, and organization boundaries. No Stripe subscription was changed by the tests.

## Independent botanical names

Catalogue and selection responses expose `herbarium_name` separately from Latin `scientific_name`. Eight-letter codes are uppercase and unique; Latin names may be unknown or shared by historical distinct UUIDs. Original imported labels are read-only provenance. Search covers both fields. Apply Herbarium migration `20261122150000-separate-species-names` before this API. Omitted codes on older PATCH requests are preserved; explicit null clears the code. Conflicting editor versions and duplicate codes are rejected.

BDD acceptance coverage: [bdd.md](bdd.md). Authoritative name-split ERD and migration notes are in Herbarium API `docs/species-names.md`.

## Effective species choices

`GET /species-choices` resolves the caller's organization and validates all supplied project UUIDs (`projectIds` comma-separated; `none` means organization scope). It returns the intersection of effective project → organization → default allocations, preserving explicitly empty overrides. The global `/species` endpoint remains available for allocating catalogue species. Verification approvals resolve contexts from locked raw captures and sessions, then reject species outside any effective allocation. Client filtering alone is not the enforcement boundary. No schema changes are needed.

Guarded dev transaction checks passed for defaults, empty organization scope, selected organization scope, inherited project, empty project override, project allocation and mixed-scope intersection. Fixtures were rolled back. Service tests cover missing context and foreign-project rejection; browser check confirmed ESEA's one permitted species.

## Ownerless grower observation allocation (27 November 2026)

`GET /growers/:id/allocation-preview` is platform-only and accepts destination organization/project. It returns counts and a destination-bound preview digest. `POST /growers/:id/organization` accepts `allocate_unassigned`, `expected_allocation` and `project_id` (required for allocation); confirmation is explicit. Membership-only requests retain historical observations. Allocation updates eligible `field_data.session` and `treetracker.capture.planting_organization_id` in the membership transaction, recording exact previous ownership and affected IDs in `treetracker.grower_organization_transfer.capture_allocation`. Apply owning Treetracker migration `20261127090000-grower-capture-allocation-audit` first. No new legacy public tables are used.

Only ownerless/projectless sessions and ownerless processed captures without tree/token associations qualify. Conflicting capture ownership excludes the whole session; raw/processed counts may overlap. Existing owned observations and assets are never silently transferred. Snapshot changes reject the whole transaction. First allocations and existing session-project corrections require `greenstand-admin`; `manage_projects` alone is insufficient. Grower project membership remains distinct from observation ownership. A maximum of 50,000 sessions or captures per allocation prevents unbounded transfers.

Greenstand admins can separately select `reallocate_existing` to include existing organization/project allocations in the preview. This requires the same destination-bound confirmation and audit; changing the mode clears UI confirmation. Tree/token-linked assets and sessions containing another grower's processed captures remain excluded in both modes. Unchecking the option preserves existing allocations.

Grower profile session visibility: platform-wide lists include unassigned/unresolved session organizations using a left join. Organization-scoped queries still require the resolved organization UUID and do not expose unassigned data. Platform grower profiles query the whole profile even when the list has an organization filter. Session maps/details follow the same authorization boundary; a project correction requires an allocated organization first. Transfer results return exact raw/processed/session counts, including idempotent replays.

## Project contracts and manual worker review (development)

Requires contract API migration `20261128090000-project-grower-contracts`. `GET /contract-options` lists open agreements for the approved organization. `POST /contracts` accepts project_id, grower_account_id, agreement_id, positive capture_quota, optional notes and mandatory reason. All three selected records must belong to the approved organization. `PATCH /contracts/:id` requires expected_status, status and reason. Only Greenstand admins and org-admin-saas may manage contracts; ordinary org verification staff cannot.

Signing requires the latest manual worker verification to be approved. `GET/POST /growers/:id/worker-verification` is Greenstand-admin only. POST records a check already performed: outcome, registered_name, provider, account_reference, transaction_reference, verified_at and reason. No money is sent. Reviews are append-only through this API. `GET /contracts/:id/history` exposes contract event history to authorized contract viewers. Status updates and event writes are atomic.

The shared agreement remains one-to-many with individual contracts. Agreement max_captures supplies a form default, while contract capture_quota preserves the individual commitment. New contract project/grower links use stakeholder.project and treetracker.grower_account. Existing worker_id and earnings identities are not rewritten; the historical stakeholder-worker/grower mapping still requires reconciliation before payout integration. Existing beta contracts with no project/quota cannot sign. Approved-capture quota progress now uses the contract-owned allocation ledger described below; it never uses a grower's lifetime captures. Earnings generation and payout execution remain pending.

Agreement authoring requires `20261128100000-agreement-event-history`: `GET /agreements`, `GET /agreement-options`, `POST /agreements`, `PATCH /agreements/:id`, `GET /agreements/:id/history`. Creation starts in planning and requires explicit name, funding organization, authorized calculation rule, positive payment amount, supported currency (existing service USD/SLL), positive default quota and reason. Lifecycle preserves planning → open/aborted and open → closed. All writes snapshot terms and actor/reason atomically. No earnings rule code is accepted or executed. Existing contracts are not cancelled by closing an agreement.

Contracts and Agreements are restricted to Base and Crown subscriptions. The router checks every contract/agreement read, write, document, history and options endpoint against the organization's Stripe subscription, not a user's subscriber role. Active/trialing subscriptions qualify; past_due retains access under the existing recovery policy. Canceled, paused, unpaid and incomplete subscriptions do not qualify. Missing or unavailable billing cannot grant access. Platform Greenstand admins bypass subscription eligibility for operational administration; organization role permissions remain separate. `/contract-access` supplies a non-sensitive eligibility result to the UI.

## Dashboard project coverage

`GET /dashboard/project-coverage` requires a resolved organization, including for platform callers. It returns active/suspended project names and simplified unions of their recorded session-segment polygons. Both project ownership and session organization must match the authorized organization (UUID or legacy numeric session identifier resolved against the NDM stakeholder). No public trees/entity data or individual capture coordinates are read. No defined project boundary exists in the current project schema; the map therefore labels these outlines recorded coverage, never project boundaries or planted area. Missing geometry remains missing. No migration or dev data modification is required.

## Dashboard operational cards (2026-11-30)

The dashboard activity now returns `awaitingReview`, `awaitingReviewCount` and `pendingCaptureCount` instead of `recentSessions`. This queue includes organization-assigned sessions with `unprocessed` raw captures and no corresponding processed capture, matching verification eligibility. It shows the six oldest uploaded sessions first and includes totals across the whole eligible backlog.

`GET /dashboard/usage` reuses total-managed subscription usage. It resolves the organization's Stripe plan even for a platform admin inspecting that organization; user subscriber roles do not determine quotas. Billing failures preserve usage and mark limits unavailable rather than guessing. Plan allowances and upgrade presentation reuse the subscription screen.

`GET /dashboard/project-progress` requires a selected authorized organization. It deduplicates raw and processed capture IDs assigned through project sessions, and reports separate managed-capture and distinct-active-tree counts against each project's capture/tree targets. No targets are created or inferred. Archived projects are omitted from this operational table, but still count for subscription quota as defined by existing usage policy.

`GET /dashboard/owed-payments` requires Greenstand admin or org-admin-saas and Base/Crown eligibility (platform operational exemption retained). Only active `calculated` earnings with neither paid_at nor payment_confirmed_at, linked through contract/agreement growing-organization ownership, contribute. Values are summed as PostgreSQL numeric and returned separately per currency. No capture-rate estimates, unlinked earnings or legacy public structures are used. Missing identity/contract links and earnings not yet calculated make this a partial view, not a statement of total liabilities. As checked in dev, all three existing earnings records were paid and none linked to current contracts; the card must not imply no unrecorded payments are owed. No payouts or financial data changes are made by these endpoints.

## Contract service write boundary

Agreement/contract/worker-review workflows now execute in treetracker-contract-api `server/admin/workflows.js`. The admin contracts module is an HTTP adapter: it forwards the original bearer token to configured `CONTRACT_SERVICE_URL` and never falls back to contracts-table persistence. HTTPS is required outside loopback. Missing/unavailable owner returns 503; redirects are not followed. Owner errors preserve safe validation/conflict statuses. No automatic mutation retry is performed; ambiguous create failures require checking existing records/audit before manual retry until persisted command idempotency is added.

The owner independently verifies JWT signatures, issuer, expiry, explicit authorized client and optional configured audience; organization and audit actor come from signed claims. It enforces Base/Crown eligibility and role/scope/workflow rules itself. Legacy POST/PATCH contract/agreement routes reach the same workflows, including case/trailing-slash variants. The admin retains only contract list/document and dashboard read projections; their local entitlement checks remain. Production DB-role separation and broader legacy read/API test migration remain rollout work, not silently applied permission changes. See contract API docs/admin-service-boundary.md for setup, limits and deployment order.

## Concurrent organization memberships (2026-12-01)

A grower may have active memberships in several organizations via treetracker.grower_account_org, and project enrollment in several projects. The legacy-named organization write endpoint now adds/reactivates the selected link and preserves the primary profile organization, other organization links and all existing project assignments. Membership and session/project allocation are distinct. Membership-only edits cannot change captures, contracts or earnings. The membership audit operation migration distinguishes new membership_add/allocation_correction records from historical legacy_transfer records.

Grower directory/profile and quota usage include active membership links, not just the primary field. Project enrollment and contract creation accept membership in the project's organization even when another organization is primary. Confirmed session/project allocation is the capture ownership source. Verification refuses conflicting session organization/project allocations. New explicit bulk capture allocation requires a project in the requested organization and excludes sessionless legacy captures; an administrator must reconcile those separately. All existing-allocation corrections remain Greenstand-admin only, preview/version checked, explicitly confirmed and audited. This is not delivery of the pending Android offline project-discovery/upload-confirmation protocol or a membership-removal workflow.


## Approved contract capture allocation — 7 December 2026

The Contracts reporting projection now includes `approved_captures` from the owning `contracts.contract_capture` ledger. The scoped/paged `/contracts/:id/captures` endpoint proxies the original bearer token to the owner. Verification still commits NDM approval evidence independently; the owning contract worker reconciles it after commit/recovery, with no local contract-write fallback or synchronous financial side effect.

Only matching grower/project/Stakeholder organization captures collected on/after signing count, up to the signed individual quota. Global capture uniqueness and contract-row locking protect replay and quota concurrency. Only one listed signed contract per grower/project is allowed. Administrative session/grower allocation corrections take the same session advisory lock as reconciliation and refuse sessions already counted against a contract. This preserves evidence rather than silently transferring obligations.

Apply Contract API migration `20261207100000-contract-capture-allocation` **before** deploying this API; the required ledger is not optional. A separate owner worker must be enabled. No earnings, payments or proof uploads are implemented by these changes. See the contract service's `docs/contract-capture-allocation.md` and `docs/payment-module-review.md`.


## Manual contract settlement ledger — 7 December 2026

`/payments` and its liability/detail/status/proof endpoints proxy the original bearer token to the independently authenticated earnings/payment owner. No Admin API financial writes or liability creation fallback exists. Raw uploads are limited to 10 MiB; downloads stay authenticated attachments. Apply owning migration `20261207120000-contract-payment-ledger` before deploying this version. The owner records partial/full external manual settlements against existing calculated earnings, preserves recipient/method/reference snapshots and append-only audit events, and refuses unresolved identities, cross-org/currency/payee mixes, overpayment, duplicates and stale lifecycle changes. Dashboard debt now subtracts confirmed ledger allocations and restores outstanding balance after reversal.

Legacy source earning fields remain unchanged; new ledger projection is authoritative for these settlements. The package adds a fourth owner container and private persistent evidence volume. No provider transfer, Stripe charge, new earnings consolidation or production change is performed. See the earnings service's `docs/contract-payment-ledger.md` for mixed-deployment, legacy CSV/caller and backup limitations.

## Manual NDM capture matching

`/matching` queue/detail/history/decision endpoints proxy original bearer identity to `MATCHING_SERVICE_URL`; financial and tree writes are not duplicated in Admin API. The independently authenticated Treetracker owner checks verifier/org scope and revalidates candidate/version constraints transactionally. Its migration `20261208120000-capture-matching-audit` records immutable matching evidence. Session-project correction now refuses active tree-matched captures under the shared matching organization/session locks. Grower membership is never inferred as capture ownership.

The owning module and rollout policy are in Treetracker `docs/ndm-manual-capture-matching.md`. This is manual matching with a six-metre/thirty-day policy, not automatic event publication, token issuance or project/asset reassignment. The demo adds a fifth internal service and preserves external secrets and payment evidence volumes.

## NDM capture directory and connection recovery — 9 December 2026

`GET /captures` and `GET /captures/export` now serve the scoped directory and CSV download directly from Field Data raw captures plus active processed Treetracker captures. A processed record without raw data has explicit `unknown` review status; raw/processed IDs are not counted twice. Scope follows session/capture ownership, not grower primary membership. Choose one organization; another organization's scope is refused for non-platform callers. Project/session/grower/capture IDs, UTC date ranges, review/matching/token status, device/grower identifiers, species, owned/used-public tags and search are supported. Sort fields are allowlisted and parameters are bound.

CSV exports use the applied filters, allowlisted selected fields, a 20,000-record cap, quote/newline/formula escaping, attachment/no-store headers and no legacy public-schema calls. Shared public tag names are offered only when used within the selected organization's captures; no global tag catalogue is exposed.

All four domain/owner database factories now handle pg-pool idle connection errors without terminating Node or serializing error/client objects containing credentials. The pool discards the broken idle connection and reconnects on a subsequent request; failed business mutations are not automatically replayed. Keepalive is enabled. Request errors remain handled failures, not invented successful writes.

## Active organization directory — 9 December 2026

Organization reads default to active rows so retired/imported historical duplicate identities do not reappear in selection options. Only platform callers can explicitly request includeInactive=true for management history. The owning Stakeholder retirement audit records restored-row snapshots; retirements affect only rechecked empty records and never move observations or memberships. A dev backfill recreated 265 deleted UUIDs but retained all coherent fixtures; keeping the rows inactive blocks an exists-only missing-row import pattern. The exact external reimport job was not identified or modified.
