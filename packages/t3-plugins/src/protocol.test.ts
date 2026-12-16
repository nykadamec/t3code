import { describe, expect, it } from "@effect/vitest";

import { isAllowedSettingKey, isHostMessage, isPluginMessage } from "./protocol.ts";

const nonce = "0123456789abcdef0123456789abcdef";

describe("frame messages", () => {
  it("requires a host-created nonce", () => {
    expect(
      isHostMessage({
        type: "invoke",
        nonce: "short",
        requestId: "1",
        commandId: "run",
        invocation: {
          environmentId: "local",
          threadId: "thread-1",
          projectId: null,
          projectName: null,
        },
        settings: {},
      }),
    ).toBe(false);
  });

  it("accepts a valid invoke", () => {
    expect(
      isHostMessage({
        type: "invoke",
        nonce,
        requestId: "1",
        commandId: "run",
        invocation: {
          environmentId: "local",
          threadId: "thread-1",
          projectId: null,
          projectName: null,
        },
        settings: { days: 1 },
      }),
    ).toBe(true);
  });

  it("refuses a plugin message that tries to run a shell", () => {
    expect(isPluginMessage({ type: "shell:run", nonce, command: "rm -rf /" })).toBe(false);
  });

  it("accepts settings:set only with a nonce and a key", () => {
    expect(isPluginMessage({ type: "settings:set", nonce, key: "notes", value: "hi" })).toBe(true);
    expect(isPluginMessage({ type: "settings:set", nonce, value: "hi" })).toBe(false);
  });

  it("checks setting keys against the manifest", () => {
    expect(isAllowedSettingKey({ notes: "text" }, "notes")).toBe(true);
    expect(isAllowedSettingKey({ notes: "text" }, "other")).toBe(false);
  });
});
