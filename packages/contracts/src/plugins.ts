import * as Schema from "effect/Schema";

/**
 * Wire shape only. The manifest itself stays a `t3-plugins` SDK type: server and web parse it with
 * the same SDK, but the wire does not depend on its evolving schema.
 */
export const PluginExecution = Schema.Literals(["declarative", "sandboxed-ui", "trusted-worker"]);
export type PluginExecution = typeof PluginExecution.Type;

export const PluginCapability = Schema.Literals(["settings:own", "network", "shell:run"]);
export type PluginCapability = typeof PluginCapability.Type;

export const PluginStatus = Schema.Literals(["ok", "invalid", "needs-consent", "incompatible"]);
export type PluginStatus = typeof PluginStatus.Type;

export const PluginSummary = Schema.Struct({
  id: Schema.String,
  /** Raw `t3-plugin.json`; clients parse it through `t3-plugins/manifest`. */
  manifest: Schema.Unknown,
  enabled: Schema.Boolean,
  status: PluginStatus,
  issues: Schema.Array(Schema.String),
  consentedVersion: Schema.NullOr(Schema.String),
  consentedCapabilities: Schema.Array(PluginCapability),
  /** Values resolved against the manifest defaults; unknown keys are dropped on the server. */
  settings: Schema.Record(Schema.String, Schema.Unknown),
  hiddenSettingsPages: Schema.Array(Schema.String),
  /** Served by the environment's server; null when the plugin has no icon. */
  iconUrl: Schema.NullOr(Schema.String),
});
export type PluginSummary = typeof PluginSummary.Type;

/** Where plugins are read from, and why a configured folder could not be used. */
export const PluginFolder = Schema.Struct({
  /** Folder the server actually reads now; falls back to the default folder on invalid settings. */
  path: Schema.String,
  defaultPath: Schema.String,
  configuredPath: Schema.String,
  isDefault: Schema.Boolean,
  /** Null, or a readable message when the configured folder was rejected or migration partly failed. */
  error: Schema.NullOr(Schema.String),
});
export type PluginFolder = typeof PluginFolder.Type;

export const PluginList = Schema.Struct({
  plugins: Schema.Array(PluginSummary),
  folder: Schema.optionalKey(PluginFolder),
});
export type PluginList = typeof PluginList.Type;

export const PluginsListInput = Schema.Struct({});
export type PluginsListInput = typeof PluginsListInput.Type;

export const PluginSetEnabledInput = Schema.Struct({
  id: Schema.String,
  enabled: Schema.Boolean,
});
export type PluginSetEnabledInput = typeof PluginSetEnabledInput.Type;

export const PluginUpdateSettingsInput = Schema.Struct({
  id: Schema.String,
  settings: Schema.Record(Schema.String, Schema.Unknown),
});
export type PluginUpdateSettingsInput = typeof PluginUpdateSettingsInput.Type;

export const PluginSetPageVisibleInput = Schema.Struct({
  id: Schema.String,
  pageId: Schema.String,
  visible: Schema.Boolean,
});
export type PluginSetPageVisibleInput = typeof PluginSetPageVisibleInput.Type;

export const PluginCreateInput = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(120)),
});
export type PluginCreateInput = typeof PluginCreateInput.Type;

export const PluginCreateResult = Schema.Struct({
  pluginId: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  list: PluginList,
});
export type PluginCreateResult = typeof PluginCreateResult.Type;
