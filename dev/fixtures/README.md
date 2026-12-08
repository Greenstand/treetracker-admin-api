# Coherent synthetic session dataset

Explicitly requested for dev admin-panel testing on 8 December 2026. This is fixture data, not real planting or a schema migration. The command is restricted to the verified dev database and uses an existing 00ESEA stakeholder UUID. No existing business records are updated. No Keycloak/Stripe changes, financial liabilities, payments, token issuance, or publishable domain events are generated.

The default `synthetic-sessions-20261208-v1` batch creates:

- Three `Demo ·` projects in a fictional Morogoro, Tanzania demonstration area, with project targets and descriptions.
- Six fictional growers (`Amina Demo` through `Faraji Demo`), each with a project, organization membership, private synthetic wallet identifier and separate device. Email addresses use the reserved `.invalid` domain; no actual phone numbers are invented.
- Twenty-four sessions across 18 November and 1, 5 and 7 December 2026, starting at 08:00 or 10:00 East Africa Time. Each session has 30 observations at 100-second intervals and uploads three hours after starting.
- Ordered serpentine routes with approximately 20-metre tree spacing, segment convex hulls, and valid coordinates and timestamps. The hulls represent recorded sample coverage, not authoritative planting boundaries.
- 720 raw captures: 480 approved, 30 rejected and 210 pending. Only approved captures have processed NDM capture records. Historical decisions explicitly identify a synthetic fixture actor, not a human Keycloak reviewer.
- 180 synthetic trees with initial and repeat observations at matching coordinates, including latest-capture pointers. The mixed-review sessions also include approved captures awaiting tree matching.

All capture attributes, notes, bulk-pack labels, project descriptions, wallets and deterministic fixture IDs identify the batch. Existing image URLs are intentionally reused and do not represent the synthetic locations or fictional people. App/device version fields are illustrative fixture values, not evidence of an actual released app upload.

## Run

Build the API first, then supply its normal database/TLS environment externally. No credentials are included in the script.

```sh
node dev/fixtures/coherent-sessions.cjs          # transaction rehearsal, always rolled back
node dev/fixtures/coherent-sessions.cjs --apply  # explicit dev commit
```

Assertions check expected counts, capture timing, segment coverage and positive map areas, processed-capture organization/project/grower consistency. Repeating the command after application refuses the existing deterministic project IDs rather than overwriting later user edits.

## Removal

Remove only records belonging to these deterministic IDs after checking for later verification, contracts, payments, transfers, project membership edits and other dependencies. Do not bulk-delete by the `Demo` name alone. Once a fixture has been used by another workflow, review its downstream references before removal. The rehearsal rollback is safe before committing; it is not a post-use cleanup tool.

## FCC dataset

`--fcc` selects the verified canonical active FCC organization and the separate `synthetic-fcc-sessions-20261208-v1` batch. It creates the same counts and review scenarios, with three different projects (Coastal woodland, Village agroforestry and River corridor), fictional Tanga-area coordinates, and growers labelled `FCC Demo`. Locations are illustrative, not claims about FCC activities. IDs, reference-number ranges, wallets, device identifiers and email addresses are separated from the 00ESEA batch. Existing FCC records and historical merged identities are untouched.

```sh
node dev/fixtures/coherent-sessions.cjs --fcc           # rollback rehearsal
node dev/fixtures/coherent-sessions.cjs --fcc --apply   # commit to verified dev
```
