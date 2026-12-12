export const OPENBIZ_DASHBOARD_TEXT = {
  title: "OpenBiz control room",
  intro: "Here you decide who may use which agent, how much they may use, and you can stop agents at once.",
  signedInAs: "You are signed in as",
  updated: "Updated",
  loading: "Loading…",
  loadFailed: "The page could not load the latest data. It tries again in a few seconds.",
  saved: "Saved.",
  failed: "That did not work.",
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
    "Choose who the agent acts for, then tick that user's box. Other users cannot share this agent. Owners and admins retain access.",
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
    "Leave a box empty for no limit. Each number shows what is used today. An amber mark shows 80% or more of the limit. Days start at midnight UTC.",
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
  demoTitle: "Demo data",
  demoHelp: "Fill the sales tables with test companies, deals and leads for three chosen people.",
  rep1: "Sales rep 1",
  rep2: "Sales rep 2",
  manager: "Sales manager",
  seed: "Load demo data",
  seedConfirm: "Load the demo data now? It adds test rows and changes the names of the three chosen people.",
  roleOwner: "owner",
  roleAdmin: "admin",
  roleMember: "member",
} as const;

const STYLE = `
:root { color-scheme: light; --amber: #b45309; --amber-bg: #fef3c7; --red: #b91c1c; --line: #d4d4d8; }
* { box-sizing: border-box; }
body { margin: 0; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background: #f4f4f5; color: #18181b; }
header { background: #18181b; color: #fafafa; padding: 16px 24px; }
header h1 { margin: 0 0 4px; font-size: 22px; }
header p { margin: 0; color: #d4d4d8; }
main { max-width: 1200px; margin: 0 auto; padding: 16px 24px 48px; }
section { background: #fff; border: 1px solid var(--line); border-radius: 10px; padding: 16px 20px; margin: 16px 0; }
section h2 { margin: 0 0 4px; font-size: 19px; }
.help { margin: 0 0 12px; color: #52525b; }
table { border-collapse: collapse; width: 100%; margin: 8px 0; }
th, td { border-bottom: 1px solid var(--line); padding: 6px 8px; text-align: left; vertical-align: top; }
th { background: #fafafa; font-weight: 600; }
td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
button { font: inherit; padding: 6px 14px; border-radius: 8px; border: 1px solid #a1a1aa; background: #fff; cursor: pointer; }
button:hover { background: #f4f4f5; }
button.big { font-size: 17px; padding: 12px 22px; font-weight: 600; }
button.danger { background: var(--red); border-color: var(--red); color: #fff; }
button.danger:hover { background: #991b1b; }
input, select { font: inherit; padding: 5px 8px; border: 1px solid #a1a1aa; border-radius: 6px; }
input.num { width: 110px; }
.row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; margin: 8px 0; }
.amber { color: var(--amber); background: var(--amber-bg); border-radius: 4px; padding: 0 4px; font-weight: 600; }
.muted { color: #71717a; }
.ok { color: #15803d; font-weight: 600; }
.bad { color: var(--red); font-weight: 600; }
.stopped { background: #fee2e2; }
#notice { position: sticky; top: 0; z-index: 2; margin: 0; padding: 8px 24px; background: #e0f2fe; display: none; }
#notice.show { display: block; }
#notice.error { background: #fee2e2; }
.detail { font-family: ui-monospace, Consolas, monospace; font-size: 12px; word-break: break-all; max-width: 380px; }
`;

const SCRIPT = `
"use strict";
const T = JSON.parse(document.getElementById("openbiz-text").textContent);
let csrf = "";
let snap = null;
let logFilter = "";
const busy = new Set();

function el(tag, props, children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "text") node.textContent = String(value);
    else if (key === "class") node.className = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "checked" || key === "disabled" || key === "selected") node[key] = true;
    else if (key === "value") node.value = String(value);
    else node.setAttribute(key, String(value));
  }
  for (const child of children || []) node.append(child);
  return node;
}

function notice(text, error) {
  const box = document.getElementById("notice");
  box.textContent = text;
  box.className = "show" + (error ? " error" : "");
  clearTimeout(notice.timer);
  notice.timer = setTimeout(() => { box.className = ""; }, error ? 8000 : 2500);
}

async function api(path, body) {
  const init = body === undefined
    ? { credentials: "same-origin" }
    : { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json", "x-openbiz-csrf": csrf }, body: JSON.stringify(body) };
  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.code || data.error || String(response.status));
  return data;
}

async function act(path, body, confirmText) {
  if (confirmText && !window.confirm(confirmText)) return;
  try {
    await api(path, body);
    notice(T.saved, false);
  } catch (error) {
    notice(T.failed + " (" + error.message + ")", true);
  }
  await refresh(true);
}

function memberName(id) {
  if (id === null || id === undefined) return T.unknownUser;
  const member = snap.members.find((item) => item.id === id);
  return member && member.name ? member.name : id;
}

function agentName(id) {
  const agent = snap.agents.find((item) => item.agentId === id);
  return agent && agent.displayName ? agent.displayName : id;
}

function roleText(role) {
  return role === "owner" ? T.roleOwner : role === "admin" ? T.roleAdmin : T.roleMember;
}

function isManager(member) {
  return member.role === "owner" || member.role === "admin";
}

function usd(value) {
  return "$" + Number(value || 0).toFixed(value > 0 && value < 0.01 ? 4 : 2);
}

function whole(value) {
  return Number(value || 0).toLocaleString("en-US");
}

function when(iso) {
  if (!iso) return "";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function fill(id, nodes) {
  const box = document.getElementById(id);
  if (box.contains(document.activeElement) && document.activeElement !== document.body && document.activeElement.tagName !== "BUTTON") return;
  box.replaceChildren(...nodes);
}

function memberOptions(selected, includeNobody) {
  const options = includeNobody ? [el("option", { value: "", text: T.nobody, selected: selected === null })] : [];
  for (const member of snap.members) options.push(el("option", { value: member.id, text: memberName(member.id) + " (" + roleText(member.role) + ")", selected: member.id === selected }));
  return options;
}

function agentOptions() {
  return snap.agents.map((agent) => el("option", { value: agent.agentId, text: agentName(agent.agentId) }));
}

function table(headers, rows, numeric) {
  const head = el("tr", {}, headers.map((text, index) => el("th", { text, class: numeric && numeric.includes(index) ? "num" : "" })));
  return el("table", {}, [el("thead", {}, [head]), el("tbody", {}, rows)]);
}

function cell(content, className) {
  return el("td", { class: className || "" }, [typeof content === "string" ? document.createTextNode(content) : content]);
}

function renderStops() {
  const reason = el("input", { type: "text", maxlength: "500", placeholder: T.reasonLabel, "aria-label": T.reasonLabel });
  const userSelect = el("select", { "aria-label": T.user }, memberOptions(null, false));
  const agentSelect = el("select", { "aria-label": T.agent }, agentOptions());
  const stops = snap.stops.map((stop) => {
    const label = stop.scope === "all" ? T.stopEverything : stop.scope === "member" ? T.stopOfUser + ": " + memberName(stop.targetId) : T.stopOfAgent + ": " + agentName(stop.targetId);
    return el("tr", { class: "stopped" }, [
      cell(label), cell(stop.reason), cell(memberName(stop.setBy)), cell(when(stop.setAt)),
      cell(el("button", { text: T.clear, onclick: () => act("/api/stop/clear", { scope: stop.scope, targetId: stop.targetId }) })),
    ]);
  });
  fill("stops", [
    el("div", { class: "row" }, [
      el("button", { class: "big danger", text: T.stopAll, onclick: () => act("/api/stop", { scope: "all", targetId: null, reason: reason.value }, T.stopAllConfirm) }),
    ]),
    el("div", { class: "row" }, [
      userSelect,
      el("button", { class: "big", text: T.stopUser, disabled: snap.members.length === 0, onclick: () => act("/api/stop", { scope: "member", targetId: userSelect.value, reason: reason.value }) }),
      agentSelect,
      el("button", { class: "big", text: T.stopAgent, disabled: snap.agents.length === 0, onclick: () => act("/api/stop", { scope: "agent", targetId: agentSelect.value, reason: reason.value }) }),
    ]),
    el("div", { class: "row" }, [reason]),
    el("h3", { text: T.activeStops }),
    snap.stops.length === 0 ? el("p", { class: "ok", text: T.noStops }) : table([T.stopEverything + " / " + T.user + " / " + T.agent, T.reason, T.who, T.time, ""], stops),
  ]);
}

function renderAccess() {
  const allowed = new Map(snap.accessGrid.map((item) => [item.memberId + "|" + item.agentId, item]));
  const rows = snap.members.map((member) => el("tr", {}, [
    cell(memberName(member.id) + " (" + roleText(member.role) + ")"),
    ...snap.agents.map((agent) => {
      const item = allowed.get(member.id + "|" + agent.agentId);
      if (isManager(member)) return cell(el("span", { class: "muted", text: "✓ " + T.always }));
      if (item?.reason === "owner_mismatch") return cell(el("span", { class: "muted", text: "—" }));
      const box = el("input", { type: "checkbox", checked: Boolean(item && item.allowed), "aria-label": memberName(member.id) + " / " + agentName(agent.agentId) });
      box.addEventListener("change", () => act("/api/access", { memberId: member.id, agentId: agent.agentId, allowed: box.checked }));
      return cell(box);
    }),
  ]));
  const owners = snap.agents.map((agent) => {
    const select = el("select", { "aria-label": T.actsFor + " " + agentName(agent.agentId) }, memberOptions(agent.ownerMemberId, true));
    select.addEventListener("change", () => act("/api/owner", { agentId: agent.agentId, memberId: select.value === "" ? null : select.value }));
    return el("tr", {}, [cell(agentName(agent.agentId)), cell(select)]);
  });
  fill("access", [
    table([T.user, ...snap.agents.map((agent) => agentName(agent.agentId))], rows),
    el("h3", { text: T.actsForTitle }),
    el("p", { class: "help", text: T.actsForHelp }),
    table([T.agent, T.actsFor], owners),
  ]);
}

function limitRecord(scope, targetId) {
  return snap.limits.find((item) => item.scope === scope && (item.targetId ?? null) === targetId) || null;
}

function usageFor(scope, targetId) {
  const groups = scope === "member" ? snap.spendToday.byMember : scope === "agent" ? snap.spendToday.byAgent : [];
  return groups.find((group) => group.key === targetId) || null;
}

function usageCell(used, limit, text) {
  const near = limit !== null && limit !== undefined && limit > 0 && used >= limit * 0.8;
  return el("span", { class: near ? "amber" : "muted", text: text + " " + T.usedToday + (near ? " ⚠" : "") });
}

function limitRow(scope, targetId, label) {
  const own = limitRecord(scope, targetId);
  const fallback = limitRecord("default", null);
  const effective = own || fallback || { runsPerDay: null, parallelRuns: null, dailySpendUsd: null };
  const usage = usageFor(scope, targetId);
  const input = (value, step) => el("input", { type: "number", min: "0", step, class: "num", value: value === null || value === undefined ? "" : value });
  const runs = input(own ? own.runsPerDay : null, "1");
  const parallel = input(own ? own.parallelRuns : null, "1");
  const spend = input(own ? own.dailySpendUsd : null, "0.01");
  const read = (field) => (field.value.trim() === "" ? null : Number(field.value));
  const used = (content) => (scope === "default" ? el("span") : content);
  return el("tr", {}, [
    cell(label),
    cell(el("div", {}, [runs, el("br"), used(usageCell(usage ? usage.runs : 0, effective.runsPerDay, whole(usage ? usage.runs : 0)))])),
    cell(el("div", {}, [parallel, el("br"), used(usageCell(usage ? usage.liveRuns : 0, effective.parallelRuns, whole(usage ? usage.liveRuns : 0)))])),
    cell(el("div", {}, [spend, el("br"), used(usageCell(usage ? usage.costUsd : 0, effective.dailySpendUsd, usd(usage ? usage.costUsd : 0)))])),
    cell(el("button", { text: T.save, onclick: () => act("/api/limits", { scope, targetId, runsPerDay: read(runs), parallelRuns: read(parallel), dailySpendUsd: read(spend) }) })),
  ]);
}

function renderLimits() {
  const rows = [limitRow("default", null, T.everyone)];
  for (const member of snap.members) rows.push(limitRow("member", member.id, T.user + ": " + memberName(member.id)));
  for (const agent of snap.agents) rows.push(limitRow("agent", agent.agentId, T.agent + ": " + agentName(agent.agentId)));
  fill("limits", [table(["", T.runsPerDay, T.parallelRuns, T.dailySpend, ""], rows)]);
}

function renderLive() {
  fill("live", snap.liveRuns.length === 0
    ? [el("p", { class: "muted", text: T.noLive })]
    : [table([T.agent, T.user, T.model, T.started], snap.liveRuns.map((run) => el("tr", {}, [
        cell(agentName(run.agentId)), cell(memberName(run.memberId)), cell(run.model || T.unknownModel), cell(when(run.startedAt)),
      ])))]);
}

function spendTable(groups, tokens, label) {
  const tokenMap = new Map(tokens.map((item) => [item.key, item]));
  const priced = new Set(snap.modelPrices.map((price) => price.model));
  if (groups.length === 0) return el("p", { class: "muted", text: T.nothingYet });
  return table([label, T.runs, T.inputTokens, T.outputTokens, T.cachedTokens, T.cost], groups.map((group) => {
    const used = tokenMap.get(group.key) || { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
    const name = label === T.user ? memberName(group.key) : label === T.agent ? agentName(group.key) : group.key || T.unknownModel;
    const missingPrice = group.unpricedRuns > 0 || (label === T.model && group.key !== null && group.costUsd === 0 && !priced.has(group.key));
    return el("tr", {}, [
      cell(el("span", {}, [document.createTextNode(name), missingPrice ? el("span", { class: "amber", text: " " + T.noPrice }) : el("span")])),
      cell(whole(group.runs), "num"), cell(whole(used.inputTokens), "num"), cell(whole(used.outputTokens), "num"), cell(whole(used.cachedInputTokens), "num"), cell(usd(group.costUsd), "num"),
    ]);
  }), [1, 2, 3, 4, 5]);
}

function renderSpend() {
  fill("spend", [
    el("p", {}, [el("strong", { text: T.total + ": " + usd(snap.spendToday.totalCostUsd) + " · " + whole(snap.spendToday.totalRuns) + " " + T.runs.toLowerCase() })]),
    el("h3", { text: T.perUser }), spendTable(snap.spendToday.byMember, snap.tokensToday.byMember, T.user),
    el("h3", { text: T.perAgent }), spendTable(snap.spendToday.byAgent, snap.tokensToday.byAgent, T.agent),
    el("h3", { text: T.perModel }), spendTable(snap.spendToday.byModel, snap.tokensToday.byModel, T.model),
  ]);
}

function priceRow(price) {
  const field = (value) => el("input", { type: "number", min: "0", step: "0.0001", class: "num", value: value === null || value === undefined ? "" : value });
  const model = price ? el("span", { text: price.model }) : el("input", { type: "text", maxlength: "200", placeholder: T.newModel, "aria-label": T.newModel });
  const input = field(price ? price.inputUsdPerMtok : null);
  const output = field(price ? price.outputUsdPerMtok : null);
  const cached = field(price ? price.cachedInputUsdPerMtok : null);
  const number = (node) => (node.value.trim() === "" ? 0 : Number(node.value));
  const save = () => act("/api/price", {
    model: price ? price.model : model.value,
    inputUsdPerMtok: number(input),
    outputUsdPerMtok: number(output),
    cachedInputUsdPerMtok: cached.value.trim() === "" ? null : Number(cached.value),
  });
  return el("tr", {}, [cell(model), cell(input), cell(output), cell(cached), cell(el("button", { text: price ? T.save : T.addPrice, onclick: save }))]);
}

function renderPrices() {
  fill("prices", [table([T.model, T.inputPrice, T.outputPrice, T.cachedPrice, ""], [...snap.modelPrices.map(priceRow), priceRow(null)])]);
}

function renderApprovals() {
  fill("approvals", snap.pendingProposals.length === 0
    ? [el("p", { class: "muted", text: T.noApprovals })]
    : [table([T.deal, T.change, T.reason, T.proposedBy, T.forUser, T.time, ""], snap.pendingProposals.map((proposal) => el("tr", {}, [
        cell(proposal.dealId), cell(proposal.field + " → " + proposal.newValue), cell(proposal.reason),
        cell(agentName(proposal.proposedByAgent)), cell(memberName(proposal.onBehalfOfMember)), cell(when(proposal.createdAt)),
        cell(el("div", { class: "row" }, [
          el("button", { text: T.approve, onclick: () => act("/api/proposal", { proposalId: proposal.id, approve: true }) }),
          el("button", { text: T.reject, onclick: () => act("/api/proposal", { proposalId: proposal.id, approve: false }) }),
        ])),
      ])))]);
}

function renderLog() {
  const chain = snap.chain.ok
    ? el("p", { class: "ok", text: T.chainOk + " (" + whole(snap.chain.rows) + ")" })
    : el("p", { class: "bad", text: T.chainBroken + " #" + snap.chain.firstBrokenSeq + " (" + snap.chain.reason + ")" });
  document.getElementById("chain").replaceChildren(chain);
  const needle = logFilter.trim().toLowerCase();
  const rows = snap.audit.filter((row) => {
    if (!needle) return true;
    const who = (row.agentId ? agentName(row.agentId) : "") + " " + (row.memberId ? memberName(row.memberId) : "") + " " + row.actorKind;
    return [who, row.action, row.target || "", row.decision, row.detailJson, row.at].join(" ").toLowerCase().includes(needle);
  });
  document.getElementById("log").replaceChildren(table([T.time, T.who, T.action, T.target, T.decision, T.details], rows.map((row) => el("tr", {}, [
    cell(when(row.at)),
    cell([row.agentId ? agentName(row.agentId) : null, row.memberId ? memberName(row.memberId) : null].filter(Boolean).join(" / ") || row.actorKind),
    cell(row.action), cell(row.target || ""),
    cell(el("span", { class: row.decision === "deny" ? "bad" : row.decision === "allow" ? "ok" : "muted", text: row.decision })),
    cell(el("span", { class: "detail", text: row.detailJson })),
  ]))));
}

function renderDemo() {
  const section = document.getElementById("demo-section");
  if (!snap.demoSeed) { section.hidden = true; return; }
  section.hidden = false;
  const pick = (label) => el("label", {}, [document.createTextNode(label + " "), el("select", {}, memberOptions(null, false))]);
  const rep1 = pick(T.rep1);
  const rep2 = pick(T.rep2);
  const manager = pick(T.manager);
  const value = (label) => label.querySelector("select").value;
  fill("demo", [el("div", { class: "row" }, [rep1, rep2, manager, el("button", { text: T.seed, onclick: () => act("/api/seed-demo", { rep1: value(rep1), rep2: value(rep2), manager: value(manager) }, T.seedConfirm) })])]);
}

function render() {
  document.getElementById("who").textContent = T.signedInAs + " " + memberName(snap.actor.id) + " (" + roleText(snap.actor.role) + ") · " + T.updated + " " + when(snap.generatedAt);
  renderStops();
  renderAccess();
  renderLimits();
  renderLive();
  renderSpend();
  renderPrices();
  renderApprovals();
  renderLog();
  renderDemo();
}

async function refresh(force) {
  if (busy.has("refresh") && !force) return;
  busy.add("refresh");
  try {
    snap = await api("/api/snapshot");
    render();
  } catch (error) {
    notice(T.loadFailed, true);
  } finally {
    busy.delete("refresh");
  }
}

async function start() {
  document.getElementById("filter").addEventListener("input", (event) => { logFilter = event.target.value; if (snap) renderLog(); });
  try {
    const session = await api("/api/session");
    csrf = session.csrf;
  } catch (error) {
    notice(T.loadFailed, true);
  }
  await refresh(true);
  setInterval(() => refresh(false), 5000);
}

start();
`;

function section(id: string, title: string, help: string, extra = ""): string {
  return `<section id="${id}-section"><h2>${title}</h2><p class="help">${help}</p>${extra}<div id="${id}"></div></section>`;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

export function openBizDashboardPage(nonce: string): string {
  const text = OPENBIZ_DASHBOARD_TEXT;
  const textJson = JSON.stringify(text).replace(/</g, "\\u003c");
  const plain = (value: string) => escapeHtml(value);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${plain(text.title)}</title>
<style nonce="${nonce}">${STYLE}</style>
</head>
<body>
<header><h1>${plain(text.title)}</h1><p>${plain(text.intro)}</p><p id="who">${plain(text.loading)}</p></header>
<p id="notice" role="status" aria-live="polite"></p>
<main>
${section("stops", plain(text.stopTitle), plain(text.stopHelp))}
${section("access", plain(text.accessTitle), plain(text.accessHelp))}
${section("limits", plain(text.limitsTitle), plain(text.limitsHelp))}
${section("live", plain(text.liveTitle), "")}
${section("spend", plain(text.spendTitle), "")}
${section("prices", plain(text.pricesTitle), plain(text.pricesHelp))}
${section("approvals", plain(text.approvalsTitle), plain(text.approvalsHelp))}
${section("log", plain(text.logTitle), plain(text.logHelp), `<div id="chain"></div><div class="row"><label>${plain(text.filter)} <input id="filter" type="search"></label></div>`)}
${section("demo", plain(text.demoTitle), plain(text.demoHelp))}
</main>
<script id="openbiz-text" type="application/json" nonce="${nonce}">${textJson}</script>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}
