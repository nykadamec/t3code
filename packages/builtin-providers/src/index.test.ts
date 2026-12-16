import { expect, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";

import { OPENCODE_ACP_INSTANCE_ID, builtinAcpConfig } from "./acp.ts";
import { withBuiltinProviders } from "./index.ts";
import {
  builtinProviderConfig,
  OPENROUTER_ACP_INSTANCE_ID,
  OPENROUTER_PROVIDER_INSTANCE_ID,
} from "./provider.ts";

it("adds bundled instances without overwriting user choices", () => {
  const seeded = withBuiltinProviders(
    {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        [OPENCODE_ACP_INSTANCE_ID]: {
          ...builtinAcpConfig(),
          displayName: "My ACP",
          enabled: false,
        },
      },
      textGenerators: {
        [OPENROUTER_PROVIDER_INSTANCE_ID]: {
          ...builtinProviderConfig(),
          label: "My Router",
          baseUrl: "https://example.test/v1",
        },
      },
    },
    { commandPath: "/custom/opencode" },
  );

  expect(seeded.providerInstances[OPENCODE_ACP_INSTANCE_ID]).toMatchObject({
    displayName: "My ACP",
    enabled: false,
  });
  expect(seeded.textGenerators[OPENROUTER_PROVIDER_INSTANCE_ID]?.baseUrl).toBe(
    "https://example.test/v1",
  );
  expect(seeded.textGenerators[OPENROUTER_PROVIDER_INSTANCE_ID]?.label).toBe("My Router");
});

it("uses the supplied ACP executable only when seeding a new instance", () => {
  const seeded = withBuiltinProviders(
    { ...DEFAULT_SERVER_SETTINGS, providerInstances: {}, textGenerators: {} },
    { commandPath: "/custom/opencode" },
  );

  expect(seeded.providerInstances[OPENCODE_ACP_INSTANCE_ID]?.config).toMatchObject({
    commandPath: "/custom/opencode",
  });
  expect(seeded.textGenerators[OPENROUTER_PROVIDER_INSTANCE_ID]).toEqual(builtinProviderConfig());
});

it("exposes OpenRouter as an ACP provider with a redacted key", () => {
  const seeded = withBuiltinProviders(
    { ...DEFAULT_SERVER_SETTINGS, providerInstances: {}, textGenerators: {} },
    { commandPath: "/custom/opencode" },
  );
  const instance = seeded.providerInstances[OPENROUTER_ACP_INSTANCE_ID];

  expect(instance?.driver).toBe("acpRegistry");
  expect(instance?.displayName).toBe("OpenRouter");
  expect(instance?.environment).toEqual([
    { name: "OPENROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true },
  ]);
  expect(instance?.config).toMatchObject({ commandPath: "/custom/opencode", commandArgs: ["acp"] });
});

it("exposes OpenRouter as an ACP provider for threads", () => {
  const seeded = withBuiltinProviders(
    { ...DEFAULT_SERVER_SETTINGS, providerInstances: {}, textGenerators: {} },
    { commandPath: "/custom/opencode" },
  );
  const instance = seeded.providerInstances[OPENROUTER_ACP_INSTANCE_ID];

  expect(instance?.driver).toBe("acpRegistry");
  expect(instance?.displayName).toBe("OpenRouter");
  expect(instance?.enabled).toBe(true);
  expect(instance?.config).toMatchObject({ commandPath: "/custom/opencode", commandArgs: ["acp"] });
  expect(instance?.environment).toEqual([
    { name: "OPENROUTER_API_KEY", value: "", sensitive: true, valueRedacted: true },
  ]);
});
