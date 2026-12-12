import type {
  OpenBizAccessCellDto,
  OpenBizAgentDto,
  OpenBizLimitDto,
  OpenBizMemberDto,
  OpenBizSnapshotDto,
  OpenBizTokenGroupDto,
  OpenBizUsageGroupDto,
} from "@openbot/contracts/ipc";
import { Alert, AlertContent, AlertDescription, AlertTitle, Badge, Button, Card, Checkbox, Field, Input, ItemGroup, SettingsSection, Spinner } from "@openbot/ui";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show, untrack } from "solid-js";
import type { ServerSettingsSectionHost } from "../servers/server-settings-section";
import { openBizPort, type OpenBizPort } from "./openbiz-port";

const TEXT = {
  loading: "Loading your control room…",
  loadFailed: "The OpenBiz control room could not load.",
  notRunning: "OpenBiz is not running on this computer. Start OpenBiz and try again.",
  refresh: "Refresh",
  openPage: "Open the big dashboard",
  updated: "Updated",
  intro: "One place to see what the team did today, who can use what, and what to stop.",
  summarySpend: "Spent today",
  summaryRuns: "Runs today",
  summaryLive: "Working now",
  summaryStops: "Stopped",
  summaryApprovals: "Waiting for you",
  stopTitle: "⏸  Stop switch",
  stopHelp: "Pause work in one click. Stopped work stays paused until you press “Allow again”.",
  stopAllTitle: "Pause everything",
  stopAllHelp: "Every agent stops now. Nothing new starts until you allow it again.",
  stopAll: "Pause everything",
  stopAllConfirm: "Pause every agent for every user now?",
  stopOnePerson: "Pause one person",
  stopOneAgent: "Pause one agent",
  reasonLabel: "Reason (optional)",
  reasonPh: "e.g. waiting for a price update",
  person: "Person",
  agent: "Agent",
  activeStops: "What is paused now",
  noStops: "Nothing is paused. Everyone can work.",
  clear: "Allow again",
  scopeAll: "Everything",
  scopeUser: "Person",
  scopeAgent: "Agent",
  accessTitle: "👥  Who can use which agent",
  accessHelp: "Tick the box to let a person use an agent. Owners and admins always have access.",
  legendAlways: "Always",
  legendOwner: "Owner’s own agent",
  legendOff: "Not allowed",
  legendOn: "Allowed",
  actsForTitle: "Whose deals does each agent see?",
  actsForHelp: "Pick the person whose data the agent works with. Changing this clears the ticks above for that agent.",
  actsFor: "Sees data of",
  nobody: "Nobody yet",
  limitsTitle: "📊  Limits",
  limitsHelp: "Leave a box empty for no limit. “Everyone” applies to all; a person or agent row overrides it.",
  limitsHow: "How to read it: 50 runs/day with 12 used means 38 left today. Money is in US dollars. Days reset at midnight UTC.",
  everyone: "Everyone",
  eachPerson: "Each person",
  eachAgent: "Each agent",
  runsPerDay: "Runs / day",
  parallelRuns: "At once",
  dailySpend: "Spend / day (USD)",
  used: "used",
  noLimit: "No limit",
  pctLeft: "left",
  save: "Save",
  saved: "Saved ✓",
  spendTitle: "💰  Spend today",
  spendHelp: "What the team used today, newest day at midnight UTC. “No price” means the model costs $0 because no price is set yet.",
  total: "Total today",
  liveTitle: "Working now",
  noLive: "Nobody is working right now. That is normal when the team is idle.",
  perUser: "Per person",
  perAgent: "Per agent",
  perModel: "Per model",
  runs: "Runs",
  inputTokens: "In",
  outputTokens: "Out",
  cachedTokens: "Cached",
  cost: "Cost",
  noPrice: "no price · $0",
  nothingYet: "Nothing yet today.",
  unknownModel: "(unknown model)",
  unknownUser: "(no user)",
  pricesTitle: "🏷  Model prices",
  pricesHelp: "Only needed for your own or local models. Enter dollars per 1 million tokens. Everything else is already priced.",
  inputPrice: "Input $/1M",
  outputPrice: "Output $/1M",
  cachedPrice: "Cached $/1M",
  newModel: "Model name, e.g. my-model",
  addPrice: "Add price",
  approvalsTitle: "✅  Waiting approvals",
  approvalsHelp: "Agents can only suggest changes to deals. Nothing changes until you approve it here.",
  noApprovals: "No changes wait for you. 🎉",
  deal: "Deal",
  change: "Change",
  reason: "Why",
  proposedBy: "Suggested by",
  forUser: "For",
  approve: "Approve",
  reject: "Reject",
  logTitle: "🧾  Log",
  logHelp: "The latest 200 entries. Nobody can change or delete these.",
  filter: "Search the log…",
  chainOk: "Log is complete and unchanged",
  chainBroken: "Warning: the log was changed or damaged. First bad entry:",
  time: "Time",
  who: "Who",
  action: "Action",
  target: "Target",
  decision: "Result",
  details: "Details",
  roleOwner: "owner",
  roleAdmin: "admin",
  roleMember: "member",
  emptyAgents: "No agents yet.",
  emptyMembers: "No people yet.",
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
function initials(name: string): string {
  return name.trim().split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "•";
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
  const { props } = host;
  const [snapshot, setSnapshot] = createSignal<OpenBizSnapshotDto | null>(null);
  const [loadError, setLoadError] = createSignal<string | null>(null);
  const [logFilter, setLogFilter] = createSignal("");
  let generation = 0;
  const available = () => host.local() && openBizPort() !== null;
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

  function SummaryBar(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const snap = props.snap;
    const cards = () => [
      { label: TEXT.summarySpend, value: usd(snap.spendToday.totalCostUsd), sub: `${whole(snap.spendToday.totalRuns)} ${TEXT.runs.toLowerCase()} · ${snap.utcDay}` },
      { label: TEXT.summaryLive, value: String(snap.liveRuns.length), sub: snap.liveRuns.length > 0 ? TEXT.liveTitle : TEXT.noLive },
      { label: TEXT.summaryStops, value: String(snap.stops.length), sub: snap.stops.length > 0 ? TEXT.activeStops : TEXT.noStops },
      { label: TEXT.summaryApprovals, value: String(snap.pendingProposals.length), sub: snap.pendingProposals.length > 0 ? TEXT.approvalsHelp : TEXT.noApprovals },
    ];
    return (
      <div class="openbiz-summary">
        <For each={cards()}>
          {(card) => (
            <Card class="openbiz-summary-card">
              <span class="openbiz-summary-label">{card.label}</span>
              <span class="openbiz-summary-value">{card.value}</span>
              <span class="openbiz-summary-sub">{card.sub}</span>
            </Card>
          )}
        </For>
      </div>
    );
  }

  function StopBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const [reason, setReason] = createSignal("");
    const [userId, setUserId] = createSignal("");
    const [agentId, setAgentId] = createSignal("");
    return (
      <div class="openbiz-stack">
        <Show when={props.snap.stops.length > 0}>
          <Alert tone="danger">
            <AlertContent><AlertTitle>{TEXT.activeStops}: {props.snap.stops.length}</AlertTitle>
            <AlertDescription>{props.snap.stops.length > 0 ? TEXT.stopHelp : ""}</AlertDescription></AlertContent>
          </Alert>
        </Show>
        <div class="openbiz-stop-grid">
          <Card class="openbiz-danger">
            <span class="openbiz-card-title">{TEXT.stopAllTitle}</span>
            <span class="openbiz-card-help">{TEXT.stopAllHelp}</span>
            <Field label={TEXT.reasonLabel}>
              <Input type="text" size="sm" maxlength={500} placeholder={TEXT.reasonPh} value={reason()} onInput={(event) => setReason(event.currentTarget.value)} />
            </Field>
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
          </Card>
          <div class="openbiz-stop-side">
            <Card class="openbiz-mini">
              <span class="openbiz-card-title">{TEXT.stopOnePerson}</span>
              <div class="openbiz-mini-row">
                <Field label={TEXT.person}>
                  <select class="openbiz-select" aria-label={TEXT.person} value={userId()} onChange={(event) => setUserId(event.currentTarget.value)}>
                    <For each={props.snap.members}>{(member) => <option value={member.id}>{memberName(props.snap, member.id)}</option>}</For>
                  </select>
                </Field>
                <Button type="button" size="sm" disabled={host.busy() !== null || props.snap.members.length === 0}
                  onClick={() => void act("openbiz-stop-user", (port) => port.setStop({ scope: "member", targetId: userId() || props.snap.members[0]?.id || null, reason: reason() }))}>
                  {TEXT.stopOnePerson}
                </Button>
              </div>
            </Card>
            <Card class="openbiz-mini">
              <span class="openbiz-card-title">{TEXT.stopOneAgent}</span>
              <div class="openbiz-mini-row">
                <Field label={TEXT.agent}>
                  <select class="openbiz-select" aria-label={TEXT.agent} value={agentId()} onChange={(event) => setAgentId(event.currentTarget.value)}>
                    <For each={props.snap.agents}>{(agent) => <option value={agent.agentId}>{agentName(props.snap, agent.agentId)}</option>}</For>
                  </select>
                </Field>
                <Button type="button" size="sm" disabled={host.busy() !== null || props.snap.agents.length === 0}
                  onClick={() => void act("openbiz-stop-agent", (port) => port.setStop({ scope: "agent", targetId: agentId() || props.snap.agents[0]?.agentId || null, reason: reason() }))}>
                  {TEXT.stopOneAgent}
                </Button>
              </div>
            </Card>
          </div>
        </div>
        <Show when={props.snap.stops.length > 0} fallback={<p class="openbiz-empty">{TEXT.noStops}</p>}>
          <ul class="openbiz-list">
            <For each={props.snap.stops}>
              {(stop) => (
                <li class="openbiz-list-row openbiz-is-stopped">
                  <span class="openbiz-avatar" aria-hidden="true">{stop.scope === "all" ? "⏸" : stop.scope === "member" ? initials(memberName(props.snap, stop.targetId)) : initials(agentName(props.snap, stop.targetId ?? ""))}</span>
                  <div class="openbiz-list-main">
                    <strong>{stop.scope === "all" ? TEXT.scopeAll : stop.scope === "member" ? `${TEXT.scopeUser}: ${memberName(props.snap, stop.targetId)}` : `${TEXT.scopeAgent}: ${agentName(props.snap, stop.targetId ?? "")}`}</strong>
                    <span class="openbiz-muted">{[stop.reason, `by ${memberName(props.snap, stop.setBy)}`, when(stop.setAt)].filter(Boolean).join(" · ")}</span>
                  </div>
                  <Badge variant="destructive-light">Paused</Badge>
                  <Button type="button" size="sm" disabled={host.busy() !== null}
                    onClick={() => void act("openbiz-clear-stop", (port) => port.clearStop({ scope: stop.scope, targetId: stop.targetId }))}>
                    {TEXT.clear}
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
    );
  }

  function AccessBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const cellFor = (member: OpenBizMemberDto, agent: OpenBizAgentDto): OpenBizAccessCellDto | undefined =>
      props.snap.accessGrid.find((cell) => cell.memberId === member.id && cell.agentId === agent.agentId);
    return (
      <div class="openbiz-stack">
        <div class="openbiz-legend" aria-label="Legend">
          <span><Badge variant="success-light">✓ {TEXT.legendAlways}</Badge> {TEXT.legendAlways}</span>
          <span><Badge variant="outline">—</Badge> {TEXT.legendOwner}</span>
          <span><Badge variant="secondary">✓</Badge> {TEXT.legendOn}</span>
          <span><Badge variant="outline">○</Badge> {TEXT.legendOff}</span>
        </div>
        <Show when={props.snap.agents.length > 0 && props.snap.members.length > 0} fallback={<p class="openbiz-empty">{TEXT.emptyAgents}</p>}>
          <div class="openbiz-scroll">
            <table class="openbiz-table openbiz-access">
              <thead>
                <tr>
                  <th class="openbiz-sticky">{TEXT.person}</th>
                  <For each={props.snap.agents}>{(agent) => <th title={agentName(props.snap, agent.agentId)}>{agentName(props.snap, agent.agentId)}</th>}</For>
                </tr>
              </thead>
              <tbody>
                <For each={props.snap.members}>
                  {(member) => (
                    <tr>
                      <th class="openbiz-sticky openbiz-who">
                        <span class="openbiz-avatar" aria-hidden="true">{initials(memberName(props.snap, member.id))}</span>
                        <span><strong>{memberName(props.snap, member.id)}</strong><small>{roleText(member.role)}</small></span>
                      </th>
                      <For each={props.snap.agents}>
                        {(agent) => {
                          const cell = cellFor(member, agent);
                          if (isManager(member)) return <td class="openbiz-center"><Badge variant="success-light">✓ {TEXT.legendAlways}</Badge></td>;
                          if (cell?.reason === "owner_mismatch") return <td class="openbiz-center"><span class="openbiz-dash" title={TEXT.legendOwner}>—</span></td>;
                          return (
                            <td class="openbiz-center">
                              <Checkbox checked={Boolean(cell && cell.allowed)} disabled={host.busy() !== null}
                                aria-label={`${memberName(props.snap, member.id)} / ${agentName(props.snap, agent.agentId)}`}
                                onChange={(event) => void act("openbiz-access", (port) => port.setAccess({ memberId: member.id, agentId: agent.agentId, allowed: event.currentTarget.checked }))} />
                            </td>
                          );
                        }}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </Show>
        <h4 class="openbiz-subtitle">{TEXT.actsForTitle}</h4>
        <div class="openbiz-scroll">
          <table class="openbiz-table">
            <thead><tr><th>{TEXT.agent}</th><th>{TEXT.actsFor}</th></tr></thead>
            <tbody>
              <For each={props.snap.agents}>
                {(agent) => (
                  <tr>
                    <td><strong>{agentName(props.snap, agent.agentId)}</strong></td>
                    <td>
                      <select class="openbiz-select" aria-label={`${TEXT.actsFor} ${agentName(props.snap, agent.agentId)}`} disabled={host.busy() !== null}
                        onChange={(event) => void act("openbiz-owner", (port) => port.setOwner({ agentId: agent.agentId, memberId: event.currentTarget.value || null }))}>
                        <option value="" selected={agent.ownerMemberId === null}>{TEXT.nobody}</option>
                        <For each={props.snap.members}>
                          {(member) => <option value={member.id} selected={member.id === agent.ownerMemberId}>{`${memberName(props.snap, member.id)} (${roleText(member.role)})`}</option>}
                        </For>
                      </select>
                    </td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  function LimitRow(props: {
    snap: OpenBizSnapshotDto;
    scope: "default" | "agent" | "member";
    targetId: string | null;
    record: OpenBizLimitDto | null;
    heading?: string;
  }): JSX.Element {
    const [runs, setRuns] = createSignal(props.record?.runsPerDay == null ? "" : String(props.record.runsPerDay));
    const [parallel, setParallel] = createSignal(props.record?.parallelRuns == null ? "" : String(props.record.parallelRuns));
    const [spend, setSpend] = createSignal(props.record?.dailySpendUsd == null ? "" : String(props.record.dailySpendUsd));
    const [saved, setSaved] = createSignal(false);
    const label = props.scope === "default" ? props.heading ?? TEXT.everyone : props.scope === "member" ? memberName(props.snap, props.targetId) : agentName(props.snap, props.targetId ?? "");
    const usage = props.scope === "member" ? props.snap.spendToday.byMember : props.scope === "agent" ? props.snap.spendToday.byAgent : null;
    const used = props.scope === "default" ? null : (usage?.find((group) => group.key === props.targetId) ?? null);
    const read = (value: string): number | null => (value.trim() === "" ? null : Number(value));
    const pct = (): number | null => {
      if (!used) return null;
      const limitRuns = read(runs());
      if (limitRuns && limitRuns > 0) return Math.min(100, Math.round((used.runs / limitRuns) * 100));
      const limitSpend = read(spend());
      if (limitSpend && limitSpend > 0) return Math.min(100, Math.round((used.costUsd / limitSpend) * 100));
      return null;
    };
    const leftText = (): string | null => {
      if (!used) return null;
      const limitRuns = read(runs());
      if (limitRuns !== null && limitRuns > 0) return `${whole(Math.max(0, limitRuns - used.runs))} ${TEXT.pctLeft}`;
      const limitSpend = read(spend());
      if (limitSpend !== null && limitSpend > 0) return `${usd(Math.max(0, limitSpend - used.costUsd))} ${TEXT.pctLeft}`;
      return null;
    };
    return (
      <Card class="openbiz-limit-row">
        <div class="openbiz-limit-head">
          <span class="openbiz-avatar" aria-hidden="true">{props.scope === "default" ? "✦" : initials(label)}</span>
          <div class="openbiz-limit-main">
            <strong>{props.scope === "default" ? TEXT.everyone : label}</strong>
            {props.scope !== "default" ? <span class="openbiz-muted">{props.scope === "member" ? TEXT.eachPerson : TEXT.eachAgent}</span> : <span class="openbiz-muted">{TEXT.limitsHelp}</span>}
          </div>
          <Show when={pct() !== null}>
            <Badge variant={pct()! > 80 ? "warning-light" : "success-light"}>{pct()}% {TEXT.used}{leftText() ? ` · ${leftText()}` : ""}</Badge>
          </Show>
        </div>
        <div class="openbiz-limit-inputs">
          <Field label={TEXT.runsPerDay}>
            <Input class="openbiz-num" type="number" min="0" step="1" size="sm" placeholder={TEXT.noLimit} value={runs()} onInput={(event) => { setRuns(event.currentTarget.value); setSaved(false); }} />
            <Show when={used}><span class="openbiz-muted">{whole(used!.runs)} {TEXT.used}</span></Show>
          </Field>
          <Field label={TEXT.parallelRuns}>
            <Input class="openbiz-num" type="number" min="0" step="1" size="sm" placeholder={TEXT.noLimit} value={parallel()} onInput={(event) => { setParallel(event.currentTarget.value); setSaved(false); }} />
            <Show when={used}><span class="openbiz-muted">{whole(used!.liveRuns)} {TEXT.used}</span></Show>
          </Field>
          <Field label={TEXT.dailySpend}>
            <Input class="openbiz-num" type="number" min="0" step="0.01" size="sm" placeholder={TEXT.noLimit} value={spend()} onInput={(event) => { setSpend(event.currentTarget.value); setSaved(false); }} />
            <Show when={used}><span class="openbiz-muted">{usd(used!.costUsd)} {TEXT.used}</span></Show>
          </Field>
          <div class="openbiz-limit-save">
            <Button type="button" size="sm" disabled={host.busy() !== null}
              onClick={() => void act("openbiz-limits", (port) => port.setLimits({ scope: props.scope, targetId: props.targetId, runsPerDay: read(runs()), parallelRuns: read(parallel()), dailySpendUsd: read(spend()) })).then(() => setSaved(true))}>
              {saved() ? TEXT.saved : TEXT.save}
            </Button>
          </div>
        </div>
        <Show when={pct() !== null}><div class="openbiz-bar" role="progressbar" aria-valuenow={pct()!} aria-valuemin={0} aria-valuemax={100} style={`--pct:${pct()}%`} /></Show>
      </Card>
    );
  }

  function LimitsBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const find = (scope: "default" | "agent" | "member", targetId: string | null) =>
      props.snap.limits.find((item) => item.scope === scope && (item.targetId ?? null) === targetId) ?? null;
    return (
      <div class="openbiz-stack">
        <Alert><AlertContent><AlertDescription>{TEXT.limitsHow}</AlertDescription></AlertContent></Alert>
        <LimitRow snap={props.snap} scope="default" targetId={null} record={find("default", null)} />
        <Show when={props.snap.members.length > 0}>
          <h4 class="openbiz-subtitle">{TEXT.eachPerson}</h4>
          <For each={props.snap.members}>{(member) => <LimitRow snap={props.snap} scope="member" targetId={member.id} record={find("member", member.id)} />}</For>
        </Show>
        <Show when={props.snap.agents.length > 0}>
          <h4 class="openbiz-subtitle">{TEXT.eachAgent}</h4>
          <For each={props.snap.agents}>{(agent) => <LimitRow snap={props.snap} scope="agent" targetId={agent.agentId} record={find("agent", agent.agentId)} />}</For>
        </Show>
      </div>
    );
  }

  function spendTable(snap: OpenBizSnapshotDto, groups: readonly OpenBizUsageGroupDto[], tokens: readonly OpenBizTokenGroupDto[], kind: "user" | "agent" | "model"): JSX.Element {
    if (groups.length === 0) return <p class="openbiz-empty">{TEXT.nothingYet}</p>;
    const tokenMap = new Map(tokens.map((item) => [item.key, item]));
    const priced = new Set(snap.modelPrices.map((price) => price.model));
    return (
      <div class="openbiz-scroll">
        <table class="openbiz-table">
          <thead>
            <tr>
              <th>{kind === "user" ? TEXT.person : kind === "agent" ? TEXT.agent : "Model"}</th>
              <th class="openbiz-num">{TEXT.runs}</th><th class="openbiz-num">{TEXT.inputTokens}</th><th class="openbiz-num">{TEXT.outputTokens}</th><th class="openbiz-num">{TEXT.cachedTokens}</th><th class="openbiz-num">{TEXT.cost}</th>
            </tr>
          </thead>
          <tbody>
            <For each={groups}>
              {(group) => {
                const used = tokenMap.get(group.key) ?? { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
                const name = kind === "user" ? memberName(snap, group.key) : kind === "agent" ? agentName(snap, group.key ?? "") : group.key || TEXT.unknownModel;
                const missingPrice = group.unpricedRuns > 0 || (kind === "model" && group.key !== null && group.costUsd === 0 && !priced.has(group.key));
                return (
                  <tr>
                    <td><strong>{name}</strong>{missingPrice ? <Badge variant="warning-light" class="openbiz-inline-badge">{TEXT.noPrice}</Badge> : null}</td>
                    <td class="openbiz-num">{whole(group.runs)}</td><td class="openbiz-num">{whole(used.inputTokens)}</td><td class="openbiz-num">{whole(used.outputTokens)}</td><td class="openbiz-num">{whole(used.cachedInputTokens)}</td><td class="openbiz-num">{usd(group.costUsd)}</td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
    );
  }

  function UsageBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    const snap = props.snap;
    const inT = () => snap.tokensToday.byMember.reduce((a, b) => a + b.inputTokens, 0);
    const outT = () => snap.tokensToday.byAgent.reduce((a, b) => a + b.outputTokens, 0);
    return (
      <div class="openbiz-stack">
        <div class="openbiz-hero">
          <div><span class="openbiz-hero-label">{TEXT.total}</span><strong class="openbiz-hero-value">{usd(snap.spendToday.totalCostUsd)}</strong><span class="openbiz-muted">{whole(snap.spendToday.totalRuns)} {TEXT.runs.toLowerCase()}</span></div>
          <div><span class="openbiz-hero-label">{TEXT.inputTokens}</span><strong>{whole(inT())}</strong></div>
          <div><span class="openbiz-hero-label">{TEXT.outputTokens}</span><strong>{whole(outT())}</strong></div>
        </div>
        <h4 class="openbiz-subtitle">{TEXT.liveTitle}</h4>
        <Show when={snap.liveRuns.length > 0} fallback={<p class="openbiz-empty">{TEXT.noLive}</p>}>
          <ul class="openbiz-list">
            <For each={snap.liveRuns}>
              {(run) => (
                <li class="openbiz-list-row">
                  <span class="openbiz-dot" aria-hidden="true" />
                  <div class="openbiz-list-main">
                    <strong>{agentName(snap, run.agentId)}</strong>
                    <span class="openbiz-muted">{memberName(snap, run.memberId)} · {run.model || TEXT.unknownModel} · {when(run.startedAt)}</span>
                  </div>
                  <Badge variant="success-light">● Live</Badge>
                </li>
              )}
            </For>
          </ul>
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
    const [input, setInput] = createSignal(price?.inputUsdPerMtok == null ? "" : String(price.inputUsdPerMtok));
    const [output, setOutput] = createSignal(price?.outputUsdPerMtok == null ? "" : String(price.outputUsdPerMtok));
    const [cached, setCached] = createSignal(price?.cachedInputUsdPerMtok == null ? "" : String(price.cachedInputUsdPerMtok));
    const number = (value: string): number => (value.trim() === "" ? 0 : Number(value));
    return (
      <tr>
        <td>{props.model === null ? <Input type="text" size="sm" maxlength={200} placeholder={TEXT.newModel} aria-label="Model name" value={name()} onInput={(event) => setName(event.currentTarget.value)} /> : <strong>{props.model}</strong>}</td>
        <td><Input class="openbiz-num" type="number" min="0" step="0.0001" size="sm" placeholder="0.00" value={input()} onInput={(event) => setInput(event.currentTarget.value)} /></td>
        <td><Input class="openbiz-num" type="number" min="0" step="0.0001" size="sm" placeholder="0.00" value={output()} onInput={(event) => setOutput(event.currentTarget.value)} /></td>
        <td><Input class="openbiz-num" type="number" min="0" step="0.0001" size="sm" placeholder="—" value={cached()} onInput={(event) => setCached(event.currentTarget.value)} /></td>
        <td><Button type="button" size="sm" disabled={host.busy() !== null || (props.model === null && name().trim() === "")}
          onClick={() => void act("openbiz-price", (port) => port.setPrice({ model: props.model ?? name().trim(), inputUsdPerMtok: number(input()), outputUsdPerMtok: number(output()), cachedInputUsdPerMtok: cached().trim() === "" ? null : Number(cached()) }))}>
          {props.model === null ? TEXT.addPrice : TEXT.save}</Button></td>
      </tr>
    );
  }

  function PricesBlock(props: { snap: OpenBizSnapshotDto }): JSX.Element {
    return (
      <div class="openbiz-scroll">
        <table class="openbiz-table">
          <thead><tr><th>Model</th><th>{TEXT.inputPrice}</th><th>{TEXT.outputPrice}</th><th>{TEXT.cachedPrice}</th><th /></tr></thead>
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
      <Show when={snap.pendingProposals.length > 0} fallback={<p class="openbiz-empty">{TEXT.noApprovals}</p>}>
        <div class="openbiz-approvals">
          <For each={snap.pendingProposals}>
            {(proposal) => (
              <Card class="openbiz-approval">
                <div class="openbiz-approval-head">
                  <Badge variant="info-light">{TEXT.deal}: {proposal.dealId}</Badge>
                  <span class="openbiz-muted">{when(proposal.createdAt)}</span>
                </div>
                <div class="openbiz-approval-change"><strong>{proposal.field}</strong><span aria-hidden="true"> → </span><strong>{proposal.newValue}</strong></div>
                <p class="openbiz-muted">{TEXT.reason}: {proposal.reason}</p>
                <p class="openbiz-muted">{TEXT.proposedBy}: {agentName(snap, proposal.proposedByAgent)} · {TEXT.forUser}: {memberName(snap, proposal.onBehalfOfMember)}</p>
                <div class="openbiz-row">
                  <Button type="button" size="sm" disabled={host.busy() !== null} onClick={() => void act("openbiz-proposal", (port) => port.decideProposal({ proposalId: proposal.id, approve: true }))}>{TEXT.approve}</Button>
                  <Button type="button" size="sm" variant="outline" disabled={host.busy() !== null} onClick={() => void act("openbiz-proposal", (port) => port.decideProposal({ proposalId: proposal.id, approve: false }))}>{TEXT.reject}</Button>
                </div>
              </Card>
            )}
          </For>
        </div>
      </Show>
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
      <div class="openbiz-stack">
        <div class="openbiz-row">
          <Badge variant={snap.chainOk ? "success-light" : "destructive-light"}>{snap.chainOk ? `✓ ${TEXT.chainOk} (${whole(snap.chainRows)})` : `${TEXT.chainBroken} #${snap.chainFirstBrokenSeq}`}</Badge>
          <span class="openbiz-muted">{rows().length} / {snap.audit.length}</span>
        </div>
        <Input type="search" size="sm" placeholder={TEXT.filter} value={logFilter()} onInput={(event) => setLogFilter(event.currentTarget.value)} aria-label="Filter log" />
        <div class="openbiz-scroll">
          <table class="openbiz-table">
            <thead><tr><th>{TEXT.time}</th><th>{TEXT.who}</th><th>{TEXT.action}</th><th>{TEXT.target}</th><th>{TEXT.decision}</th><th>{TEXT.details}</th></tr></thead>
            <tbody>
              <For each={rows()}>
                {(row) => (
                  <tr>
                    <td>{when(row.at)}</td>
                    <td>{[row.agentId ? agentName(snap, row.agentId) : null, row.memberId ? memberName(snap, row.memberId) : null].filter(Boolean).join(" / ") || row.actorKind}</td>
                    <td><strong>{row.action}</strong></td>
                    <td>{row.target || "—"}</td>
                    <td><Badge variant={row.decision === "deny" ? "destructive-light" : row.decision === "allow" ? "success-light" : "secondary"}>{row.decision}</Badge></td>
                    <td class="openbiz-detail-cell"><details><summary>{TEXT.details}</summary><code>{row.detailJson}</code></details></td>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  function Panel(): JSX.Element {
    return (
      <>
        <Show when={loadError()}>
          {(message) => (
            <Alert tone="danger"><AlertContent><AlertTitle>{TEXT.loadFailed}</AlertTitle><AlertDescription>{message()}</AlertDescription></AlertContent></Alert>
          )}
        </Show>
        <div class="openbiz-topbar">
          <div>
            <p class="openbiz-muted">{TEXT.intro}</p>
            <Show when={snapshot()}><span class="openbiz-muted">{TEXT.updated} {when(snapshot()!.generatedAt)}</span></Show>
          </div>
          <div class="openbiz-row">
            <Button type="button" size="sm" variant="outline" disabled={host.busy() !== null} onClick={() => void load()}>{TEXT.refresh}</Button>
            <Show when={snapshot()?.dashboardUrl}>{(url) => <Button type="button" size="sm" onClick={() => openDashboard(url())}>{TEXT.openPage}</Button>}</Show>
          </div>
        </div>
        <Show when={snapshot()} fallback={<p class="openbiz-muted"><Spinner size="sm" /> {TEXT.loading}</p>}>
          {(snap) => (
            <>
              <SummaryBar snap={snap()} />
              <SettingsSection title={TEXT.stopTitle} description={TEXT.stopHelp}><ItemGroup class="settings-modal-card"><StopBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.accessTitle} description={TEXT.accessHelp}><ItemGroup class="settings-modal-card"><AccessBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.limitsTitle} description={TEXT.limitsHelp}><ItemGroup class="settings-modal-card"><LimitsBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.spendTitle} description={TEXT.spendHelp}><ItemGroup class="settings-modal-card"><UsageBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.pricesTitle} description={TEXT.pricesHelp}><ItemGroup class="settings-modal-card"><PricesBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.approvalsTitle} description={TEXT.approvalsHelp}><ItemGroup class="settings-modal-card"><ApprovalsBlock snap={snap()} /></ItemGroup></SettingsSection>
              <SettingsSection title={TEXT.logTitle} description={TEXT.logHelp}><ItemGroup class="settings-modal-card"><LogBlock snap={snap()} /></ItemGroup></SettingsSection>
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
