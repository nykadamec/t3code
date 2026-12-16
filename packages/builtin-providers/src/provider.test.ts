import { expect, it } from "@effect/vitest";
import { ProviderInstanceId } from "@t3tools/contracts";

import {
  builtinProviderConfig,
  builtinTextGenerators,
  OPENROUTER_PROVIDER_INSTANCE_ID,
} from "./provider.ts";

it("uses a distinct text-generator instance id and never bundles an API key", () => {
  expect(OPENROUTER_PROVIDER_INSTANCE_ID).not.toEqual(ProviderInstanceId.make("opencode-acp"));
  expect(builtinProviderConfig()).toEqual({
    kind: "openaiCompatible",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey: "",
    enabled: true,
  });
  expect(builtinTextGenerators()[OPENROUTER_PROVIDER_INSTANCE_ID]).toEqual(builtinProviderConfig());
});
