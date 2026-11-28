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

Reuse the existing application and storage contracts. Resolve the production
credential-classification seam within the OAuth boundary. The current
`OAuthProvider.admit` returns an admitted account or a refusal. It never
promises which element failed. The probe uses the existing artifact lookup,
resource binding, shared PostgreSQL transaction and IAM admission methods to
distinguish an unusable credential from a missing permission on a usable
credential. Consolidate the classification and final authorization into one
authoritative evaluation for production. A preliminary check may guide a
challenge. Each protected invocation still requires final admission.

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
- Request the client's required scopes plus the operation-specific scope as
  necessary. Treat actual admission as authoritative after partial consent.
  A consent extension can issue fresh credentials. Old credentials remain
  limited to their own scope and generations.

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

| Condition                                           | HTTP experiment                           | Tool-result experiment                             |
| --------------------------------------------------- | ----------------------------------------- | -------------------------------------------------- |
| Missing or unusable credential                      | 401 with a resource metadata challenge    | Sanitized error plus host auth challenge           |
| Usable credential with insufficient effective scope | 403 with required scopes                  | Sanitized error plus incremental consent challenge |
| Invalid tool input                                  | Bounded parsing or SDK validation refusal | Sanitized input error                              |
| Unavailable authorization or application dependency | 503 when detected in HTTP admission       | Temporary failure without a reauthorization prompt |

The loopback probe exercised both response surfaces. For production, confirm
the exact standard challenge shape and how each host handles the HTTP and
tool-level variants. In particular, the pinned high-level SDK emits the
`_meta.securitySchemes` variant used in the spike. Verify top-level metadata
mirroring and expected linking UX with the hosted client before freezing the
adapter contract.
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

### Required human validation

1. Prepare an explicitly authorized private HTTPS pilot containing synthetic
   accounts and resources. Confirm ChatGPT can reach it and register the exact
   callback and compatible predefined public-client configuration. Inspect
   discovery, successful and refused callbacks, and authorization, exchange and
   refresh resource parameters without retaining credentials.
2. In ChatGPT and an additional compatible host, connect, choose partial access,
   request an additional optional permission, decline and grant it on separate
   journeys, refresh, and observe denial after withdrawal or revocation. Confirm
   that account access and preference changes use the selected synthetic account.
   Inspector's executed text test used an existing credential and does not
   establish its interactive OAuth behavior.
3. Confirm the hosted Apps iframe renders the permitted view and that an
   explicit text request or view action is required for a write. Check read-only
   presentation, mandatory-notification and Audit semantics, safe failures,
   accessibility and text-only parity. Complete AC-13 through host evidence.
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
Compare these alternatives in the [proposed ADR](../architecture/decisions/0013-mcp-inbound-adapter-and-runtime-composition.md).

## 17. ADR candidates and referenced ADRs

Recommend review of
[ADR-0013](../architecture/decisions/0013-mcp-inbound-adapter-and-runtime-composition.md)
for API-local inbound placement and runtime composition. ADR-0012 continues to
govern the issuer and grant authority. Current-state documentation is updated
after an accepted design becomes effective.

## 18. Risks and unresolved technical decisions

- Hosted ChatGPT private connection, metadata mirror, callback and incremental
  scope behavior remain unverified. Do not add client registration mechanisms,
  secrets or an identity protocol as a workaround without appropriate authority.
- The production classification contract, standard versus host-specific
  challenge selection and final masking presentation need review.
- Host UI consent and explicit intent are usability and security obligations.
  Platform approval and a valid bearer do not establish a natural-language
  user's request for a particular change.
- The shared runtime couples resource load to first-party availability. The
  activation obligations in section 15 remain applicable.

## 19. Task-planning inputs

Sequence the accepted authorization seam, adapter and protected-resource
discovery, public application projections, and Apps packaging and host
validation. Track deployment and activation verification against the separate
accepted risk disposition. Review the proposed ADR and resolve hosted
interoperability risks before Task Planning and formal Readiness.
