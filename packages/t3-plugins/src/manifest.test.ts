import { describe, expect, it } from "@effect/vitest";

import { parseManifest } from "./registry.ts";

const minimal = {
  id: "example.minimal",
  name: "Minimal",
  version: "1.0.0",
  apiVersion: 1,
};

describe("parseManifest", () => {
  it("fills execution, capabilities and contributions a small plugin leaves out", () => {
    const result = parseManifest(minimal);
    expect(result._tag).toBe("ok");
    if (result._tag !== "ok") return;
    expect(result.manifest.execution).toBe("declarative");
    expect(result.manifest.capabilities).toEqual([]);
    expect(result.manifest.contributes).toEqual({});
  });

  it("ignores keys from a newer T3 Code", () => {
    const result = parseManifest({ ...minimal, somethingNew: { nested: true } });
    expect(result._tag).toBe("ok");
  });

  it("refuses an id that is not lowercase DNS-ish", () => {
    expect(parseManifest({ ...minimal, id: "Bad Id" })._tag).toBe("error");
  });

  it("refuses a version that is not semver", () => {
    expect(parseManifest({ ...minimal, version: "v1" })._tag).toBe("error");
  });

  it("explains a manifest written for a newer plugin API", () => {
    const result = parseManifest({ ...minimal, apiVersion: 2 });
    expect(result._tag).toBe("error");
    if (result._tag !== "error") return;
    expect(result.message).toContain("newer T3 Code");
  });
});
