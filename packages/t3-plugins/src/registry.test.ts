import { describe, expect, it } from "@effect/vitest";

import type { PluginManifest } from "./manifest.ts";
import {
  buildRegistry,
  parseManifest,
  resolveSettings,
  validateManifestIssues,
} from "./registry.ts";

function manifest(input: object): PluginManifest {
  const parsed = parseManifest(input);
  if (parsed._tag !== "ok") throw new Error(parsed.message);
  return parsed.manifest;
}

describe("resolveSettings", () => {
  const plugin = manifest({
    id: "example.settings",
    name: "Settings",
    version: "1.0.0",
    apiVersion: 1,
    contributes: {
      settings: {
        notes: { type: "text", title: "Notes", default: "" },
        days: { type: "number", title: "Days", default: 1, min: 1, max: 30 },
        mode: { type: "select", title: "Mode", default: "fast", options: ["fast", "slow"] },
      },
    },
  });

  it("keeps valid values and fills the rest from defaults", () => {
    expect(resolveSettings(plugin, { notes: "hello", days: 7, mode: "slow" })).toEqual({
      notes: "hello",
      days: 7,
      mode: "slow",
    });
  });

  it("drops unknown keys, wrong types and out-of-range numbers", () => {
    expect(resolveSettings(plugin, { notes: 5, days: 99, mode: "other", extra: true })).toEqual({
      notes: "",
      days: 1,
      mode: "fast",
    });
  });
});

describe("validateManifestIssues", () => {
  it("passes a clean declarative plugin", () => {
    const plugin = manifest({
      id: "example.clean",
      name: "Clean",
      version: "1.0.0",
      apiVersion: 1,
      execution: "sandboxed-ui",
      capabilities: ["settings:own"],
      contributes: {
        settings: { notes: { type: "text", title: "Notes", default: "" } },
        settingsPages: [
          {
            id: "notes",
            title: "Notes",
            sections: [{ id: "main", title: "Main", rows: [{ type: "setting", key: "notes" }] }],
          },
        ],
        panels: [{ id: "notes", title: "Notes", entry: "panel.html" }],
        commands: [
          { id: "open", title: "Open", action: { type: "open-url", url: "https://t3.codes" } },
        ],
      },
    });
    expect(validateManifestIssues(plugin)).toEqual([]);
  });

  it("reports cross-field problems together", () => {
    const plugin = manifest({
      id: "example.broken",
      name: "Broken",
      version: "1.0.0",
      apiVersion: 1,
      contributes: {
        settingsPages: [
          {
            id: "notes",
            title: "Notes",
            sections: [
              {
                id: "main",
                title: "Main",
                rows: [
                  { type: "setting", key: "missing" },
                  { type: "action", title: "Run", command: "missing" },
                ],
              },
            ],
          },
        ],
        commands: [
          {
            id: "run",
            title: "Run",
            action: { type: "shell", command: "./run.sh", cwd: "plugin" },
          },
        ],
      },
    });
    const issues = validateManifestIssues(plugin).join("\n");
    expect(issues).toContain("shell:run");
    expect(issues).toContain("undeclared setting");
    expect(issues).toContain("unknown command");
  });

  it("requires main for a trusted worker", () => {
    const plugin = manifest({
      id: "example.code",
      name: "Code",
      version: "1.0.0",
      apiVersion: 1,
      execution: "trusted-worker",
      contributes: {
        commands: [{ id: "run", title: "Run", handler: "run" }],
      },
    });
    expect(validateManifestIssues(plugin).join("\n")).toContain("needs `main`");
  });

  it("refuses a panel on the declarative profile", () => {
    const plugin = manifest({
      id: "example.too-low",
      name: "Too low",
      version: "1.0.0",
      apiVersion: 1,
      contributes: {
        panels: [{ id: "notes", title: "Notes", entry: "panel.html" }],
      },
    });
    expect(validateManifestIssues(plugin).join("\n")).toContain("sandboxed-ui");
  });
});

describe("buildRegistry", () => {
  const first = manifest({
    id: "example.first",
    name: "First",
    version: "1.0.0",
    apiVersion: 1,
    execution: "sandboxed-ui",
    contributes: {
      settingsPages: [
        {
          id: "later",
          title: "Later",
          order: 20,
          sections: [{ id: "s", title: "S", rows: [{ type: "markdown", markdown: "x" }] }],
        },
        {
          id: "sooner",
          title: "Sooner",
          order: 1,
          sections: [{ id: "s", title: "S", rows: [{ type: "markdown", markdown: "x" }] }],
        },
      ],
      panels: [{ id: "notes", title: "Notes", entry: "panel.html" }],
      commands: [
        { id: "run", title: "Run", action: { type: "open-url", url: "https://t3.codes" } },
      ],
    },
  });
  const second = manifest({
    id: "example.second",
    name: "Second",
    version: "1.0.0",
    apiVersion: 1,
    execution: "sandboxed-ui",
    contributes: {
      panels: [{ id: "notes", title: "Notes", entry: "panel.html" }],
    },
  });

  it("skips disabled plugins and hidden settings pages", () => {
    const registry = buildRegistry([
      { manifest: first, enabled: false },
      { manifest: second, enabled: true, hiddenSettingsPages: ["notes"] },
    ]);
    expect(registry.commands).toHaveLength(0);
    // Hiding a settings page does not hide the plugin's right-panel surface.
    expect(registry.panels.map((entry) => entry.pluginId)).toEqual(["example.second"]);
    expect(registry.settingsPages).toHaveLength(0);
  });

  it("keeps contributions from different plugins apart and orders pages", () => {
    const registry = buildRegistry([
      { manifest: first, enabled: true },
      { manifest: second, enabled: true },
    ]);
    expect(registry.panels.map((entry) => entry.pluginId)).toEqual([
      "example.first",
      "example.second",
    ]);
    expect(registry.settingsPages.map((entry) => entry.page.id)).toEqual(["sooner", "later"]);
  });
});
