# Technical Design — Private MCP account self-service

**Identifier:** TD-MCP-001

**Artifact status:** Proposed

**Content status:** Proposed

**Document type:** Technical Design

**Domain:** MCP inbound adapter, IAM and Notifications

## Work context

**Work Type:** Product Behavior Change

**Workflow Depth:** Complex

**Authorized functional source:** [SF-MCP-001](../specifications/SF-MCP-001.md)

**Operational Work:** [#214](https://github.com/Oxelio/architecture-web/issues/214)

The [Project Method Profile](../project/project-method-profile.md),
[architecture overview](../architecture/overview.md),
[dependency rules](../architecture/dependency-rules.md) and
[packages and public APIs](../architecture/packages.md) establish the owning
context. The completed [Work #215](https://github.com/Oxelio/architecture-web/issues/215)
provides the OAuth and IAM boundary in [ADR-0012](../architecture/decisions/0012-oauth-authorization-server-integration-and-grant-authority.md).
This design relies on the [Human Functional Approval](https://github.com/Oxelio/architecture-web/issues/214#issuecomment-7245223476)
and evaluates the [existing technical exploration](https://github.com/Oxelio/architecture-web/issues/214#issuecomment-7245252497).
The [maintainer's D01–D08 decision](https://github.com/Oxelio/architecture-web/issues/214#issuecomment-7249814824)
accepts the orientations subject to targeted verification and applicable gates.
This design remains Proposed for independent review. The bounded hosted
experiment is closed. Section 15 records the demonstrated behavior and
sections 18–19 identify what remains to be decided or validated.

## 1. Authorized behavior and constraints

Preserve the account projection, independently granted permissions, explicit
desired-state changes and interactive/text parity in SF-MCP-001. Preserve the
grant lifecycle and admission boundary from
[SF-DELEGATED-AUTHORIZATION-001](../specifications/SF-DELEGATED-AUTHORIZATION-001.md)
and notification policy from
[SF-NOTIFICATIONS-001](../specifications/SF-NOTIFICATIONS-001.md). The
feasibility runtime uses disposable accounts and a synthetic resource.

## 2. Bounded-context and responsibility ownership

IAM owns the approved client, effective grant, account eligibility, credential
lineage, permission and admission. Notifications owns preference state and
delivery policy. Audit owns evidence and retention. The MCP inbound adapter owns
protocol discovery, tool contracts, projections, error mapping and static view
resources. It passes the actor from the IAM admission result into the selected
public application operation.

## 3. Domain responsibilities and consistency boundaries

Use the current account, client, delegated grant and notification preference
models. No additional domain model is needed for a tool, host or MCP view.
The initial client policy requires `notifications.preferences.read` and
allows `account.read` and `notifications.preferences.write` independently as
optional. The resource catalog describes all three supported permissions.

## 4. Application responsibilities and use cases

| Proposed tool                  | Public operation                 | Proposed permission               |
| ------------------------------ | -------------------------------- | --------------------------------- |
| `get_my_account`               | IAM `accounts.getCurrentAccount` | `account.read`                    |
| `get_notification_preferences` | Notifications `getPreferences`   | `notifications.preferences.read`  |
| `set_notification_preference`  | Notifications `updatePreference` | `notifications.preferences.write` |

Project the existing account result to username or a fully masked email
placeholder, email verification when applicable, and a date-only creation date.
Apply the same projection to text and interactive views before serialization.
Normalize absent preferences using the existing enabled default. Describe
delivery availability separately. The single-channel mutation returns the
confirmed desired state after application success. Text clients and the view
invoke the same operations.

## 5. Ports and external capabilities

Enrich the existing IAM-owned resource admission boundary. Preserve the
current `OAuthProvider.admit` contract for applicable callers by projecting
from the same enriched evaluation. Pass the presented credential, the
configured resource, the operation permission and the existing request
deadline. Evaluate once per protected operation and distinguish these outcomes.

- Admitted actor returns only the account identity needed by the application.
- Missing or unusable credential covers absence, expiry, wrong audience,
  revoked grant or unusable client or account state.
- Recoverable insufficient permission covers a usable credential that lacks
  the effective permission and whose current client policy allows consent for
  it. Return only the operation permission as a recovery hint.
- Insufficient permission without recovery covers a usable credential for
  which consent cannot make the required operation available.
- Technical failure propagates separately. Timeouts, unavailable dependencies
  and unexpected failures fail closed without an authorization decision or
  a business-denial classification.

Within the existing bounded shared transaction, verify credential provenance,
resource and family and evaluate current client, grant and account authority.
Intersect effective entitlement with the presented scope. IAM distinguishes an
unusable credential or invalidated grant from a usable connection lacking an
operation permission. Exercise both cases when the effective scope is empty.
Preserve existing lock order, primary reads, deadline, denial Audit ownership,
privacy projection and actor attribution. MCP receives the decision and minimal
admitted actor. Keep credential artifacts, client policy, grant identifiers and
generations inside IAM/OAuth. A preference read may expose an advisory write
capability derived from the same IAM read for that response. A subsequent
mutation requires fresh admission and never relies on that advisory value.

## 6. Adapters and composition

The proposed adapter is private to the existing Fastify API and composed at its
outer edge. The spike attaches the SDK Node Streamable HTTP transport to a
Fastify route with parsed JSON. The optional official Fastify factory creates a
separate app, so it was evaluated as a helper and not used to replace the existing
runtime. MCP dependencies and hosting configuration stay at the edge.
[SDK Fastify guide](https://ts.sdk.modelcontextprotocol.io/v2/serving/fastify.html)

Compose the inbound adapter in the existing Fastify runtime when MCP is
explicitly enabled and its issuer, canonical public URI, approved resource and
client policy configuration validate. Disabled is the default. Invalid enabled
configuration fails closed without mounting the adapter. Expose the static
view and exact metadata routes only with that composition. Verify the resulting
Nginx route precedence, trusted-proxy behavior, TLS and direct-origin isolation.
The loopback spike attaches no routes to normal API startup.

## 7. Data and state

Reuse IAM and Notifications storage. Use stateless Streamable HTTP with
request-local server and transport state. A connection identifier is never the
account identity. Resolve effective entitlement per invocation. Serve the
bundled static Apps resource without account data. The host holds its access
credential and mediates calls over the Apps message bridge. The React iframe
receives only the tool's approved projection.

## 8. Flows, interfaces and contracts

- Use the canonical HTTPS `/mcp` URI as the OAuth resource indicator and audience.
  Advertise exact path-specific RFC 9728 metadata at
  `/.well-known/oauth-protected-resource/mcp` and link it in OAuth challenges.
  Discovery points to the existing RFC 8414 issuer metadata.
- Exercise pre-registered public clients, exact callback URI, Authorization
  Code with S256, and exact issuer matching on valid callback responses. Carry
  the resource through authorization, code exchange and refresh. Pre-registration
  is platform policy. A public client ID alone proves no host identity.
- Keep static negotiation, descriptors and HTML free of account data. A text
  client invokes the same tools without rendering the UI. The host obtains the
  Apps resource using its tool metadata and connects the sandboxed frame.
- Bootstrap the initial policy with preference read only. The unauthenticated
  HTTP handshake offers only that scope. A client without a scoped challenge
  can fall back to the protected resource metadata, whose `scopes_supported`
  contains only the same minimal scope. Keep all three permissions in the IAM
  resource catalog. The public metadata represents the minimum for the
  supported configuration. It does not describe a particular caller's policy
  or grants. Verify separate baseline handling before enabling a different
  required client policy on the same resource.
- Advertise the individual operation permission in each tool descriptor and
  recoverable step-up challenge. A client preserves its previously requested
  or granted scopes and adds the challenged permission. The issuer still
  enforces its exact required and allowed permissions. Simple recovery must
  leave unrelated optional permissions unrequested. When a usable connection's
  policy excludes the operation, deny without an upgrade prompt.
- The initial pilot clients require the preference read permission and permit
  account read and preference write independently. A local write-only probe
  exercises a different registered policy. A consent extension can issue
  fresh credentials. Old credentials stay limited to their own scope and
  generations, including after optional withdrawal.

[MCP Scope Selection Strategy](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization#scope-selection-strategy) ·
[Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http) ·
[MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/documents/overview.html)

## 9. Transactions, consistency, concurrency and idempotency

Run admission through IAM's bounded shared-fence transaction. Use the
established rule for work already admitted when a grant changes. A later call or
refresh observes effective revocation. Keep the Notifications transaction within
its existing owner. The desired-state API makes retries converge on the requested
state. Do not add entitlement caching, a separate grant authority or a
distributed transaction.

## 10. Messaging and cross-context integration

Use the existing public Notifications operations and IAM/Audit denial path.
Delivery policy and the Outbox stay with their current owners. A preference
change affects optional delivery under SF-NOTIFICATIONS-001. The spike does not
make claims about live provider delivery.

## 11. Security and privacy

Bind the resource to a trusted canonical issuer and HTTPS origin. Enforce
configured Host and Origin at ingress, restrict CORS, bound bodies and time, and
preserve credential-safe route logging. Validate the tool name and argument
schema, reject arbitrary account selectors, and use the admitted account only.
Return minimized errors and outputs. Keep tokens, internal identifiers, raw
email, authorization protocol artifacts and private API calls out of the view.
Serve a static bundled React view through the Apps host bridge. Apply an
iframe CSP with no direct private network access, use existing accessibility
and localization conventions, and keep credentials on the host side. A view
without write permission shows read-only preferences. Its capability display
is advisory. Re-admit every mutation, including stale controls in an open view.

Treat model output, user-provided content and client instructions as untrusted.
Annotations may guide a host's confirmation UI. They cannot attest the user's
intent. The controlled view demonstrates an explicit click. Private host
validation must cover an explicit single-channel request, recommendations
without change, refusal and cancellation. Keep write activation disabled for
a host unable to demonstrate that behavior. Escalate unsupported behavior to
the functional owner, including any need for additional confirmation beyond
the approved behavior.

## 12. Migration and compatibility

The executable versions are pinned in the
[standalone spike lockfile](../../scripts/spikes/mcp/package-lock.json).
The run used MCP server and client SDK 2.4.0, Node transport 2.1.2, Apps 2.0.4,
Inspector 2.17.0 and Fastify 5.12.8. SDK v2 and Apps 2.x worked together at
runtime. Keep a protocol matrix for the exact client builds and the private
deployment. Recheck compatibility after SDK, OAuth provider, browser or ingress
upgrades. Record the negotiated revision and deployed client build. Verify
JSON POST behavior and handling of optional or unsupported GET and DELETE
methods against each supported revision.

D07 applies to the shared GET authorization endpoint. Under
[RFC 6749 section 3.1 and verified erratum 5708](https://www.rfc-editor.org/rfc/inline-errata/rfc6749.html#section-3.1),
ignore unsupported parameters, including repetitions, and omit single empty
values. Continue refusing duplicate recognized parameters, including resource
and PKCE, before provider dispatch. Preserve the exact callback, required
inputs, code/S256, single resource, client and scope policy, session binding
and consent. The [IAM security owner](../architecture/iam-security.md#delegated-authorization)
records the effective rule. Review this shared change independently of the
MCP adapter and leave token exchange and discovery outside its diff.

[Apps SDK compatibility](https://apps.extensions.modelcontextprotocol.io/api/documents/migrate-to-v2.html)

## 13. Performance and operational limits

Start with bounded JSON requests and no standalone streaming session. The spike
uses the existing provider and database on one process. It is a feasibility
check rather than a capacity result. Test representative concurrency,
transaction budgets, PostgreSQL lock waits and fan-out, client timeouts and
shared-runtime contention before exposure. Confirm deployed TLS, secrets, key
rotation and rollback, logging, retained data, failover and restore.

## 14. Error and failure handling

| Condition                                           | Proposed HTTP profile                                                                                                        | Hosted pilot tool-result profile                                                    |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Missing or unusable credential                      | 401 with resource metadata and minimal bootstrap scope                                                                       | Sanitized error plus the equivalent `mcp/www_authenticate` challenge                |
| Usable credential with insufficient effective scope | 403 with `insufficient_scope` and the operation scope when the client's policy permits it                                    | Sanitized error and the equivalent incremental challenge for an available extension |
| Permission outside the current client policy        | 403 with no upgrade hint                                                                                                     | Sanitized denial without a reauthorization prompt                                   |
| Invalid tool input                                  | Bounded parsing or SDK validation refusal                                                                                    | Sanitized input error                                                               |
| Authorization or application dependency failure     | 503 at the HTTP boundary when the response is uncommitted. If dispatch has begun, return a sanitized temporary tool failure. | Temporary tool failure without a reauthorization prompt                             |

Use the standard HTTP challenge as the production reference. The synthetic
HTTP profile challenges the initialization request and a protected tool when
credentials are missing or unusable. Initial linking advertises the minimal
bootstrap scope even for an optional tool. A missing credential challenge
omits the OAuth error code. An unusable presented credential returns
`invalid_token`. Recoverable extension advertises the operation scope. Use one challenge in
a response and suppress recovery for permanent policy refusal, invalid input
and technical failure. A dependency failure after dispatch becomes a temporary
tool failure only where the HTTP response can no longer express it.

The hosted experiment selects either envelope in startup configuration on the
same canonical route. No client-controlled mode and no dual challenges. Do not
add a production compatibility exception until evidence identifies the exact
host and boundary that need it. The raw pinned SDK response emits per-tool
`_meta.securitySchemes` without a top-level mirror. The current OpenAI guide
uses that nested field and documents tool-result linking. The hosted HTTP
pilot connected and called protected tools. Its recoverable 403 reached a host
reconnect prompt, which the host labelled as expiry even though the read
credential was still usable. The resulting authorization request included
unrelated scopes. Review compatibility at that boundary. The evidence does
not establish that a tool-result answer would improve either outcome.
[OpenAI authentication guide](https://developers.openai.com/plugins/build/auth)

## 15. Validation strategy

### Executed feasibility

The [standalone test](../../scripts/spikes/mcp/feasibility.test.mts) exercises
the real Fastify, OAuth, PostgreSQL and Redis composition over loopback TLS.
The earlier [hosted closeout](https://github.com/Oxelio/architecture-web/issues/214#issuecomment-7249684968)
records initial linkage with the previous all-scopes configuration. The
[bounded HTTP pilot](https://github.com/Oxelio/architecture-web/issues/214#issuecomment-7257671165)
used candidate `48abefd9f602a50662caab3b4eed0d8df344a3a3` and the corrected
minimal metadata. It ended at the maintainer's direction. Here, PASS applies
to the listed check and does not complete the referenced acceptance criterion.

| Check and SF trace                                                                                              | Result  | Evidence and limit                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared OAuth query handling                                                                                     | PASS    | The [provider integration suite](../../apps/api/src/adapters/iam/oauth-provider.integration.spec.ts) ignores repeated unsupported keys and rejects duplicates of recognized keys, including empty and percent-encoded cases.                       |
| Local HTTP and tool-result envelopes (AC-09, AC-10)                                                             | PASS    | Scoped 401/403 challenges, policy refusal without recovery, dependency timeout without a challenge, and octet-stream 415.                                                                                                                          |
| Local minimal bootstrap and targeted extension (AC-01, AC-08, AC-09)                                            | PASS    | The pinned SDK follows real discovery without a scope override, completes browser consent and reads preferences. A 403 step-up adds only account read to the existing scope. Separate local grant tests cover write, denial and partial consent.   |
| Local own-account data, desired state and views (AC-02–04, AC-06–12)                                            | PASS    | Isolation, masked/date-only projection, defaults, repeat/readback, refresh, revocation, and controlled read-only, writable and stale Apps behavior.                                                                                                |
| Hosted linking and partial consent (AC-01, AC-08, AC-09)                                                        | PASS    | Exact registered public client and HTTPS callback, issuer and resource binding, S256 and a read-only grant. Successful code exchanges and refreshes returned only the selected preference-read scope.                                              |
| Hosted preferences and read-only Apps/text (AC-01, AC-04, AC-08, AC-11)                                         | PASS    | Protected tool results and the maintainer's observed UI show email, Slack and SMS defaults with `canChange=false`. No write was sent or persisted.                                                                                                 |
| Hosted automatic minimal bootstrap (D04, AC-08)                                                                 | FAIL    | Minimal metadata and challenge were in place. The first hosted OAuth request still included all three scopes. The test prescribed no scope override. Host configuration was not inspected independently.                                           |
| Hosted recoverable HTTP operation challenge (D03, AC-09)                                                        | PASS    | `get_my_account` received `403 insufficient_scope` with only `account.read`. The initial preference grant remained usable and the account summary was not disclosed.                                                                               |
| Hosted targeted scope extension and client feedback (D04, AC-08, AC-10)                                         | FAIL    | The UI labelled the missing permission an expired connection. Reconnect started OAuth and requested all three scopes, including unrelated write permission. The host's scope-selection cause is unobserved.                                        |
| Hosted OAuth refusal and existing permission (AC-08, AC-09)                                                     | PASS    | Refusal returned `access_denied` and left the read-only grant intact. A protected preference read succeeded afterward.                                                                                                                             |
| Hosted cancellation, explicit mutation/refusal, writable or stale Apps, and revocation (AC-06, AC-07, AC-09–11) | NOT RUN | The maintainer ended the pilot before these cases. Pilot teardown is closure evidence only.                                                                                                                                                        |
| Hosted tool-result comparison                                                                                   | NOT RUN | The standard HTTP path linked, called the protected tool and reached first-party consent for recovery. The second envelope was not exercised.                                                                                                      |
| Second client OAuth and protected read (part of AC-13)                                                          | PASS    | Inspector Web 2.17.0 automatically selected read on loopback, completed consent and exchange with a registered HTTPS callback, and returned a protected read. Inspector CLI requires an HTTP callback and is incompatible with the issuer profile. |
| Complete private acceptance with two clients (AC-13)                                                            | BLOCKED | Read feasibility is demonstrated in both clients. The hosted scope and feedback mismatch needs an explicit disposition. Hosted write and stale-authority behavior still need validation.                                                           |
| Definitive policy, runtime and activation validation (including AC-05)                                          | NOT RUN | Verify notification and Audit semantics under the production composition, the full error/privacy matrix, localization, accessibility, deployment and activation.                                                                                   |

Earlier empty binary probes received HTTP 415 locally and at ingress. The
bound HTTP pilot also observed 415 alongside successful JSON MCP traffic.
Request type and compatibility constraints remain unchanged. The earlier
hosted run also probed OpenID discovery and proceeded with RFC 8414 discovery.

### Remaining validation

Retain the [targeted checklist](../../scripts/spikes/mcp/pilot.md#targeted-hosted-experiment)
for fresh, bounded synthetic verification. Reuse the existing successful
link, protected read, read-only view and refusal evidence. If the design review
needs to distinguish the transport envelope from the host's scope selection,
compare only the failed bootstrap and extension cases against the tool-result
envelope. Verify the actual requested and granted scopes, error presentation
and retry bounds. Do not use an unrelated optional permission as a workaround.

The validation plan must cover OAuth cancellation, intent without a mutation,
explicit single-channel write and cancelled or refused write, rendered
write/read parity, withdrawal, stale controls and hosted revoked access.
Keep the second client's recorded loopback qualification and preserve the
remaining AC-13 acceptance coverage. Any new external fixture window needs
its own authorization.

Definitive validation expands this evidence to IAM admission compatibility and
one evaluation, token lifecycle, isolation, consent and recovery, locks and
timeouts, notification and Audit semantics, protocol negotiation, deployed
proxy and request limits, and acceptance criteria AC-01–AC-13.

Code integration, synthetic activation and real-account activation are separate
checkpoints. Real-account activation also requires the
[accepted Work #215 activation obligations](https://github.com/Oxelio/architecture-web/issues/215#issuecomment-7243785996).
Measure representative concurrent fan-out and lock waits and gather
complementary independent-process race evidence. Track inherited dependency
remediation separately and triage OAuth-relevant dependencies before exposure.
Verify real ingress, configuration, TLS, secrets, rollback, observability and
failure recovery before activation. Synthetic feasibility supplies no waiver.

## 16. Technical alternatives and trade-offs

The same runtime can share the current authority and composition without a
network hop. A separately deployed MCP adapter can isolate load and failure
but needs a supported private admission and command boundary with explicit
consistency guarantees. HTTP mediation adds an authentication and projection
boundary around existing first-party routes that expect a first-party session.
Compare these alternatives in the [accepted ADR](../architecture/decisions/0013-mcp-inbound-adapter-and-runtime-composition.md).

## 17. ADR candidates and referenced ADRs

See accepted
[ADR-0013](../architecture/decisions/0013-mcp-inbound-adapter-and-runtime-composition.md)
for API-local inbound placement and runtime composition. ADR-0012 continues to
govern the issuer and grant authority. Current-state documentation is updated
after an accepted design becomes effective.

## 18. Risks and unresolved technical decisions

- The recommended reference remains standard HTTP. It supports the observed
  link, protected read and permission recovery prompt, while current ChatGPT
  scope selection and feedback do not satisfy the agreed least-scope and
  distinguishable-outcome expectations. Review whether the host can honour
  the existing policy through a supported configuration. Consider a
  server-selected tool-result compatibility profile only if comparative
  evidence isolates a benefit. Either profile consumes the same IAM decision.
- If the available host cannot honour the approved experience, route the
  compatibility disposition to the functional owner. Keep the incompatible
  host capability disabled pending that decision and the applicable evidence.
  A narrower activation does not satisfy the approved private experience or
  AC-13 on its own. A scope change requires Human Functional Approval.
- Require explicit-intent, refusal/cancellation and stale-authority evidence
  before hosted write activation. Credentials, a working read and Apps
  rendering do not attest intent. Do not introduce systematic first-party
  step-up through this design.
- Review the enriched IAM admission contract, especially empty effective scope,
  Audit attribution and technical failures, with existing callers and the
  separately reviewed OAuth correction. SDK-version behavior, shared-runtime
  contention and the inherited Work #215 obligations remain relevant.
- The standalone spike, locked test dependencies and guide remain the
  reproducible evidence. Provider-artifact access and synthetic seeding stay
  out of production. Replace the pertinent evidence with production-facing
  tests during implementation and reassess retention of the standalone harness.

## 19. Task-planning inputs

The bounded exploration can close and the review of this Proposed Technical
Design can proceed. Resolve or explicitly disposition the host compatibility
finding under existing functional authority before treating the approved
increment as executable. Independent review should assess the IAM decision
seam and the selected transport mapping, confirm how the hosted mismatch
will be handled, and distinguish validation gates from activation gates.

Once the Technical Design resolves the material decisions, the implementation
plan can sequence the IAM admission contract and compatibility tests, Fastify
composition and discovery, tool contracts, Apps integration, and the acceptance
and operational validation packages. Use the delivery profile to plan Tasks
before the formal Readiness Review. Review code integration and real-account
activation separately. This handoff does not establish a Readiness result.
