import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import {
  PLUGIN_API_VERSION,
  prepareManifestInput,
  PluginManifest,
  type PluginCommand,
  type PluginManifest as Manifest,
  type PluginPanel,
  type PluginSettingField,
  type PluginSettingsPage,
} from "./manifest.ts";

export type ManifestResult =
  | { readonly _tag: "ok"; readonly manifest: Manifest }
  | { readonly _tag: "error"; readonly message: string };

/** The single entry point for a manifest read from disk: normalizes, then decodes. */
export function parseManifest(input: unknown): ManifestResult {
  const prepared = prepareManifestInput(input);
  if (
    typeof prepared === "object" &&
    prepared !== null &&
    "apiVersion" in prepared &&
    typeof prepared.apiVersion === "number" &&
    prepared.apiVersion !== PLUGIN_API_VERSION
  ) {
    return {
      _tag: "error",
      message: `Plugin API version ${String(prepared.apiVersion)} needs a newer T3 Code.`,
    };
  }
  const decoded = Schema.decodeUnknownResult(PluginManifest)(prepared);
  if (Result.isFailure(decoded)) return { _tag: "error", message: String(decoded.failure) };
  return { _tag: "ok", manifest: decoded.success };
}

function isJsEntry(path: string): boolean {
  return path.endsWith(".js") || path.endsWith(".mjs");
}

function validSettingValue(field: PluginSettingField, value: unknown): boolean {
  switch (field.type) {
    case "boolean":
      return typeof value === "boolean";
    case "text":
      return (
        typeof value === "string" &&
        (field.maxLength === undefined || value.length <= field.maxLength)
      );
    case "number":
      return (
        typeof value === "number" &&
        Number.isFinite(value) &&
        (field.min === undefined || value >= field.min) &&
        (field.max === undefined || value <= field.max)
      );
    case "select":
      return typeof value === "string" && field.options.includes(value);
  }
}

/** Stored values are untrusted: unknown keys, wrong types and out-of-range numbers fall back. */
export function resolveSettings(
  manifest: Manifest,
  stored: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const fields = manifest.contributes.settings ?? {};
  const resolved: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    const value: unknown = stored[key];
    resolved[key] = value !== undefined && validSettingValue(field, value) ? value : field.default;
  }
  return resolved;
}

export function settingKeys(manifest: Manifest): ReadonlyArray<string> {
  return Object.keys(manifest.contributes.settings ?? {});
}

/** Structural problems the schema cannot express, reported together so the page can list them. */
export function validateManifestIssues(manifest: Manifest): ReadonlyArray<string> {
  const issues: Array<string> = [];
  const { commands, settingsPages, panels, settings } = manifest.contributes;

  if (manifest.execution === "trusted-worker") {
    if (manifest.main === undefined) issues.push("A trusted worker needs `main`.");
    else if (!isJsEntry(manifest.main)) issues.push("`main` must be a .js or .mjs file.");
  } else if (manifest.main !== undefined) {
    issues.push("`main` requires `execution: trusted-worker`.");
  }
  if (manifest.capabilities.includes("network") && manifest.execution !== "trusted-worker") {
    issues.push("`network` requires `execution: trusted-worker`; frames have no network.");
  }
  if (
    manifest.execution !== "declarative" &&
    settings !== undefined &&
    !manifest.capabilities.includes("settings:own")
  ) {
    issues.push("Code and panels need the `settings:own` capability to read settings.");
  }
  if (manifest.execution === "declarative" && (panels ?? []).length > 0) {
    issues.push("Panels need `execution: sandboxed-ui` or higher.");
  }

  const commandIds = new Set<string>();
  for (const command of commands ?? []) {
    if (commandIds.has(command.id)) issues.push(`Duplicate command id "${command.id}".`);
    commandIds.add(command.id);
    if (command.action !== undefined && command.handler !== undefined) {
      issues.push(`Command "${command.id}" has both an action and a handler.`);
    }
    if (command.action === undefined && command.handler === undefined) {
      issues.push(`Command "${command.id}" has neither an action nor a handler.`);
    }
    if (
      command.handler !== undefined &&
      manifest.execution === "declarative"
    ) {
      issues.push(`Command "${command.id}" has a handler but uses the declarative profile.`);
    }
    if (command.action?.type === "shell" && !manifest.capabilities.includes("shell:run")) {
      issues.push(`Command "${command.id}" runs a shell without the "shell:run" permission.`);
    }
  }

  const pageIds = new Set<string>();
  for (const page of settingsPages ?? []) {
    if (pageIds.has(page.id)) issues.push(`Duplicate settings page id "${page.id}".`);
    pageIds.add(page.id);
    const sectionIds = new Set<string>();
    for (const section of page.sections) {
      if (sectionIds.has(section.id)) {
        issues.push(`Duplicate section id "${section.id}" in page "${page.id}".`);
      }
      sectionIds.add(section.id);
      for (const row of section.rows) {
        if (row.type === "setting" && !Object.hasOwn(settings ?? {}, row.key)) {
          issues.push(`Page "${page.id}" shows undeclared setting "${row.key}".`);
        }
        if (row.type === "action" && !commandIds.has(row.command)) {
          issues.push(`Page "${page.id}" references unknown command "${row.command}".`);
        }
      }
    }
  }

  const panelIds = new Set<string>();
  for (const panel of panels ?? []) {
    if (panelIds.has(panel.id)) issues.push(`Duplicate panel id "${panel.id}".`);
    panelIds.add(panel.id);
  }

  return issues;
}

export interface PluginEntry {
  readonly manifest: Manifest;
  readonly enabled: boolean;
  readonly hiddenSettingsPages?: ReadonlyArray<string>;
}

export interface RegisteredCommand {
  readonly pluginId: string;
  readonly command: PluginCommand;
}

export interface RegisteredSettingsPage {
  readonly pluginId: string;
  readonly page: PluginSettingsPage;
}

export interface RegisteredPanel {
  readonly pluginId: string;
  readonly panel: PluginPanel;
}

export interface PluginRegistry {
  readonly commands: ReadonlyArray<RegisteredCommand>;
  readonly settingsPages: ReadonlyArray<RegisteredSettingsPage>;
  readonly panels: ReadonlyArray<RegisteredPanel>;
}

const EMPTY_REGISTRY: PluginRegistry = { commands: [], settingsPages: [], panels: [] };

/**
 * Enabled plugins only. Contributions are keyed by plugin id, so two plugins may both call their
 * page "Notes" without overwriting each other.
 */
export function buildRegistry(entries: ReadonlyArray<PluginEntry>): PluginRegistry {
  const enabled = entries
    .filter((entry) => entry.enabled)
    .toSorted((left, right) => left.manifest.id.localeCompare(right.manifest.id));
  if (enabled.length === 0) return EMPTY_REGISTRY;

  const commands: Array<RegisteredCommand> = [];
  const settingsPages: Array<RegisteredSettingsPage> = [];
  const panels: Array<RegisteredPanel> = [];
  const seenCommands = new Set<string>();
  const seenPages = new Set<string>();
  const seenPanels = new Set<string>();

  for (const entry of enabled) {
    const pluginId = entry.manifest.id;
    for (const command of entry.manifest.contributes.commands ?? []) {
      const key = `${pluginId}:${command.id}`;
      if (seenCommands.has(key)) continue;
      seenCommands.add(key);
      commands.push({ pluginId, command });
    }
    const hidden = new Set(entry.hiddenSettingsPages ?? []);
    for (const page of entry.manifest.contributes.settingsPages ?? []) {
      if (hidden.has(page.id)) continue;
      const key = `${pluginId}:${page.id}`;
      if (seenPages.has(key)) continue;
      seenPages.add(key);
      settingsPages.push({ pluginId, page });
    }
    for (const panel of entry.manifest.contributes.panels ?? []) {
      const key = `${pluginId}:${panel.id}`;
      if (seenPanels.has(key)) continue;
      seenPanels.add(key);
      panels.push({ pluginId, panel });
    }
  }

  settingsPages.sort((left, right) => {
    const order = (left.page.order ?? Number.MAX_SAFE_INTEGER) -
      (right.page.order ?? Number.MAX_SAFE_INTEGER);
    return order !== 0 ? order : left.page.title.localeCompare(right.page.title);
  });

  return { commands, settingsPages, panels };
}
