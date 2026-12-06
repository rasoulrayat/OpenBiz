import { mkdirSync, writeFileSync } from "node:fs";
import { decodeOrgHostConfig } from "../../../src/main/org/org-contract";

const base = (process.env.ORG_URL ?? "").replace(/\/+$/, "");
const adminToken = process.env.ADMIN_TOKEN ?? "";
if (!base || !adminToken) {
  process.stderr.write("ORG_URL and ADMIN_TOKEN are required.\n");
  process.exit(2);
}

const transcript: string[] = [];
const checks: { name: string; ok: boolean; detail?: string }[] = [];

function check(name: string, ok: boolean, detail?: string) {
  checks.push({ name, ok, ...(ok ? {} : { detail }) });
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || !detail ? "" : ` (${detail})`}\n`);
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
  members: { email: string; monthlyTokenLimit: number | null }[];
  teams: { id: string; memberEmails: string[]; models: string[]; monthlyTokenLimit: number | null }[];
  hosts: { lastSeenAt: string | null }[];
  events: { hostId: string }[];
  organizations: { id: string; name: string; memberCount: number; teamCount: number }[];
  key: string;
  baseUrl: string;
  label: string;
  provider: string;
  configured: boolean;
  updatedAt: string;
}

async function call(method: string, path: string, token: string | null, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  transcript.push(text);
  const data: ApiData = JSON.parse(text);
  return { status: response.status, data };
}

const admin = (method: string, path: string, body?: unknown) => call(method, path, adminToken, body);

const org = await admin("POST", "/v1/orgs", { name: "Smoke Org" });
check("create org", org.status === 201 && typeof org.data.id === "string", JSON.stringify(org));
const orgId: string = org.data.id;
const listed = await admin("GET", "/v1/orgs");
check(
  "list orgs includes the new org",
  listed.status === 200 &&
    listed.data.organizations.some(
      (item) => item.id === orgId && item.name === "Smoke Org" && item.memberCount === 0 && item.teamCount === 0,
    ),
);
const listedAnon = await fetch(`${base}/v1/orgs`);
check("list orgs needs the admin token", listedAnon.status === 401);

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
check("admin page served", page.status === 200 && (await page.text()).includes("OpenBot Org Admin"));

const unlink = await admin("DELETE", `/v1/orgs/${orgId}/hosts/${hostId}`);
check("unlink host", unlink.status === 200);
check("unlinked host token 401", (await call("GET", "/v1/host/config", hostToken)).status === 401);

const mockUrl = (process.env.MOCK_URL ?? "").replace(/\/+$/, "");
const mockKey = process.env.MOCK_KEY ?? "sk-or-smoke-key";
let gatewayRan = false;
if (mockUrl) {
  gatewayRan = true;
  await gatewaySection();
  await memberSection();
} else {
  process.stdout.write("skip gateway section: set MOCK_URL (see README)\n");
}

const failed = checks.filter((item) => !item.ok);
const report = {
  at: new Date().toISOString(),
  url: base,
  orgId,
  total: checks.length,
  passed: checks.length - failed.length,
  failed: failed.length,
  gatewayRan,
  checks,
};
const outDir = `${import.meta.dir}/../.smoke`;
mkdirSync(outDir, { recursive: true });
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2));
process.stdout.write(`${report.passed}/${report.total} passed\n`);
process.exit(failed.length === 0 ? 0 : 1);

interface ProvisionData {
  status?: string;
  reason?: string;
  error?: string;
  org?: { id: string; name: string };
  provider?: {
    id: string;
    name: string;
    baseUrl: string;
    apiKey: string;
    models: { id: string; name: string; contextWindow?: number; maxOutput?: number }[];
  };
  limits?: { monthlyTokens: number | null; usedTokens: number; period: string };
  refreshSeconds?: number;
}

interface GatewayData {
  error?: { message: string; type: string; code: string };
  object?: string;
  data?: { id: string; object: string; owned_by: string }[];
  usage?: { prompt_tokens: number; completion_tokens: number };
}

interface UsageMember {
  email: string;
  limit: number | null;
  used: number;
  allowedModels: string[];
  models: { model: string; requests: number; promptTokens: number; completionTokens: number; costUsd: number }[];
}

interface UsageData {
  period?: string;
  members?: UsageMember[];
  error?: string;
}

async function gateway(method: string, path: string, key: string | null, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  transcript.push(text);
  let data: GatewayData = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: response.status, data, text, contentType: response.headers.get("content-type") ?? "" };
}

interface MockLast {
  last: {
    authorization: string | null;
    referer: string | null;
    title: string | null;
    body: { stream_options?: { include_usage?: boolean }; usage?: { include?: boolean } };
  } | null;
  chatCount: number;
}

async function mockLast(): Promise<MockLast> {
  const response = await fetch(`${mockUrl}/_last`);
  return await response.json();
}

async function gatewaySection() {
  const period = new Date().toISOString().slice(0, 7);
  const secret = mockKey;
  const gorg = await admin("POST", "/v1/orgs", { name: "Gateway Org" });
  const gid: string = gorg.data.id;
  const gbase = `/v1/orgs/${gid}`;
  for (const email of ["carol@example.com", "dave@example.com"])
    await admin("PUT", `${gbase}/members/${email}`, { role: "member" });

  const usageOf = async (email: string, queryPeriod = period) => {
    const response = await fetch(`${base}${gbase}/usage?period=${queryPeriod}`, {
      headers: { authorization: `Bearer ${adminToken}` },
    });
    const data: UsageData = await response.json();
    return data.members?.find((item) => item.email === email);
  };
  const waitUsed = async (email: string, atLeast: number) => {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const row = await usageOf(email);
      if (row && row.used >= atLeast) return row;
      await Bun.sleep(100);
    }
    return usageOf(email);
  };
  const chat = (key: string, model: string, stream = false) =>
    gateway("POST", "/llm/v1/chat/completions", key, {
      model,
      stream,
      messages: [{ role: "user", content: "hi" }],
    });

  const carolKey = await admin("POST", `${gbase}/members/carol@example.com/gateway-keys`, { label: "laptop" });
  check(
    "gateway key created once",
    carolKey.status === 201 &&
      carolKey.data.key.startsWith("obg_") &&
      carolKey.data.baseUrl === `${base}/llm/v1` &&
      carolKey.data.label === "laptop",
    JSON.stringify(carolKey.data),
  );
  const keyId = carolKey.data.id;
  let key = carolKey.data.key;
  const ghostKey = await admin("POST", `${gbase}/members/ghost@example.com/gateway-keys`, { label: "x" });
  check("gateway key for non-member 404", ghostKey.status === 404);

  const noProvider = await chat(key, "openai/gpt-4o-mini");
  check(
    "no provider key gives 503",
    noProvider.status === 503 && noProvider.data.error?.code === "provider_not_configured",
    noProvider.text,
  );
  const listBefore = await admin("GET", `${gbase}/providers`);
  check("providers empty", listBefore.status === 200 && JSON.stringify(listBefore.data) === "[]");
  const revBefore = (await admin("GET", gbase)).data.organization.revision;
  const badProvider = await admin("PUT", `${gbase}/providers/openrouter`, { apiKey: "" });
  check("empty provider key rejected", badProvider.status === 400);
  const unknownProvider = await admin("PUT", `${gbase}/providers/other`, { apiKey: "x" });
  check("unknown provider 404", unknownProvider.status === 404);
  const putProvider = await admin("PUT", `${gbase}/providers/openrouter`, { apiKey: secret });
  check(
    "provider key set",
    putProvider.status === 200 && putProvider.data.configured === true && putProvider.data.provider === "openrouter",
    JSON.stringify(putProvider.data),
  );
  const listAfter = await admin("GET", `${gbase}/providers`);
  check(
    "provider listed as configured",
    listAfter.status === 200 && JSON.stringify(listAfter.data).includes('"configured":true'),
  );
  const revAfter = (await admin("GET", gbase)).data.organization.revision;
  check("provider write bumps revision", revAfter > revBefore);

  const badModels = await admin("PUT", `${gbase}/teams/dev`, { name: "Dev", models: ["bad model!"] });
  check("invalid model entry rejected", badModels.status === 400);
  const badLimit = await admin("PUT", `${gbase}/teams/dev`, { name: "Dev", monthlyTokenLimit: -1 });
  check("negative limit rejected", badLimit.status === 400);
  const legacy = await admin("PUT", `${gbase}/teams/legacy`, { name: "Legacy", memberEmails: ["dave@example.com"] });
  check("team without gateway fields still works", legacy.status === 200);
  const devTeam = await admin("PUT", `${gbase}/teams/dev`, {
    name: "Dev",
    memberEmails: ["carol@example.com"],
    models: ["openai/gpt-4o-mini", "anthropic/*"],
    monthlyTokenLimit: 100,
  });
  check("team with models and limit", devTeam.status === 200, JSON.stringify(devTeam.data));
  const readGorg = await admin("GET", gbase);
  const readTeams = readGorg.data.teams;
  const readDev = readTeams.find((item) => item.id === "dev");
  const readLegacy = readTeams.find((item) => item.id === "legacy");
  check(
    "org read returns team models and limit",
    readDev?.models.length === 2 &&
      readDev.monthlyTokenLimit === 100 &&
      readLegacy?.models.length === 0 &&
      readLegacy.monthlyTokenLimit === null,
    JSON.stringify(readTeams),
  );

  const models = await gateway("GET", "/llm/v1/models", key);
  const ids = (models.data.data ?? []).map((item) => item.id).sort();
  check(
    "models endpoint lists allowed models",
    models.status === 200 &&
      models.data.object === "list" &&
      JSON.stringify(ids) ===
        JSON.stringify(["anthropic/claude-3-haiku", "anthropic/claude-3.5-sonnet", "openai/gpt-4o-mini"]),
    models.text,
  );

  const okChat = await chat(key, "openai/gpt-4o-mini");
  check(
    "allowed model passes through",
    okChat.status === 200 && okChat.data.usage?.prompt_tokens === 10 && okChat.contentType.includes("json"),
    okChat.text,
  );
  const afterOk = await waitUsed("carol@example.com", 15);
  check(
    "non-stream usage recorded",
    afterOk?.used === 15 && afterOk.models[0]?.requests === 1,
    JSON.stringify(afterOk),
  );
  const upstreamSeen = await mockLast();
  check(
    "upstream got org key and headers",
    upstreamSeen.last?.authorization === `Bearer ${mockKey}` &&
      upstreamSeen.last.title === "OpenBot Org" &&
      typeof upstreamSeen.last.referer === "string" &&
      !JSON.stringify(upstreamSeen.last).includes("obg_"),
    JSON.stringify(upstreamSeen.last),
  );

  const streamed = await chat(key, "openai/gpt-4o-mini", true);
  check(
    "stream passes through unchanged",
    streamed.status === 200 &&
      streamed.contentType.includes("text/event-stream") &&
      streamed.text.includes("Hel") &&
      streamed.text.includes("[DONE]") &&
      streamed.text.includes('"total_tokens":27'),
    streamed.text,
  );
  const streamSeen = await mockLast();
  check("stream usage requested", streamSeen.last?.body.stream_options?.include_usage === true);
  const afterStream = await waitUsed("carol@example.com", 42);
  check("stream usage recorded", afterStream?.used === 42, JSON.stringify(afterStream));

  const denied = await chat(key, "openai/gpt-4o");
  check("disallowed model 403", denied.status === 403 && denied.data.error?.code === "model_not_allowed", denied.text);
  const prefix = await chat(key, "anthropic/claude-3-haiku");
  check("prefix pattern allows model", prefix.status === 200, prefix.text);
  await waitUsed("carol@example.com", 57);

  let limited = prefix;
  let sent = 0;
  while (limited.status === 200 && sent < 10) {
    limited = await chat(key, "anthropic/claude-3-haiku");
    if (limited.status === 200) {
      sent += 1;
      await waitUsed("carol@example.com", 57 + 15 * sent);
    }
  }
  check(
    "monthly limit reached gives 429",
    limited.status === 429 && limited.data.error?.code === "token_limit_reached",
    limited.text,
  );

  const override = await admin("PUT", `${gbase}/members/carol@example.com`, {
    role: "member",
    monthlyTokenLimit: 100000,
  });
  check("member override saved", override.status === 200 && JSON.stringify(override.data).includes("100000"));
  const overridden = await chat(key, "anthropic/claude-3-haiku");
  check("member override lifts team limit", overridden.status === 200, overridden.text);
  await admin("PUT", `${gbase}/members/carol@example.com`, { role: "member" });
  const kept = await admin("GET", gbase);
  check(
    "member update without limit keeps override",
    kept.data.members.find((item) => item.email === "carol@example.com")?.monthlyTokenLimit === 100000,
  );
  await admin("PUT", `${gbase}/members/carol@example.com`, { role: "member", monthlyTokenLimit: null });
  const used = await usageOf("carol@example.com");
  await waitUsed("carol@example.com", (used?.used ?? 0) + 15);
  const relimited = await chat(key, "anthropic/claude-3-haiku");
  check("clearing override restores team limit", relimited.status === 429, relimited.text);
  const badMemberLimit = await admin("PUT", `${gbase}/members/carol@example.com`, {
    role: "member",
    monthlyTokenLimit: 1.5,
  });
  check("fractional member limit rejected", badMemberLimit.status === 400);

  const daveKey = await admin("POST", `${gbase}/members/dave@example.com/gateway-keys`, { label: "dave" });
  const daveChat = await chat(daveKey.data.key, "openai/gpt-4o-mini");
  check(
    "member without models gets 403",
    daveChat.status === 403 && daveChat.data.error?.code === "model_not_allowed",
    daveChat.text,
  );
  const daveModels = await gateway("GET", "/llm/v1/models", daveKey.data.key);
  check("member without models lists none", daveModels.status === 200 && daveModels.data.data?.length === 0);

  const keyList = await admin("GET", `${gbase}/gateway-keys`);
  const listText = JSON.stringify(keyList.data);
  check(
    "key list has no secrets",
    keyList.status === 200 &&
      !listText.includes(key) &&
      !listText.includes("token_hash") &&
      listText.includes("carol@example.com") &&
      listText.includes("lastUsedAt"),
    listText,
  );

  const bad = await gateway("GET", "/llm/v1/models", "obg_nonsense");
  check("bad key 401 in OpenAI shape", bad.status === 401 && typeof bad.data.error?.message === "string", bad.text);
  check("missing key 401", (await gateway("GET", "/llm/v1/models", null)).status === 401);
  check("admin token is not a gateway key", (await gateway("GET", "/llm/v1/models", adminToken)).status === 401);

  const usageNow = await usageOf("carol@example.com");
  const rowTotal = (usageNow?.models ?? []).reduce((sum, row) => sum + row.promptTokens + row.completionTokens, 0);
  check(
    "usage endpoint totals",
    usageNow !== undefined &&
      usageNow.used === rowTotal &&
      usageNow.used > 100 &&
      usageNow.limit === 100 &&
      usageNow.models.some((row) => row.model === "openai/gpt-4o-mini" && row.requests === 2 && row.costUsd > 0) &&
      usageNow.allowedModels.includes("anthropic/*"),
    JSON.stringify(usageNow),
  );
  const oldPeriod = await usageOf("carol@example.com", "2020-01");
  check("usage for other period is empty", oldPeriod?.used === 0 && oldPeriod.models.length === 0);
  const badPeriod = await admin("GET", `${gbase}/usage?period=2020-13`);
  check("invalid usage period rejected", badPeriod.status === 400);

  const revoke = await admin("DELETE", `${gbase}/gateway-keys/${keyId}`);
  check("revoke gateway key", revoke.status === 200);
  check("revoked key 401", (await gateway("GET", "/llm/v1/models", key)).status === 401);
  const keyList2 = await admin("GET", `${gbase}/gateway-keys`);
  check("revoked key is marked", JSON.stringify(keyList2.data).includes('"revokedAt":"'));

  await admin("PUT", `${gbase}/members/carol@example.com`, { role: "member", monthlyTokenLimit: 100000 });
  const newKey = await admin("POST", `${gbase}/members/carol@example.com/gateway-keys`, { label: "second" });
  key = newKey.data.key;
  check("new key works", (await chat(key, "openai/gpt-4o-mini")).status === 200);
  await admin("PUT", `${gbase}/members/carol@example.com`, { role: "member", disabled: true });
  const disabled = await chat(key, "openai/gpt-4o-mini");
  check("disabled member 401", disabled.status === 401, disabled.text);
  await admin("PUT", `${gbase}/members/carol@example.com`, { role: "member", disabled: false });
  await admin("DELETE", `${gbase}/members/carol@example.com`);
  check("removed member 401", (await gateway("GET", "/llm/v1/models", key)).status === 401);

  const gHost = await admin("POST", `${gbase}/hosts`, { name: "gateway host" });
  const gConfig = await call("GET", "/v1/host/config", gHost.data.token);
  const configText = JSON.stringify(gConfig.data);
  check(
    "host config has no gateway data",
    gConfig.status === 200 &&
      !configText.includes("models") &&
      !configText.includes("monthlyTokenLimit") &&
      !configText.includes("obg_"),
  );

  const delProvider = await admin("DELETE", `${gbase}/providers/openrouter`);
  check("provider key deleted", delProvider.status === 200);
  check(
    "deleted provider key listed as gone",
    JSON.stringify((await admin("GET", `${gbase}/providers`)).data) === "[]",
  );

  check("provider key never echoed", !transcript.some((text) => text.includes(secret)));
}

async function memberSection() {
  const period = new Date().toISOString().slice(0, 7);
  const morg = await admin("POST", "/v1/orgs", { name: "Member Org" });
  const mbase = `/v1/orgs/${morg.data.id}`;
  for (const email of ["erin@example.com", "frank@example.com", "gina@example.com", "hank@example.com"])
    await admin("PUT", `${mbase}/members/${email}`, { role: "member" });
  await admin("PUT", `${mbase}/teams/dev`, {
    name: "Dev",
    memberEmails: ["erin@example.com", "hank@example.com"],
    models: ["openai/gpt-4o-mini", "anthropic/*"],
    monthlyTokenLimit: 1000,
  });
  await admin("PUT", `${mbase}/teams/bulk`, {
    name: "Bulk",
    memberEmails: ["gina@example.com"],
    models: ["bulk/*"],
  });

  const provision = async (token: string | null, body: unknown) => {
    const response = await fetch(`${base}/v1/member/provision`, {
      method: "POST",
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    transcript.push(text);
    const data: ProvisionData = JSON.parse(text);
    return { status: response.status, data };
  };
  const tokenFor = (email: string) => `oba1.test-${email}`;
  const models = (key: string) => gateway("GET", "/llm/v1/models", key);

  const unknown = await provision("not-a-token", { deviceId: "d1" });
  check("provision unknown token 401", unknown.status === 401 && unknown.data.error === "Account not verified.");
  check("provision missing token 401", (await provision(null, { deviceId: "d1" })).status === 401);
  const badDevice = await provision(tokenFor("erin@example.com"), { deviceId: "bad id!" });
  check("provision invalid deviceId 400", badDevice.status === 400);
  const longName = await provision(tokenFor("erin@example.com"), { deviceId: "d1", deviceName: "x".repeat(101) });
  check("provision long deviceName 400", longName.status === 400);

  const stranger = await provision(tokenFor("stranger@example.com"), { deviceId: "d1" });
  check(
    "provision non-member gives none",
    stranger.status === 200 && stranger.data.status === "none" && stranger.data.reason === undefined,
    JSON.stringify(stranger.data),
  );
  const noProvider = await provision(tokenFor("erin@example.com"), { deviceId: "d1" });
  check(
    "provision without provider key gives no-provider",
    noProvider.data.status === "none" && noProvider.data.reason === "no-provider",
    JSON.stringify(noProvider.data),
  );
  await admin("PUT", `${mbase}/providers/openrouter`, { apiKey: mockKey });

  const noModels = await provision(tokenFor("frank@example.com"), { deviceId: "d1" });
  check(
    "provision member without models gives no-models",
    noModels.data.status === "none" && noModels.data.reason === "no-models",
    JSON.stringify(noModels.data),
  );

  const first = await provision(tokenFor("Erin@Example.com"), { deviceId: "laptop-1", deviceName: "Erin laptop" });
  const firstKey = first.data.provider?.apiKey ?? "";
  const firstModels = first.data.provider?.models ?? [];
  const mini = firstModels.find((item) => item.id === "openai/gpt-4o-mini");
  check(
    "provision active returns settings",
    first.status === 200 &&
      first.data.status === "active" &&
      first.data.org?.name === "Member Org" &&
      first.data.provider?.id === "team" &&
      first.data.provider.name === "Member Org models" &&
      first.data.provider.baseUrl === `${base}/llm/v1` &&
      firstKey.startsWith("obg_") &&
      first.data.limits?.monthlyTokens === 1000 &&
      first.data.limits.usedTokens === 0 &&
      first.data.limits.period === period &&
      first.data.refreshSeconds === 300,
    JSON.stringify(first.data),
  );
  check(
    "provision models sorted and enriched",
    JSON.stringify(firstModels.map((item) => item.id)) ===
      JSON.stringify(["anthropic/claude-3-haiku", "anthropic/claude-3.5-sonnet", "openai/gpt-4o-mini"]) &&
      mini?.name === "GPT-4o mini" &&
      mini.contextWindow === 128000 &&
      mini.maxOutput === 16384 &&
      firstModels[0]?.name === "anthropic/claude-3-haiku" &&
      firstModels[0].contextWindow === undefined,
    JSON.stringify(firstModels),
  );
  const chatWith = (key: string) =>
    gateway("POST", "/llm/v1/chat/completions", key, {
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "hi" }],
    });
  check("provisioned key works on chat", (await chatWith(firstKey)).status === 200);
  const labels = await admin("GET", `${mbase}/gateway-keys`);
  check("provisioned key labeled by device", JSON.stringify(labels.data).includes("device: Erin laptop"));

  const second = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1" });
  const secondKey = second.data.provider?.apiKey ?? "";
  check(
    "second provision issues a new key",
    second.data.status === "active" && secondKey.startsWith("obg_") && secondKey !== firstKey,
  );
  check("second provision revokes the old key", (await models(firstKey)).status === 401);
  check("second provision key works", (await chatWith(secondKey)).status === 200);

  const kept = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1", currentKey: secondKey });
  check(
    "provision with currentKey returns the same key",
    kept.data.status === "active" &&
      kept.data.provider?.apiKey === secondKey &&
      (await models(secondKey)).status === 200,
    JSON.stringify(kept.data),
  );
  const wrongDevice = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-9", currentKey: secondKey });
  const wrongKey = wrongDevice.data.provider?.apiKey ?? "";
  check(
    "currentKey of another device gets a new key",
    wrongKey.startsWith("obg_") && wrongKey !== secondKey && (await models(secondKey)).status === 200,
  );
  const bogus = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1", currentKey: "obg_bogus" });
  const bogusKey = bogus.data.provider?.apiKey ?? "";
  check(
    "unknown currentKey rotates the key",
    bogusKey.startsWith("obg_") && bogusKey !== secondKey && (await models(secondKey)).status === 401,
  );
  const stale = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1", currentKey: secondKey });
  const staleKey = stale.data.provider?.apiKey ?? "";
  check(
    "revoked currentKey gets a new key and old stays dead",
    staleKey.startsWith("obg_") &&
      staleKey !== secondKey &&
      staleKey !== bogusKey &&
      (await models(bogusKey)).status === 401 &&
      (await models(staleKey)).status === 200,
  );
  const badCurrent = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1", currentKey: 5 });
  check("invalid currentKey 400", badCurrent.status === 400);
  const secondKeyFinal = staleKey;

  const other = await provision(tokenFor("erin@example.com"), { deviceId: "phone-2", deviceName: "Phone" });
  const otherKey = other.data.provider?.apiKey ?? "";
  check(
    "other device gets its own key",
    otherKey.startsWith("obg_") &&
      otherKey !== secondKeyFinal &&
      (await models(secondKeyFinal)).status === 200 &&
      (await models(otherKey)).status === 200,
  );

  const hankFirst = await provision(tokenFor("hank@example.com"), { deviceId: "h1" });
  const hankKey = hankFirst.data.provider?.apiKey ?? "";
  check("member key active before disable", (await models(hankKey)).status === 200);
  await admin("PUT", `${mbase}/members/hank@example.com`, { role: "member", disabled: true });
  const hankOff = await provision(tokenFor("hank@example.com"), { deviceId: "h1" });
  check("disabled member gives none", hankOff.data.status === "none", JSON.stringify(hankOff.data));
  check("disabled member old key stops", (await models(hankKey)).status === 401);

  const gina = await provision(tokenFor("gina@example.com"), { deviceId: "g1" });
  const ginaIds = (gina.data.provider?.models ?? []).map((item) => item.id);
  check(
    "wildcard expansion capped at 64 and sorted",
    ginaIds.length === 64 &&
      ginaIds[0] === "bulk/m-01" &&
      ginaIds[63] === "bulk/m-64" &&
      JSON.stringify(ginaIds) === JSON.stringify([...ginaIds].sort()),
    `${ginaIds.length} ${ginaIds[0]} ${ginaIds[ginaIds.length - 1]}`,
  );

  const other2 = await admin("POST", "/v1/orgs", { name: "Older Smaller Org" });
  await admin("PUT", `/v1/orgs/${other2.data.id}/members/erin@example.com`, { role: "member" });
  await admin("PUT", `/v1/orgs/${other2.data.id}/providers/openrouter`, { apiKey: mockKey });
  await admin("PUT", `/v1/orgs/${other2.data.id}/teams/t`, {
    name: "T",
    memberEmails: ["erin@example.com"],
    models: ["openai/gpt-4o"],
  });
  const multi = await provision(tokenFor("erin@example.com"), { deviceId: "laptop-1" });
  check(
    "several orgs choose the one with most models",
    multi.data.org?.name === "Member Org",
    JSON.stringify(multi.data.org),
  );
  const keysText = JSON.stringify((await admin("GET", `${mbase}/gateway-keys`)).data);
  check(
    "no access token stored",
    !transcript.some((text) => text.includes("oba1.test-")) && !keysText.includes("oba1"),
  );
}
