import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { AGENT_ACCESS_FILE, AgentAccessStore } from "../src/main/agent-access-store";
import { MCP_ACCESS_FILE, McpAccessStore } from "../src/main/mcp-access-store";
import { createOrgSync } from "../src/main/org/org-sync-service";
import { SERVER_AUDIT_FILE, ServerAuditStore, serverAuditNames } from "../src/main/server-audit-store";

const root = join(import.meta.dirname, "..");
const planeDir = join(root, "org", "control-plane");
const reportDir = join(root, ".openbot-build", "org-layer-e2e");
const adminToken = "e2e-admin-token";
const port = 18_000 + Math.floor(Math.random() * 2_000);
const url = `http://127.0.0.1:${port}`;
const serverId = "e2e-server";

const members = [
  { id: "m-owner", email: "owner@example.com", name: "Owner", username: "owner", role: "owner" as const },
  { id: "m-alice", email: "alice@example.com", name: "Alice", username: "alice", role: "member" as const },
  { id: "m-bob", email: "bob@example.com", name: "Bob", username: "bob", role: "member" as const },
];
const agents = [
  { id: "agent-a", name: "Agent A" },
  { id: "agent-b", name: "Agent B" },
];
const mcpServerIds = ["mcp-1", "mcp-2"];

const checks: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  checks.push({ name, ok, ...(ok ? {} : { detail }) });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}\n`);
}

async function admin(method: string, path: string, body?: unknown) {
  const response = await fetch(`${url}${path}`, {
    method,
    headers: { authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = await response.json();
  if (!response.ok) throw new Error(`${method} ${path} failed with ${response.status}: ${JSON.stringify(json)}`);
  return json;
}

async function waitForPlane(child: ChildProcess) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    if (child.exitCode !== null) throw new Error("wrangler dev stopped.");
    try {
      if ((await fetch(`${url}/admin`)).ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("The control plane did not start.");
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), "org-layer-e2e-"));
  const persist = join(work, "d1");
  const migrate = spawnSync(
    "bunx",
    ["wrangler", "d1", "migrations", "apply", "openbot-org", "--local", "--persist-to", persist],
    { cwd: planeDir, encoding: "utf8", env: { ...process.env, CI: "1" } },
  );
  check("control plane migrations apply", migrate.status === 0, migrate.stderr);
  const plane = spawn(
    "bunx",
    [
      "wrangler",
      "dev",
      "--local",
      "--port",
      String(port),
      "--persist-to",
      persist,
      "--var",
      `ADMIN_TOKEN:${adminToken}`,
    ],
    { cwd: planeDir, stdio: "ignore", env: { ...process.env, CI: "1" } },
  );
  try {
    await waitForPlane(plane);
    const org = await admin("POST", "/v1/orgs", { name: "Example Org" });
    const orgId: string = org.id ?? org.organization?.id;
    for (const member of members)
      await admin("PUT", `/v1/orgs/${orgId}/members/${member.email}`, { role: member.role, disabled: false });
    await admin("PUT", `/v1/orgs/${orgId}/members/carol@example.com`, { role: "member", disabled: false });
    await admin("PUT", `/v1/orgs/${orgId}/everyone`, { agents: { "*": "view" }, mcpServers: {} });
    await admin("PUT", `/v1/orgs/${orgId}/teams/eng`, {
      name: "Engineering",
      memberEmails: ["alice@example.com", "carol@example.com"],
      agents: { "*": "chat", "agent-b": "manage" },
      mcpServers: { "*": "use" },
      permissions: ["teams.view"],
    });
    await admin("PUT", `/v1/orgs/${orgId}/teams/ops`, {
      name: "Operations",
      memberEmails: ["bob@example.com"],
      agents: { "agent-a": "manage", "agent-unknown": "manage" },
      mcpServers: { "mcp-1": "manage" },
      permissions: [],
    });
    const host = await admin("POST", `/v1/orgs/${orgId}/hosts`, { name: "E2E host" });
    const hostToken: string = host.token ?? host.hostToken;
    check("host token returned once", typeof hostToken === "string" && hostToken.length > 20);

    const agentAudit = new ServerAuditStore(join(work, SERVER_AUDIT_FILE));
    const agentAccess = new AgentAccessStore(join(work, AGENT_ACCESS_FILE), {
      audit: (id, before, after, actor) =>
        agentAudit.recordAgentAccess(id, actor, before, after, () => serverAuditNames(members, agents)),
    });
    const mcpAccess = new McpAccessStore(join(work, MCP_ACCESS_FILE));
    await Effect.runPromise(agentAudit.load());
    await Effect.runPromise(agentAccess.load());
    await Effect.runPromise(mcpAccess.load());
    const ids = new Set(agents.map((agent) => agent.id));
    await Effect.runPromise(
      agentAccess.set(
        serverId,
        {
          revision: 0,
          everyone: {},
          roles: [{ id: "local-qa", name: "QA", agents: { "agent-a": "view" }, memberIds: ["m-bob"] }],
        },
        ids,
        ids,
        null,
      ),
    );

    let hostMembers = members.map((member) => ({ ...member, createdAt: "", disabled: false }));
    const sync = createOrgSync({
      settings: { url, token: hostToken },
      fetch: (target, init) => fetch(target, init),
      agentAccess,
      mcpAccess,
      audit: agentAudit,
      serverId: () => serverId,
      listMembers: () => hostMembers,
      listAgents: () => agents,
      listMcpServerIds: () => mcpServerIds,
    });

    check("first sync applies", (await Effect.runPromise(sync.syncOnce)) === "applied");
    const first = agentAccess.get(serverId);
    const eng = first.roles.find((role) => role.id === "org-eng");
    const ops = first.roles.find((role) => role.id === "org-ops");
    check("local role kept first", first.roles[0]?.id === "local-qa", first.roles);
    check("eng members are matched by email", JSON.stringify(eng?.memberIds) === '["m-alice"]', eng);
    check(
      "eng agent levels use wildcard and override",
      eng?.agents["agent-a"] === "chat" && eng?.agents["agent-b"] === "manage",
      eng,
    );
    check("unknown agent is dropped", ops !== undefined && !("agent-unknown" in ops.agents), ops);
    check("everyone levels applied", first.everyone["agent-a"] === "view" && first.everyone["agent-b"] === "view");
    check(
      "mcp role levels applied",
      mcpAccess.get("mcp-1").roles["org-eng"] === "use" &&
        mcpAccess.get("mcp-1").roles["org-ops"] === "manage" &&
        mcpAccess.get("mcp-2").roles["org-ops"] === undefined,
      { mcp1: mcpAccess.get("mcp-1"), mcp2: mcpAccess.get("mcp-2") },
    );

    check("second sync is unchanged", (await Effect.runPromise(sync.syncOnce)) === "unchanged");

    await admin("PUT", `/v1/orgs/${orgId}/members/bob@example.com`, { role: "member", disabled: true });
    check("sync after org change applies", (await Effect.runPromise(sync.syncOnce)) === "applied");
    const afterDisable = agentAccess.get(serverId).roles.find((role) => role.id === "org-ops");
    check("disabled member loses org role", afterDisable?.memberIds.length === 0, afterDisable);

    await admin("DELETE", `/v1/orgs/${orgId}/teams/ops`);
    hostMembers = hostMembers.filter((member) => member.id !== "m-bob");
    await Effect.runPromise(sync.syncOnce);
    const afterDelete = agentAccess.get(serverId);
    check(
      "deleted team role removed, local role kept",
      !afterDelete.roles.some((role) => role.id === "org-ops") &&
        afterDelete.roles.some((role) => role.id === "local-qa"),
      afterDelete.roles,
    );
    check(
      "mcp org role removed with team",
      mcpAccess.get("mcp-1").roles["org-ops"] === undefined,
      mcpAccess.get("mcp-1"),
    );

    const audit = await admin("GET", `/v1/orgs/${orgId}/audit?limit=100`);
    check("audit events reached the control plane", Array.isArray(audit.events) && audit.events.length > 0, audit);

    const refused = await fetch(`${url}/v1/host/config`, { headers: { authorization: "Bearer wrong" } });
    check("wrong host token is refused", refused.status === 401);
  } finally {
    plane.kill("SIGTERM");
    rmSync(work, { recursive: true, force: true });
  }
  mkdirSync(reportDir, { recursive: true });
  const failed = checks.filter((entry) => !entry.ok).length;
  writeFileSync(
    join(reportDir, "report.json"),
    `${JSON.stringify({ at: new Date().toISOString(), total: checks.length, failed, checks }, null, 2)}\n`,
  );
  process.stdout.write(
    `${checks.length - failed}/${checks.length} passed. Report: .openbot-build/org-layer-e2e/report.json\n`,
  );
  process.exit(failed === 0 ? 0 : 1);
}

await main();
