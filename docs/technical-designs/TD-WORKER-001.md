# Technical Design — Independent Worker runtime

**Identifier:** TD-WORKER-001

**Artifact status:** Proposed

**Content status:** Proposed Target (not effective Current Truth)

**Document type:** Technical Design

**Domain:** Backend composition / Messaging / Audit / Notifications / IAM

## Work context

**Work Type:** Architecture Change

**Workflow Depth:** Complex

**Operational Work:** [#255](https://github.com/Oxelio/nolia-platform/issues/255)

**Baseline:** `d773b542b2a47c5f5247dc76fcca409fc438f463`

**Adopted Method:** `703051af50189a70399d82c82ca0f2b17c35f998`

[ADR-0014](../architecture/decisions/0014-modular-backend-runtime-composition.md)
owns the accepted structural decision. The
[maintainer disposition](https://github.com/Oxelio/nolia-platform/issues/255#issuecomment-7424365882)
authorizes clean internal replacement and breaking changes, not implementation
in this preparation step. Resolve context through the
[Project Method Profile](../project/project-method-profile.md),
[architecture principles](../project/architecture-principles.md),
[dependency rules](../architecture/dependency-rules.md),
[package boundaries](../architecture/packages.md), and
[delivery profile](../project/delivery-pipeline.md).
No new Functional Specification is triggered: this design preserves existing
approved behavior. Formal design review, Task Planning and Readiness are separate.

## 1. Authorized behavior and constraints

Preserve [SF-SECURITY-AUDIT-001](../specifications/SF-SECURITY-AUDIT-001.md),
[SF-NOTIFICATIONS-001](../specifications/SF-NOTIFICATIONS-001.md),
[SF-ACCOUNT-DATA-001](../specifications/SF-ACCOUNT-DATA-001.md) and the existing
[delegated authorization](../specifications/SF-DELEGATED-AUTHORIZATION-001.md)
and [MCP](../specifications/SF-MCP-001.md) contracts. The latter interfaces
stay in the API. No new product behavior, event topic, payload version,
permission, retention policy or provider guarantee is introduced.

Internal TypeScript contracts, package exports and deployment configuration
may break to achieve the target. Migrate every tracked caller, test double and
harness together. Do not retain obsolete exports, aliases, compatibility
facades, fallback API pollers or parallel old/new implementations. Preserve
public REST/OpenAPI and protocol contracts; preserve stored events, deliveries,
claims, policies, and privacy evidence. No database reset or data loss is
authorized by the source-breaking disposition.

## 2. Bounded-context and runtime responsibilities

| Capability | API | Worker |
| --- | --- | --- |
| HTTP, IAM operations, OAuth and MCP | Host | — |
| Transaction-bound fact append and direct Audit acceptance | Producer | — |
| Audit queries, account export projection and manual purge | Host | — |
| Notifications inbox and preferences | Host | — |
| Outbox claim, dispatch and settlement | — | Host |
| Audit acceptance projection, integration facts and privacy cleanup | — | Host |
| Notifications intake, eligibility and provider delivery | — | Host |
| Periodic Audit retention | — | Host |
| OAuth protocol retention | Host when enabled | — |

The API retains direct IAM verification, recovery and cancellation
communications. Do not route secrets through generic facts. No new account
deletion/export scheduler is added. IAM owns current recipient/eligibility
authority; Notifications owns selection and delivery; Audit owns evidence
and retention; Messaging owns durable processing. No Worker bounded context.

## 3. Domain and application design

No aggregate, event model or domain invariant changes are required.
Preserve existing application operations and ports. Separate the current
Notifications composition into a focused interactive surface (inbox and
preferences) and an asynchronous surface (intake and delivery). Each receives
only its required dependencies; the Worker uses one coherent provider set for
selection and delivery. Replace the overly broad composition contract in
[create-notifications.ts](../../packages/contexts/notifications/src/application/create-notifications.ts)
and migrate API, MCP, fixtures and tests together; do not keep a compatibility
factory. Exact names may be chosen locally. Preserve the existing use-case
contracts where unchanged; reuse the existing exported use cases/factories
where sufficient rather than mechanically add new ones.

Reuse the existing Audit acceptance, query, export, event-consumption and
retention capabilities. Keep a single retention implementation for the API's
manual purge and the Worker's periodic purge. Do not add RPC between them.

## 4. Composition and dependencies

The baseline
[API composition](../../apps/api/src/composition-root/application.module.ts)
constructs all four pollers and a full IAM module. Replace it with separate
manual compositions:

```mermaid
flowchart TD
    API[apps/api] --> A[Public application contracts and adapters]
    Worker[apps/worker] --> A
    Init[Coordinated migration and bootstrap command] --> A
    A --> PG[(PostgreSQL)]
    API --> Redis[(Redis)]
    API --> Direct[Direct IAM mail]
    Worker --> Providers[Notification providers]
```

The Worker uses `KyselyOutboxRepositoryAdapter`, `OutboxWorker`,
`IntegrationEventRouter`, the existing Audit repository and event handlers,
Notifications repositories, intake and delivery capabilities, and IAM
readers. Register the same three handlers as today; do not acknowledge an
event merely because a required handler was not composed.

Select `PublishedConfigurationReader`, `AccountRecipientReader` and
`AffectedUserDeliveryEligibilityReader` via IAM-owned persistence.
The existing readers are PostgreSQL-backed. If their current concrete
constructors require write capabilities, extract focused reader implementations
within IAM persistence, reusing query logic; no duplicate authorization
predicate and no artificial no-op Outbox writer. Do not compose `createIam`
or OAuth merely to read policy or eligibility.

Move the Notifications recipient-directory bridge to the Worker if it is
the only remaining production consumer. Migrate its tests with it. Share
the Audit SHA-256 pseudonymization adapter where both runtimes use it;
preserve exact derivation and privacy semantics. Reuse a minimal process-local
polling helper for OAuth and Worker, without a generic scheduler. Shared
technical packages must have a concrete responsibility, public exports and
no dependency on either app. The application-specific composition, database
view and config stay local unless reuse warrants a small common technical
implementation. Neither application imports the other's source or output.

The Worker target requires PostgreSQL and configured notification providers,
not Redis, Fastify, MCP SDK, OAuth provider configuration or IAM authentication
secrets. Verify the actual runtime dependency closure and Docker output;
remove obsolete dependencies and composition exports from the API. Provider
delivery remains separate from IAM direct mail.

## 5. Data and consistency

Keep existing tables, durable records, public event versions and transaction
boundaries. PostgreSQL business mutations append facts in the same transaction.
Direct Audit acceptance retains its approved loss policy. Do not add a remote
publication step. Preserve
[the reliability design](../architecture/iam-events-reliability.md),
[cross-context compliance](../architecture/cross-context-compliance.md) and
[the erasure eligibility design](../architecture/delivery-eligibility-after-account-erasure.md).

Outbox uses one just-in-time claim, PostgreSQL clock, unique claim token,
five-minute lease, fenced settlement and bounded backoff/attempts. Abandoned
claims recover under the existing budgets. Partial dispatch may replay;
consumer idempotency is required. Do not promise exactly-once external delivery.

Notifications consumption atomically fixes the first successful selection,
including an empty selection. Preserve the operation/account deduplication
for grouped delegated revocations, acknowledgement isolation, distinct
eligibility-check and provider-attempt budgets, fresh authoritative reads,
phase and token fencing, existing data-use deadlines, minimized terminal
outcomes and destination clearing. On uncertain provider handoff, keep
the existing unknown-outcome recovery semantics. Do not authorize retries
from cached or previous decisions.

Audit projection and privacy cleanup retain stable identifiers, reference
locks, deletion markers and late-fact protection. Manual and periodic purge
may run concurrently under the existing database predicates; preserve legal
holds and avoid resurrecting expired evidence.

## 6. Deployment preparation and startup

Retain the existing coordinated one-shot migration operation in
[docker-compose.yml](../../docker-compose.yml); it may use the API image
with a dedicated command. Extend its responsibility to complete the durable
IAM bootstrap after migrations. The current
[migration entry point](../../apps/api/src/scripts/migrate-up.ts) loads full
API config; replace this with a PostgreSQL-only preparation configuration.
Reuse the existing IAM initialization rules and lock in
[the security configuration adapter](../../packages/adapters/iam/persistence-kysely/src/adapters/kysely-security-configuration.adapter.ts).
Create defaults only for a valid empty configuration history, never replace
an existing published policy or silently repair inconsistent history.
Provision runtime roles and required grants as part of coordinated database
preparation; ensure grants also apply to relevant future migrations.
Separate preparation credentials from runtime credentials.

Both apps depend on successful schema/bootstrap preparation, not on each
other. Remove normal API startup writes for IAM bootstrap; update tracked
local and test startup paths to run preparation explicitly. The Worker
checks schema compatibility, readable valid published policy, required
database access and provider configuration before starting consumption.
A failed prerequisite is an explicit startup failure; no default policy
substitution or partial consumer start. Do not require providers to be
currently reachable to boot if their validated configuration is present;
temporary provider outages follow delivery retry policy.

The Worker has its own entrypoint, manifest, build and non-root Docker image.
Keep current supported Node/pnpm versions and frozen installation policy.
Update workspace discovery, Docker build inputs (including existing API/Web
Dockerfiles where manifests are enumerated), lockfile, release/coverage
discovery and all affected Compose and manual validation harnesses. The
Worker exposes no public port and has no mandatory HTTP health server.
Do not start old pollers under a compatibility flag.

## 7. Configuration and privileges

Define explicit runtime configuration. The Worker receives its own database
credentials, SMTP host/port/auth/from and optional enabled webhook settings.
Preserve the current channel configuration at cutover: email is currently
always composed, Slack and SMS are conditional. Optional disabled channels
remain intentionally absent; configured but invalid/missing required settings
fail startup. The same validated set feeds both intake and delivery; do not
drop a channel silently before committing an irreversible selection.
Transient provider failure does not alter selection.

The API retains its direct mail settings and user-facing URLs; Worker does
not need those URLs, Redis, MFA encryption key, OAuth keys or MCP settings.
Use separate environment declarations, not the current full API environment
anchor for every process. No secret values in committed example configuration,
logs or health output beyond existing explicitly local test-only policy.

Use a dedicated non-owner, non-superuser Worker role without inherited
administrative, DDL, role creation or broad default privileges. Grant only
the operations needed by the selected queries, including required sequence
or schema usage if applicable. Design against actual SQL, not TypeScript
`$pickTables` (which provides no database enforcement).

| Resource | Required Worker access |
| --- | --- |
| IAM users, verified login identities, published policy, erasure evidence | Read only, necessary columns and rows |
| IAM authenticators, MFA secrets, OAuth artifacts, unrelated IAM tables | None |
| Messaging Outbox | Select and update processing fields; no producer write unless a concrete existing contract requires it and is reviewed |
| Audit events and deletion markers | Read, insert, privacy updates and retention deletes needed by current handlers |
| Notifications consumption markers, inbox and deliveries | Read/insert and delivery-state updates required by intake, claim and settlement |
| Notification preferences | Read only |
| Notification acknowledgement/archive | No Worker update |
| Schema and role administration | None |

For IAM reads use authoritative primary state; do not introduce caches or
read replicas that can lag revocation/erasure. Preserve current five-second
eligibility budget. Validate real PostgreSQL grants with the actual restricted
login, including denial of unauthorized reads/writes. Column-level grants
may require narrowly projected selects instead of `selectAll`; refine the
adapter where needed without moving business rules into SQL policy.
A query-by-query privilege inventory, including migration role and schema
ownership on fresh and existing volumes, is a required design-closure input
before Readiness. Do not assume the current Compose bootstrap superuser
provides adequate isolation.

## 8. Processing lifecycle and operations

Preserve one-second Outbox and Notifications polls, hourly Audit retention
and the existing API-local one-minute OAuth retention. Prefer an initial
Audit purge after successful Worker startup, followed by the hourly cadence,
to avoid indefinite postponement after frequent restart. This is a technical
scheduling choice; no retention duration changes. Preserve non-overlap within
each process; PostgreSQL coordinates across processes. The Worker must remain
alive explicitly; the existing
[polling helper](../../apps/api/src/composition-root/background-polling.ts)
unrefs its timer and cannot alone guarantee standalone process liveness.

Startup creates owned resources, verifies prerequisites and starts loops only
after successful composition. On partial failure stop anything started and
close created resources. On SIGTERM/SIGINT stop admitting new runs/claims,
wait for in-flight work to settle, then close connections; make shutdown
idempotent. Bound the total shutdown by an explicit operational grace period
consistent with provider/SQL deadlines and the container termination timeout.
Do not interrupt an admitted send and pretend it never happened. If the
deadline forces process termination, recover the abandoned claim using its
existing lease and budget. A run must not continue claiming a full batch
after shutdown has been requested; use a process-local stop signal at claim
boundaries if necessary, not a new job framework. Define the actual grace
and deadline values from current provider and database behavior before
Readiness; preserve existing authorization deadlines.

Start with one Worker replica. Do not assume a scaling SLA or global strict
ordering. Establish a total PostgreSQL connection budget for API, Worker and
preparation, with independent pools. Ensure bounded pool acquisition and
query/provider operations; no busy loops. Determine exact pool sizes and
shutdown values during design closure using the target deployment profile.

Detect process exit, persistent poll failures and stalled background progress
independently of API availability. Provide minimized structured diagnostic
events for start/stop, loop health, queue depth/oldest actionable item,
dead-letter and retention failure/progress; do not disclose destinations,
payloads, credentials or raw provider errors. A process health check alone
does not prove progress. Reuse existing logging and deployment monitoring
where sufficient; document operator checks and recovery, without adding a
monitoring platform as a prerequisite.

## 9. Cutover and rollback

Use one coordinated release for API and Worker. Before cutover record the
existing configured channel set, pending/claimed work and policy state using
minimized operational evidence. Stop all old API consumer processes and
verify quiescence. Run coordinated migration/bootstrap and grant provisioning;
verify compatibility and provider configuration. Start the new Worker, then
the new API independently. Verify pending work recovery, Audit retention,
inbox access and continued event production. A temporary consumption gap is
acceptable; accepted facts must remain durable.

On failure stop the new consumers before restarting any old release.
Rollback is an operational restoration to the previous complete release only
if database/schema, grants, state and event compatibility are verified;
otherwise keep consumers stopped and use a forward fix. Restore prior
credentials/configuration as appropriate without resetting queue state.
Never run incompatible old and new consumers in parallel, replay uncertain
provider effects manually, truncate data or restore a stale database over
new accepted facts. No old compatibility code ships in the target release.
Document rehearsal and operator decision points.

## 10. Validation strategy

Apply [Testing and verification](../development/testing.md), with
candidate-bound evidence and real disposable PostgreSQL. Reuse the
[existing event integration suite](../../apps/api/src/adapters/iam/iam-events.integration.spec.ts)
and migrate fixtures without introducing cross-app imports. Add focused
runtime/deployment tests where unit or existing SQL tests cannot establish
the new boundary. Tests use synthetic data and fake providers or isolated
Mailpit; no real recipient is required.

| Scenario | Required evidence |
| --- | --- |
| Fresh database, preparation then Worker, API and Redis stopped | Real process starts, remains alive and consumes seeded durable facts; no hidden API/Redis dependency |
| Existing populated database | Bootstrap is idempotent and preserves published policy, pending rows, claims and counters |
| API active, Worker stopped | API contracts and direct IAM communications unchanged; durable facts accumulate |
| Worker active, API stopped | Pending Outbox, Notifications and Audit retention progress |
| Worker restart or crash mid-claim/admission | Lease recovery and fenced late settlement; no reset of budgets |
| Two independent Worker instances | Real PostgreSQL claims, replay and privacy protections; coherent provider set |
| IAM administrator removal, erasure, lookup failure | Current authority, correct withholding/retry, other recipients unaffected |
| Partial consumer failure, provider timeout and acknowledgement race | Existing atomic selection and idempotency; minimized unknown outcome |
| Periodic and manual purge | Legal holds and late-fact protection; manual route remains usable |
| Invalid configuration and bootstrap/permission failure | Fail before consumption; no silent empty provider selection |
| Restricted Worker role | Required operations succeed; IAM writes, secret reads, acknowledgement writes and DDL fail |
| SIGTERM and forced termination | No new claims after shutdown, bounded drain and normal abandoned-claim recovery |
| Coordinated cutover/rollback | Old pollers removed; existing data preserved; safe recovery procedure rehearsed |
| Build and Compose | Worker image runs independently as non-root; no API-private imports or unnecessary credentials |
| API/OAuth/MCP regression | Existing public contracts, revocation/admission, OAuth retention and relevant approved behavior preserved |

Run workspace build, typechecks (including tests), lint, unit/coverage suites,
real integration and tooling validation, formatting and documentation links
per the testing owner. Include the new workspace in coverage and CI discovery.
Exercise actual container commands and initialization order; do not infer
deployment proof from mocked timers. Required database tests must not be
skipped. Distinguish Code Review, Architecture Review, Functional Compliance
Review and security/privacy/operational review from final Validation.
Record candidate SHA, commands, run IDs and outcomes. No test execution or
implementation acceptance is claimed by this design.

## 11. Technical alternatives and trade-offs

A complete shared backend composition is rejected because it retains
unnecessary capabilities and secrets. Prefer narrowly composed public
contracts. A reusable bridge package is justified only by actual shared
production use; tests should exercise the owning app or shared public adapter
rather than import another application's private files. A separate migration
app and independently versioned releases are unnecessary for this increment.
A direct SQL query from Notifications into IAM remains contrary to ADR-0011.
No new broker or generic scheduler.

## 12. Risks and open design-closure inputs

- Resolve the exact PostgreSQL grant matrix, existing-volume provisioning
  and positive/negative permission fixtures; do not defer essential isolation.
- Verify the complete dependency and configuration graph of the resulting
  Worker, including Audit pseudonymization and every registered handler.
- Resolve concrete pool limits, provider/query deadlines, bounded shutdown
  and observable progress checks with the deployment profile.
- Check every tracked harness, CI/release discovery and migration entrypoint
  against the clean replacement plan; demonstrate no stale private imports.
- Verify configuration equivalence and safe rollback against any actual
  migration/privilege changes. No destructive operation is implied.

These are preparation inputs, not authority to change the accepted target.
If they require an upstream structural or functional decision, return to its
owner. The design is not yet a formal Readiness result.

## 13. Task-planning inputs

After design closure, use independently verifiable implementation units:
focused contracts and adapters; coordinated preparation and restricted
database access; Worker composition/lifecycle; API clean replacement and
deployment integration; integrated operational, security and functional
regression evidence. Sequence the shared contracts and preparation before
runtime integration, and validate the composed increment before completion.
Tasks should reference this design and ADR rather than reproduce them.
Do not create Tasks or start implementation as a side effect of this draft.

When implementation is effective, synchronize the current architecture and
deployment owners listed in ADR-0014, including obsolete API-local placement
references and affected operational guides. Keep historical validation records
scoped to their original candidates.
