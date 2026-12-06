export const MEMBER_PROVISION_PATH = "/v1/member/provision";

export const MEMBER_DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

export interface MemberProvisionRequest {
  deviceId: string;
  deviceName?: string;
  currentKey?: string;
}

export interface MemberProvisionModel {
  id: string;
  name: string;
  contextWindow?: number;
  maxOutput?: number;
}

export interface MemberProvisionActive {
  status: "active";
  org: { id: string; name: string };
  provider: {
    id: "team";
    name: string;
    baseUrl: string;
    apiKey: string;
    models: MemberProvisionModel[];
  };
  limits: { monthlyTokens: number | null; usedTokens: number; period: string };
  refreshSeconds: number;
}

export interface MemberProvisionNone {
  status: "none";
  reason?: "no-models" | "no-provider";
}

export type MemberProvisionResponse = MemberProvisionActive | MemberProvisionNone;
