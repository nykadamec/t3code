import {
  DEFAULT_OPENAI_LIVE_VOICE_MODEL,
  LiveVoiceAvailability,
  LiveVoiceError,
  LiveVoiceKeys,
  LiveVoiceProvider,
  LiveVoiceToken,
  type BotChatRequest,
  type BotChatResponse,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as GoogleLive from "@t3tools/live-voice-google/server";
import { BOT_CHAT_TOOLS } from "@t3tools/live-voice-google/tools";
import * as OpenAiLive from "@t3tools/live-voice-openai/server";
import * as SecretResolverCore from "@t3tools/secret-provider-core/server/SecretResolver";
import { layer as SecretResolverLayer } from "../secrets/SecretResolver.ts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import * as ServerConfig from "../config.ts";
import { requireSettingsSecret } from "../secrets/settingsSecretValue.ts";
import * as ServerSettings from "../serverSettings.ts";

const unavailable =
  (provider: LiveVoiceProvider) => () =>
    new LiveVoiceError({ provider, reason: "unavailable" });

export class LiveVoice extends Context.Service<
  LiveVoice,
  {
    readonly configured: Effect.Effect<LiveVoiceKeys, LiveVoiceError>;
    readonly status: (
      provider: LiveVoiceProvider,
    ) => Effect.Effect<LiveVoiceAvailability, LiveVoiceError>;
    readonly setKey: (
      provider: LiveVoiceProvider,
      key: Redacted.Redacted<string> | SettingsSecretValue | null,
    ) => Effect.Effect<void, LiveVoiceError>;
    readonly mintToken: (
      provider: LiveVoiceProvider,
    ) => Effect.Effect<LiveVoiceToken, LiveVoiceError>;
    /** One plain-text turn with a stored bot persona. */
    readonly chat: (request: BotChatRequest) => Effect.Effect<BotChatResponse, LiveVoiceError>;
  }
>()("t3/speech/LiveVoice") {}

/** The persona and workspace rules spelled out for providers without a Live session. */
export function botChatSystemInstruction(request: BotChatRequest): string {
  const { bot } = request;
  const sections = [
    `You are ${bot.name}, an AI assistant in T3 Code. Stay in character, reply in plain text, and keep answers concise unless the user asks for detail.`,
  ];
  if (bot.description.trim().length > 0) sections.push(`About you: ${bot.description.trim()}`);
  if (bot.instructions.trim().length > 0) sections.push(`Instructions:\n${bot.instructions.trim()}`);
  sections.push(
    "You are chatting in a text panel beside the user's T3 Code workspace. You can act on the chat that is currently open with tools: ask_thread sends the user's request to that chat; send_request sends a request the user explicitly approved; start_job starts background work in a new thread; read_last_reply reads the newest assistant reply in the open chat. Use a tool only when the user asks for work on T3. After a tool returns, confirm what happened from its result. If a tool says no chat is open, tell the user to open a chat first.",
  );
  if ((request.threadTitle ?? "").trim().length > 0) {
    sections.push(`The open chat is titled "${request.threadTitle!.trim()}".`);
  }
  return sections.join("\n\n");
}

const googleSettingsLayer = Layer.effect(
  GoogleLive.LiveVoiceSettings,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    const config = yield* ServerConfig.ServerConfig;
    return GoogleLive.LiveVoiceSettings.of({
      credential: settings.getSettings.pipe(
        Effect.map((value) => value.liveVoiceCredentials.google),
        Effect.mapError(unavailable("google")),
      ),
      resolution: settings.getSettings.pipe(
        Effect.map((value) => ({
          model: value.liveVoiceModel ?? config.liveVoiceModel,
          apiVersion: value.liveVoiceApiVersion ?? config.liveVoiceApiVersion,
        })),
        Effect.mapError(unavailable("google")),
      ),
      setCredential: (key) =>
        settings
          .updateSettings({
            liveVoiceCredentials: {
              google:
                key === null ? "" : Redacted.isRedacted(key) ? Redacted.value(key) : key,
            },
          })
          .pipe(Effect.asVoid, Effect.mapError(unavailable("google"))),
    });
  }),
);

const googleSecretsLayer = Layer.effect(
  GoogleLive.LiveVoiceSecrets,
  Effect.gen(function* () {
    const resolver = yield* SecretResolverCore.SecretResolver;
    return GoogleLive.LiveVoiceSecrets.of({
      resolve: (value) =>
        requireSettingsSecret(resolver, value).pipe(
          Effect.mapError(
            () => new LiveVoiceError({ provider: "google", reason: "unreadable-key" }),
          ),
        ),
    });
  }),
);

const openAiSettingsLayer = Layer.effect(
  OpenAiLive.OpenAiLiveVoiceSettings,
  Effect.gen(function* () {
    const settings = yield* ServerSettings.ServerSettingsService;
    return OpenAiLive.OpenAiLiveVoiceSettings.of({
      credential: settings.getSettings.pipe(
        Effect.map((value) => value.liveVoiceCredentials.openai),
        Effect.mapError(unavailable("openai")),
      ),
      resolution: settings.getSettings.pipe(
        Effect.map((value) => ({
          model: value.liveVoiceOpenAiModel ?? DEFAULT_OPENAI_LIVE_VOICE_MODEL,
        })),
        Effect.mapError(unavailable("openai")),
      ),
      setCredential: (key) =>
        settings
          .updateSettings({
            liveVoiceCredentials: {
              openai:
                key === null ? "" : Redacted.isRedacted(key) ? Redacted.value(key) : key,
            },
          })
          .pipe(Effect.asVoid, Effect.mapError(unavailable("openai"))),
    });
  }),
);

const openAiSecretsLayer = Layer.effect(
  OpenAiLive.OpenAiLiveVoiceSecrets,
  Effect.gen(function* () {
    const resolver = yield* SecretResolverCore.SecretResolver;
    return OpenAiLive.OpenAiLiveVoiceSecrets.of({
      resolve: (value) =>
        requireSettingsSecret(resolver, value).pipe(
          Effect.mapError(
            () => new LiveVoiceError({ provider: "openai", reason: "unreadable-key" }),
          ),
        ),
    });
  }),
);

const googleLayer = GoogleLive.layer.pipe(
  Layer.provide(googleSettingsLayer),
  Layer.provide(googleSecretsLayer.pipe(Layer.provide(SecretResolverLayer))),
);

const openAiLayer = OpenAiLive.layer.pipe(
  Layer.provide(openAiSettingsLayer),
  Layer.provide(openAiSecretsLayer.pipe(Layer.provide(SecretResolverLayer))),
);

/** Compose the provider services into one voice service; tests swap the provider layers. */
export const makeLayer = <GoogleRequirements, OpenAiRequirements>(
  googleProvider: Layer.Layer<GoogleLive.GoogleLiveVoice, never, GoogleRequirements>,
  openAiProvider: Layer.Layer<OpenAiLive.OpenAiLiveVoice, never, OpenAiRequirements>,
) =>
  Layer.effect(
    LiveVoice,
    Effect.gen(function* () {
      const google = yield* GoogleLive.GoogleLiveVoice;
      const openai = yield* OpenAiLive.OpenAiLiveVoice;
      return LiveVoice.of({
        configured: Effect.all([google.configured, openai.configured], {
          concurrency: "unbounded",
        }).pipe(Effect.map(([googleKeys, openaiKeys]) => ({ ...googleKeys, ...openaiKeys }))),
        status: (provider) => (provider === "google" ? google.status : openai.status),
        setKey: (provider, key) => (provider === "google" ? google.setKey(key) : openai.setKey(key)),
        mintToken: (provider) =>
          provider === "google" ? google.mintToken(provider) : openai.mintToken(provider),
        chat: (request) => {
          const input = {
            systemInstruction: botChatSystemInstruction(request),
            messages: request.messages,
            tools: BOT_CHAT_TOOLS,
          };
          return request.bot.provider === "openai" ? openai.chat(input) : google.chat(input);
        },
      });
    }),
  ).pipe(Layer.provide(googleProvider), Layer.provide(openAiProvider));

export const layer = makeLayer(googleLayer, openAiLayer);
