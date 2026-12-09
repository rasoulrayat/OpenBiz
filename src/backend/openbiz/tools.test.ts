import { describe, expect, it } from "vitest";
import { BUILTIN_TOOL_CATALOG, resolveDeferredTool } from "../agent/tool-catalog";
import { OPENBIZ_SALES_TOOLS } from "./sales";

const call = (name: string, args: unknown) => ({
  threadId: "thread-1",
  turnId: "turn-1",
  callId: "call-1",
  namespace: "openbot",
  tool: "tool_call",
  arguments: { name, arguments: args },
});

describe("OpenBiz tool catalog", () => {
  it("lists every sales tool in the built-in catalog", () => {
    const names = BUILTIN_TOOL_CATALOG.filter((entry) => entry.namespace === "openbiz").map((entry) => entry.tool);
    expect(names).toEqual([...OPENBIZ_SALES_TOOLS]);
  });

  it("resolves openbiz.list_deals through tool_call", () => {
    const resolved = resolveDeferredTool(call("openbiz.list_deals", { stage: "won", limit: 5 }), "codex");
    expect(resolved).toMatchObject({ namespace: "openbiz", tool: "list_deals", arguments: { stage: "won", limit: 5 } });
  });

  it("advertises strict argument objects", () => {
    const entry = BUILTIN_TOOL_CATALOG.find((tool) => tool.name === "openbiz.propose_deal_change");
    expect(entry?.inputSchema).toMatchObject({
      additionalProperties: false,
      required: ["dealId", "field", "newValue", "reason"],
    });
  });
});
