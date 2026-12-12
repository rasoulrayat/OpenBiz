import type {
  OpenBizAccessCellDto,
  OpenBizAgentDto,
  OpenBizLimitDto,
  OpenBizMemberDto,
  OpenBizSnapshotDto,
  OpenBizTokenGroupDto,
  OpenBizUsageGroupDto,
} from "@openbot/contracts/ipc";
import { Alert, AlertContent, AlertDescription, Button, ItemGroup, SettingsSection } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";
import type { ServerSettingsSectionHost } from "../servers/server-settings-section";
import { openBizPort, type OpenBizPort } from "./openbiz-port";

// Plain English on purpose: these strings belong to OpenBiz, like the
// dashboard page text in src/main/openbiz-dashboard-page.ts. Keep them in sync.
const TEXT = {
  loading: "Loading…",
  loadFailed: "The OpenBiz control room could not load.",
  notRunning: "OpenBiz is not running on this computer.",
  refresh: "Refresh",
  openPage: "Open the dashboard page",
  updated: "Updated",
  stopTitle: "Stop switch",
  stopHelp: "A stop ends the work that is running now and holds new work until you clear it.",
  stopAll: "Stop everything",
  stopAllConfirm: "Stop every agent for every user now?",
  stopUser: "Stop one user",
  stopAgent: "Stop one agent",
  reasonLabel: "Reason (optional)",
  activeStops: "Active stops",
  noStops: "Nothing is stopped. All agents can work.",
  clear: "Clear",
  stopEverything: "Everything",
  stopOfUser: "User",
  stopOfAgent: "Agent",
  accessTitle: "Who may use which agent",
  accessHelp:
    "Tick a user's box to let that user use the agent. Owners and admins always have access. A user only shares an agent with its owner.",
  user: "User",
  agent: "Agent",
  always: "always",
  actsForTitle: "Whose data each agent sees",
  actsForHelp:
    "Changing the owner clears user access. Use a separate agent for each rep. Existing chat history stays with the agent.",
  actsFor: "Acts for",
  nobody: "Nobody",
  limitsTitle: "Limits",
  limitsHelp:
    "Leave a box empty for no limit. Each number shows what is used today. Days start at midnight UTC.",
  everyone: "Everyone (default)",
  runsPerDay: "Runs per day",
  parallelRuns: "Agents at once",
  dailySpend: "Daily spend (USD)",
  usedToday: "today",
  save: "Save",
  liveTitle: "Live runs",
  noLive: "No agent is working now.",
  started: "Started",
  model: "Model",
  spendTitle: "Spend today",
  perUser: "Per user",
  perAgent: "Per agent",
  perModel: "Per model",
  runs: "Runs",
  inputTokens: "Input tokens",
  outputTokens: "Output tokens",
  cachedTokens: "Cached tokens",
  cost: "Cost (USD)",
  total: "Total today",
  noPrice: "no price: cost counts as $0",
  nothingYet: "Nothing yet today.",
  unknownModel: "(unknown model)",
  unknownUser: "(no user)",
  pricesTitle: "Model prices",
  pricesHelp:
    "For your own or local model servers, enter the price per one million tokens. Models without a price count as $0.",
  inputPrice: "Input $ / 1M",
  outputPrice: "Output $ / 1M",
  cachedPrice: "Cached input $ / 1M",
  newModel: "Model name",
  addPrice: "Add price",
  approvalsTitle: "Waiting approvals",
  approvalsHelp: "Agents can only propose changes to deals. Nothing changes until someone approves it here.",
  noApprovals: "No changes wait for you.",
  deal: "Deal",
  change: "Change",
  reason: "Reason",
  proposedBy: "Proposed by",
  forUser: "For",
  approve: "Approve",
  reject: "Reject",
  logTitle: "Log",
  logHelp: "The latest 200 entries. Entries cannot be changed or removed.",
  filter: "Filter",
  chainOk: "The log is complete and unchanged.",
  chainBroken: "Warning: the log was changed or damaged. First bad entry:",
  time: "Time",
  who: "Who",
  action: "Action",
  target: "Target",
  decision: "Decision",
  details: "Details",
  roleOwner: "owner",
  roleAdmin: "admin",
  roleMember: "member",
} as const;

function usd(value: number): string {
  return `$${Number(value || 0).toFixed(value > 0 && value < 0.01 ? 4 : 2)}`;
}

function whole(value: number): string {
  return Number(value || 0).toLocaleString("en-US");
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function roleText(role: string): string {
  return role === "owner" ? TEXT.roleOwner : role === "admin" ? TEXT.roleAdmin : TEXT.roleMember;
}

function isManager(member: OpenBizMemberDto): boolean {
  return member.role === "owner" || member.role === "admin";
}

export interface ServerOpenBizDashboardSection {
  available: () => boolean;
  Panel: () => JSX.Element;
  resetForServer(): void;
}

export function createServerOpenBizDashboardSection(
  host: ServerSettingsSectionHost,
  visible: () => boolean,
): ServerOpenBizDashboardSection {
  const { props, local } = host;
  const [snapshot, setSnapshot] = createSignal<OpenBizSnapshotDto | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [logFilter, setLogFilter] = createSignal("");
  let generation = 0;

  const available = () => local() && openBizPort() !== null;

  async function load(): Promise<void> {
    const port = openBizPort();
    if (!port) return;
    const current = ++generation;
    try {
      const next = await port.snapshot();
      if (current !== generation) return;
      setSnapshot(next);
      setLoadError(null);
    } catch (error) {
      if (current !== generation) return;
      setLoadError(error instanceof Error ? error.message : TEXT.loadFailed);
    }
  }

  createEffect(
    () => (props.open && visible() && available() ? props.server.id : null),
    (serverId) => {
      if (serverId) untrack(() => void load());
    },
  );

  async function act(key: string, action: (port: OpenBizPort) => Promise<unknown>): Promise<void> {
    const port = openBizPort();
    if (!port) return;
    await host.run(key, async () => {
      await action(port);
      await load();
    });
  }

  function memberName(snap: OpenBizSnapshotDto, id: string | null): string {
    if (id === null) return TEXT.unknownUser;
    const member = snap.members.find((item) => item.id === id);
    return member && member.name ? member.name : id;
  }

  function agentName(snap: OpenBizSnapshotDto, id: string): string {
    const agent = snap.agents.find((item) => item.agentId === id);
    return agent && agent.displayName ? agent.displayName : id;
  }

  function openDashboard(url: string): void {
    window.open(url, "_blank", "noopener");
  }

  function StopBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const [reason, setReason] = createSignal("");
    const [userId, setUserId] = createSignal("");
    const [agentId, setAgentId] = createSignal("");
    return (
      <div class="openbiz-block">
        <div class="openbiz-row">
          <Button
            type="button"
            variant="destructive"
            disabled={host.busy() !== null}
            onClick={() => {
              if (window.confirm(TEXT.stopAllConfirm))
                void act("openbiz-stop-all", (port) => port.setStop({ scope: "all", targetId: null, reason: reason() }));
            }}
          >
            {TEXT.stopAll}
          </Button>
          <label class="openbiz-field">
            {TEXT.reasonLabel}
            <input
              class="openbiz-input"
              type="text"
              maxlength={500}
              value={reason()}
              onInput={(event) => setReason(event.currentTarget.value)}
            />
          </label>
        </div>
        <div class="openbiz-row">
          <select class="openbiz-select" aria-label={TEXT.user} onChange={(event) => setUserId(event.currentTarget.value)}>
            <For each={props.snap.members}>{(member) => <option value={member.id}>{memberName(props.snap, member.id)}</option>}</For>
          </select>
          <Button
            type="button"
            disabled={host.busy() !== null || props.snap.members.length === 0}
            onClick={() =>
              void act("openbiz-stop-user", (port) =>
                port.setStop({ scope: "member", targetId: userId() || props.snap.members[0]?.id || null, reason: reason() }),
              )
            }
          >
            {TEXT.stopUser}
          </Button>
          <select class="openbiz-select" aria-label={TEXT.agent} onChange={(event) => setAgentId(event.currentTarget.value)}>
            <For each={props.snap.agents}>{(agent) => <option value={agent.agentId}>{agentName(props.snap, agent.agentId)}</option>}</For>
          </select>
          <Button
            type="button"
            disabled={host.busy() !== null || props.snap.agents.length === 0}
            onClick={() =>
              void act("openbiz-stop-agent", (port) =>
                port.setStop({ scope: "agent", targetId: agentId() || props.snap.agents[0]?.agentId || null, reason: reason() }),
              )
            }
          >
            {TEXT.stopAgent}
          </Button>
        </div>
        <h4 class="openbiz-subtitle">{TEXT.activeStops}</h4>
        <Show
          when={props.snap.stops.length > 0}
          fallback={<p class="openbiz-muted">{TEXT.noStops}</p>}
        >
          <table class="openbiz-table">
            <thead>
              <tr>
                <th>{`${TEXT.stopEverything} / ${TEXT.user} / ${TEXT.agent}`}</th>
                <th>{TEXT.reason}</th>
                <th>{TEXT.who}</th>
                <th>{TEXT.time}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={props.snap.stops}>
                {(stop) => (
                  <tr class="openbiz-stopped">
                    <td>
                      {stop.scope === "all"
                        ? TEXT.stopEverything
                        : stop.scope === "member"
                          ? `${TEXT.stopOfUser}: ${memberName(props.snap, stop.targetId)}`
                          : `${TEXT.stopOfAgent}: ${agentName(props.snap, stop.targetId ?? "")}`}
                    </td>
                    <td>{stop.reason}</td>
                    <td>{memberName(props.snap, stop.setBy)}</td>
                    <td>{when(stop.setAt)}</td>
                    <td>
                      <Button
                        type="button"
                        size="sm"
                        disabled={host.busy() !== null}
                        onClick={() =>
                          void act("openbiz-clear-stop", (port) => port.clearStop({ scope: stop.scope, targetId: stop.targetId }))
                        }
                      >
                        {TEXT.clear}
                      </Button>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </div>
    );
  }

  function AccessBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const cellFor = (member: OpenBizMemberDto, agent: OpenBizAgentDto): OpenBizAccessCellDto | undefined =>
      props.snap.accessGrid.find((cell) => cell.memberId === member.id && cell.agentId === agent.agentId);
    return (
      <div class="openbiz-block">
        <table class="openbiz-table">
          <thead>
            <tr>
              <th>{TEXT.user}</th>
              <For each={props.snap.agents}>{(agent) => <th>{agentName(props.snap, agent.agentId)}</th>}</For>
            </tr>
          </thead>
          <tbody>
            <For each={props.snap.members}>
              {(member) => (
                <tr>
                  <td>{`${memberName(props.snap, member.id)} (${roleText(member.role)})`}</td>
                  <For each={props.snap.agents}>
                    {(agent) => {
                      const cell = cellFor(member, agent);
                      if (isManager(member)) return <td class="openbiz-muted">✓ {TEXT.always}</td>;
                      if (cell?.reason === "owner_mismatch") return <td class="openbiz-muted">—</td>;
                      return (
                        <td>
                          <input
                            type="checkbox"
                            checked={Boolean(cell && cell.allowed)}
                            disabled={host.busy() !== null}
                            aria-label={`${memberName(props.snap, member.id)} / ${agentName(props.snap, agent.agentId)}`}
                            onChange={(event) =>
                              void act("openbiz-access", (port) =>
                                port.setAccess({ memberId: member.id, agentId: agent.agentId, allowed: event.currentTarget.checked }),
                              )
                            }
                          />
                        </td>
                      );
                    }}
                  </For>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <h4 class="openbiz-subtitle">{TEXT.actsForTitle}</h4>
        <p class="openbiz-muted">{TEXT.actsForHelp}</p>
        <table class="openbiz-table">
          <thead>
            <tr>
              <th>{TEXT.agent}</th>
              <th>{TEXT.actsFor}</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.snap.agents}>
              {(agent) => (
                <tr>
                  <td>{agentName(props.snap, agent.agentId)}</td>
                  <td>
                    <select
                      class="openbiz-select"
                      aria-label={`${TEXT.actsFor} ${agentName(props.snap, agent.agentId)}`}
                      disabled={host.busy() !== null}
                      onChange={(event) =>
                        void act("openbiz-owner", (port) =>
                          port.setOwner({ agentId: agent.agentId, memberId: event.currentTarget.value || null }),
                        )
                      }
                    >
                      <option value="" selected={agent.ownerMemberId === null}>
                        {TEXT.nobody}
                      </option>
                      <For each={props.snap.members}>
                        {(member) => (
                          <option value={member.id} selected={member.id === agent.ownerMemberId}>
                            {`${memberName(props.snap, member.id)} (${roleText(member.role)})`}
                          </option>
                        )}
                      </For>
                    </select>
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    );
  }

  function LimitRow(props: {
    snap: OpenBizSnapshotDto;
    scope: "default" | "agent" | "member";
    targetId: string | null;
    record: OpenBizLimitDto | null;
  }): JSX.Element {
    const record = props.record;
    const [runs, setRuns] = createSignal(record?.runsPerDay === null || record?.runsPerDay === undefined ? "" : String(record.runsPerDay));
    const [parallel, setParallel] = createSignal(record?.parallelRuns === null || record?.parallelRuns === undefined ? "" : String(record.parallelRuns));
    const [spend, setSpend] = createSignal(record?.dailySpendUsd === null || record?.dailySpendUsd === undefined ? "" : String(record.dailySpendUsd));
    const scope = props.scope;
    const targetId = props.targetId;
    const label =
      scope === "default"
        ? TEXT.everyone
        : scope === "member"
          ? `${TEXT.user}: ${memberName(props.snap, targetId)}`
          : `${TEXT.agent}: ${agentName(props.snap, targetId ?? "")}`;
    const usage = scope === "member" ? props.snap.spendToday.byMember : scope === "agent" ? props.snap.spendToday.byAgent : null;
    const used = scope === "default" ? null : (usage?.find((group) => group.key === targetId) ?? null);
    const read = (value: string): number | null => (value.trim() === "" ? null : Number(value));
    return (
      <tr>
        <td>{label}</td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="1" value={runs()} onInput={(event) => setRuns(event.currentTarget.value)} />
          {used ? <span class="openbiz-muted"> {whole(used.runs)} {TEXT.usedToday}</span> : null}
        </td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="1" value={parallel()} onInput={(event) => setParallel(event.currentTarget.value)} />
          {used ? <span class="openbiz-muted"> {whole(used.liveRuns)} {TEXT.usedToday}</span> : null}
        </td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="0.01" value={spend()} onInput={(event) => setSpend(event.currentTarget.value)} />
          {used ? <span class="openbiz-muted"> {usd(used.costUsd)} {TEXT.usedToday}</span> : null}
        </td>
        <td>
          <Button
            type="button"
            size="sm"
            disabled={host.busy() !== null}
            onClick={() =>
              void act("openbiz-limits", (port) =>
                port.setLimits({ scope, targetId, runsPerDay: read(runs()), parallelRuns: read(parallel()), dailySpendUsd: read(spend()) }),
              )
            }
          >
            {TEXT.save}
          </Button>
        </td>
      </tr>
    );
  }

  function LimitsBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const find = (scope: "default" | "agent" | "member", targetId: string | null) =>
      props.snap.limits.find((item) => item.scope === scope && (item.targetId ?? null) === targetId) ?? null;
    const defaults = find("default", null);
    return (
      <div class="openbiz-block">
        <table class="openbiz-table">
          <thead>
            <tr>
              <th />
              <th>{TEXT.runsPerDay}</th>
              <th>{TEXT.parallelRuns}</th>
              <th>{TEXT.dailySpend}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <LimitRow snap={props.snap} scope="default" targetId={null} record={defaults} />
            <For each={props.snap.members}>
              {(member) => <LimitRow snap={props.snap} scope="member" targetId={member.id} record={find("member", member.id)} />}
            </For>
            <For each={props.snap.agents}>
              {(agent) => <LimitRow snap={props.snap} scope="agent" targetId={agent.agentId} record={find("agent", agent.agentId)} />}
            </For>
          </tbody>
        </table>
      </div>
    );
  }

  function spendTable(
    snap: OpenBizSnapshotDto,
    groups: readonly OpenBizUsageGroupDto[],
    tokens: readonly OpenBizTokenGroupDto[],
    kind: "user" | "agent" | "model",
  ): JSX.Element {
    if (groups.length === 0) return <p class="openbiz-muted">{TEXT.nothingYet}</p>;
    const tokenMap = new Map(tokens.map((item) => [item.key, item]));
    const priced = new Set(snap.modelPrices.map((price) => price.model));
    return (
      <table class="openbiz-table">
        <thead>
          <tr>
            <th>{kind === "user" ? TEXT.user : kind === "agent" ? TEXT.agent : TEXT.model}</th>
            <th class="openbiz-num">{TEXT.runs}</th>
            <th class="openbiz-num">{TEXT.inputTokens}</th>
            <th class="openbiz-num">{TEXT.outputTokens}</th>
            <th class="openbiz-num">{TEXT.cachedTokens}</th>
            <th class="openbiz-num">{TEXT.cost}</th>
          </tr>
        </thead>
        <tbody>
          <For each={groups}>
            {(group) => {
              const used = tokenMap.get(group.key) ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
              const name =
                kind === "user" ? memberName(snap, group.key) : kind === "agent" ? agentName(snap, group.key ?? "") : group.key || TEXT.unknownModel;
              const missingPrice =
                group.unpricedRuns > 0 || (kind === "model" && group.key !== null && group.costUsd === 0 && !priced.has(group.key));
              return (
                <tr>
                  <td>
                    {name}
                    {missingPrice ? <span class="openbiz-amber"> {TEXT.noPrice}</span> : null}
                  </td>
                  <td class="openbiz-num">{whole(group.runs)}</td>
                  <td class="openbiz-num">{whole(used.inputTokens)}</td>
                  <td class="openbiz-num">{whole(used.outputTokens)}</td>
                  <td class="openbiz-num">{whole(used.cachedInputTokens)}</td>
                  <td class="openbiz-num">{usd(group.costUsd)}</td>
                </tr>
              );
            }}
          </For>
        </tbody>
      </table>
    );
  }

  function UsageBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const snap = props.snap;
    return (
      <div class="openbiz-block">
        <p>
          <strong>
            {TEXT.total}: {usd(snap.spendToday.totalCostUsd)} · {whole(snap.spendToday.totalRuns)} {TEXT.runs.toLowerCase()}
          </strong>
        </p>
        <h4 class="openbiz-subtitle">{TEXT.liveTitle}</h4>
        <Show when={snap.liveRuns.length > 0} fallback={<p class="openbiz-muted">{TEXT.noLive}</p>}>
          <table class="openbiz-table">
            <thead>
              <tr>
                <th>{TEXT.agent}</th>
                <th>{TEXT.user}</th>
                <th>{TEXT.model}</th>
                <th>{TEXT.started}</th>
              </tr>
            </thead>
            <tbody>
              <For each={snap.liveRuns}>
                {(run) => (
                  <tr>
                    <td>{agentName(snap, run.agentId)}</td>
                    <td>{memberName(snap, run.memberId)}</td>
                    <td>{run.model || TEXT.unknownModel}</td>
                    <td>{when(run.startedAt)}</td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
        <h4 class="openbiz-subtitle">{TEXT.perUser}</h4>
        {spendTable(snap, snap.spendToday.byMember, snap.tokensToday.byMember, "user")}
        <h4 class="openbiz-subtitle">{TEXT.perAgent}</h4>
        {spendTable(snap, snap.spendToday.byAgent, snap.tokensToday.byAgent, "agent")}
        <h4 class="openbiz-subtitle">{TEXT.perModel}</h4>
        {spendTable(snap, snap.spendToday.byModel, snap.tokensToday.byModel, "model")}
      </div>
    );
  }

  function PriceRow(props: { snap: OpenBizSnapshotDto; model: string | null }): JSX.Element {
    const [name, setName] = createSignal(props.model ?? "");
    const price = props.model === null ? null : props.snap.modelPrices.find((item) => item.model === props.model);
    const [input, setInput] = createSignal(price?.inputUsdPerMtok === undefined || price?.inputUsdPerMtok === null ? "" : String(price.inputUsdPerMtok));
    const [output, setOutput] = createSignal(price?.outputUsdPerMtok === undefined || price?.outputUsdPerMtok === null ? "" : String(price.outputUsdPerMtok));
    const [cached, setCached] = createSignal(price?.cachedInputUsdPerMtok === undefined || price?.cachedInputUsdPerMtok === null ? "" : String(price.cachedInputUsdPerMtok));
    const number = (value: string): number => (value.trim() === "" ? 0 : Number(value));
    return (
      <tr>
        <td>
          {props.model === null ? (
            <input class="openbiz-input" type="text" maxlength={200} placeholder={TEXT.newModel} aria-label={TEXT.newModel} value={name()} onInput={(event) => setName(event.currentTarget.value)} />
          ) : (
            props.model
          )}
        </td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="0.0001" value={input()} onInput={(event) => setInput(event.currentTarget.value)} />
        </td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="0.0001" value={output()} onInput={(event) => setOutput(event.currentTarget.value)} />
        </td>
        <td>
          <input class="openbiz-input openbiz-num" type="number" min="0" step="0.0001" value={cached()} onInput={(event) => setCached(event.currentTarget.value)} />
        </td>
        <td>
          <Button
            type="button"
            size="sm"
            disabled={host.busy() !== null}
            onClick={() =>
              void act("openbiz-price", (port) =>
                port.setPrice({
                  model: props.model ?? name(),
                  inputUsdPerMtok: number(input()),
                  outputUsdPerMtok: number(output()),
                  cachedInputUsdPerMtok: cached().trim() === "" ? null : Number(cached()),
                }),
              )
            }
          >
            {props.model === null ? TEXT.addPrice : TEXT.save}
          </Button>
        </td>
      </tr>
    );
  }

  function PricesBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    return (
      <div class="openbiz-block">
        <table class="openbiz-table">
          <thead>
            <tr>
              <th>{TEXT.model}</th>
              <th>{TEXT.inputPrice}</th>
              <th>{TEXT.outputPrice}</th>
              <th>{TEXT.cachedPrice}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={props.snap.modelPrices}>{(price) => <PriceRow snap={props.snap} model={price.model} />}</For>
            <PriceRow snap={props.snap} model={null} />
          </tbody>
        </table>
      </div>
    );
  }

  function ApprovalsBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const snap = props.snap;
    return (
      <div class="openbiz-block">
        <Show when={snap.pendingProposals.length > 0} fallback={<p class="openbiz-muted">{TEXT.noApprovals}</p>}>
          <table class="openbiz-table">
            <thead>
              <tr>
                <th>{TEXT.deal}</th>
                <th>{TEXT.change}</th>
                <th>{TEXT.reason}</th>
                <th>{TEXT.proposedBy}</th>
                <th>{TEXT.forUser}</th>
                <th>{TEXT.time}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <For each={snap.pendingProposals}>
                {(proposal) => (
                  <tr>
                    <td>{proposal.dealId}</td>
                    <td>{`${proposal.field} → ${proposal.newValue}`}</td>
                    <td>{proposal.reason}</td>
                    <td>{agentName(snap, proposal.proposedByAgent)}</td>
                    <td>{memberName(snap, proposal.onBehalfOfMember)}</td>
                    <td>{when(proposal.createdAt)}</td>
                    <td>
                      <div class="openbiz-row">
                        <Button type="button" size="sm" disabled={host.busy() !== null} onClick={() => void act("openbiz-proposal", (port) => port.decideProposal({ proposalId: proposal.id, approve: true }))}>
                          {TEXT.approve}
                        </Button>
                        <Button type="button" size="sm" disabled={host.busy() !== null} onClick={() => void act("openbiz-proposal", (port) => port.decideProposal({ proposalId: proposal.id, approve: false }))}>
                          {TEXT.reject}
                        </Button>
                      </div>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Show>
      </div>
    );
  }

  function LogBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const snap = props.snap;
    const needle = () => logFilter().trim().toLocaleLowerCase();
    const rows = () =>
      snap.audit.filter((row) => {
        const text = needle();
        if (!text) return true;
        const who = `${row.agentId ? agentName(snap, row.agentId) : ""} ${row.memberId ? memberName(snap, row.memberId) : ""} ${row.actorKind}`;
        return [who, row.action, row.target ?? "", row.decision, row.detailJson, row.at].join(" ").toLocaleLowerCase().includes(text);
      });
    return (
      <div class="openbiz-block">
        {snap.chainOk ? (
          <p class="openbiz-ok">{`${TEXT.chainOk} (${whole(snap.chainRows)})`}</p>
        ) : (
          <p class="openbiz-bad">{`${TEXT.chainBroken} #${snap.chainFirstBrokenSeq}`}</p>
        )}
        <div class="openbiz-row">
          <label class="openbiz-field">
            {TEXT.filter}
            <input class="openbiz-input" type="text" value={logFilter()} onInput={(event) => setLogFilter(event.currentTarget.value)} />
          </label>
        </div>
        <table class="openbiz-table">
          <thead>
            <tr>
              <th>{TEXT.time}</th>
              <th>{TEXT.who}</th>
              <th>{TEXT.action}</th>
              <th>{TEXT.target}</th>
              <th>{TEXT.decision}</th>
              <th>{TEXT.details}</th>
            </tr>
          </thead>
          <tbody>
            <For each={rows()}>
              {(row) => (
                <tr>
                  <td>{when(row.at)}</td>
                  <td>{[row.agentId ? agentName(snap, row.agentId) : null, row.memberId ? memberName(snap, row.memberId) : null].filter(Boolean).join(" / ") || row.actorKind}</td>
                  <td>{row.action}</td>
                  <td>{row.target || ""}</td>
                  <td class={row.decision === "deny" ? "openbiz-bad" : row.decision === "allow" ? "openbiz-ok" : "openbiz-muted"}>{row.decision}</td>
                  <td class="openbiz-detail">{row.detailJson}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
    );
  }

  function Panel(): JSX.Element {
    return (
      <>
        <Show when={loadError()}>
          {(message) => (
            <Alert tone="danger" role="alert">
              <AlertContent>
                <AlertDescription>{message()}</AlertDescription>
              </AlertContent>
            </Alert>
          )}
        </Show>
        <div class="openbiz-row">
          <Button type="button" size="sm" disabled={host.busy() !== null} onClick={() => void load()}>
            {TEXT.refresh}
          </Button>
          <Show when={snapshot()?.dashboardUrl}>
            {(url) => (
              <Button type="button" size="sm" onClick={() => openDashboard(url())}>
                {TEXT.openPage}
              </Button>
            )}
          </Show>
          <Show when={snapshot()}>
            {(snap) => <span class="openbiz-muted">{`${TEXT.updated} ${when(snap().generatedAt)}`}</span>}
          </Show>
        </div>
        <Show when={snapshot()} fallback={<p class="openbiz-muted">{TEXT.loading}</p>}>
          {(snap) => (
            <>
              <SettingsSection title={TEXT.stopTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.stopHelp}</p>
                  <StopBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.accessTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.accessHelp}</p>
                  <AccessBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.limitsTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.limitsHelp}</p>
                  <LimitsBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.spendTitle}>
                <ItemGroup class="settings-modal-card">
                  <UsageBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.pricesTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.pricesHelp}</p>
                  <PricesBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.approvalsTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.approvalsHelp}</p>
                  <ApprovalsBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
              <SettingsSection title={TEXT.logTitle}>
                <ItemGroup class="settings-modal-card">
                  <p class="openbiz-muted">{TEXT.logHelp}</p>
                  <LogBlock snap={snap()} />
                </ItemGroup>
              </SettingsSection>
            </>
          )}
        </Show>
      </>
    );
  }

  return {
    available,
    Panel,
    resetForServer() {
      generation++;
      setSnapshot(null);
      setLoadError(null);
      setLogFilter("");
    },
  };
}
