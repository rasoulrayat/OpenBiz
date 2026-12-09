import type { OpenBizRuntime } from "./contract";

let installed: OpenBizRuntime | null = null;

export function installOpenBizRuntime(runtime: OpenBizRuntime | null): void {
  installed = runtime;
}

export function openBizRuntime(): OpenBizRuntime | null {
  return installed;
}
