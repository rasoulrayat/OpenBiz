# OpenBiz rules

OpenBiz is a test fork of [OpenBot](https://github.com/nightly-labs/openbot). This file says what OpenBiz keeps, what it replaces, and what it takes from OpenBot when a new OpenBot release comes.

The script `scripts/openbiz-sync.ts` reads the fenced lists in this file. Change a list here to change what the script does.

## Rules that never change

- The repository stays public.
- The `LICENSE` file stays the same as in OpenBot, byte for byte.
- Each `Required Notice:` line stays as it is in OpenBot.
- The README says at the top that OpenBiz is a test fork of OpenBot with the same licence.
- OpenBiz is not relicensed and is not shown as an original product.
- The repository has no real names, no real customer data, no email addresses of the team, no keys and no tokens.
- The test uses made-up users and made-up data only.

## How an update works

```mermaid
flowchart TD
  A[New OpenBot tag] --> B[Merge the tag into the openbiz branch]
  B --> C{Conflicts?}
  C -- no --> E[Apply the rules]
  C -- yes --> D[Solve by list: keep, upstream, regenerate]
  D --> F{Conflict in a file that is in no list?}
  F -- yes --> G[Stop. Write the report. A person solves it.]
  F -- no --> E
  G -- "--continue" --> E
  E --> H[Check licence, notices, hooks]
  H --> I[Run the tests]
  I -- pass --> J[Commit the merge]
  I -- fail --> K[Stop. Write the report. No commit.]
```

Commands:

- `bun scripts/openbiz-sync.ts --tag v0.88.0` starts an update.
- `bun scripts/openbiz-sync.ts --continue` goes on after a person solved the conflicts and ran `git add`.
- `git merge --abort` cancels an update that stopped.
- The report is in `.openbot-build/openbiz-sync/report.md`.

The script exits with 0 when the merge is committed, with 2 when a person must solve a conflict, and with 1 for each other problem.

## What OpenBiz always keeps

When OpenBot and OpenBiz change the same file in this list, the OpenBiz version wins.

```keep
OPENBIZ_RULES.md
changelog.d/openbiz.md
src/backend/openbiz/**
src/main/openbiz-*.ts
scripts/openbiz-*.ts
```

## What OpenBiz always takes from OpenBot

When OpenBot and OpenBiz change the same file in this list, the OpenBot version wins. OpenBiz does not change these areas on purpose.

```upstream
LICENSE
NOTICE
CHANGELOG.md
bun.lock
docs/**
apps/**
remote/**
marketplace/**
vendor/**
patches/**
.github/**
```

## What OpenBiz replaces again after each update

These files have the product name. The script takes the OpenBot version on a conflict. Then `scripts/openbiz-rebrand.ts` applies the name OpenBiz again. The rename rules are in that script.

```regenerate
packages/i18n/src/messages/**
package.json
electron-builder.yml
src/renderer/*.html
src/renderer/src/platform.tsx
src/renderer/src/features/server-setup/ServerSetupScreen.tsx
src/renderer/src/features/onboarding/SetupReadError.tsx
src/renderer/src/features/computer-use/ComputerUsePermissionHelp.tsx
src/renderer/src/features/web-client/WebWorkspace.tsx
src/main/browser-picture-in-picture.ts
src/main/host-service.ts
src/main/mobile-connect-host.ts
src/main/server-mode.ts
src/backend/agent/openbot-personality.ts
scripts/agent-tool-tokens-bench.ts
```

The rename does not touch: the licence, error and status texts, texts about the OpenBot account, the OpenBot team, the OpenBot phone app and the OpenBot marketplace, links, package names and environment variables.

## OpenBot files that have a small OpenBiz hook

OpenBiz adds a few lines to these OpenBot files. A conflict here is not solved by a list: the script stops and a person solves it. After each update the script checks that the text after `::` is still in the file. If it is not, the update stops.

```hooks
README.md :: OpenBiz is a test fork of [OpenBot]
src/backend/agent/openbot-tool-router.ts :: openBizToolCall(
src/backend/agent/drain-scheduler.ts :: openBizTurnHold(
src/backend/agent/turn-lifecycle.ts :: openBizRunStarted(
src/backend/agent/turn-lifecycle.ts :: #reportOpenBizRun(
src/backend/agent/tool-catalog.ts :: ...OPENBIZ_DYNAMIC_TOOLS
src/backend/agent-service.ts :: openBizResume(
src/backend/agent-service.ts :: openBizActiveTurns(
src/backend/agent-service.ts :: openBizRestoreSideUsage(
src/backend/agent/usage-collection.ts :: openBizSideUsage(
src/backend/database/agent-usage.ts :: openBizSideUsage(
src/main/team-api-server.ts :: openBizVisibleAgents(
src/main/team-api-server.ts :: watchOpenBizAccess(
src/main/team-store.ts :: INPUT_LIMITS.teamMembers
src/renderer/src/features/servers/ServerMembersSection.tsx :: INPUT_LIMITS.teamMembers
apps/auth-api/src/server/remote-control-plane.ts :: INPUT_LIMITS.teamMembers
apps/auth-api/scripts/host-list-batch-e2e.ts :: INPUT_LIMITS.teamMembers
packages/brand/src/tokens.css :: #84adde
packages/brand/src/tokens-native.css :: #84adde
packages/brand/src/article-gradient.ts :: #84adde
src/backend/openbiz/usage.ts :: :free
src/main/application-services.ts :: startOpenBizHost(
src/main/application-services.ts :: openBiz: 110.75
src/main/team-api/route-agent-conversation.ts :: requireOpenBizAgentUse(
src/main/team-api/route-agent-queue-task.ts :: requireOpenBizAgentUse(
src/main/team-api/route-agent-tasks.ts :: requireOpenBizAgentUse(
src/main/team-api/route-agent-threads.ts :: requireOpenBizAgentUse(
src/main/team-api/route-live-voice.ts :: requireOpenBizAgentUse(
src/main/team-api/route-side-question.ts :: requireOpenBizAgentUse(
src/main/development-profile.ts :: OpenBiz
src/main/development-profile.ts :: #84adde
src/main/development-runtime-directory.ts :: OpenBiz
src/main/provider-runtime-manager.ts :: OpenBiz
src/backend/agent-store.ts :: OpenBiz
scripts/dev-services.ts :: 300_000
scripts/seed-dev-state.ts :: OpenBiz
packages/ui/src/features/conversation/FileReference.ts :: OpenBiz
src/main/index.ts :: openBizIpcHandlers(
packages/contracts/src/ipc-endpoints.ts :: openbiz:snapshot
packages/contracts/src/ipc.ts :: ipc-openbiz
src/preload/index.ts :: IPC_ENDPOINTS.openbiz
src/renderer/src/features/servers/ServerSettingsModal.tsx :: createServerOpenBizDashboardSection
src/renderer/src/styles.css :: openbiz-dashboard-section.css
packages/i18n/src/messages/en/server.ts :: server.settings.openBizTitle
```

`tools/agent-context/budget.json` also has OpenBiz values: five limits are higher because OpenBiz adds seven tools. On a conflict, take the OpenBot values, run `bun run test:agent-context`, and raise only the limits that fail.

## Files that must be the same as in OpenBot

After each update the script compares these files with the OpenBot tag. It also compares each `Required Notice:` line in the repository with the tag. The README is the only file that may have one more such line, in the OpenBiz notice at the top.

```identical
LICENSE
NOTICE
```

## Tests after each update

The script runs these commands in this order. One failure stops the update before the commit.

```tests
bun scripts/openbiz-rebrand.ts --check
bun run typecheck:node
bun run test:desktop -- src/backend/openbiz --maxWorkers=1
bun scripts/openbiz-break-tests-e2e.ts
```

## Everything else

Each other OpenBot file is taken as it comes. Git merges it. If Git cannot merge a file that is in no list, the script stops and reports the file.

## Known limits of the test

- The data gate checks OpenBiz tools. The built-in tools of an AI provider (shell, files, web) and MCP servers that a user adds do not go through the gate.
- All agents run as the same Windows user. The gate is a rule in the app, not a wall in the operating system.
- A rep needs both an explicit grant and ownership of the agent. Team API visibility also follows this rule. Use one agent per rep. Changing owners does not clear historical conversations. Owners and admins retain their management rights.
- The usage ledger includes background provider work as separate receipts. They add cost and tokens without consuming another run. Startup reconciles the current UTC day. Side work is attributed to the agent owner.
- OpenBiz has no billing plan, so the upstream starter-plan member limit of 3 does not apply. The hard cap is 100 members (`INPUT_LIMITS.teamMembers`).
- Free OpenRouter models (model id ending `:free`) are priced at $0 in the usage ledger, not reported as unpriced.
- An agent can send a message to the agent of another owner only when its own owner has access to that agent.
- The dashboard token gives full owner rights. Keep it on the server.
- The OpenBiz control room also lives in Server Settings as the "OpenBiz control room" section, for the local server only. It calls the same backend policy functions as the dashboard page over IPC, so the two never disagree. The section does not auto-refresh: press Refresh after you change a policy outside the app.
- The OpenBiz Settings section texts are English only, like the dashboard page. The section title and description are in the English message catalog.
- The commit step of the sync script skips the pre-commit hook, because `typecheck:extension` of OpenBot fails at `v0.87.0`. The script runs its own tests before the commit.
