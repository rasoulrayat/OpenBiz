import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { OPENBIZ_HOLD_STOPPED } from "../src/backend/openbiz/contract";
import { OPENBIZ_HOLD_NO_ACCESS } from "../src/backend/openbiz/service";
import { OPENBIZ_CSRF_HEADER, startOpenBizDashboard } from "../src/main/openbiz-dashboard";
import { type OpenBizHostMember, startOpenBizHost } from "../src/main/openbiz-host";

const OUT = resolve(import.meta.dirname, "../.openbot-build/openbiz-dashboard-e2e");
const OWNER = "member-owner";
const REP = "member-rep";
const AGENT_A = "agent-a";
const AGENT_B = "agent-b";

interface Check {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

interface RawResponse {
  readonly status: number;
  readonly headers: ReadonlyMap<string, string>;
  readonly body: string;
}

interface JsonRecord {
  readonly [key: string]: unknown;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordList(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolvePort(port));
    });
  });
}

function rawRequest(
  port: number,
  method: string,
  path: string,
  headers: Readonly<Record<string, string>>,
  body = "",
): Promise<RawResponse> {
  return new Promise((resolveResponse, reject) => {
    const socket = connect(port, "127.0.0.1");
    const chunks: Buffer[] = [];
    socket.on("data", (chunk: Buffer) => chunks.push(chunk));
    socket.on("error", reject);
    socket.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      const split = text.indexOf("\r\n\r\n");
      const head = split < 0 ? text : text.slice(0, split);
      const [statusLine = "", ...headerLines] = head.split("\r\n");
      const parsed = new Map<string, string>();
      for (const line of headerLines) {
        const colon = line.indexOf(":");
        if (colon > 0) parsed.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
      }
      resolveResponse({
        status: Number(statusLine.split(" ")[1] ?? "0"),
        headers: parsed,
        body: split < 0 ? "" : text.slice(split + 4),
      });
    });
    const lines = [`${method} ${path} HTTP/1.1`, "Connection: close"];
    for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
    if (method === "POST") lines.push(`Content-Length: ${Buffer.byteLength(body)}`);
    socket.end(`${lines.join("\r\n")}\r\n\r\n${body}`);
  });
}

function recordOf(value: unknown): JsonRecord {
  return isRecord(value) ? value : {};
}

function jsonOf(response: RawResponse): JsonRecord {
  try {
    return recordOf(JSON.parse(response.body));
  } catch {
    return {};
  }
}

const workDirectory = mkdtempSync(join(tmpdir(), "openbiz-dashboard-e2e-"));
const checks: Check[] = [];
const check = (name: string, pass: boolean, detail: string): void => {
  checks.push({ name, pass, detail });
};
const logLines: string[] = [];
const logger = {
  info: (message: string) => logLines.push(`info ${message}`),
  warn: (message: string) => logLines.push(`warn ${message}`),
  error: (message: string) => logLines.push(`error ${message}`),
};
const interruptedAgents: string[] = [];
let interruptAllCalls = 0;
let resumeCalls = 0;
const members: OpenBizHostMember[] = [
  { id: OWNER, role: "owner", name: "Olivia Owner" },
  { id: REP, role: "member", name: null, username: "rep" },
];
let exitCode = 1;
const port = await freePort();
const host = await startOpenBizHost({
  userDataPath: workDirectory,
  members: () => members,
  agents: () => [
    { id: AGENT_A, name: "Agent A" },
    { id: AGENT_B, name: "Agent B" },
  ],
  interruptAgent: async (agentId) => {
    interruptedAgents.push(agentId);
  },
  interruptAll: async () => {
    interruptAllCalls += 1;
  },
  resume: () => {
    resumeCalls += 1;
  },
  logger,
  dashboardPort: port,
  allowDemoSeed: false,
});

try {
  const service = host.service;
  const hostHeader = `127.0.0.1:${port}`;
  const origin = `http://${hostHeader}`;
  const tokenPath = join(workDirectory, "openbiz", "dashboard-token.txt");
  const token = existsSync(tokenPath) ? readFileSync(tokenPath, "utf8").trim() : "";
  check("database file created", existsSync(join(workDirectory, "openbiz", "openbiz.db")), "openbiz/openbiz.db");
  check("token file has 32 random bytes", /^[0-9a-f]{64}$/.test(token), `length ${token.length}`);
  check(
    "dashboard URL format",
    host.dashboardUrl === `http://127.0.0.1:${port}/?token=${token}`,
    "http://127.0.0.1:<port>/?token=<64 hex>",
  );
  check(
    "logs never show the token",
    token.length > 0 && !logLines.some((line) => line.includes(token)),
    `${logLines.length} lines`,
  );

  const noToken = await rawRequest(port, "GET", "/", { Host: hostHeader });
  check("GET / without token is 401", noToken.status === 401, `status ${noToken.status}`);
  const apiNoCookie = await rawRequest(port, "GET", "/api/snapshot", { Host: hostHeader });
  check("GET /api/snapshot without cookie is 401", apiNoCookie.status === 401, `status ${apiNoCookie.status}`);
  const wrongToken = await rawRequest(port, "GET", `/?token=${"0".repeat(64)}`, { Host: hostHeader });
  check("wrong token is 401", wrongToken.status === 401, `status ${wrongToken.status}`);
  const wrongHost = await rawRequest(port, "GET", `/?token=${token}`, { Host: `evil.example:${port}` });
  check(
    "wrong Host is refused",
    wrongHost.status === 421 && !wrongHost.headers.has("set-cookie"),
    `status ${wrongHost.status}`,
  );

  const login = await rawRequest(port, "GET", `/?token=${token}`, { Host: hostHeader });
  const setCookie = login.headers.get("set-cookie") ?? "";
  const cookie = setCookie.split(";")[0] ?? "";
  check(
    "token gives an HttpOnly SameSite=Strict cookie and a redirect",
    login.status === 303 &&
      login.headers.get("location") === "/" &&
      setCookie.includes("HttpOnly") &&
      setCookie.includes("SameSite=Strict") &&
      !setCookie.includes(token),
    `status ${login.status}`,
  );
  check("no CORS headers", ![...login.headers.keys()].some((name) => name.startsWith("access-control-")), "none");

  const page = await rawRequest(port, "GET", "/", { Host: hostHeader, Cookie: cookie });
  const csp = page.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
  check(
    "page served with strict CSP nonce",
    page.status === 200 &&
      nonce.length > 0 &&
      page.body.includes(`nonce="${nonce}"`) &&
      csp.includes("default-src 'none'"),
    `status ${page.status}`,
  );

  const session = jsonOf(await rawRequest(port, "GET", "/api/session", { Host: hostHeader, Cookie: cookie }));
  const csrf = typeof session.csrf === "string" ? session.csrf : "";
  check("session gives a CSRF value", /^[0-9a-f]{64}$/.test(csrf), `length ${csrf.length}`);

  const snapshot = async (): Promise<JsonRecord> =>
    jsonOf(await rawRequest(port, "GET", "/api/snapshot", { Host: hostHeader, Cookie: cookie }));
  const first = await snapshot();
  const firstMembers = recordList(first.members);
  check(
    "snapshot works and mirrors members with real roles",
    firstMembers.some((member) => member.id === OWNER && member.role === "owner") &&
      firstMembers.some((member) => member.id === REP && member.role === "member" && member.name === "rep") &&
      recordList(first.agents).length === 2 &&
      isRecord(first.tokensToday),
    `${firstMembers.length} members, ${recordList(first.agents).length} agents`,
  );
  check(
    "actor is the team owner",
    isRecord(first.actor) && first.actor.id === OWNER && first.actor.role === "owner",
    JSON.stringify(first.actor),
  );

  const post = (path: string, body: unknown, extra: Readonly<Record<string, string>> = {}) =>
    rawRequest(
      port,
      "POST",
      path,
      {
        Host: hostHeader,
        Cookie: cookie,
        Origin: origin,
        "Content-Type": "application/json",
        [OPENBIZ_CSRF_HEADER]: csrf,
        ...extra,
      },
      JSON.stringify(body),
    );
  const grant = { memberId: REP, agentId: AGENT_A, allowed: true };
  const noCsrf = await rawRequest(
    port,
    "POST",
    "/api/access",
    { Host: hostHeader, Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
    JSON.stringify(grant),
  );
  check("mutation without CSRF is refused", noCsrf.status === 403, `status ${noCsrf.status}`);
  const badOrigin = await post("/api/access", grant, { Origin: "http://evil.example" });
  check("mutation with a foreign Origin is refused", badOrigin.status === 403, `status ${badOrigin.status}`);
  const extraKey = await post("/api/access", { ...grant, role: "owner" });
  check("strict body rejects unknown keys", extraKey.status === 400, `status ${extraKey.status}`);
  const tooLarge = await post("/api/access", { memberId: "x".repeat(70 * 1024), agentId: AGENT_A, allowed: true });
  check("body over 64 KB is refused", tooLarge.status === 413, `status ${tooLarge.status}`);
  const seed = await post("/api/seed-demo", { rep1: REP, rep2: "r2", manager: OWNER });
  check("demo seed route is off without OPENBIZ_ALLOW_DEMO_SEED", seed.status === 404, `status ${seed.status}`);
  check(
    "refused mutations changed nothing",
    service.turnHold(AGENT_A, REP) === OPENBIZ_HOLD_NO_ACCESS && resumeCalls === 0,
    `hold ${service.turnHold(AGENT_A, REP)}, resume ${resumeCalls}`,
  );

  const unbound = await post("/api/access", grant);
  check("unassigned agent cannot be granted", unbound.status === 409, `status ${unbound.status}`);
  const owner = await post("/api/owner", { agentId: AGENT_A, memberId: REP });
  check("owner set", owner.status === 200 && service.policy.ownerOf(AGENT_A) === REP, `status ${owner.status}`);
  const access = await post("/api/access", grant);
  const afterAccess = await snapshot();
  const cell = recordList(afterAccess.accessGrid).find((item) => item.memberId === REP && item.agentId === AGENT_A);
  check(
    "access grant is in snapshot and turnHold",
    access.status === 200 && cell?.allowed === true && service.turnHold(AGENT_A, REP) === null && resumeCalls === 2,
    `status ${access.status}, hold ${service.turnHold(AGENT_A, REP)}, resume ${resumeCalls}`,
  );

  service.runStarted({
    runId: "run-live-b",
    agentId: AGENT_B,
    memberId: REP,
    model: "local-model",
    startedAt: new Date().toISOString(),
  });

  const stopMember = await post("/api/stop", { scope: "member", targetId: REP, reason: "Check" });
  const afterStop = await snapshot();
  check(
    "member stop interrupts owned agents and agents with live runs",
    stopMember.status === 200 && interruptedAgents.includes(AGENT_A) && interruptedAgents.includes(AGENT_B),
    `interrupted ${interruptedAgents.join(",")}`,
  );
  check(
    "member stop is in snapshot and turnHold",
    recordList(afterStop.stops).some((stop) => stop.scope === "member" && stop.targetId === REP) &&
      service.turnHold(AGENT_A, REP) === OPENBIZ_HOLD_STOPPED,
    `hold ${service.turnHold(AGENT_A, REP)}`,
  );

  interruptedAgents.length = 0;
  const stopAgent = await post("/api/stop", { scope: "agent", targetId: AGENT_B, reason: "" });
  check(
    "agent stop interrupts that agent only",
    stopAgent.status === 200 &&
      interruptedAgents.join(",") === AGENT_B &&
      service.turnHold(AGENT_B, OWNER) === OPENBIZ_HOLD_STOPPED,
    `interrupted ${interruptedAgents.join(",")}`,
  );
  const stopAll = await post("/api/stop", { scope: "all", targetId: null, reason: "Everything" });
  check(
    "stop all calls interruptAll",
    stopAll.status === 200 && interruptAllCalls === 1 && service.turnHold(AGENT_A, OWNER) === OPENBIZ_HOLD_STOPPED,
    `interruptAll ${interruptAllCalls}`,
  );
  const badScope = await post("/api/stop", { scope: "all", targetId: REP, reason: "" });
  check("stop with mismatched scope is refused", badScope.status === 400, `status ${badScope.status}`);

  const resumeBefore = resumeCalls;
  const clears = [
    await post("/api/stop/clear", { scope: "all", targetId: null }),
    await post("/api/stop/clear", { scope: "agent", targetId: AGENT_B }),
    await post("/api/stop/clear", { scope: "member", targetId: REP }),
  ];
  const afterClear = await snapshot();
  check(
    "clear calls resume and lifts holds",
    clears.every((response) => response.status === 200) &&
      resumeCalls === resumeBefore + 3 &&
      recordList(afterClear.stops).length === 0 &&
      service.turnHold(AGENT_A, REP) === null &&
      service.turnHold(AGENT_B, OWNER) === null,
    `resume ${resumeCalls - resumeBefore}, stops ${recordList(afterClear.stops).length}`,
  );

  const limits = await post("/api/limits", {
    scope: "member",
    targetId: REP,
    runsPerDay: 5,
    parallelRuns: 1,
    dailySpendUsd: 2.5,
  });
  const receipt = {
    agentId: AGENT_A,
    runId: "side:demo:finish",
    model: "test-helper",
    inputTokens: 24,
    cachedInputTokens: 7,
    outputTokens: 3,
    estimatedCostUsd: 0.012,
    endedAt: service.now().toISOString(),
  };
  const day = receipt.endedAt.slice(0, 10);
  const beforeSide = service.usage.totals("member", REP, day);
  service.recordSideUsage(receipt);
  service.recordSideUsage(receipt);
  const afterSide = service.usage.totals("member", REP, day);
  const sideModel = service.usage.summary({ utcDay: day }).byModel.find((entry) => entry.key === receipt.model);
  check(
    "replayed helper usage adds cost once without an extra run",
    afterSide.runsToday === beforeSide.runsToday &&
      Math.abs(afterSide.spendTodayUsd - beforeSide.spendTodayUsd - 0.012) < 1e-9 &&
      sideModel?.runs === 0 &&
      sideModel.costUsd === 0.012 &&
      service.usage.run(receipt.runId)?.cachedInputTokens === 7,
    `runs ${afterSide.runsToday}, cost ${afterSide.spendTodayUsd}`,
  );
  const price = await post("/api/price", {
    model: "local-model",
    inputUsdPerMtok: 1,
    outputUsdPerMtok: 2,
    cachedInputUsdPerMtok: null,
  });
  const afterLimits = await snapshot();
  check(
    "limits and price are saved and call resume",
    limits.status === 200 &&
      price.status === 200 &&
      recordList(afterLimits.limits).some((limit) => limit.targetId === REP && limit.runsPerDay === 5) &&
      recordList(afterLimits.modelPrices).some((item) => item.model === "local-model") &&
      resumeCalls === resumeBefore + 5,
    `limits ${limits.status}, price ${price.status}`,
  );

  const actions = new Set(recordList(afterLimits.audit).map((row) => row.action));
  const expectedActions = [
    "policy.member_upserted",
    "policy.access_set",
    "policy.agent_owner_set",
    "policy.stop_set",
    "policy.stop_cleared",
    "policy.limits_set",
  ];
  const chain = isRecord(afterLimits.chain) ? afterLimits.chain : {};
  check(
    "audit rows written and chain intact",
    expectedActions.every((action) => actions.has(action)) && chain.ok === true,
    `actions ${[...actions].join(",")}; chain ${JSON.stringify(chain)}`,
  );

  const blocked = await startOpenBizDashboard({
    service,
    stateDirectory: join(workDirectory, "openbiz"),
    port,
    allowDemoSeed: false,
    hooks: {
      actor: () => ({ id: OWNER, role: "owner" }),
      refresh: () => {},
      stopSet: async () => {},
      policyChanged: () => {},
    },
    logger,
  });
  check(
    "busy port logs a clear line and does not pick another port",
    blocked === null &&
      logLines.some((line) => line.startsWith("error") && line.includes(`port ${port}`) && line.includes("in use")),
    logLines.filter((line) => line.startsWith("error")).join(" | "),
  );

  await host.close();
  const afterClose = await rawRequest(port, "GET", "/", { Host: hostHeader }).then(
    () => "open",
    () => "closed",
  );
  check("close frees the port", afterClose === "closed", afterClose);

  const passed = checks.filter((item) => item.pass).length;
  const result = {
    generatedAt: new Date().toISOString(),
    runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
    port,
    passed,
    total: checks.length,
    checks,
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  for (const item of checks) process.stdout.write(`${item.pass ? "PASS" : "FAIL"} ${item.name} (${item.detail})\n`);
  process.stdout.write(`${passed}/${checks.length} dashboard checks passed. Result: ${join(OUT, "result.json")}\n`);
  exitCode = passed === checks.length ? 0 : 1;
} finally {
  await host.close().catch(() => {});
  try {
    rmSync(workDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Could not remove temp directory ${workDirectory}: ${reason}\n`);
  }
}
process.exit(exitCode);
