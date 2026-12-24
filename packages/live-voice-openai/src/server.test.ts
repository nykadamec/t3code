import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import * as OpenAi from "./server.ts";

const settings = (credential: string) =>
  Layer.succeed(
    OpenAi.OpenAiLiveVoiceSettings,
    OpenAi.OpenAiLiveVoiceSettings.of({
      credential: Effect.succeed(credential),
      resolution: Effect.succeed({ model: "gpt-realtime-2.1" }),
      setCredential: () => Effect.void,
    }),
  );

const secrets = Layer.succeed(
  OpenAi.OpenAiLiveVoiceSecrets,
  OpenAi.OpenAiLiveVoiceSecrets.of({
    resolve: (value) => Effect.succeed(typeof value === "string" ? value : "resolved"),
  }),
);

const http = (handler: (request: { url: string; headers: Record<string, unknown>; body: unknown }) => Response) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(HttpClientResponse.fromWeb(request as never, handler(request as never))),
    ),
  );

describe("OpenAI live voice server", () => {
  it.effect("mints an ephemeral realtime secret with browser subprotocols", () =>
    Effect.gen(function* () {
      let seen: { url: string; headers: Record<string, unknown>; body: unknown } | undefined;
      const layer = OpenAi.layer.pipe(
        Layer.provide(settings("sk-test")),
        Layer.provide(secrets),
        Layer.provide(
          http((request) => {
            seen = request;
            return new Response(
              JSON.stringify({ value: "ek_123", expires_at: 1_800_000_000 }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }),
        ),
      );
      const service = yield* OpenAi.OpenAiLiveVoice.pipe(Effect.provide(layer));
      const token = yield* service.mintToken("openai");
      expect(seen?.url).toBe("https://api.openai.com/v1/realtime/client_secrets");
      const body = seen?.body as { _tag?: string; body?: Uint8Array } | undefined;
      const decoded = body?._tag === "Uint8Array" && body.body
        ? new TextDecoder().decode(body.body)
        : String(seen?.body);
      expect(JSON.parse(decoded)).toEqual({
        expires_after: { anchor: "created_at", seconds: 600 },
        session: { type: "realtime", model: "gpt-realtime-2.1" },
      });
      expect(token.provider).toBe("openai");
      expect(token.token).toBe("ek_123");
      expect(token.websocketUrl).toBe("wss://api.openai.com/v1/realtime?model=gpt-realtime-2.1");
      expect(token.protocols).toEqual(["realtime", "openai-insecure-api-key.ek_123"]);
      expect(token.expiresAt).toBe("2027-01-15T08:00:00.000Z");
    }),
  );

  it.effect("reports availability without exposing the key", () =>
    Effect.gen(function* () {
      const layer = OpenAi.layer.pipe(
        Layer.provide(settings("sk-test")),
        Layer.provide(secrets),
        Layer.provide(http(() => new Response("{}"))),
      );
      const service = yield* OpenAi.OpenAiLiveVoice.pipe(Effect.provide(layer));
      expect(yield* service.configured).toEqual({ openai: true });
      expect(yield* service.status).toEqual({
        available: true,
        provider: "openai",
        model: "gpt-realtime-2.1",
      });
    }),
  );

  it.effect("maps rejected keys", () =>
    Effect.gen(function* () {
      const layer = OpenAi.layer.pipe(
        Layer.provide(settings("sk-test")),
        Layer.provide(secrets),
        Layer.provide(http(() => new Response("bad key", { status: 401 }))),
      );
      const service = yield* OpenAi.OpenAiLiveVoice.pipe(Effect.provide(layer));
      const error = yield* Effect.flip(service.mintToken("openai"));
      expect(error.reason).toBe("rejected-key");
      expect(error.provider).toBe("openai");
    }),
  );
});
