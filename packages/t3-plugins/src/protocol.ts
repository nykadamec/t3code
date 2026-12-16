import * as Schema from "effect/Schema";

const ShortId = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9._-]*$/),
  Schema.isMaxLength(128),
);
const HttpsUrl = Schema.String.check(Schema.isPattern(/^https:\/\/[^\s]+$/));
const Settings = Schema.Record(Schema.String, Schema.Unknown);

export const PluginResultMessage = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("markdown"),
    markdown: Schema.String.check(Schema.isMaxLength(65_536)),
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.String.check(Schema.isMaxLength(65_536)),
  }),
  Schema.Struct({ kind: Schema.Literal("none") }),
]);
export type PluginResultMessage = typeof PluginResultMessage.Type;

const InvocationContext = Schema.Struct({
  environmentId: Schema.String,
  threadId: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  projectName: Schema.NullOr(Schema.String),
});

const PanelContextMessage = Schema.Struct({
  panelId: ShortId,
  threadId: Schema.String,
  threadTitle: Schema.String,
  projectId: Schema.NullOr(Schema.String),
  projectName: Schema.NullOr(Schema.String),
  branch: Schema.NullOr(Schema.String),
  theme: Schema.Literals(["light", "dark"]),
  settings: Settings,
});
export type PanelContextMessage = typeof PanelContextMessage.Type;

/**
 * Frames never receive an API object. Every capability is one of these messages, checked by the
 * host before it acts, and tagged with a nonce the host created for that frame.
 */
export const HostMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("invoke"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    requestId: Schema.String,
    commandId: ShortId,
    invocation: InvocationContext,
    settings: Settings,
  }),
  Schema.Struct({
    type: Schema.Literal("panel:init"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    context: PanelContextMessage,
  }),
  Schema.Struct({
    type: Schema.Literal("panel:settings"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    settings: Settings,
  }),
  Schema.Struct({
    type: Schema.Literal("theme"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    theme: Schema.Literals(["light", "dark"]),
  }),
]);
export type HostMessage = typeof HostMessage.Type;

export const PluginMessage = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("result"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    requestId: Schema.String,
    result: PluginResultMessage,
  }),
  Schema.Struct({
    type: Schema.Literal("error"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    requestId: Schema.String,
    message: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("log"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    level: Schema.Literals(["info", "error"]),
    message: Schema.String.check(Schema.isMaxLength(4_096)),
  }),
  Schema.Struct({
    type: Schema.Literal("settings:set"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    key: ShortId,
    value: Schema.Unknown,
  }),
  Schema.Struct({
    type: Schema.Literal("open:url"),
    nonce: Schema.String.check(Schema.isMinLength(16)),
    url: HttpsUrl,
  }),
]);
export type PluginMessage = typeof PluginMessage.Type;

export const isHostMessage = Schema.is(HostMessage);
export const isPluginMessage = Schema.is(PluginMessage);

export function isAllowedSettingKey(
  declared: Readonly<Record<string, unknown>>,
  key: string,
): boolean {
  return Object.hasOwn(declared, key);
}
