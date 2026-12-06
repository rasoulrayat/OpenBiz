import type { Effect } from "effect";
import type { CentralAuthManager } from "../central-auth-manager";

export type OrgMemberAccountStatus = "signed_in" | "signed_out" | "pending";

export interface OrgMemberAccount {
  status(): OrgMemberAccountStatus;
  accountId(): string | null;
  accessToken(): Effect.Effect<string | null>;
  refused(token: string): void;
  subscribe(listener: () => void): () => void;
}

export function orgMemberAccountFrom(
  auth: Pick<CentralAuthManager, "getState" | "memberAccessToken" | "liveSocketRefused" | "on" | "off">,
): OrgMemberAccount {
  return {
    status: () => {
      const { status } = auth.getState();
      return status === "signed_in" || status === "signed_out" ? status : "pending";
    },
    accountId: () => {
      const state = auth.getState();
      return state.status === "signed_in" ? state.user.id : null;
    },
    accessToken: () => auth.memberAccessToken(),
    refused: (token) => auth.liveSocketRefused(token),
    subscribe: (listener) => {
      auth.on("changed", listener);
      return () => auth.off("changed", listener);
    },
  };
}
