import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentService } from "../backend/agent-service";
import { runCauseEffect } from "../backend/effect-boundary";
import type { OpenBizMember, OpenBizRole } from "../backend/openbiz/contract";
import { OPENBIZ_SYSTEM_ACTOR, type StopScope } from "../backend/openbiz/policy";
import { installOpenBizRuntime } from "../backend/openbiz/runtime";
import { createOpenBizRuntime, type OpenBizService } from "../backend/openbiz/service";
import {
  OPENBIZ_DASHBOARD_DEFAULT_PORT,
  type OpenBizDashboard,
  type OpenBizDashboardLogger,
  startOpenBizDashboard,
} from "./openbiz-dashboard";

export const OPENBIZ_LOCAL_OWNER: OpenBizMember = { id: "local-owner", role: "owner", name: "Owner" };

export interface OpenBizHostMember {
  readonly id: string;
  readonly role: OpenBizRole;
  readonly name: string | null;
  readonly username?: string;
}

export interface OpenBizHostAgent {
  readonly id: string;
  readonly name: string;
}

export interface OpenBizAgentCallbacks {
  readonly restoreSideUsage?: () => void;
  readonly agents: () => readonly OpenBizHostAgent[];
  readonly interruptAgent: (agentId: string) => Promise<void>;
  readonly interruptAll: () => Promise<void>;
  readonly resume: (agentIds?: readonly string[]) => void;
}

export interface OpenBizHostOptions extends OpenBizAgentCallbacks {
  readonly userDataPath: string;
  readonly members: () => readonly OpenBizHostMember[];
  readonly logger: OpenBizDashboardLogger;
  readonly dashboardPort?: number;
  readonly allowDemoSeed?: boolean;
  readonly createInvite?: ((role: "admin" | "member") => Promise<string>) | undefined;
  readonly now?: () => Date;
}

export interface OpenBizHost {
  readonly service: OpenBizService;
  readonly dashboardUrl: string | null;
  readonly tokenPath: string | null;
  close(): Promise<void>;
}

export interface OpenBizHostControls {
  readonly service: OpenBizService;
  readonly actor: () => OpenBizMember;
  readonly refresh: () => void;
  readonly stopSet: (scope: StopScope, targetId: string | null) => Promise<void>;
  readonly policyChanged: () => void;
  readonly dashboardUrl: string | null;
}

let currentControls: OpenBizHostControls | null = null;

export function openBizHostControls(): OpenBizHostControls | null {
  return currentControls;
}

export function openBizAgentCallbacks(agentService: AgentService): OpenBizAgentCallbacks {
  return {
    restoreSideUsage: () => agentService.openBizRestoreSideUsage(),
    agents: () => agentService.listAgents().map((agent) => ({ id: agent.id, name: agent.name })),
    interruptAgent: async (agentId) => {
      const turns = agentService.openBizActiveTurns().filter((turn) => turn.agentId === agentId);
      await Promise.all(turns.map((turn) => runCauseEffect(agentService.interrupt(turn.agentId, turn.turnId))));
    },
    interruptAll: () => runCauseEffect(agentService.interruptAll()),
    resume: (agentIds) => agentService.openBizResume(agentIds),
  };
}

function dashboardPort(options: OpenBizHostOptions): number | null {
  if (options.dashboardPort !== undefined) return options.dashboardPort;
  const configured = process.env.OPENBIZ_DASHBOARD_PORT;
  if (configured === undefined || configured.trim() === "") return OPENBIZ_DASHBOARD_DEFAULT_PORT;
  const port = Number(configured);
  return Number.isInteger(port) && port > 0 && port < 65_536 ? port : null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

export async function startOpenBizHost(options: OpenBizHostOptions): Promise<OpenBizHost> {
  const stateDirectory = join(options.userDataPath, "openbiz");
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  const service = createOpenBizRuntime({
    databasePath: join(stateDirectory, "openbiz.db"),
    ...(options.now ? { now: options.now } : {}),
  });
  installOpenBizRuntime(service);
  const { logger } = options;

  const mirror = (): void => {
    const members = options.members();
    for (const member of members) {
      const name = member.name ?? member.username ?? null;
      service.policy.upsertMember(
        name === null ? { id: member.id, role: member.role } : { id: member.id, role: member.role, name },
        OPENBIZ_SYSTEM_ACTOR,
      );
    }
    if (members.length === 0) service.policy.upsertMember(OPENBIZ_LOCAL_OWNER, OPENBIZ_SYSTEM_ACTOR);
    for (const agent of options.agents()) service.policy.registerAgent(agent.id, agent.name, OPENBIZ_SYSTEM_ACTOR);
  };

  const actor = (): OpenBizMember => {
    const owner = options.members().find((member) => member.role === "owner");
    return owner ? { id: owner.id, role: "owner" } : { id: OPENBIZ_LOCAL_OWNER.id, role: "owner" };
  };

  const interruptAgents = async (agentIds: ReadonlySet<string>): Promise<void> => {
    await Promise.all(
      [...agentIds].map((agentId) =>
        options.interruptAgent(agentId).catch((error: unknown) => {
          logger.warn(`OpenBiz could not interrupt agent ${agentId}: ${errorText(error)}`);
        }),
      ),
    );
  };

  const stopSet = async (scope: StopScope, targetId: string | null): Promise<void> => {
    if (scope === "all") {
      await options.interruptAll().catch((error: unknown) => {
        logger.warn(`OpenBiz could not interrupt all agents: ${errorText(error)}`);
      });
      return;
    }
    if (targetId === null) return;
    if (scope === "agent") {
      await interruptAgents(new Set([targetId]));
      return;
    }
    const affected = new Set(
      service.policy
        .listAgents()
        .filter((agent) => agent.ownerMemberId === targetId)
        .map((agent) => agent.agentId),
    );
    for (const run of service.usage.liveRuns()) if (run.memberId === targetId) affected.add(run.agentId);
    await interruptAgents(affected);
  };

  const policyChanged = (): void => {
    try {
      options.resume();
    } catch (error) {
      logger.warn(`OpenBiz could not resume held work: ${errorText(error)}`);
    }
  };

  mirror();

  try {
    options.restoreSideUsage?.();
  } catch {
    logger.warn("OpenBiz could not reconcile today's background usage.");
  }

  const port = dashboardPort(options);
  let dashboard: OpenBizDashboard | null = null;
  if (port === null) {
    logger.error("OpenBiz dashboard did not start: OPENBIZ_DASHBOARD_PORT is not a valid port number.");
  } else {
    dashboard = await startOpenBizDashboard({
      service,
      stateDirectory,
      port,
      allowDemoSeed: options.allowDemoSeed ?? process.env.OPENBIZ_ALLOW_DEMO_SEED === "1",
      hooks: { actor, refresh: mirror, stopSet, policyChanged, createInvite: options.createInvite },
      logger,
    });
  }

  const controls: OpenBizHostControls = {
    service,
    actor,
    refresh: mirror,
    stopSet,
    policyChanged,
    dashboardUrl: dashboard?.url ?? null,
  };
  currentControls = controls;

  let closed = false;
  return {
    service,
    dashboardUrl: dashboard?.url ?? null,
    tokenPath: dashboard?.tokenPath ?? null,
    close: async () => {
      if (closed) return;
      closed = true;
      if (currentControls === controls) currentControls = null;
      await dashboard?.close();
      installOpenBizRuntime(null);
      service.close();
    },
  };
}
