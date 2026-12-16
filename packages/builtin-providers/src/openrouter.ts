import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts";

import { DEFAULT_ACP_COMMAND_PATH } from "./acp.ts";

/** ACP-backed provider instance that exposes OpenRouter models in thread model pickers. */
export const OPENROUTER_ACP_INSTANCE_ID = ProviderInstanceId.make("openrouter-acp");

export const OPENROUTER_API_KEY_ENV = "OPENROUTER_API_KEY";

/**
 * The key is not bundled: SettingsSecret's redacted marker tells the server to read it from the
 * local secret store. The text generator's existing OpenRouter key is copied there on load.
 */
export const builtinOpenRouterAcpConfig = (): ProviderInstanceConfig => ({
  driver: ProviderDriverKind.make("acpRegistry"),
  displayName: "OpenRouter",
  enabled: true,
  config: {
    source: "local",
    commandPath: DEFAULT_ACP_COMMAND_PATH,
    commandArgs: ["acp"],
    agentId: "opencode",
  },
  environment: [{ name: OPENROUTER_API_KEY_ENV, value: "", sensitive: true, valueRedacted: true }],
});
