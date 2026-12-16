import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
  type ServerSettings,
} from "@t3tools/contracts";

/** Instance id of the bundled OpenCode provider that speaks ACP. */
export const OPENCODE_ACP_INSTANCE_ID = ProviderInstanceId.make("opencode-acp");

export const DEFAULT_ACP_COMMAND_PATH = "/Users/dominikadamec/.opencode/bin/opencode";

export interface AcpOptions {
  /** Overrides the executable the bundled ACP instance launches. */
  readonly commandPath?: string;
}

export const builtinAcpConfig = (options: AcpOptions = {}): ProviderInstanceConfig => ({
  driver: ProviderDriverKind.make("acpRegistry"),
  displayName: "OpenCode (ACP)",
  enabled: true,
  config: {
    commandPath: options.commandPath ?? DEFAULT_ACP_COMMAND_PATH,
    commandArgs: ["acp"],
    agentId: "opencode",
  },
});

export const builtinAcpInstances = (
  options: AcpOptions = {},
): ServerSettings["providerInstances"] => ({
  [OPENCODE_ACP_INSTANCE_ID]: builtinAcpConfig(options),
});
