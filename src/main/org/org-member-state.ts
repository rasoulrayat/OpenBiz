import { isDynamicRecord } from "@openbot/contracts/runtime-values";
import { Effect } from "effect";
import { isMissingFileError } from "../../backend/file-errors";
import { type PreferenceFileFailure, readPreferenceFile, writePreferenceFile } from "../preference-file";

export const ORG_MEMBER_FILE = "openbot-org-member-v1.json";

export interface OrgMemberState {
  readonly deviceId: string;
  readonly managedProviderId: string | null;
  readonly orgId: string | null;
  readonly lastModelsFingerprint: string | null;
}

export interface OrgMemberStateStore {
  readonly load: Effect.Effect<OrgMemberState | null, PreferenceFileFailure>;
  readonly save: (state: OrgMemberState) => Effect.Effect<void, PreferenceFileFailure>;
}

const nullableText = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

function decodeState(value: unknown): OrgMemberState | null {
  if (!isDynamicRecord(value) || value.version !== 1 || typeof value.deviceId !== "string" || !value.deviceId)
    return null;
  return {
    deviceId: value.deviceId,
    managedProviderId: nullableText(value.managedProviderId),
    orgId: nullableText(value.orgId),
    lastModelsFingerprint: nullableText(value.lastModelsFingerprint),
  };
}

export function fileOrgMemberStateStore(path: string): OrgMemberStateStore {
  return {
    load: readPreferenceFile(path, decodeState).pipe(
      Effect.catch((failure) =>
        isMissingFileError(failure.cause) || failure.cause instanceof SyntaxError
          ? Effect.succeed(null)
          : Effect.fail(failure),
      ),
    ),
    save: (state) => writePreferenceFile(path, { version: 1, ...state }),
  };
}
