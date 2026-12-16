import { describe, expect, it } from "vite-plus/test";

import {
  BLOCKING_TOOL_NAMES,
  dispatchToolCall,
  END_CONVERSATION,
  LIVE_VOICE_TOOLS,
  unavailable,
} from "./tools.ts";

describe("Gemini Live tool bridge", () => {
  it("declares blocking tools the model must wait for", () => {
    expect(BLOCKING_TOOL_NAMES.has(END_CONVERSATION)).toBe(true);
    expect(BLOCKING_TOOL_NAMES.has("ask_thread")).toBe(false);
    expect(LIVE_VOICE_TOOLS.length).toBeGreaterThanOrEqual(15);
  });

  it("dispatches to a supplied handler", async () => {
    const result = await dispatchToolCall(
      { ask_thread: async ({ request }) => ({ status: "queued", request }) },
      "ask_thread",
      { request: "fix the tests" },
    );
    expect(result).toEqual({ status: "queued", request: "fix the tests" });
  });

  it("answers unknown tools with an error instead of failing the call", async () => {
    expect(await dispatchToolCall({}, "missing_tool", {})).toEqual(unavailable("missing_tool"));
  });
});
