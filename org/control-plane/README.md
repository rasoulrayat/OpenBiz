# OpenBot organization control plane

Cloudflare Worker and D1 database for the organization layer. See `docs/org-layer.md` for the model and API table.

## Local development

```sh
cd org/control-plane
bun install
bun run typecheck
bunx wrangler d1 migrations apply openbot-org --local
SECRETS_KEY=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=')
bunx wrangler dev --local --port 8789 --var ADMIN_TOKEN:dev-admin-token --var ORG_SECRETS_KEY:$SECRETS_KEY
```

`ORG_SECRETS_KEY` is a Worker secret: base64url of 32 random bytes. It encrypts provider keys (AES-GCM). In production use `bunx wrangler secret put ORG_SECRETS_KEY`. `OPENROUTER_BASE_URL` (optional var) overrides `https://openrouter.ai/api/v1`. `OPENBOT_ACCOUNT_URL` (optional var) overrides `https://openbot.run`, the service that verifies member access tokens for `POST /v1/member/provision`.

Smoke test against the running dev server:

```sh
ORG_URL=http://127.0.0.1:8789 ADMIN_TOKEN=dev-admin-token bun run smoke
```

To include the gateway and member provisioning checks, start the mock (it also serves `GET /v1/me` for tokens like `oba1.test-<email>`) and point the Worker at it:

```sh
MOCK_PORT=8790 bun scripts/mock-openrouter.ts
bunx wrangler dev --local --port 8789 --var ADMIN_TOKEN:dev-admin-token --var ORG_SECRETS_KEY:$SECRETS_KEY --var OPENROUTER_BASE_URL:http://127.0.0.1:8790 --var OPENBOT_ACCOUNT_URL:http://127.0.0.1:8790
ORG_URL=http://127.0.0.1:8789 ADMIN_TOKEN=dev-admin-token MOCK_URL=http://127.0.0.1:8790 bun run smoke
```

Without `MOCK_URL` the gateway section is skipped. The report is written to `.smoke/report.json`. The admin page is at `/admin`.

## Automatic member setup

Members only sign in to OpenBot Org with the same email. The app calls `POST /v1/member/provision` with its OpenBot access token and `{ deviceId, deviceName? }`; the server verifies it against `OPENBOT_ACCOUNT_URL`, picks the member's organization (most allowed models, then oldest), issues a new per-device gateway key (revoking the device's previous key) and returns the Team provider settings. Types are in `src/member-contract.ts`. Manual gateway keys keep working. Migration `0003_member_devices.sql` adds `gateway_keys.device_id`.

## Deploy

```sh
bunx wrangler d1 create openbot-org
```

Copy the printed `database_id` into `wrangler.jsonc`, then:

```sh
bunx wrangler d1 migrations apply openbot-org --remote
bunx wrangler secret put ADMIN_TOKEN
bunx wrangler deploy
```

## curl examples

```sh
URL=http://127.0.0.1:8789
AUTH="Authorization: Bearer dev-admin-token"

curl -s -X POST $URL/v1/orgs -H "$AUTH" -d '{"name":"Acme"}'
curl -s -X PUT $URL/v1/orgs/$ORG/members/alice@example.com -H "$AUTH" -d '{"role":"owner"}'
curl -s -X PUT $URL/v1/orgs/$ORG/everyone -H "$AUTH" -d '{"agents":{"*":"view"},"mcpServers":{"*":"none"}}'
curl -s -X PUT $URL/v1/orgs/$ORG/teams/support -H "$AUTH" \
  -d '{"name":"Support","memberEmails":["alice@example.com"],"agents":{"*":"chat"},"mcpServers":{"*":"use"},"permissions":["teams.view"]}'
curl -s -X POST $URL/v1/orgs/$ORG/hosts -H "$AUTH" -d '{"name":"office"}'
curl -s $URL/v1/orgs/$ORG -H "$AUTH"
curl -s $URL/v1/orgs/$ORG/audit -H "$AUTH"
curl -s $URL/v1/host/config -H "Authorization: Bearer $HOST_TOKEN"
```

On the OpenBot host set `OPENBOT_ORG_URL` and `OPENBOT_ORG_HOST_TOKEN` (the token returned once by `POST /v1/orgs/:orgId/hosts`).

## Notes

- Every admin write increments the organization revision.
- Removing a member also removes the email from teams.
- Audit events are unique per host and event id; re-uploads are ignored.
- Audit read accepts `limit` (1 to 500) and `hostId`.
