/** Server half: mints short-lived OpenAI Realtime client secrets. */
import {
  DEFAULT_BOT_CHAT_OPENAI_MODEL,
  LiveVoiceAvailability,
  LiveVoiceError,
  LiveVoiceProvider,
  LiveVoiceToken,
  type BotChatMessage,
  type BotChatResponse,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { generateOpenAiChat } from "./chat.ts";
import type { FunctionDeclaration } from "./client.ts";

const MINT_LIMIT = 20;
const MINT_WINDOW_MS = 60_000;
const TOKEN_LIFETIME_SECONDS = 600;

export interface OpenAiLiveVoiceResolution {
  readonly model: string;
  /** Plain-text model used by the separate bot chat. */
  readonly chatModel?: string;
}

export interface OpenAiBotChatServiceInput {
  readonly systemInstruction: string;
  readonly messages: ReadonlyArray<BotChatMessage>;
  readonly tools: ReadonlyArray<FunctionDeclaration>;
}

export class OpenAiLiveVoiceSettings extends Context.Service<
  OpenAiLiveVoiceSettings,
  {
    readonly credential: Effect.Effect<SettingsSecretValue, LiveVoiceError>;
    readonly resolution: Effect.Effect<OpenAiLiveVoiceResolution, LiveVoiceError>;
    readonly setCredential: (
      key: Redacted.Redacted<string> | SettingsSecretValue | null,
    ) => Effect.Effect<void, LiveVoiceError>;
  }
>()("t3/liveVoice/OpenAiLiveVoiceSettings") {}

export class OpenAiLiveVoiceSecrets extends Context.Service<
  OpenAiLiveVoiceSecrets,
  {
    readonly resolve: (value: SettingsSecretValue) => Effect.Effect<string, LiveVoiceError>;
  }
>()("t3/liveVoice/OpenAiLiveVoiceSecrets") {}

export function tokenUrl(): string {
  return "https://api.openai.com/v1/realtime/client_secrets";
}

export function websocketUrl(model: string): string {
  return `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`;
}

/** The browser WebSocket API passes auth as a subprotocol instead of a header. */
export function tokenProtocols(token: string): ReadonlyArray<string> {
  return ["realtime", `openai-insecure-api-key.${token}`];
}

export function tokenRequest(model: string) {
  return {
    expires_after: { anchor: "created_at", seconds: TOKEN_LIFETIME_SECONDS },
    session: { type: "realtime", model },
  };
}

const OpenAiClientSecret = Schema.Struct({
  value: Schema.String.check(Schema.isMinLength(1)),
  expires_at: Schema.optionalKey(Schema.Finite),
});

const hasCredential = (value: SettingsSecretValue): boolean =>
  typeof value === "string" ? value.trim().length > 0 : true;

export class OpenAiLiveVoice extends Context.Service<
  OpenAiLiveVoice,
  {
    readonly configured: Effect.Effect<{ readonly openai: boolean }, LiveVoiceError>;
    readonly status: Effect.Effect<LiveVoiceAvailability, LiveVoiceError>;
    readonly setKey: (
      key: Redacted.Redacted<string> | SettingsSecretValue | null,
    ) => Effect.Effect<void, LiveVoiceError>;
    readonly mintToken: (
      provider: LiveVoiceProvider,
    ) => Effect.Effect<LiveVoiceToken, LiveVoiceError>;
    readonly chat: (
      input: OpenAiBotChatServiceInput,
    ) => Effect.Effect<BotChatResponse, LiveVoiceError>;
  }
>()("t3/liveVoice/OpenAiLiveVoice") {}

export const layer = Layer.effect(
  OpenAiLiveVoice,
  Effect.gen(function* () {
    const settings = yield* OpenAiLiveVoiceSettings;
    const secrets = yield* OpenAiLiveVoiceSecrets;
    const http = yield* HttpClient.HttpClient;
    const mints: number[] = [];
    const provider: LiveVoiceProvider = "openai";

    const fail = (reason: LiveVoiceError["reason"]) => new LiveVoiceError({ provider, reason });

    const mintTimes = (now: number) => {
      while (mints.length > 0 && now - mints[0]! >= MINT_WINDOW_MS) mints.shift();
      return mints;
    };

    const configured = settings.credential.pipe(
      Effect.map((value) => ({ openai: hasCredential(value) })),
    );

    const status = Effect.gen(function* () {
      const { model } = yield* settings.resolution;
      const value = yield* settings.credential;
      if (!hasCredential(value)) {
        return { available: false as const, provider, reason: "no_api_key" };
      }
      return { available: true as const, provider, model };
    });

    const execute = (request: HttpClientRequest.HttpClientRequest) =>
      http
        .execute(request)
        .pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
          Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        );

    const mintToken = Effect.fn("OpenAiLiveVoice.mintToken")(function* () {
      const value = yield* settings.credential;
      if (!hasCredential(value)) return yield* fail("missing-key");
      const now = Date.now();
      const recent = mintTimes(now);
      if (recent.length >= MINT_LIMIT) return yield* fail("rate-limit");
      recent.push(now);

      const key = yield* secrets.resolve(value);
      if (!key) return yield* fail("unreadable-key");
      const { model } = yield* settings.resolution;
      const request = HttpClientRequest.post(tokenUrl()).pipe(
        HttpClientRequest.setHeader("Authorization", `Bearer ${key}`),
        HttpClientRequest.bodyJsonUnsafe(tokenRequest(model)),
      );
      const response = yield* execute(request).pipe(Effect.mapError(() => fail("unavailable")));
      if (response.status < 200 || response.status >= 300) {
        const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
        if (response.status === 401 || response.status === 403) return yield* fail("rejected-key");
        if (response.status === 429) {
          return yield* fail(/quota|billing|insufficient/i.test(detail) ? "quota" : "rate-limit");
        }
        return yield* fail("unavailable");
      }
      const parsed = yield* HttpClientResponse.schemaBodyJson(OpenAiClientSecret)(response).pipe(
        Effect.mapError(() => fail("malformed-response")),
      );
      return LiveVoiceToken.make({
        provider,
        token: parsed.value,
        websocketUrl: websocketUrl(model),
        model,
        protocols: [...tokenProtocols(parsed.value)],
        ...(parsed.expires_at !== undefined
          ? { expiresAt: new Date(parsed.expires_at * 1000).toISOString() }
          : {}),
      });
    });

    const chat = Effect.fn("OpenAiLiveVoice.chat")(function* (input: OpenAiBotChatServiceInput) {
      const value = yield* settings.credential;
      if (!hasCredential(value)) return yield* fail("missing-key");
      const key = yield* secrets.resolve(value);
      if (!key) return yield* fail("unreadable-key");
      const { model, chatModel } = yield* settings.resolution;
      return yield* generateOpenAiChat({
        model:
          chatModel ??
          (model.includes("realtime") || model.includes("audio")
            ? DEFAULT_BOT_CHAT_OPENAI_MODEL
            : model),
        apiKey: key,
        ...input,
      }).pipe(Effect.provideService(HttpClient.HttpClient, http));
    });

    return OpenAiLiveVoice.of({
      configured,
      status,
      setKey: settings.setCredential,
      mintToken,
      chat,
    });
  }),
);
