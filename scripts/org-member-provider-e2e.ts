import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { createOpenBotLogger } from "@openbot/logging";
import { Effect } from "effect";
import { CustomProviderStore } from "../src/main/custom-provider-store";
import type { OrgMemberAccount } from "../src/main/org/org-member-account";
import { decodeOrgMemberResponse } from "../src/main/org/org-member-contract";
import {
  createOrgMemberProvider,
  type OrgMemberOutcome,
  type OrgMemberProviders,
  readOrgMemberUrl,
} from "../src/main/org/org-member-provider";
import { fileOrgMemberStateStore, ORG_MEMBER_FILE } from "../src/main/org/org-member-state";

const root = join(import.meta.dirname, "..");
const reportDir = join(root, ".openbot-build", "org-member-provider-e2e");
const ORG_URL = "http://127.0.0.1:9";
const TOKEN = "oba1.e2eTokenPart1.e2eTokenPart2";
const checks: { name: string; ok: boolean; detail?: unknown }[] = [];

function check(name: string, ok: boolean, detail?: unknown) {
  checks.push({ name, ok, ...(ok ? {} : { detail }) });
  process.stdout.write(`${ok ? "PASS" : "FAIL"} ${name}\n`);
}

interface ModelBody {
  id: string;
  name?: string;
  contextWindow?: number;
}

interface BodyOverride {
  refreshSeconds?: number;
  provider?: { id: string; name: string; baseUrl: string; apiKey: string; models: readonly ModelBody[] };
}

const activeBody = (apiKey: string, models: readonly ModelBody[], extra: BodyOverride = {}) => ({
  status: "active",
  org: { id: "org-1", name: "Acme" },
  provider: { id: "team", name: "Acme models", baseUrl: "https://models.example.com/v1", apiKey, models },
  limits: { dailyTokens: 1000 },
  refreshSeconds: 300,
  ...extra,
});
const MODELS_A = [{ id: "gpt-a", name: "GPT A", contextWindow: 128_000, maxOutput: 8_192 }, { id: "gpt-b" }];
const MODELS_B = [{ id: "gpt-a", name: "GPT A", contextWindow: 128_000, maxOutput: 8_192 }, { id: "gpt-c" }];

interface MutableAccount extends OrgMemberAccount {
  state: "signed_in" | "signed_out" | "pending";
  token: string | null;
}

interface SeenRequest {
  url: string;
  authorization: string | null;
  body: { deviceId?: string; deviceName?: string; currentKey?: string };
}

function makeEnv(readBack = true) {
  const dir = mkdtempSync(join(tmpdir(), "org-member-e2e-"));
  const store = new CustomProviderStore({
    path: join(dir, "custom-providers.json"),
    cipher: { canPersist: () => true, encrypt: (value) => Buffer.from(value), decrypt: (value) => value.toString() },
  });
  let updateCalls = 0;
  const providers: OrgMemberProviders = {
    list: () => store.list(),
    ...(readBack ? { apiKey: (id: string) => store.configs().find((config) => config.id === id)?.apiKey ?? null } : {}),
    save: (input) => store.save(input),
    update: (input) => {
      updateCalls += 1;
      return store.update(input);
    },
    remove: (id) => store.remove(id),
  };
  const lines: string[] = [];
  const logger = createOpenBotLogger("org-member", (line) => lines.push(line), "trace");
  const seen: SeenRequest[] = [];
  const replies: (() => Response)[] = [];
  const listeners = new Set<() => void>();
  const refused: string[] = [];
  const account: MutableAccount = {
    state: "signed_in",
    token: TOKEN,
    status: () => account.state,
    accountId: () => (account.state === "signed_in" ? "user-1" : null),
    accessToken: () => Effect.succeed(account.token),
    refused: (token: string) => refused.push(token),
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const fetchFake = async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    seen.push({
      url,
      authorization: headers.get("authorization"),
      body: JSON.parse(typeof init.body === "string" ? init.body : "{}"),
    });
    const next = replies.shift();
    if (!next) throw new Error("No reply queued.");
    return next();
  };
  const build = () =>
    createOrgMemberProvider({
      url: ORG_URL,
      fetch: fetchFake,
      account,
      providers,
      state: fileOrgMemberStateStore(join(dir, ORG_MEMBER_FILE)),
      deviceName: () => "e2e-device",
      logger,
    });
  let service = build();
  const reply = (status: number, body?: unknown) =>
    replies.push(() => new Response(body === undefined ? null : JSON.stringify(body), { status }));
  const run = (): Promise<OrgMemberOutcome | string> =>
    Effect.runPromise(service.runOnce.pipe(Effect.catch((error) => Effect.succeed(error._tag))));
  const keyOf = (id: string) => store.configs().find((config) => config.id === id)?.apiKey ?? null;
  return {
    dir,
    store,
    get service() {
      return service;
    },
    restart: () => {
      service = build();
    },
    updates: () => updateCalls,
    account,
    listeners,
    lines,
    seen,
    refused,
    reply,
    run,
    keyOf,
    stateFile: () => {
      const parsed = JSON.parse(readFileSync(join(dir, ORG_MEMBER_FILE), "utf8"));
      return isDynamicRecord(parsed) ? parsed : {};
    },
    load: () => Effect.runPromise(store.load()),
    saveUser: (id: string, apiKey: string) =>
      Effect.runPromise(
        store.save({ id, name: "Mine", baseUrl: "https://mine.example.com/v1", apiKey, models: [], headers: [] }),
      ),
  };
}

async function waitFor(condition: () => boolean, label: string) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  check(`timeout waiting for ${label}`, false);
  return false;
}

function refreshOf(value: unknown): number | null {
  const decoded = decodeOrgMemberResponse(value);
  return decoded.status === "active" ? decoded.refreshSeconds : null;
}

const dirs: string[] = [];
const secrets = [TOKEN, "key-1", "key-2", "key-3", "key-user", "key-4", "key-5", "key-6"];
const allLines: string[] = [];

async function main() {
  const a = makeEnv();
  dirs.push(a.dir);
  await a.load();
  a.reply(200, activeBody("key-1", MODELS_A));
  check("active creates the provider", (await a.run()) === "created");
  const created = a.store.list().find((provider) => provider.id === "team");
  check(
    "created provider has name, base URL and 2 models",
    created?.name === "Acme models" && created.models.length === 2,
  );
  check("model fields are kept", created?.models[0]?.contextWindow === 128_000 && created.models[1]?.name === "gpt-b");
  check("created provider has the key", a.keyOf("team") === "key-1" && created?.hasApiKey === true);
  check("provider runs on opencode", created?.harness === "opencode");
  check(
    "request goes to the member path with the bearer token only",
    a.seen[0]?.url === `${ORG_URL}/v1/member/provision` && a.seen[0]?.authorization === `Bearer ${TOKEN}`,
  );
  const deviceId = a.stateFile().deviceId;
  check(
    "device id is random and persisted",
    typeof deviceId === "string" &&
      deviceId.length >= 16 &&
      a.seen[0]?.body.deviceId === deviceId &&
      a.seen[0]?.body.deviceName === "e2e-device",
  );
  check(
    "state records the managed provider",
    a.stateFile().managedProviderId === "team" && a.stateFile().orgId === "org-1",
  );

  a.reply(200, activeBody("key-2", MODELS_A));
  check("second active updates", (await a.run()) === "updated");
  check("rotated key is saved, no duplicate", a.keyOf("team") === "key-2" && a.store.list().length === 1);
  check("device id is stable", a.seen[1]?.body.deviceId === deviceId);

  const updatesBefore = a.updates();
  a.reply(200, activeBody("key-2", MODELS_A));
  check("same key and models: no update call", (await a.run()) === "unchanged" && a.updates() === updatesBefore);
  check(
    "current key is sent when known",
    a.seen[2]?.body.currentKey === "key-2" && a.seen[0]?.body.currentKey === undefined,
  );

  a.reply(200, activeBody("key-3", MODELS_B));
  await a.run();
  check("models change gives one update", a.updates() === updatesBefore + 1);
  const changed = a.store.list()[0];
  check(
    "changed models are updated",
    changed?.models.map((model) => model.id).join() === "gpt-a,gpt-c" && a.keyOf("team") === "key-3",
  );

  a.reply(200, { status: "none", reason: "not a member" });
  check("none removes the managed provider", (await a.run()) === "none" && a.store.list().length === 0);
  check("state is cleared", a.stateFile().managedProviderId === null && a.stateFile().deviceId === deviceId);
  allLines.push(...a.lines);

  const b = makeEnv();
  dirs.push(b.dir);
  await b.load();
  await b.saveUser("team", "key-user");
  b.reply(200, activeBody("key-1", MODELS_A));
  check(
    "user-made team provider forces the fallback id",
    (await b.run()) === "created" &&
      b.store
        .list()
        .map((provider) => provider.id)
        .join() === "team,team-org",
  );
  b.reply(200, activeBody("key-2", MODELS_B));
  await b.run();
  check(
    "user-made provider is untouched by updates",
    b.keyOf("team") === "key-user" && b.store.list()[0]?.name === "Mine" && b.keyOf("team-org") === "key-2",
  );
  b.reply(200, { status: "none" });
  await b.run();
  check(
    "none removes only the managed provider",
    b.store
      .list()
      .map((provider) => provider.id)
      .join() === "team" && b.keyOf("team") === "key-user",
  );
  b.account.state = "signed_out";
  check(
    "signed out with nothing managed keeps the user provider",
    (await b.run()) === "signed-out" && b.store.list().length === 1,
  );
  allLines.push(...b.lines);

  const m = makeEnv(false);
  dirs.push(m.dir);
  await m.load();
  m.reply(200, activeBody("key-1", MODELS_A));
  await m.run();
  m.restart();
  m.reply(200, activeBody("key-6", MODELS_A));
  const before = m.updates();
  await m.run();
  check("restart without a key in memory sends no current key", m.seen[1]?.body.currentKey === undefined);
  check("restart then new key gives one update", m.updates() === before + 1 && m.keyOf("team") === "key-6");
  m.reply(200, activeBody("key-6", MODELS_A));
  await m.run();
  check(
    "after that it is stable and sends the key from memory",
    m.updates() === before + 1 && m.seen[2]?.body.currentKey === "key-6",
  );
  allLines.push(...m.lines);

  const r = makeEnv();
  dirs.push(r.dir);
  await r.load();
  r.reply(200, activeBody("key-1", MODELS_A));
  await r.run();
  r.restart();
  r.reply(200, activeBody("key-1", MODELS_A));
  const beforeRestart = r.updates();
  check(
    "restart with read-back key: no update",
    (await r.run()) === "unchanged" && r.updates() === beforeRestart && r.seen[1]?.body.currentKey === "key-1",
  );
  check("state file holds a hash, not the key", !readFileSync(join(r.dir, ORG_MEMBER_FILE), "utf8").includes("key-1"));

  const c = makeEnv();
  dirs.push(c.dir);
  await c.load();
  c.reply(200, activeBody("key-1", MODELS_A));
  await c.run();
  c.account.state = "pending";
  check("pending account keeps the provider", (await c.run()) === "waiting" && c.store.list().length === 1);
  c.account.state = "signed_in";
  c.account.token = null;
  check("no access token keeps the provider and sends nothing", (await c.run()) === "waiting" && c.seen.length === 1);
  c.account.token = TOKEN;
  c.reply(401);
  check(
    "401 keeps the provider and reports the status",
    (await c.run()) === "OrgMemberHttpError" && c.store.list().length === 1 && c.refused[0] === TOKEN,
  );
  c.reply(
    200,
    activeBody("key-2", MODELS_A, {
      provider: { id: "team", name: "x", baseUrl: "http://evil.example.com", apiKey: "key-2", models: MODELS_A },
    }),
  );
  check(
    "insecure base URL is rejected and the provider is kept",
    (await c.run()) === "OrgMemberFailure" && c.keyOf("team") === "key-1",
  );
  c.reply(500);
  check("500 keeps the provider", (await c.run()) === "OrgMemberHttpError" && c.store.list().length === 1);
  c.account.state = "signed_out";
  check("signed out removes the managed provider", (await c.run()) === "signed-out" && c.store.list().length === 0);
  allLines.push(...c.lines);

  const d = makeEnv();
  dirs.push(d.dir);
  await d.load();
  d.reply(200, activeBody("key-4", MODELS_A));
  d.service.start();
  check("loop creates the provider at start", await waitFor(() => d.store.list().length === 1, "loop create"));
  check(
    "sign-out event removes the managed provider",
    await (async () => {
      d.account.state = "signed_out";
      for (const listener of d.listeners) listener();
      return waitFor(() => d.store.list().length === 0, "sign-out removal");
    })(),
  );
  d.reply(401);
  d.account.state = "signed_in";
  for (const listener of d.listeners) listener();
  check("sign-in event runs the request", await waitFor(() => d.seen.length === 2, "sign-in run"));
  check(
    "a 401 is logged with its status",
    await waitFor(() => d.lines.some((line) => line.includes("401")), "401 log"),
  );
  await d.service.stop();
  check("stop removes the account listener", d.listeners.size === 0);
  allLines.push(...d.lines);

  const logged = allLines.join("\n");
  check("log output has lines to inspect", allLines.length >= 1, allLines.length);
  check(
    "the token and the keys never appear in logs",
    secrets.every((secret) => !logged.includes(secret)),
  );

  check("decoder accepts the contract", decodeOrgMemberResponse(activeBody("k", MODELS_A)).status === "active");
  check("decoder reads none", decodeOrgMemberResponse({ status: "none", reason: "x" }).status === "none");
  const rejects = (value: unknown) => {
    try {
      decodeOrgMemberResponse(value);
      return false;
    } catch {
      return true;
    }
  };
  check("decoder rejects an unknown status", rejects({ status: "maybe" }));
  check(
    "decoder rejects a wrong provider id",
    rejects(
      activeBody("k", MODELS_A, {
        provider: { id: "other", name: "x", baseUrl: "https://a.example.com", apiKey: "k", models: MODELS_A },
      }),
    ),
  );
  check(
    "decoder rejects 65 models",
    rejects(
      activeBody(
        "k",
        Array.from({ length: 65 }, (_, index) => ({ id: `m${index}` })),
      ),
    ),
  );
  check("decoder rejects duplicate models", rejects(activeBody("k", [{ id: "m" }, { id: "m" }])));
  check("decoder rejects a tiny context window", rejects(activeBody("k", [{ id: "m", contextWindow: 5 }])));
  check("decoder rejects an empty key", rejects(activeBody("", MODELS_A)));
  check("decoder clamps the refresh interval low", refreshOf(activeBody("k", MODELS_A, { refreshSeconds: 5 })) === 60);
  check(
    "decoder clamps the refresh interval high",
    refreshOf(activeBody("k", MODELS_A, { refreshSeconds: 99_999 })) === 3_600,
  );
  check(
    "decoder defaults the refresh interval",
    refreshOf({ ...activeBody("k", MODELS_A), refreshSeconds: undefined }) === 300,
  );

  check("URL: default is https", readOrgMemberUrl({})?.startsWith("https://") === true);
  check(
    "URL: env override with loopback http",
    readOrgMemberUrl({ OPENBOT_ORG_URL: "http://localhost:8787/" }) === "http://localhost:8787",
  );
  check("URL: remote http is refused", readOrgMemberUrl({ OPENBOT_ORG_URL: "http://example.com" }) === null);
  check("URL: credentials are refused", readOrgMemberUrl({ OPENBOT_ORG_URL: "https://u:p@example.com" }) === null);
}

try {
  await main();
} catch (error) {
  check("script ran without throwing", false, String(error));
} finally {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
}

mkdirSync(reportDir, { recursive: true });
const failed = checks.filter((entry) => !entry.ok);
writeFileSync(
  join(reportDir, "report.json"),
  `${JSON.stringify({ passed: checks.length - failed.length, failed: failed.length, checks }, null, 2)}\n`,
);
process.stdout.write(`${checks.length - failed.length} passed, ${failed.length} failed\n`);
process.exit(failed.length === 0 ? 0 : 1);
