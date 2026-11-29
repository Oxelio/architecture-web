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
The resource uses three separately declared permissions. Their identifiers are
technical proposals. The approved initial policy direction requires preference
read and makes account summary and preference write optional.

## 4. Application responsibilities and use cases

| Proposed tool                  | Public operation                 | Proposed permission               |
| ------------------------------ | -------------------------------- | --------------------------------- |
| `get_my_account`               | IAM `accounts.getCurrentAccount` | `account.read`                    |
| `get_notification_preferences` | Notifications `getPreferences`   | `notifications.preferences.read`  |
| `set_notification_preference`  | Notifications `updatePreference` | `notifications.preferences.write` |

Project the existing account result to only the approved fields. The spike uses
a fully masked placeholder for an email-only account. The final display format
remains open within the approved privacy constraint. Normalize absent preferences
using the existing enabled default. Describe delivery availability as a separate
concern. The single-channel mutation returns the desired state after the
application completes successfully. Both clients and the view use these tools.

## 5. Ports and external capabilities

Reuse the existing public application operations and the IAM/OAuth boundary.
The current `OAuthProvider.admit` returns an admitted account or a refusal.
Propose a resource admission operation owned by that boundary. It takes the
presented credential, configured resource, operation permission and request
deadline. It returns one of the following decisions from a single effective
evaluation per invocation.

- `admitted` returns only the account identity needed by the application.
- `invalid_token` covers absent or unusable credentials, including expiration,
  wrong audience, revoked grants and unusable client or account state.
- `insufficient_scope` covers a usable credential with no effective permission
  for the operation. A sanitized recovery hint is available only when the
  authenticated client's current resource policy permits requesting it.
- Technical failure propagates as a separate outcome. A timeout, unavailable
  dependency or unexpected error fails closed without authorizing a call or
  being recorded as a business denial.

Keep credential validity, client policy, grant lifetime and generations in
IAM. Within the existing transaction and lock order, validate the token's
resource and family, evaluate live IAM entitlements once and intersect them
with token scope. Preserve the denial Audit policy and privacy projection with
established actor attribution. The adapter receives no grant or token
internals. The spike accesses provider internals to exercise this seam. The
production boundary and its tests remain design work.

## 6. Adapters and composition

The proposed adapter is private to the existing Fastify API and composed at its
outer edge. The spike attaches the SDK Node Streamable HTTP transport to a
Fastify route with parsed JSON. The optional official Fastify factory creates a
separate app, so it was evaluated as a helper and not used to replace the existing
runtime. MCP dependencies and hosting configuration stay at the edge.
[SDK Fastify guide](https://ts.sdk.modelcontextprotocol.io/v2/serving/fastify.html)

Propose registering the MCP endpoint only for a valid issuer and explicitly
enabled, approved resource configuration. Verify the resulting Nginx route
precedence, public canonical URI and trusted-proxy behavior before activation.
The loopback spike attaches no routes to the normal API startup.

## 7. Data and state

Reuse IAM and Notifications storage. Prefer stateless Streamable HTTP with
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
- Advertise only the operation's permission in static descriptors and
  challenges. The pre-registered client combines that permission with the
  required scopes from its own approved resource policy. The issuer continues
  enforcing the exact client policy during authorization. Never use the
  resource's supported scope list as the requested scope list. With a known,
  usable connection whose client policy excludes the permission, return a
  denial without prompting for an unavailable extension.
- The initial pilot clients require the preference read permission and permit
  account read and preference write independently. A local write-only probe
  exercises a different registered policy. A consent extension can issue
  fresh credentials. Old credentials stay limited to their own scope and
  generations, including after optional withdrawal.

[MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) ·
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
Use an iframe CSP with an explicit host bridge and without direct network
permissions.

Treat model output, user-provided content and client instructions as untrusted.
Annotations may guide a host's confirmation UI. They cannot attest the user's
intent. The controlled view demonstrates an explicit click. Private host
validation must establish that the conversation requires an explicit request and
does not initiate autonomous writes. Escalate to the functional owner if a host
cannot support that behavior or if per-operation proof becomes necessary.

## 12. Migration and compatibility

The executable versions are pinned in the
[standalone spike lockfile](../../scripts/spikes/mcp/package-lock.json).
The run used MCP server and client SDK 2.4.0, Node transport 2.1.2, Apps 2.0.4,
Inspector 2.17.0 and Fastify 5.12.8. SDK v2 and Apps 2.x worked together at
runtime. Keep a protocol matrix for the exact client builds and the private
deployment. Recheck compatibility after SDK, OAuth provider, browser or ingress
upgrades.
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
| Missing or unusable credential                      | 401 with resource metadata and the operation scope                                                                           | Sanitized error plus the equivalent `mcp/www_authenticate` challenge                |
| Usable credential with insufficient effective scope | 403 with `insufficient_scope` and the operation scope when the client's policy permits it                                    | Sanitized error and the equivalent incremental challenge for an available extension |
| Permission outside the current client policy        | 403 with no upgrade hint                                                                                                     | Sanitized denial without a reauthorization prompt                                   |
| Invalid tool input                                  | Bounded parsing or SDK validation refusal                                                                                    | Sanitized input error                                                               |
| Authorization or application dependency failure     | 503 at the HTTP boundary when the response is uncommitted. If dispatch has begun, return a sanitized temporary tool failure. | Temporary tool failure without a reauthorization prompt                             |

Propose HTTP transport challenges as the production default and a fixed
server-selected tool-result profile for the hosted pilot. Verify whether the
host needs that profile for linking and scope extension before deciding whether
to support it in production. The client cannot select or bypass the mapping
with a request header. Both profiles use the same authoritative admission
decision. The local suite exposes its HTTP diagnostic on a separate fixed route
that the hosted pilot does not register. The pinned high-level SDK emits
`_meta.securitySchemes`. Verify the top-level mirror and host linking behavior
before freezing the contract.
[OpenAI authentication guide](https://developers.openai.com/plugins/build/auth)

## 15. Validation strategy

### Executed feasibility

The [standalone spike](../../scripts/spikes/mcp/README.md) exercises the real
Fastify application, OAuth provider, PostgreSQL and Redis with a local TLS
identity and synthetic accounts. The tests cover discovery, stateless
Streamable HTTP, exact callback issuer/state, partial and denied consent,
extension, refresh and effective revocation. They also cover wrong-audience and
expired credentials, independent account and preference access, malformed
arguments, and a real PostgreSQL lock timeout with fail-closed mapping.

The pinned Inspector CLI listed tools and called a text tool with an already
authorized public-client credential. Brave rendered the React resource via
the official Apps bridge, showed read-only controls on a partial grant and
confirmed an explicit change through the real tool. A text call observed the
same persisted state. These checks cover parts of AC-01–AC-12.

### Documentation-based interoperability

OpenAI documents predefined OAuth clients, S256, exact issuer identification,
resource-bound requests and tool-level linking challenges. The SDK probe
exercised the local issuer contract. Whether the maintainer's hosted ChatGPT
configuration supports this exact public-client flow, callback, tool metadata
and scope-upgrade UX remains to be verified.
[OpenAI authentication guide](https://developers.openai.com/plugins/build/auth)

### Hosted preflight findings

The first bounded ChatGPT pilot reached protected-resource and issuer
discovery. The browser authorization request supplied the registered public
client, exact callback, protected resource, S256 challenge and all three
advertised permissions. The existing IAM HTTP adapter rejected its additional
`ui_locales` parameter before consent. A controlled replay isolated that field.
The proposed correction ignores unrecognized and empty authorization query
parameters before handing the existing profile to the provider. Duplicate
parameters and invalid supported values remain errors.
[RFC 6749 §3.1](https://www.rfc-editor.org/rfc/rfc6749.html#section-3.1)

Traffic Inspector recorded three empty `POST /mcp` requests from the hosted
client as `application/octet-stream`. Local tests reproduce the expected
HTTP 415 response. A valid JSON initialization works, and the hosted client
continued to discovery and authorization after the probes. Verify that the
host sends valid JSON MCP requests after linking on the corrected candidate.
The host also probed OpenID discovery and received HTTP 403 at the ingress.
It proceeded using the published OAuth metadata. The pilot offers the OAuth
authorization server metadata endpoint for this profile.

### Required human validation

1. Follow the [isolated pilot guide](../../scripts/spikes/mcp/pilot.md). Require
   explicit authorization before granting external reachability. Confirm ChatGPT can reach it and register the exact
   callback and compatible predefined public-client configuration. Inspect
   discovery, successful and refused callbacks, and authorization, exchange and
   refresh resource parameters without retaining credentials.
2. In ChatGPT and an additional compatible host, connect, choose partial access,
   request an additional optional permission, decline and grant it on separate
   journeys, refresh, and observe denial after withdrawal or revocation. Confirm
   that account access and preference changes use the selected synthetic account.
   Inspector's executed text test used an existing credential and does not
   establish its interactive OAuth behavior.
3. Confirm the hosted Apps iframe renders the permitted view. Test an explicit
   text request and view action, a read-only conversation, denied and cancelled
   confirmation, stale or withdrawn permission and a read-only iframe. Check
   mandatory-notification and Audit semantics, safe failures, accessibility and
   text-only parity. The controlled browser test does not establish AC-13. Take
   an unsupported intent or confirmation behavior back to the functional owner.
4. Verify ingress, provider behavior and the
   [accepted Work #215 activation obligations](https://github.com/Oxelio/architecture-web/issues/215#issuecomment-7243785996)
   before exposure of real accounts. These include representative concurrent
   fan-out and lock waits, complementary independent-process race evidence,
   OAuth-relevant triage of inherited dependencies and deployment validation.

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

- Hosted ChatGPT private connection, metadata mirror, callback and incremental
  scope behavior remain unverified. Do not add client registration mechanisms,
  secrets or an identity protocol as a workaround without appropriate authority.
- The proposed production classification contract, any production use of the
  hosted challenge profile, and final masking presentation need review.
- Host UI consent and explicit intent are usability and security obligations.
  Platform approval and a valid bearer do not establish a natural-language
  user's request for a particular change.
- The shared runtime couples resource load to first-party availability. The
  activation obligations in section 15 remain applicable.

## 19. Task-planning inputs

Sequence the accepted authorization seam, adapter and protected-resource
discovery, public application projections, and Apps packaging and host
validation. Track deployment and activation verification against the separate
accepted risk disposition. Apply ADR-0013 and resolve hosted
interoperability risks before Task Planning and formal Readiness.
