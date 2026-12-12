import type {
  OpenBizLimitsInput,
  OpenBizMemberDto,
  OpenBizPriceInput,
  OpenBizSnapshotDto,
  OpenBotDesktopApi,
} from "@openbot/contracts/ipc";

const members: OpenBizMemberDto[] = [
  { id: "owner-1", role: "owner", name: "Demo Owner" },
  { id: "rep-1", role: "member", name: "Demo Rep" },
];

let limits: OpenBizLimitsInput = { scope: "default", targetId: null, runsPerDay: null, parallelRuns: null, dailySpendUsd: null };
let prices: OpenBizPriceInput[] = [{ model: "demo/model", inputUsdPerMtok: 0.5, outputUsdPerMtok: 1.5, cachedInputUsdPerMtok: null }];

function snapshot(): OpenBizSnapshotDto {
  return {
    generatedAt: new Date().toISOString(),
    utcDay: "2026-12-12",
    actor: members[0] as OpenBizMemberDto,
    members,
    agents: [
      {
        agentId: "agent-1",
        displayName: "Demo Agent",
        ownerMemberId: "rep-1",
        ownerName: "Demo Rep",
        updatedAt: "2026-12-12T00:00:00.000Z",
        updatedBy: "owner-1",
      },
    ],
    accessGrid: [{ memberId: "rep-1", agentId: "agent-1", allowed: true, reason: "grid_allow" }],
    limits: [
      {
        scope: limits.scope,
        targetId: limits.targetId,
        runsPerDay: limits.runsPerDay,
        parallelRuns: limits.parallelRuns,
        dailySpendUsd: limits.dailySpendUsd,
        updatedAt: "2026-12-12T00:00:00.000Z",
        updatedBy: "owner-1",
      },
    ],
    stops: [],
    liveRuns: [],
    spendToday: { utcDay: "2026-12-12", totalRuns: 0, totalCostUsd: 0, byMember: [], byAgent: [], byModel: [] },
    tokensToday: { byMember: [], byAgent: [], byModel: [] },
    modelPrices: prices.map((price) => ({ ...price })),
    pendingProposals: [],
    audit: [],
    chainOk: true,
    chainRows: 0,
    chainFirstBrokenSeq: null,
    dashboardUrl: null,
  };
}

export function createMockOpenBiz(): OpenBotDesktopApi["openbiz"] {
  return {
    status: async () => ({ available: true, dashboardUrl: null }),
    snapshot: async () => snapshot(),
    setLimits: async (input: OpenBizLimitsInput) => {
      limits = input;
    },
    setStop: async () => {},
    clearStop: async () => {},
    setAccess: async () => {},
    setOwner: async () => {},
    setPrice: async (input: OpenBizPriceInput) => {
      prices = [...prices.filter((price) => price.model !== input.model), input];
    },
    decideProposal: async () => ({
      id: "proposal-1",
      dealId: "deal-1",
      field: "amount",
      newValue: "100",
      reason: "demo",
      proposedByAgent: "agent-1",
      onBehalfOfMember: "rep-1",
      status: "approved",
      createdAt: "2026-12-12T00:00:00.000Z",
      decidedByMember: "owner-1",
      decidedAt: "2026-12-12T00:00:00.000Z",
    }),
  };
}
