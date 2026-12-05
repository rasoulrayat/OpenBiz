import { mkdirSync, writeFileSync } from "node:fs";
import { decodeOrgHostConfig } from "../../../src/main/org/org-contract";

const base = (process.env.ORG_URL ?? "").replace(/\/+$/, "");
const adminToken = process.env.ADMIN_TOKEN ?? "";
if (!base || !adminToken) {
  console.error("ORG_URL and ADMIN_TOKEN are required.");
  process.exit(2);
}

const checks: { name: string; ok: boolean; detail?: string }[] = [];

function check(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, ...(ok ? {} : { detail }) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : ` (${detail})`}`);
}

interface ApiData {
  id: string;
  token: string;
  email: string;
  accepted: number;
  revision: number;
  orgId: string;
  hostId: string;
  organization: { revision: number };
  members: { email: string }[];
  teams: { memberEmails: string[] }[];
  hosts: { lastSeenAt: string | null }[];
  events: { hostId: string }[];
}

async function call(method: string, path: string, token: string | null, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data: ApiData = await response.json();
  return { status: response.status, data };
}

const admin = (method: string, path: string, body?: unknown) => call(method, path, adminToken, body);

const org = await admin("POST", "/v1/orgs", { name: "Smoke Org" });
check("create org", org.status === 201 && typeof org.data.id === "string", JSON.stringify(org));
const orgId: string = org.data.id;

for (const [email, role] of [
  ["Alice@Example.com", "owner"],
  ["bob@example.com", "member"],
] as const) {
  const member = await admin("PUT", `/v1/orgs/${orgId}/members/${encodeURIComponent(email)}`, { role });
  check(
    `put member ${email}`,
    member.status === 200 && member.data.email === email.toLowerCase(),
    JSON.stringify(member),
  );
}

const badMember = await admin("PUT", `/v1/orgs/${orgId}/members/not-an-email`, { role: "member" });
check("invalid email rejected", badMember.status === 400);
const badRole = await admin("PUT", `/v1/orgs/${orgId}/members/bob@example.com`, { role: "god" });
check("invalid role rejected", badRole.status === 400);

const everyone = await admin("PUT", `/v1/orgs/${orgId}/everyone`, {
  agents: { "*": "view" },
  mcpServers: { "*": "none" },
});
check("put everyone", everyone.status === 200);
const badEveryone = await admin("PUT", `/v1/orgs/${orgId}/everyone`, { agents: { "*": "root" } });
check("invalid level rejected", badEveryone.status === 400);

const team = await admin("PUT", `/v1/orgs/${orgId}/teams/support`, {
  name: "Support",
  memberEmails: ["bob@example.com"],
  agents: { "*": "chat", main: "manage" },
  mcpServers: { "*": "use" },
  permissions: ["teams.view", "audit.view"],
});
check("put team", team.status === 200, JSON.stringify(team));
const strangerTeam = await admin("PUT", `/v1/orgs/${orgId}/teams/ghosts`, {
  name: "Ghosts",
  memberEmails: ["nobody@example.com"],
});
check("team with non-member rejected", strangerTeam.status === 400);
const badTeamId = await admin("PUT", `/v1/orgs/${orgId}/teams/Bad_Id`, { name: "Bad" });
check("invalid team id rejected", badTeamId.status === 400);
const badPermission = await admin("PUT", `/v1/orgs/${orgId}/teams/support`, {
  name: "Support",
  permissions: ["root.all"],
});
check("invalid permission rejected", badPermission.status === 400);

const host = await admin("POST", `/v1/orgs/${orgId}/hosts`, { name: "Smoke host" });
check("create host", host.status === 201 && typeof host.data.token === "string", JSON.stringify(host));
const hostId: string = host.data.id;
const hostToken: string = host.data.token;

const config = await call("GET", "/v1/host/config", hostToken);
let decoded = false;
try {
  decodeOrgHostConfig(config.data);
  decoded = true;
} catch {}
check("host config decodes", config.status === 200 && decoded, JSON.stringify(config));
check(
  "host config content",
  config.data.orgId === orgId &&
    config.data.hostId === hostId &&
    config.data.members.length === 2 &&
    config.data.teams[0]?.memberEmails[0] === "bob@example.com",
);
const revision: number = config.data.revision;

const read = await admin("GET", `/v1/orgs/${orgId}`);
check(
  "read org",
  read.status === 200 && read.data.organization.revision === revision && read.data.hosts[0]?.lastSeenAt !== null,
  JSON.stringify(read.data.organization),
);
check("host token not listed", !JSON.stringify(read.data).includes(hostToken));

const events = [
  { id: "e1", at: new Date().toISOString(), kind: "agent.chat", actor: "bob@example.com", summary: "First" },
  { id: "e2", at: new Date().toISOString(), kind: "mcp.use", actor: null, summary: "Second" },
];
const first = await call("POST", "/v1/host/audit", hostToken, { events });
check("audit upload accepted", first.status === 200 && first.data.accepted === 2, JSON.stringify(first));
const second = await call("POST", "/v1/host/audit", hostToken, { events });
check("audit upload deduped", second.status === 200 && second.data.accepted === 0, JSON.stringify(second));
const badAudit = await call("POST", "/v1/host/audit", hostToken, { events: [{ id: "x" }] });
check("invalid audit rejected", badAudit.status === 400);

const audit = await admin("GET", `/v1/orgs/${orgId}/audit`);
check(
  "audit read",
  audit.status === 200 && audit.data.events.length === 2 && audit.data.events[0].hostId === hostId,
  JSON.stringify(audit),
);

const removeMember = await admin("DELETE", `/v1/orgs/${orgId}/members/bob@example.com`);
check("delete member", removeMember.status === 200);
const afterMember = await call("GET", "/v1/host/config", hostToken);
check(
  "delete member strips team and bumps revision",
  afterMember.data.revision > revision && afterMember.data.teams[0].memberEmails.length === 0,
);
const removeTeam = await admin("DELETE", `/v1/orgs/${orgId}/teams/support`);
check("delete team", removeTeam.status === 200);
const missingTeam = await admin("DELETE", `/v1/orgs/${orgId}/teams/support`);
check("delete missing team 404", missingTeam.status === 404);
const missingOrg = await admin("GET", "/v1/orgs/org-doesnotexist");
check("missing org 404", missingOrg.status === 404);

check("no admin token 401", (await call("GET", `/v1/orgs/${orgId}`, null)).status === 401);
check("wrong admin token 401", (await call("GET", `/v1/orgs/${orgId}`, "wrong")).status === 401);
check("host token as admin 401", (await call("GET", `/v1/orgs/${orgId}`, hostToken)).status === 401);
check("no host token 401", (await call("GET", "/v1/host/config", null)).status === 401);
check("wrong host token 401", (await call("GET", "/v1/host/config", "wrong")).status === 401);
check("admin token as host 401", (await call("GET", "/v1/host/config", adminToken)).status === 401);
check("audit without token 401", (await call("POST", "/v1/host/audit", null, { events: [] })).status === 401);

const page = await fetch(`${base}/admin`);
check("admin page served", page.status === 200 && (await page.text()).includes("OpenBot organization admin"));

const unlink = await admin("DELETE", `/v1/orgs/${orgId}/hosts/${hostId}`);
check("unlink host", unlink.status === 200);
check("unlinked host token 401", (await call("GET", "/v1/host/config", hostToken)).status === 401);

const failed = checks.filter((item) => !item.ok);
const report = {
  at: new Date().toISOString(),
  url: base,
  orgId,
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  checks,
};
const outDir = `${import.meta.dir}/../.smoke`;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2));
console.log(`${report.passed}/${report.total} passed`);
process.exit(failed.length === 0 ? 0 : 1);
