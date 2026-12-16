import type { ServerSettings } from "@t3tools/contracts";

import { builtinAcpInstances, type AcpOptions } from "./acp.ts";
import {
  builtinOpenRouterAcpConfig,
  builtinTextGenerators,
  OPENROUTER_ACP_INSTANCE_ID,
} from "./provider.ts";

export * from "./acp.ts";
export * from "./provider.ts";

/**
 * Adds the bundled instances that are missing, leaving the user's own entries untouched.
 * The caller supplies the machine-specific ACP executable path.
 */
export const withBuiltinProviders = (
  settings: ServerSettings,
  options: AcpOptions = {},
): ServerSettings => ({
  ...settings,
  providerInstances: {
    ...builtinAcpInstances(options),
    [OPENROUTER_ACP_INSTANCE_ID]: builtinOpenRouterAcpConfig(options.commandPath),
    ...settings.providerInstances,
  },
  textGenerators: { ...builtinTextGenerators(), ...settings.textGenerators },
});
