import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import { chatUrl, generateGoogleChat, parseGoogleChatPayload } from "./chat.ts";
import type { FunctionDeclaration } from "./client.ts";

const tools: ReadonlyArray<FunctionDeclaration> = [
  {
    name: "read_last_reply",
    description: "Read the latest reply.",
    parameters: { type: "object", properties: { limit: { type: "integer" } } },
  },
];

interface SeenRequest {
  readonly url: string;
  readonly headers: Record<string, unknown>;
  readonly body: unknown;
}

const decodeBody = (body: unknown): unknown => {
  const request = body as { _tag?: string; body?: Uint8Array } | undefined;
  return request?._tag === "Uint8Array" && request.body
    ? JSON.parse(new TextDecoder().decode(request.body))
    : JSON.parse(String(body));
};

const mockHttp = (onRequest: (request: SeenRequest) => Response) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request as never,
          onRequest({
            url: request.url,
            headers: request.headers,
            body: decodeBody(request.body),
          }),
        ),
      ),
    ),
  );

describe("Gemini bot chat", () => {
  it("builds the generateContent URL and parses text and tool calls", () => {
    expect(chatUrl("models/gemini-2.5-flash")).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(
      parseGoogleChatPayload({
        candidates: [
          {
            content: {
              parts: [
                { text: "thinking", thought: true },
                { text: "Sure. " },
                { functionCall: { id: "c1", name: "read_last_reply", args: { limit: 1 } } },
              ],
            },
          },
        ],
      }),
    ).toEqual({
      text: "Sure. ",
      toolCalls: [{ id: "c1", name: "read_last_reply", args: { limit: "1" } }],
    });
  });

  it.effect("posts a turn with tools, history and uppercase schema types", () =>
    Effect.gen(function* () {
      let seen: SeenRequest | undefined;
      const result = yield* generateGoogleChat({
        model: "gemini-2.5-flash",
        apiKey: "key-123",
        systemInstruction: "Be a bot.",
        messages: [
          { role: "user", text: "Hi" },
          {
            role: "assistant",
            text: "",
            toolCalls: [{ id: "c1", name: "read_last_reply", args: {} }],
          },
          { role: "tool", callId: "c1", name: "read_last_reply", result: { status: "ok" } },
        ],
        tools,
      }).pipe(
        Effect.provide(
          mockHttp((request) => {
            seen = request;
            return new Response(
              JSON.stringify({ candidates: [{ content: { parts: [{ text: "Done." }] } }] }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }),
        ),
      );
      expect(result).toEqual({ text: "Done.", toolCalls: [] });
      expect(seen?.url).toBe(chatUrl("gemini-2.5-flash"));
      expect(seen?.headers["x-goog-api-key"]).toBe("key-123");
      expect(seen?.body).toEqual({
        systemInstruction: { parts: [{ text: "Be a bot." }] },
        contents: [
          { role: "user", parts: [{ text: "Hi" }] },
          {
            role: "model",
            parts: [{ functionCall: { id: "c1", name: "read_last_reply", args: {} } }],
          },
          {
            role: "user",
            parts: [
              {
                functionResponse: {
                  id: "c1",
                  name: "read_last_reply",
                  response: { status: "ok" },
                },
              },
            ],
          },
        ],
        tools: [
          {
            functionDeclarations: [
              {
                name: "read_last_reply",
                description: "Read the latest reply.",
                parameters: {
                  type: "OBJECT",
                  properties: { limit: { type: "INTEGER" } },
                },
              },
            ],
          },
        ],
        toolConfig: { functionCallingConfig: { mode: "AUTO" } },
      });
    }),
  );

  it.effect("maps quota and rejected-key responses to LiveVoiceError reasons", () =>
    Effect.gen(function* () {
      const run = (status: number, detail: string) =>
        Effect.flip(
          generateGoogleChat({
            model: "gemini-2.5-flash",
            apiKey: "key-123",
            systemInstruction: "Be a bot.",
            messages: [{ role: "user", text: "Hi" }],
            tools,
          }).pipe(
            Effect.provide(
              mockHttp(() => new Response(detail, { status })),
            ),
          ),
        );

      expect((yield* run(429, "quota exceeded")).reason).toBe("quota");
      expect((yield* run(429, "slow down")).reason).toBe("rate-limit");
      expect((yield* run(403, "denied")).reason).toBe("rejected-key");
      expect((yield* run(500, "boom")).reason).toBe("unavailable");
    }),
  );
});
