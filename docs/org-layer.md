# Organization layer (fork)

This fork adds an organization layer to OpenBot, modeled on the OpenWork organization features.
All upstream OpenBot features stay. The fork keeps its code in new files so that upstream updates
merge with few conflicts.

Hobby project. OpenBot is under PolyForm Noncommercial 1.0.0; this fork keeps that license.

## Branches

| Branch | Content |
| --- | --- |
| `main` | Exact copy of `nightly-labs/openbot` `main`. Never commit here. |
| `org-layer` | `main` plus the organization layer. |

Update: `org/scripts/sync-upstream.sh` (fetch upstream, fast-forward `main`, merge into `org-layer`).

## Parts

```mermaid
flowchart LR
  ADMIN["Admin (curl / admin page)"] --> CP["org/control-plane<br/>Cloudflare Worker + D1"]
  SYNC["src/main/org/org-sync-service.ts"] -- "GET /v1/host/config" --> CP
  SYNC -- "POST /v1/host/audit" --> CP
  SYNC --> AA["AgentAccessStore (custom roles)"]
  SYNC --> MA["McpAccessStore (MCP role levels)"]
```

| Part | Path | Upstream files touched |
| --- | --- | --- |
| Contract (shared types and decoders) | `src/main/org/org-contract.ts` | none |
| Compiler (org config to OpenBot roles) | `src/main/org/org-compile.ts` | none |
| Host sync service | `src/main/org/org-sync-service.ts` | `src/main/application-services.ts` (wiring only) |
| Control plane | `org/control-plane/` | none (outside the Bun workspace) |
| End-to-end check | `scripts/org-layer-e2e.ts` | none |

## Model

- **Organization**: one control plane can hold many organizations.
- **Member**: email, org role `owner | admin | member`, `disabled`.
- **Team**: named group of member emails. A team grants agent levels (`none | view | chat | manage`),
  MCP server levels (`none | use | manage`) and org permissions (`ORG_PERMISSIONS`).
- **Host**: one OpenBot server linked to the organization with a host token.
- **Everyone**: default agent and MCP levels for all host members.

OpenBot already enforces custom roles per agent and per MCP server. The org layer does not add a second
enforcement path. It writes org teams into the existing custom roles. Each org team becomes the
custom role `org-<teamId>`. Roles without the `org-` prefix stay under local control.

## Compile rules (`compileOrgAccess`)

1. Match host members to org members by email, case-insensitive. A disabled org member gets no org role.
2. Each team becomes role `org-<team.id>` with name `team.name`, the matched host member ids, and agent
   levels. The key `*` applies to all host agents. A named agent key overrides `*`. Keys for agents that
   the host does not have are dropped.
3. Local roles (no `org-` prefix) stay unchanged and come first. Org roles follow in config team order.
   More than 100 roles in total is an error.
4. `everyone`: start from the current host value. For each host agent, a key in `config.everyone.agents`
   (named, else `*`) sets the level.
5. MCP: for each host MCP server, start from the current access (default `{ agents: null, everyone: "use",
   roles: {} }`). Remove role keys with the `org-` prefix. Add the level of each team that grants one
   (named, else `*`). Apply `config.everyone.mcpServers` to `everyone` the same way. Return only servers
   whose access changed.
6. `unmatchedEmails`: sorted unique team emails with no host member.
7. Output is deterministic for the same input.

## Host sync

- Turned on by environment variables on the host: `OPENBOT_ORG_URL` and `OPENBOT_ORG_HOST_TOKEN`.
  Without them the service does nothing.
- Runs only on a configured team server. Pulls the config at start and every 60 seconds.
- Applies the plan only when the config revision, the agent list, the MCP server list or the member
  list changed.
- Uploads new server audit entries to the control plane. The host token never goes to a log.

## Control plane API

Admin calls use `Authorization: Bearer <ADMIN_TOKEN>` (Worker secret). Host calls use
`Authorization: Bearer <host token>`; the Worker stores only its SHA-256 hash.

| Method and path | Use |
| --- | --- |
| `POST /v1/orgs` | Create an organization |
| `GET /v1/orgs/:orgId` | Read organization, members, teams, hosts |
| `PUT /v1/orgs/:orgId/members/:email` | Add or change a member |
| `DELETE /v1/orgs/:orgId/members/:email` | Remove a member |
| `PUT /v1/orgs/:orgId/everyone` | Set default grants |
| `PUT /v1/orgs/:orgId/teams/:teamId` | Create or change a team |
| `DELETE /v1/orgs/:orgId/teams/:teamId` | Remove a team |
| `POST /v1/orgs/:orgId/hosts` | Link a host; returns the host token once |
| `DELETE /v1/orgs/:orgId/hosts/:hostId` | Unlink a host |
| `GET /v1/orgs/:orgId/audit` | Read the audit log |
| `GET /v1/host/config` | Host: read `OrgHostConfig` |
| `POST /v1/host/audit` | Host: upload `OrgAuditUpload` |

## Team model gateway

The team owns one OpenRouter key. Each member gets a personal gateway key (`obg_...`). The gateway is
OpenAI-compatible, so a member's OpenBot uses it as a custom provider. It allows only the models the
member's teams grant and enforces a monthly token limit per member. The host config
(`GET /v1/host/config`) carries no gateway data.

Design:

- The OpenRouter key is encrypted with AES-GCM using the Worker secret `ORG_SECRETS_KEY` (base64url of
  32 bytes) and never returned or logged.
- A gateway key is shown once; only its SHA-256 hash is stored. Revoking a key, disabling a member, or
  removing a member stops it at once (401).
- Prompts and responses are never stored or logged. Usage is stored per member, month (UTC) and model.

Policy:

- The member must exist and not be disabled.
- Allowed models are the union of `models` of the teams that list the member. An entry is an exact
  OpenRouter id (`openai/gpt-4o-mini`), a prefix ending in `/*` (`anthropic/*`), or `*`.
- The limit is the member's `monthlyTokenLimit` if set, else the highest `monthlyTokenLimit` of their
  teams, else no limit. A member in no team with models gets no models.
- When used tokens (prompt plus completion) reach the limit, requests get 429 `token_limit_reached`.
  One request may overshoot.

| Method and path | Use |
| --- | --- |
| `PUT /v1/orgs/:orgId/providers/openrouter` | Admin: set the org key `{ apiKey }` |
| `GET /v1/orgs/:orgId/providers` | Admin: list providers (no secrets) |
| `DELETE /v1/orgs/:orgId/providers/openrouter` | Admin: remove the key |
| `PUT /v1/orgs/:orgId/teams/:teamId` | Admin: optional `models`, `monthlyTokenLimit` |
| `PUT /v1/orgs/:orgId/members/:email` | Admin: optional `monthlyTokenLimit` |
| `POST /v1/orgs/:orgId/members/:email/gateway-keys` | Admin: create key `{ label }`; returns key once and `baseUrl` |
| `GET /v1/orgs/:orgId/gateway-keys` | Admin: list keys |
| `DELETE /v1/orgs/:orgId/gateway-keys/:keyId` | Admin: revoke key |
| `GET /v1/orgs/:orgId/usage?period=YYYY-MM` | Admin: usage per member and model |
| `POST /v1/member/provision` | Member app: verify account token, return Team provider settings |
| `GET /llm/v1/models` | Member: allowed models |
| `POST /llm/v1/chat/completions` | Member: chat, streaming supported |

Gateway errors use the OpenAI shape `{ error: { message, type, code } }`: 401 bad key or inactive
member, 403 `model_not_allowed`, 429 `token_limit_reached`, 503 no provider key.

Manual member setup in OpenBot: add a custom provider with base URL `https://<server>/llm/v1` and API key = the
gateway key.

### Automatic member setup

Members need no manual setup. The desktop app signs in with the OpenBot account and calls
`POST /v1/member/provision` with `Authorization: Bearer <OpenBot account access token>` and the body
`{ deviceId, deviceName? }` (`deviceId` is 1 to 100 characters of `[A-Za-z0-9_-]`).

- The server verifies the token with `GET <OPENBOT_ACCOUNT_URL or https://openbot.run>/v1/me` (10 s timeout)
  and uses the returned email, lowercased. A failed check gives 401 `{ error: "Account not verified." }`.
  The token is never stored or logged.
- The member's active (not disabled) organizations are found by email. With none, the answer is
  `{ status: "none" }` and the app removes its Team provider. With several, the server uses the one with
  the most allowed model entries among organizations that have a provider key and models; ties go to the
  oldest organization.
- If the organization has no OpenRouter key or the member has no allowed models, the answer is
  `{ status: "none", reason: "no-provider" | "no-models" }`.
- Otherwise `{ status: "active", org, provider, limits, refreshSeconds: 300 }`. `provider` has
  `id: "team"`, `baseUrl`, a gateway `apiKey`, and `models` (exact ids plus `*` and `prefix/*` entries
  expanded from the upstream model list, sorted by id, at most 64, with `name`, `contextWindow` and
  `maxOutput` when the upstream lists them). `limits` has `monthlyTokens` (or null), `usedTokens`, `period`.
- Each call issues a new key labeled `device: <deviceName or deviceId>` and revokes the previous key of that
  member and device. Other devices keep their keys. Disabling or removing the member stops all keys at once.

The response types are in `org/control-plane/src/member-contract.ts`.

## Windows build and updates

The fork builds a separate app, **OpenBot Org** (`electron-builder.org.yml`):

| Item | OpenBot | OpenBot Org |
| --- | --- | --- |
| App id | `app.openbot.desktop` | `app.openbot.org.desktop` |
| App data | `%APPDATA%\OpenBot` | `%APPDATA%\OpenBot Org` |
| Program | `OpenBot.exe` | `OpenBot Org.exe` |
| Update source | `nightly-labs/openbot` releases | `rasoulrayat/openbot` releases |

Shared with OpenBot when both are on one computer: the agent folder `%USERPROFILE%\OpenBot` and the
`openbot://` link handler. Install only one of them on a computer.

Build: `.github/workflows/org-windows.yml` runs on each push to `org-layer` (and by hand). It builds
the unsigned NSIS installer on a GitHub Windows runner and publishes a release `org-v<version>` with
the installer and `latest.yml`. The version is `<major>.<minor>.<upstream patch * 1000 + run number>`,
so each build is newer than the one before and newer than the upstream version it contains.

Update flow:

1. `org/scripts/sync-upstream.sh` merges `nightly-labs/openbot` `main` into `org-layer` and pushes.
2. The push starts the Windows build. The build publishes a new release.
3. The installed OpenBot Org finds the new release with its updater and offers the update.

A merge conflict stops step 1. Fix the conflict, commit, and push `org-layer`.

## Roadmap

1. v1 (this): org, members, teams, hosts, team to role sync, audit upload, admin API.
2. Admin web console with sign-in (company sign-in / OIDC), org role permissions enforced per admin.
3. Desktop policies pushed by the control plane (blocked commands, allowed sites, allowed providers).
4. Shared skills and MCP configs per team; org secrets.
5. Usage and spend limits through a model gateway.
