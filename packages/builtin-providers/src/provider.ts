import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ServerSettings,
  type TextGeneratorConfig,
} from "@t3tools/contracts";

import { DEFAULT_ACP_COMMAND_PATH } from "./acp.ts";

/** Instance id of the bundled OpenAI-compatible text generator (OpenRouter). */
export const OPENROUTER_PROVIDER_INSTANCE_ID = ProviderInstanceId.make("openrouter");

/** Instance id of OpenRouter exposed as a full ACP coding provider for threads. */
export const OPENROUTER_ACP_INSTANCE_ID = ProviderInstanceId.make("openrouter-acp");

export const OPENROUTER_API_KEY_ENV_NAME = "OPENROUTER_API_KEY";

/** OpenCode reads this variable to expose `openrouter/...` models over ACP. */
export const builtinOpenRouterAcpConfig = (
  commandPath: string = DEFAULT_ACP_COMMAND_PATH,
): ProviderInstanceConfig => ({
  driver: ProviderDriverKind.make("acpRegistry"),
  displayName: "OpenRouter",
  enabled: true,
  config: {
    commandPath,
    commandArgs: ["acp"],
    agentId: "opencode",
  },
  environment: [
    {
      name: OPENROUTER_API_KEY_ENV_NAME,
      value: "",
      sensitive: true,
      valueRedacted: true,
    },
  ],
});

/**
 * No API key is bundled: the key stays in the local secret store, or the user adds it in
 * Settings -> Providers -> Text generators.
 */
export const builtinProviderConfig = (): TextGeneratorConfig => ({
  kind: "openaiCompatible",
  label: "OpenRouter",
  baseUrl: "https://openrouter.ai/api/v1",
  apiKey: "",
  enabled: true,
});

export const builtinTextGenerators = (): ServerSettings["textGenerators"] => ({
  [OPENROUTER_PROVIDER_INSTANCE_ID]: builtinProviderConfig(),
});
