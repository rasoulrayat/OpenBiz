import { createHash, randomUUID } from "node:crypto";
import { hostname } from "node:os";
import type { CustomProviderSummary, SaveCustomProviderInput, UpdateCustomProviderInput } from "@openbot/contracts/ipc";
import { createOpenBotLogger, type Logger } from "@openbot/logging";
import { Effect, Fiber, Schema, Semaphore } from "effect";
import { DEFAULT_ORG_URL } from "./org-defaults";
import type { OrgMemberAccount } from "./org-member-account";
import {
  decodeOrgMemberResponse,
  ORG_MEMBER_DEFAULT_REFRESH_SECONDS,
  ORG_MEMBER_FALLBACK_PROVIDER_ID,
  ORG_MEMBER_PATH,
  ORG_MEMBER_PROVIDER_ID,
  type OrgMemberProvision,
} from "./org-member-contract";
import type { OrgMemberState, OrgMemberStateStore } from "./org-member-state";

const REQUEST_TIMEOUT_MS = 15_000;
const DEVICE_NAME_LIMIT = 100;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export class OrgMemberHttpError extends Schema.TaggedError<OrgMemberHttpError>()("OrgMemberHttpError", {
  status: Schema.Number,
}) {}

export class OrgMemberFailure extends Schema.TaggedError<OrgMemberFailure>()("OrgMemberFailure", {
  cause: Schema.Defect(),
}) {}

export type OrgMemberFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OrgMemberProviders {
  list(): readonly CustomProviderSummary[];
  apiKey?(id: string): string | null;
  save(input: SaveCustomProviderInput): Effect.Effect<unknown, unknown>;
  update(input: UpdateCustomProviderInput): Effect.Effect<unknown, unknown>;
  remove(id: string): Effect.Effect<unknown, unknown>;
}

export interface OrgMemberDependencies {
  url: string;
  fetch: OrgMemberFetch;
  account: OrgMemberAccount;
  providers: OrgMemberProviders;
  state: OrgMemberStateStore;
  newId?: () => string;
  deviceName?: () => string;
  logger?: Logger;
}

export type OrgMemberOutcome = "waiting" | "signed-out" | "none" | "created" | "updated" | "unchanged";

export function readOrgMemberUrl(env: Readonly<Record<string, string | undefined>>): string | null {
  const rawUrl = env.OPENBOT_ORG_URL?.trim() || DEFAULT_ORG_URL;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const secure = parsed.protocol === "https:";
  const loopback = parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname);
  if (!secure && !loopback) return null;
  if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

const failure = (cause: unknown) => new OrgMemberFailure({ cause });

const fingerprintOf = ({ provider }: OrgMemberProvision) =>
  createHash("sha256")
    .update(JSON.stringify([provider.apiKey, provider.baseUrl, provider.name, provider.models]))
    .digest("hex");

export interface OrgMemberProvider {
  readonly runOnce: Effect.Effect<OrgMemberOutcome, OrgMemberHttpError | OrgMemberFailure>;
  readonly start: () => void;
  readonly stop: () => Promise<void>;
}

export function createOrgMemberProvider(deps: OrgMemberDependencies): OrgMemberProvider {
  const logger = deps.logger ?? createOpenBotLogger("org-member");
  const newId = deps.newId ?? randomUUID;
  const deviceName = deps.deviceName ?? hostname;
  const gate = Semaphore.makeUnsafe(1);
  let current: OrgMemberState | null = null;
  let appliedKey: string | null = null;
  let refreshMs = ORG_MEMBER_DEFAULT_REFRESH_SECONDS * 1000;

  const loadState = Effect.gen(function* () {
    if (current) return current;
    const saved = yield* deps.state.load.pipe(Effect.mapError(failure));
    const state = saved ?? {
      deviceId: newId(),
      managedProviderId: null,
      orgId: null,
      lastModelsFingerprint: null,
    };
    if (!saved) yield* deps.state.save(state).pipe(Effect.mapError(failure));
    current = state;
    return state;
  });

  const saveState = (change: Partial<Omit<OrgMemberState, "deviceId">>) =>
    Effect.gen(function* () {
      const state = { ...(yield* loadState), ...change };
      yield* deps.state.save(state).pipe(Effect.mapError(failure));
      current = state;
    });

  const provision = (token: string, deviceId: string, currentKey: string | null) =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await deps.fetch(`${deps.url}${ORG_MEMBER_PATH}`, {
          method: "POST",
          redirect: "error",
          headers: {
            accept: "application/json",
            authorization: `Bearer ${token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            deviceId,
            deviceName: deviceName().slice(0, DEVICE_NAME_LIMIT),
            ...(currentKey ? { currentKey } : {}),
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new OrgMemberHttpError({ status: response.status });
        }
        return decodeOrgMemberResponse(await response.json());
      },
      catch: (cause) => (cause instanceof OrgMemberHttpError ? cause : failure(cause)),
    });

  const removeManaged = Effect.gen(function* () {
    const state = yield* loadState;
    const id = state.managedProviderId;
    if (!id) return;
    appliedKey = null;
    if (deps.providers.list().some((provider) => provider.id === id))
      yield* deps.providers.remove(id).pipe(Effect.mapError(failure));
    yield* saveState({ managedProviderId: null, orgId: null, lastModelsFingerprint: null });
  });

  const apply = (active: OrgMemberProvision) =>
    Effect.gen(function* () {
      const state = yield* loadState;
      const { provider } = active;
      const fingerprint = fingerprintOf(active);
      const saved = deps.providers.list();
      const existing = state.managedProviderId
        ? saved.find((candidate) => candidate.id === state.managedProviderId)
        : undefined;
      if (existing) {
        appliedKey = provider.apiKey;
        if (fingerprint === state.lastModelsFingerprint && state.orgId === active.org.id) return "unchanged" as const;
        yield* deps.providers
          .update({
            id: existing.id,
            name: provider.name,
            baseUrl: provider.baseUrl,
            models: [...provider.models],
            apiKey: provider.apiKey,
          })
          .pipe(Effect.mapError(failure));
        yield* saveState({ orgId: active.org.id, lastModelsFingerprint: fingerprint });
        return "updated" as const;
      }
      const taken = new Set(saved.map((candidate) => candidate.id));
      const id = [ORG_MEMBER_PROVIDER_ID, ORG_MEMBER_FALLBACK_PROVIDER_ID].find((candidate) => !taken.has(candidate));
      if (!id) return yield* failure(new Error("No free provider id."));
      yield* deps.providers
        .save({
          id,
          name: provider.name,
          baseUrl: provider.baseUrl,
          apiKey: provider.apiKey,
          models: [...provider.models],
          headers: [],
          harness: "opencode",
        })
        .pipe(Effect.mapError(failure));
      appliedKey = provider.apiKey;
      yield* saveState({ managedProviderId: id, orgId: active.org.id, lastModelsFingerprint: fingerprint });
      return "created" as const;
    });

  const runOnce = Effect.gen(function* () {
    const status = deps.account.status();
    if (status === "pending") return "waiting" as const;
    if (status === "signed_out") {
      yield* removeManaged;
      return "signed-out" as const;
    }
    const token = yield* deps.account.accessToken();
    if (token === null) return "waiting" as const;
    const state = yield* loadState;
    const managed = state.managedProviderId;
    const known =
      managed && deps.providers.list().some((candidate) => candidate.id === managed)
        ? (deps.providers.apiKey?.(managed) ?? appliedKey)
        : null;
    const response = yield* provision(token, state.deviceId, known).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (error._tag === "OrgMemberHttpError" && error.status === 401) deps.account.refused(token);
        }),
      ),
    );
    if (response.status === "none") {
      yield* removeManaged;
      return "none" as const;
    }
    refreshMs = response.refreshSeconds * 1000;
    return yield* apply(response);
  });

  const guarded = gate.withPermit(Effect.suspend(() => runOnce));
  const tick = guarded.pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn(
          error._tag === "OrgMemberHttpError"
            ? `The team model request was refused with status ${error.status}.`
            : "The team model update failed; it retries on the next tick.",
        ),
      ),
    ),
  );

  let loop: Fiber.Fiber<never> | null = null;
  let unsubscribe: (() => void) | null = null;
  const woken = new Set<Fiber.Fiber<unknown>>();

  return {
    runOnce: guarded,
    start: () => {
      if (loop) return;
      loop = Effect.runFork(Effect.forever(tick.pipe(Effect.andThen(Effect.suspend(() => Effect.sleep(refreshMs))))));
      let seen = `${deps.account.status()}:${deps.account.accountId()}`;
      unsubscribe = deps.account.subscribe(() => {
        const next = `${deps.account.status()}:${deps.account.accountId()}`;
        if (next === seen) return;
        seen = next;
        const fiber = Effect.runFork(tick);
        woken.add(fiber);
        fiber.addObserver(() => woken.delete(fiber));
      });
    },
    stop: async () => {
      unsubscribe?.();
      unsubscribe = null;
      const running = loop;
      loop = null;
      const fibers = [...woken];
      woken.clear();
      await Effect.runPromise(
        Effect.forEach([...(running ? [running] : []), ...fibers], (fiber) => Fiber.interrupt(fiber)),
      );
    },
  };
}

export function startOrgMemberProvider(
  options: Omit<OrgMemberDependencies, "url"> & { env: Readonly<Record<string, string | undefined>> },
): OrgMemberProvider | null {
  const { env, ...rest } = options;
  const url = readOrgMemberUrl(env);
  if (!url) return null;
  const service = createOrgMemberProvider({ ...rest, url });
  service.start();
  return service;
}
