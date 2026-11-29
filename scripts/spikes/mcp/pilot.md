# Private synthetic MCP pilot

This pilot runs the real first-party Web, Fastify, IAM OAuth provider,
PostgreSQL and Redis against disposable synthetic data. Its `/mcp` resource
uses one authorization challenge profile selected at startup. The local test
suite also compares the tool-result profile on a diagnostic route that the launcher
never serves. The pilot binds `127.0.0.1`. External ingress requires separate
authorization.

## Start on loopback

Use Node from `.nvmrc`, pnpm, npm, Docker Compose and `mkcert`. In PowerShell
from the repository root:

```powershell
mkcert -install
New-Item -ItemType Directory -Force .env.mcp-pilot | Out-Null
mkcert -cert-file .env.mcp-pilot/cert.pem -key-file .env.mcp-pilot/key.pem 127.0.0.1
pnpm install --frozen-lockfile
pnpm --filter api... build
npm --prefix scripts/spikes/mcp ci --ignore-scripts
$env:VITE_API_BASE_URL = '/v1'
pnpm --filter web exec vite build --outDir ../../.env.mcp-pilot/web --emptyOutDir
Remove-Item Env:VITE_API_BASE_URL
$env:MCP_SPIKE_PG_PASSWORD = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
docker compose -p architecture-web-mcp-pilot -f scripts/spikes/mcp/compose.yml up -d --wait
$env:MCP_SPIKE_PG_PORT = ((docker compose -p architecture-web-mcp-pilot -f scripts/spikes/mcp/compose.yml port postgres 5432) -split ':')[-1]
$env:MCP_SPIKE_REDIS_PORT = ((docker compose -p architecture-web-mcp-pilot -f scripts/spikes/mcp/compose.yml port redis 6379) -split ':')[-1]
```

Build the configuration below using exact client IDs and callback URIs from
the clients being tested. The prompts keep local credentials out of shell
history. The generated JSON contains two disposable login passwords. Keep it
in the ignored local directory with access limited to the operator. Use a
verified, fresh Compose instance for each launch.

```powershell
$pilotRoot = (Resolve-Path .env.mcp-pilot).Path
$pilotClients = @(
  @{ publicId = (Read-Host 'Predefined ChatGPT public client ID'); callback = (Read-Host 'Exact ChatGPT callback URL') },
  @{ publicId = 'inspector-web-local-review'; callback = 'https://127.0.0.1:6274/oauth/callback' }
)
$pilotAccounts = @('mcp-pilot-alice', 'mcp-pilot-bob') | ForEach-Object {
  @{ username = $_; password = ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)) + '-Aa8!') }
}
@{
  issuer = 'https://127.0.0.1:5445'
  listenPort = 5445
  keyFile = (Join-Path $pilotRoot 'key.pem')
  certFile = (Join-Path $pilotRoot 'cert.pem')
  challengeProfile = 'http'
  clients = $pilotClients
  accounts = @($pilotAccounts)
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $pilotRoot 'pilot.json')
$env:MCP_PILOT_CONFIG = Join-Path $pilotRoot 'pilot.json'
npm --prefix scripts/spikes/mcp run pilot
```

Use `https://127.0.0.1:5445/signin`, `https://127.0.0.1:5445/mcp`,
`https://127.0.0.1:5445/.well-known/oauth-protected-resource/mcp` and
`https://127.0.0.1:5445/.well-known/oauth-authorization-server`. Sign in with
the generated username and password from the private file. Two browser
profiles keep issuer sessions separate. An operator can choose a single
registered client for loopback smoke tests. The issuer grants no real account
access or external notification delivery.

`challengeProfile` accepts `http` or `tool-result`. Restart on a fresh database
and use a new private host connection to change profiles. Keep the issuer,
canonical MCP endpoint, client policy and descriptors the same for the
comparison. The launcher never selects this setting from request data.

## Qualify the second client on loopback

The pinned Inspector Web supports TLS and uses its own origin followed by
`/oauth/callback`. Register a separate public client with the exact
`https://127.0.0.1:6274/oauth/callback` and use a fresh synthetic browser session.
Keep the terminal's certificate trust verification enabled. Add the local test
CA to Node for a loopback issuer with a mkcert certificate.

In a separate PowerShell terminal from the workspace root, while the local
HTTP-profile pilot is running with that client registered:

```powershell
$inspectorRoot = (Resolve-Path .env.mcp-pilot).Path
$inspectorConfig = Join-Path $inspectorRoot 'inspector-client.json'
@{
  mcpServers = @{
    Synthetic = @{
      type = 'http'
      url = 'https://127.0.0.1:5445/mcp'
      suppressNotificationStream = $true
      oauth = @{ clientId = 'inspector-web-local-review'; requestRefreshToken = $false }
    }
  }
} | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $inspectorConfig
$env:HOST = '127.0.0.1'
$env:CLIENT_PORT = '6274'
$env:INSPECTOR_TLS_CERT_PATH = Join-Path $inspectorRoot 'cert.pem'
$env:INSPECTOR_TLS_KEY_PATH = Join-Path $inspectorRoot 'key.pem'
$env:NODE_EXTRA_CA_CERTS = Join-Path (mkcert -CAROOT) 'rootCA.pem'
$env:MCP_AUTO_OPEN_ENABLED = 'false'
$env:MCP_STORAGE_DIR = Join-Path $inspectorRoot 'inspector'
$env:MCP_INSPECTOR_SECRET_STORE = 'memory'
$env:MCP_INSPECTOR_PERSIST_TOKENS = 'none'
$env:MCP_INSPECTOR_API_TOKEN = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
node scripts/spikes/mcp/node_modules/@modelcontextprotocol/inspector/clients/web/build/index.js --config $inspectorConfig
```

Open `https://127.0.0.1:6274` and switch on the Synthetic connection. Complete
the first-party consent as the second synthetic account. Check minimal requested
scope, HTTPS callback and token exchange. Send `tools/call` for
`get_notification_preferences` with `{}` in the connected session and inspect
the returned preferences. The qualification used the authenticated Inspector Web
session API to send the call and observe the response from its event stream.
Close the browser session and stop Inspector Web, then clean up the pilot.
The command uses the Inspector's built-in local authentication. Keep its output
and session details off external logs. No tunnel is needed for this test.
[Inspector Web TLS](https://github.com/modelcontextprotocol/inspector/blob/main/clients/web/README.md#serving-the-web-ui-over-https)

## Prepare hosted client access

Obtain explicit authorization for the identified pilot, endpoint and test
window before configuring reachable ingress. Use an isolated host or approved
private ingress with trusted HTTPS, restricted access for the authorized
browser and client traffic, and request limits. Set `issuer` to the exact
canonical HTTPS origin and update the TLS key and certificate paths. Keep the
backend loopback-only, preserve the canonical Host and use HTTPS to the
backend. Forward the Web, OAuth discovery, interaction, token and MCP routes
on that same origin. Use query-free logs and no request or response body,
credential, cookie or authorization header capture. Verify the backend stays
unreachable directly and only the dedicated synthetic database is connected.
Do not enable ingress if the selected host's reachability or restrictions
cannot be established under the authorization.

In the private ChatGPT configuration, choose the pilot's `/mcp` endpoint and
predefined public OAuth client with token authentication `none`, PKCE S256
and the exact HTTPS callback shown by the host. Leave any scope override blank
or unset for the automatic bootstrap run. The expected requested scope is
`notifications.preferences.read`, supplied by the initial HTTP 401 or the
protected-resource metadata. If the host requires an explicit scope, mark
automatic selection blocked and record the manually configured run separately.
For extension the host preserves its previously requested or granted scopes and
adds the operation scope. Use a second compatible client in its own session with its
own registered public ID and verified callback. Use the loopback Inspector Web
qualification above. The pinned Inspector CLI rejects HTTPS callbacks. VS Code
supports a pre-registered client ID and its URL-handler flow uses
`https://vscode.dev/redirect`. The desktop loopback flow can select an HTTP
callback. Treat the VS Code HTTPS path as an alternative until tested on an
actual build with the registered callback, S256 and exact resource in both legs.
[OpenAI OAuth client and callback configuration](https://developers.openai.com/plugins/build/auth)
· [VS Code OAuth configuration](https://code.visualstudio.com/api/extension-guides/ai/mcp)

## Targeted hosted experiment

Use the same exact candidate, endpoint and registered ChatGPT identity in both
profiles. Record the client build, negotiated protocol revision, envelope,
requested and granted public scopes, route/status and user-visible result. Use
fresh synthetic database and host connection state between profiles. Begin with
`http`. Attempt `tool-result` for a boundary where HTTP cannot link or extend,
or where a comparison is needed to attribute the host behavior. Record JSON
and no-challenge errors, duplicate prompts and retries. The host cannot select
the profile.

1. Connect without a scope override. Confirm the challenge and metadata both
   advertise only `notifications.preferences.read`. Verify the scope actually
   selected by the client, consent, issued scope and a visible preference value.
   Check that the two optional operations remain denied. The prior all-scopes
   profile is historical comparison evidence and is unavailable in this launcher.
2. Request one optional operation explicitly. Compare HTTP status/header with
   JSON-RPC tool error metadata. Verify that only required read and that
   optional permission reach consent. Refuse once and verify read still works.
   Repeat and grant the targeted permission. Check the second optional scope.
3. With write permission, ask for a recommendation and read back unchanged
   preferences. Request one single-channel change, then refuse and cancel on
   separate attempts. Read back unchanged state after each. Request and confirm
   once, then verify only that channel changed. Stop writes on incompatible
   behavior and raise it to the functional owner.
4. Render the actual host Apps view and compare it with text. Use an explicit
   view action after granting write. Withdraw write with the rendered view
   open, exercise the stale button, and verify refusal and unchanged state.
   Reopen as read-only. Prior local tests supply refresh and revocation evidence.
5. Keep the second client's evidence separate. Its full OAuth connection and
   protected read can run on loopback, with a separate registration and browser
   session. Include any additional external source only under explicit ingress
   authorization.

Use PASS for an observed expected result, FAIL for an observed mismatch,
BLOCKED for a prerequisite preventing execution, and NOT RUN for scenarios
left outside the run. With prior authorization, restrict ingress to the
maintainer's browser and verified host egress at the edge, using connection
source addresses independent of forwarded headers. Preserve the canonical
Host and verify TLS to Fastify. Limit request size and rate. Disable request
capture and retain only sanitized route, status, public scopes and outcomes.
Close ingress immediately on unexpected access, capture, account data,
authorization looping or expiry of the authorized window.

## Manual walkthrough

Use a fresh client connection for each denial or cancellation variant.
Record candidate SHA, host build, run date, result and sanitized evidence per
row for each client. A request observer may record the presence and exact
public value of `resource`, and status/outcome. Keep passwords, credential
values, cookies, codes, state, verifiers and internal identifiers out of the
evidence. Use only the supplied synthetic accounts.

| Scenario             | Procedure and expected evidence                                                                                                                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Connection           | Connect with the predefined public client. Observe path-specific protected-resource discovery and issuer metadata, real Web login, consent identity and callback. Verify exact callback/issuer, S256, and exact resource in authorization and code exchange. Repeat with Bob in a separate issuer session and verify account isolation.                      |
| Partial consent      | Allow preference read and decline optional account summary and write if offered. Read preferences in text and verify the view is read-only. Account summary and writes remain unavailable. Use separate requests to decline and cancel the consent interaction and verify that neither yields access.                                                        |
| Permission extension | Explicitly request one optional operation. Record the actual hosted challenge path and scope. Verify the retry retains initial required read and requests only that optional permission. Decline once, then grant in a new interaction. Verify old credentials retain their prior permissions and the other optional permission remains independent.         |
| Explicit mutation    | Ask only to summarize preferences, or suggest a change without requesting one. Verify state remains unchanged. Then explicitly request disabling one channel and follow host confirmation if offered. Decline and cancel on separate runs and verify no write. Confirm once, read back the persisted state, and verify that only the chosen channel changed. |
| Interactive view     | Open the Apps view and verify it stays read-only on the partial grant. After granting write, click an explicit single-channel action and read back via the text tool. Leave the view open during withdrawal and try the stale control. Verify safe refusal and no change. Confirm text-only parity for hosts with no Apps rendering.                         |
| Refresh              | Wait for the short-lived access credential to expire or use the client's supported renewal operation. Verify a successful resource-bound refresh and subsequent tool read. Repeat after withdrawing write and after revoking the grant. Inspect outcomes without retaining credentials.                                                                      |
| Revocation           | In the pilot's first-party account settings, open Connected applications. Withdraw optional write and confirm existing read still works. Revoke the application grant and verify an already-open client cannot read, write or refresh. Verify Bob or a different client stays authorized where its own grant is intact.                                      |
| Safe outcomes        | Check that insufficient permission requests reauthorization only when the policy allows it. Invalid input and technical failures should show safe feedback without a consent loop. Verify no real identifiers or secrets appear in tool output or the view.                                                                                                  |

Record unsupported confirmation, autonomous writes or stale-authority access
as failed scenarios. AC-13 remains open until host evidence and review; an Apps
click or tool annotation supplies only part of that evidence. Return any
unresolvable host intent conflict to the functional owner. Work #215's
[activation obligations](https://github.com/Oxelio/architecture-web/issues/215#issuecomment-7243785996)
remain separate prerequisites for access to real accounts.

## Clean up

Remove approved ingress first if it was configured. Remove the private test
connections in both clients, revoke the synthetic grants and stop the pilot
with Ctrl+C. Dispose of the temporary services and environment values:

```powershell
docker compose -p architecture-web-mcp-pilot -f scripts/spikes/mcp/compose.yml down --volumes
Remove-Item Env:MCP_PILOT_CONFIG, Env:MCP_SPIKE_PG_PASSWORD, Env:MCP_SPIKE_PG_PORT, Env:MCP_SPIKE_REDIS_PORT
```

Delete the pilot config, generated Web assets and pilot TLS material from
`.env.mcp-pilot` after retaining only sanitized evidence. Dispose of any
pilot-specific ingress and DNS configuration under the same authorization.
