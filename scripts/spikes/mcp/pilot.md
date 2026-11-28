# Private synthetic MCP pilot

This pilot runs the real first-party Web, Fastify, IAM OAuth provider,
PostgreSQL and Redis against disposable synthetic data. Its `/mcp` resource
uses the spike's fixed tool-result challenge profile. The HTTP diagnostic
route belongs to the local suite. The pilot starts on `127.0.0.1` and creates
no external ingress.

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
  @{ publicId = (Read-Host 'Second public client ID'); callback = (Read-Host 'Exact second client HTTPS callback URL') }
)
$pilotAccounts = @('mcp-pilot-alice', 'mcp-pilot-bob') | ForEach-Object {
  @{ username = $_; password = ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(24)) + '-Aa8!') }
}
@{
  issuer = 'https://127.0.0.1:5445'
  listenPort = 5445
  keyFile = (Join-Path $pilotRoot 'key.pem')
  certFile = (Join-Path $pilotRoot 'cert.pem')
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
and the exact HTTPS callback shown by the host. Configure the initial
preference-read scope `notifications.preferences.read`. For permission
extension the host must combine the initial required scope with the advertised
operation scope. Use a second compatible client in its own session with its
own registered public ID and verified callback. MCP Inspector's authenticated
text call is existing local evidence. Use its interactive client only if the
tested build can use the registered HTTPS callback and predefined public
client, or choose another compatible client. Record unavailable configuration,
metadata handling or prompts as interoperability results.
[OpenAI OAuth client and callback configuration](https://developers.openai.com/plugins/build/auth)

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
