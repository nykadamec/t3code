import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts";

import { OPENCODE_ACP_INSTANCE_ID, builtinAcpConfig, builtinAcpInstances } from "./acp.ts";

it("uses a distinct ACP instance id with an overridable executable", () => {
  expect(OPENCODE_ACP_INSTANCE_ID).not.toEqual(ProviderInstanceId.make("openrouter"));
  expect(builtinAcpConfig({ commandPath: "/custom/opencode" })).toEqual({
    driver: ProviderDriverKind.make("acpRegistry"),
    displayName: "OpenCode (ACP)",
    enabled: true,
    config: {
      commandPath: "/custom/opencode",
      commandArgs: ["acp"],
      agentId: "opencode",
    },
  });
  expect(builtinAcpInstances()[OPENCODE_ACP_INSTANCE_ID]).toEqual(builtinAcpConfig());
});
