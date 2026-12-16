import * as Schema from "effect/Schema";

/** The one manifest shape this build understands. A higher value needs a newer T3 Code. */
export const PLUGIN_API_VERSION = 1;

const ShortId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/),
  Schema.isMaxLength(128),
);

export const PluginId = ShortId;
export type PluginId = typeof PluginId.Type;

const AssetPath = Schema.String.check(
  Schema.isPattern(/^(?![\\/])(?:[\w.-]+\/)*[\w.-]+$/),
  Schema.isMaxLength(256),
);

const HttpsUrl = Schema.String.check(Schema.isPattern(/^https:\/\/[^\s]+$/));

const SemVer = Schema.String.check(
  Schema.isPattern(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/),
  Schema.isMaxLength(64),
);

/** Least authority first, as in Orca: a profile decides what installing asks the user to approve. */
export const PluginExecution = Schema.Literals(["declarative", "sandboxed-ui", "trusted-worker"]);
export type PluginExecution = typeof PluginExecution.Type;

export const PluginCapability = Schema.Literals(["settings:own", "network", "shell:run"]);
export type PluginCapability = typeof PluginCapability.Type;

const FieldLabels = {
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
};

export const PluginSettingField = Schema.Union([
  Schema.Struct({
    ...FieldLabels,
    type: Schema.Literal("boolean"),
    default: Schema.Boolean,
  }),
  Schema.Struct({
    ...FieldLabels,
    type: Schema.Literal("text"),
    default: Schema.String,
    multiline: Schema.optionalKey(Schema.Boolean),
    maxLength: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    ...FieldLabels,
    type: Schema.Literal("number"),
    default: Schema.Number,
    min: Schema.optionalKey(Schema.Number),
    max: Schema.optionalKey(Schema.Number),
  }),
  Schema.Struct({
    ...FieldLabels,
    type: Schema.Literal("select"),
    default: Schema.String,
    options: Schema.Array(Schema.String).check(Schema.isMinLength(1)),
  }),
]);
export type PluginSettingField = typeof PluginSettingField.Type;

export const PluginCommandAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("shell"),
    command: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4_096)),
    cwd: Schema.Literal("plugin"),
  }),
  Schema.Struct({
    type: Schema.Literal("open-url"),
    url: HttpsUrl,
  }),
]);
export type PluginCommandAction = typeof PluginCommandAction.Type;

export const PluginCommand = Schema.Struct({
  id: ShortId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
  action: Schema.optionalKey(PluginCommandAction),
  handler: Schema.optionalKey(ShortId),
  result: Schema.optionalKey(Schema.Literals(["markdown", "text", "none"])),
});
export type PluginCommand = typeof PluginCommand.Type;

export const PluginSettingsRow = Schema.Union([
  Schema.Struct({ type: Schema.Literal("setting"), key: ShortId }),
  Schema.Struct({
    type: Schema.Literal("markdown"),
    markdown: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(8_192)),
  }),
  Schema.Struct({
    type: Schema.Literal("action"),
    title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
    command: ShortId,
  }),
]);
export type PluginSettingsRow = typeof PluginSettingsRow.Type;

export const PluginSettingsSection = Schema.Struct({
  id: ShortId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  rows: Schema.Array(PluginSettingsRow).check(Schema.isMinLength(1)),
});
export type PluginSettingsSection = typeof PluginSettingsSection.Type;

/** A settings page is rendered with native rows, never in an iframe. */
export const PluginSettingsPage = Schema.Struct({
  id: ShortId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  icon: Schema.optionalKey(AssetPath),
  order: Schema.optionalKey(Schema.Number),
  sections: Schema.Array(PluginSettingsSection).check(Schema.isMinLength(1)),
});
export type PluginSettingsPage = typeof PluginSettingsPage.Type;

/** A right-panel surface is an HTML file rendered in a sandboxed iframe. */
export const PluginPanel = Schema.Struct({
  id: ShortId,
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  icon: Schema.optionalKey(AssetPath),
  entry: AssetPath,
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1_024))),
});
export type PluginPanel = typeof PluginPanel.Type;

export const PluginContributions = Schema.Struct({
  settings: Schema.optionalKey(Schema.Record(ShortId, PluginSettingField)),
  settingsPages: Schema.optionalKey(Schema.Array(PluginSettingsPage)),
  panels: Schema.optionalKey(Schema.Array(PluginPanel)),
  commands: Schema.optionalKey(Schema.Array(PluginCommand)),
});
export type PluginContributions = typeof PluginContributions.Type;

export const PluginManifest = Schema.Struct({
  $schema: Schema.optionalKey(HttpsUrl),
  id: PluginId,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160)),
  version: SemVer,
  apiVersion: Schema.Literal(PLUGIN_API_VERSION),
  execution: PluginExecution,
  main: Schema.optionalKey(AssetPath),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_048))),
  author: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
  homepage: Schema.optionalKey(HttpsUrl),
  icon: Schema.optionalKey(AssetPath),
  capabilities: Schema.Array(PluginCapability),
  contributes: PluginContributions,
});
export type PluginManifest = typeof PluginManifest.Type;

/**
 * Fills the three fields authors may leave out, so a tiny plugin is a tiny file. `parseManifest`
 * calls this before decoding; direct `Schema.is(PluginManifest)` stays strict.
 */
export function prepareManifestInput(input: unknown): unknown {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return input;
  const candidate = input as Record<string, unknown>;
  const withDefaults: Record<string, unknown> = {
    execution: "declarative",
    capabilities: [],
    contributes: {},
    ...candidate,
  };
  for (const key of ["execution", "capabilities", "contributes"] as const) {
    if (withDefaults[key] === undefined) withDefaults[key] = key === "capabilities" ? [] : {};
  }
  return withDefaults;
}
