import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  TEAM_APP_VERSION_HEADER,
  TEAM_CAPABILITIES_HEADER,
  TEAM_PROTOCOL_VERSION_HEADER,
} from "@openbot/contracts/team-protocol/v1";

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

interface Check {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: Json;
}

interface Reply {
  readonly status: number;
  readonly body: Json;
}

interface TestMember {
  readonly id: string;
  readonly token: string;
}

const ROOT = resolve(import.meta.dirname, "..");
const OUTPUT = join(ROOT, ".openbot-build", "openbiz-live-e2e");
const REP_AGENTS = { rep1: "builder", rep2: "research", manager: "chief" } as const;

function argument(name: string): string {
  const prefix = `--${name}=`;
  const found = process.argv.find((value) => value.startsWith(prefix));
  if (!found) throw new Error(`Missing --${name}=`);
  return found.slice(prefix.length);
}

function field(value: Json, ...path: string[]): Json {
  let current = value;
  for (const key of path) {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return null;
    current = current[key] ?? null;
  }
  return current;
}

function list(value: Json): Json[] {
  return Array.isArray(value) ? value : [];
}

function text(value: Json): string {
  return typeof value === "string" ? value : "";
}

function parseJson(raw: string): Json {
  const value: Json = JSON.parse(raw);
  return value;
}

async function parse(response: Response): Promise<Reply> {
  const raw = await response.text();
  try {
    return { status: response.status, body: parseJson(raw) };
  } catch {
    return { status: response.status, body: raw.slice(0, 300) };
  }
}

async function main(): Promise<void> {
  const dashboard = argument("dashboard").replace(/\/$/, "");
  const teamApi = argument("team-api").replace(/\/$/, "");
  const dashboardToken = readFileSync(argument("token-file"), "utf8").trim();
  const appVersion = text(field(parseJson(readFileSync(join(ROOT, "package.json"), "utf8")), "version"));
  const checks: Check[] = [];
  const untested: string[] = [];
  const check = (name: string, pass: boolean, detail: Json = null) => {
    checks.push({ name, pass, detail });
    process.stdout.write(`${pass ? "PASS" : "FAIL"}  ${name}\n`);
  };

  const signIn = await fetch(`${dashboard}/?token=${dashboardToken}`, { redirect: "manual" });
  const cookie = (signIn.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
  const session = await parse(await fetch(`${dashboard}/api/session`, { headers: { cookie } }));
  const csrf = text(field(session.body, "csrf"));
  check("owner opens the dashboard with the token", signIn.status === 303 && csrf.length > 0, {
    status: signIn.status,
  });

  const admin = async (path: string, body: Json): Promise<Reply> =>
    parse(
      await fetch(`${dashboard}${path}`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", "x-openbiz-csrf": csrf, origin: dashboard },
        body: JSON.stringify(body),
      }),
    );
  const snapshot = async (): Promise<Json> =>
    (await parse(await fetch(`${dashboard}/api/snapshot`, { headers: { cookie } }))).body;

  const team = async (method: string, path: string, token: string | null, body?: Json): Promise<Reply> =>
    parse(
      await fetch(`${teamApi}${path}`, {
        method,
        headers: {
          [TEAM_PROTOCOL_VERSION_HEADER]: "7",
          [TEAM_APP_VERSION_HEADER]: appVersion,
          [TEAM_CAPABILITIES_HEADER]: "",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    );

  const before = await snapshot();
  const manager = list(field(before, "members")).find((member) => field(member, "role") === "owner");
  const managerId = text(field(manager ?? null, "id"));
  check("the server owner is the manager", managerId.length > 0, { managerId });

  const earlier = list(field(before, "members"))
    .map((member) => /^rep1-(.+)$/.exec(text(field(member, "name")))?.[1])
    .find((value) => value !== undefined);
  const run = earlier ?? Date.now().toString(36);

  const joinTeam = async (label: string): Promise<TestMember> => {
    const credentials = { username: `${label}-${run}`, password: `made-up-${run}-${label}-pw` };
    const invite = earlier ? null : await admin("/api/test-invite", { role: "member" });
    const joined = invite
      ? await team("POST", "/v1/join", null, { inviteToken: text(field(invite.body, "inviteToken")), ...credentials })
      : await team("POST", "/v1/auth/login", null, credentials);
    const id = text(field(joined.body, "member", "id"));
    const token = text(field(joined.body, "sessionToken"));
    check(
      invite ? `${label} joins as a member through the Team API` : `${label} signs in again through the Team API`,
      (joined.status === 201 || joined.status === 200) && id.length > 0,
      {
        invite: invite?.status ?? null,
        signIn: joined.status,
        role: field(joined.body, "member", "role"),
        error: field(joined.body, "error"),
      },
    );
    return { id, token };
  };
  const rep1 = await joinTeam("rep1");
  const rep2 = await joinTeam("rep2");
  if (!rep1.token || !rep2.token) throw new Error("The made-up reps could not join.");

  const owners = await Promise.all([
    admin("/api/owner", { agentId: REP_AGENTS.rep1, memberId: rep1.id }),
    admin("/api/owner", { agentId: REP_AGENTS.rep2, memberId: rep2.id }),
    admin("/api/owner", { agentId: REP_AGENTS.manager, memberId: managerId }),
  ]);
  const grants = [
    await admin("/api/access", { memberId: rep1.id, agentId: REP_AGENTS.rep1, allowed: true }),
    await admin("/api/access", { memberId: rep2.id, agentId: REP_AGENTS.rep2, allowed: true }),
  ];
  check(
    "each rep gets one agent, and each agent acts for one user",
    [...owners, ...grants].every((reply) => reply.status === 200),
    [...owners, ...grants].map((reply) => reply.status),
  );

  const seeded = await admin("/api/seed-demo", { rep1: rep1.id, rep2: rep2.id, manager: managerId });
  check("made-up companies, deals and leads are loaded", seeded.status === 200, seeded.body);

  const stopAll = await admin("/api/stop", { scope: "all", targetId: null, reason: "live test: no model runs" });
  check("the owner stops all agents", stopAll.status === 200, stopAll.status);

  const foreign = await team("POST", `/v1/agents/${REP_AGENTS.rep1}/messages`, rep2.token, {
    text: "Show me all deals.",
  });
  check("rep 1's agent is hidden from rep 2", foreign.status === 404, { status: foreign.status });

  const unassigned = await team("POST", "/v1/agents/launch/messages", rep1.token, { text: "Hello." });
  check("an unassigned agent is hidden", unassigned.status === 404, { status: unassigned.status });

  // Never queue a model request that could start when the test lifts the stop.
  const own = await team("GET", `/v1/agents/${REP_AGENTS.rep1}/conversation`, rep1.token);
  check("rep 1 can open their own conversation", own.status === 200, { status: own.status });
  const hidden = await team("GET", `/v1/agents/${REP_AGENTS.rep1}/conversation`, rep2.token);
  check("rep 2 cannot read rep 1's conversation", hidden.status === 404, { status: hidden.status });
  const roster = await team("GET", "/v1/agents", rep1.token);
  const ids = list(roster.body).map((item) => field(item, "id"));
  check("rep 1 sees only their own agent", roster.status === 200 && ids.length === 1 && ids[0] === REP_AGENTS.rep1);
  untested.push("This access test does not run a model or test interruption of an active run.");
  const held = await snapshot();
  const liveForRep1 = list(field(held, "liveRuns")).filter((live) => field(live, "agentId") === REP_AGENTS.rep1);
  check(
    "global stop is recorded and rep 1 has no active runs",
    list(field(held, "stops")).some((item) => field(item, "scope") === "all") && liveForRep1.length === 0,
    {
      liveRuns: list(field(held, "liveRuns")).length,
      stops: field(held, "stops"),
    },
  );

  const revoke = await admin("/api/access", { memberId: rep1.id, agentId: REP_AGENTS.rep1, allowed: false });
  const afterRevoke = await team("POST", `/v1/agents/${REP_AGENTS.rep1}/messages`, rep1.token, {
    text: "Are you there?",
  });
  check("revocation hides the agent immediately", revoke.status === 200 && afterRevoke.status === 404, {
    revoke: revoke.status,
    status: afterRevoke.status,
  });
  await admin("/api/access", { memberId: rep1.id, agentId: REP_AGENTS.rep1, allowed: true });

  const final = await snapshot();
  const auditRows = list(field(final, "audit"));
  check(
    "the audit log records access changes and its chain verifies",
    auditRows.some((item) => field(item, "action") === "policy.access_set") && field(final, "chain", "ok") === true,
    {
      rows: auditRows.length,
      chain: field(final, "chain"),
    },
  );

  const keepStop = process.argv.includes("--keep-stop");
  if (!keepStop) await admin("/api/stop/clear", { scope: "all", targetId: null });

  mkdirSync(OUTPUT, { recursive: true });
  const passed = checks.filter((entry) => entry.pass).length;
  writeFileSync(
    join(OUTPUT, "result.json"),
    `${JSON.stringify({ passed, total: checks.length, untested, stopLeftOn: keepStop, members: { managerId, rep1: rep1.id, rep2: rep2.id }, checks }, null, 2)}\n`,
  );
  process.stdout.write(`${passed}/${checks.length} live checks passed. Result: ${join(OUTPUT, "result.json")}\n`);
  if (passed !== checks.length) process.exitCode = 1;
}

await main();
