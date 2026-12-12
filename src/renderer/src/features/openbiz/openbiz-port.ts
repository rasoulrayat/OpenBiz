import type { OpenBotDesktopApi } from "@openbot/contracts/ipc";

export type OpenBizPort = OpenBotDesktopApi["openbiz"];

export function openBizPort(): OpenBizPort | null {
  const openbot = (window as unknown as { openbot?: Partial<OpenBotDesktopApi> | undefined }).openbot;
  return openbot?.openbiz ?? null;
}
