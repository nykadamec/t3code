/** Server half: mints single-use Google tokens. Host capabilities arrive as services, not apps/server imports. */
import {
  DEFAULT_BOT_CHAT_GOOGLE_MODEL,
  LiveVoiceAvailability,
  LiveVoiceError,
  LiveVoiceProvider,
  LiveVoiceToken,
  type BotChatMessage,
  type BotChatResponse,
  type LiveVoiceApiVersion,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { generateGoogleChat } from "./chat.ts";
import type { FunctionDeclaration } from "./client.ts";

const MINT_LIMIT = 20;
const MINT_WINDOW_MS = 60_000;
const TOKEN_LIFETIME_MS = 30 * 60_000;
const NEW_SESSION_WINDOW_MS = 60_000;

/** Effective model/version: environment override, else the host's server config default. */
export interface LiveVoiceResolution {
  readonly model: string;
  readonly apiVersion: LiveVoiceApiVersion;
  /** Plain-text model used by the separate bot chat. */
  readonly chatModel?: string;
}

export interface GoogleBotChatServiceInput {
  readonly systemInstruction: string;
  readonly messages: ReadonlyArray<BotChatMessage>;
  readonly tools: ReadonlyArray<FunctionDeclaration>;
}

/**
 * The host's part of the settings store. The application implements this
 * against its own settings service; an empty credential means "not set".
 */
export class LiveVoiceSettings extends Context.Service<
  LiveVoiceSettings,
  {
    readonly credential: Effect.Effect<SettingsSecretValue, LiveVoiceError>;
    readonly resolution: Effect.Effect<LiveVoiceResolution, LiveVoiceError>;
    readonly setCredential: (
      key: Redacted.Redacted<string> | SettingsSecretValue | null,
    ) => Effect.Effect<void, LiveVoiceError>;
  }
>()("t3/liveVoice/LiveVoiceSettings") {}

/** Resolves a stored secret reference to the raw key, without exposing it to clients. */
export class LiveVoiceSecrets extends Context.Service<
  LiveVoiceSecrets,
  {
    readonly resolve: (value: SettingsSecretValue) => Effect.Effect<string, LiveVoiceError>;
  }
>()("t3/liveVoice/LiveVoiceSecrets") {}

export const qualifiedModel = (model: string): string =>
  model.startsWith("models/") ? model : `models/${model}`;

export function tokenUrl(apiVersion: LiveVoiceApiVersion): string {
  return `https://generativelanguage.googleapis.com/${apiVersion}/auth_tokens`;
}

export function streamUrl(apiVersion: LiveVoiceApiVersion): string {
  return (
    "wss://generativelanguage.googleapis.com/ws/" +
    `google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContentConstrained`
  );
}

const stamp = (millis: number): string => new Date(millis).toISOString().replace(/\.\d{3}Z$/, "Z");

const GoogleToken = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)),
  expireTime: Schema.optionalKey(Schema.String),
  newSessionExpireTime: Schema.optionalKey(Schema.String),
});

/**
 * Single-use token request. `fieldMask: "model"` is essential: it locks only
 * the model, so the client can still send its own tools and instructions.
 */
export function tokenRequest(model: string, now: number) {
  return {
    uses: 1,
    expireTime: stamp(now + TOKEN_LIFETIME_MS),
    newSessionExpireTime: stamp(now + NEW_SESSION_WINDOW_MS),
    bidiGenerateContentSetup: { model: qualifiedModel(model) },
    fieldMask: "model",
  };
}

const hasCredential = (value: SettingsSecretValue): boolean =>
  typeof value === "string" ? value.trim().length > 0 : true;

export class GoogleLiveVoice extends Context.Service<
  GoogleLiveVoice,
  {
    readonly configured: Effect.Effect<{ readonly google: boolean }, LiveVoiceError>;
    readonly status: Effect.Effect<LiveVoiceAvailability, LiveVoiceError>;
    readonly setKey: (
      key: Redacted.Redacted<string> | SettingsSecretValue | null,
    ) => Effect.Effect<void, LiveVoiceError>;
    readonly mintToken: (
      provider: LiveVoiceProvider,
    ) => Effect.Effect<LiveVoiceToken, LiveVoiceError>;
    readonly chat: (
      input: GoogleBotChatServiceInput,
    ) => Effect.Effect<BotChatResponse, LiveVoiceError>;
  }
>()("t3/liveVoice/GoogleLiveVoice") {}

export const layer = Layer.effect(
  GoogleLiveVoice,
  Effect.gen(function* () {
    const settings = yield* LiveVoiceSettings;
    const secrets = yield* LiveVoiceSecrets;
    const http = yield* HttpClient.HttpClient;
    const mints: number[] = [];
    const provider: LiveVoiceProvider = "google";

    const fail = (reason: LiveVoiceError["reason"]) => new LiveVoiceError({ provider, reason });

    const mintTimes = (now: number) => {
      while (mints.length > 0 && now - mints[0]! >= MINT_WINDOW_MS) mints.shift();
      return mints;
    };

    const configured = settings.credential.pipe(
      Effect.map((value) => ({ google: hasCredential(value) })),
    );

    const status = Effect.gen(function* () {
      const { model, apiVersion } = yield* settings.resolution;
      const value = yield* settings.credential;
      if (!hasCredential(value)) {
        return { available: false as const, provider, reason: "no_api_key" };
      }
      return { available: true as const, provider, model, apiVersion };
    });

    const execute = (request: HttpClientRequest.HttpClientRequest) =>
      http
        .execute(request)
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        );

    const mintToken = Effect.fn("GoogleLiveVoice.mintToken")(function* () {
      const value = yield* settings.credential;
      if (!hasCredential(value)) return yield* fail("missing-key");
      const now = Date.now();
      const recent = mintTimes(now);
      if (recent.length >= MINT_LIMIT) return yield* fail("rate-limit");
      recent.push(now);

      const key = yield* secrets.resolve(value);
      if (!key) return yield* fail("unreadable-key");
      const { model, apiVersion } = yield* settings.resolution;
      const request = HttpClientRequest.post(tokenUrl(apiVersion)).pipe(
        HttpClientRequest.setHeader("x-goog-api-key", key),
        HttpClientRequest.bodyJsonUnsafe(tokenRequest(model, now)),
      );
      const response = yield* execute(request).pipe(Effect.mapError(() => fail("unavailable")));
      if (response.status < 200 || response.status >= 300) {
        const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
        if (response.status === 401 || response.status === 403) return yield* fail("rejected-key");
        if (response.status === 429) {
          return yield* fail(/quota/i.test(detail) ? "quota" : "rate-limit");
        }
        return yield* fail("unavailable");
      }
      const parsed = yield* HttpClientResponse.schemaBodyJson(GoogleToken)(response).pipe(
        Effect.mapError(() => fail("malformed-response")),
      );
      return LiveVoiceToken.make({
        provider: "google",
        token: parsed.name,
        websocketUrl: streamUrl(apiVersion),
        model: qualifiedModel(model),
        apiVersion,
        ...(parsed.expireTime ? { expiresAt: parsed.expireTime } : {}),
        ...(parsed.newSessionExpireTime
          ? { newSessionExpiresAt: parsed.newSessionExpireTime }
          : {}),
      });
    });

    const chat = Effect.fn("GoogleLiveVoice.chat")(function* (input: GoogleBotChatServiceInput) {
      const value = yield* settings.credential;
      if (!hasCredential(value)) return yield* fail("missing-key");
      const key = yield* secrets.resolve(value);
      if (!key) return yield* fail("unreadable-key");
      const { model, chatModel } = yield* settings.resolution;
      return yield* generateGoogleChat({
        model: chatModel ?? (model.includes("live") ? DEFAULT_BOT_CHAT_GOOGLE_MODEL : model),
        apiKey: key,
        ...input,
      }).pipe(Effect.provideService(HttpClient.HttpClient, http));
    });

    return GoogleLiveVoice.of({
      configured,
      status,
      setKey: settings.setCredential,
      mintToken,
      chat,
    });
  }),
);
