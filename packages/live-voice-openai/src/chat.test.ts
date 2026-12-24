import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";

import { chatUrl, generateOpenAiChat, parseOpenAiChatPayload } from "./chat.ts";
import type { FunctionDeclaration } from "./client.ts";

const tools: ReadonlyArray<FunctionDeclaration> = [
  {
    name: "ask_thread",
    description: "Send a request to the open chat.",
    parameters: { type: "object", properties: { request: { type: "string" } } },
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

describe("OpenAI bot chat", () => {
  it("parses content and tool calls", () => {
    expect(chatUrl()).toBe("https://api.openai.com/v1/chat/completions");
    expect(
      parseOpenAiChatPayload({
        choices: [
          {
            message: {
              content: "On it.",
              tool_calls: [
                {
                  id: "call_1",
                  type: "function",
                  function: { name: "ask_thread", arguments: '{"request":"fix it"}' },
                },
              ],
            },
          },
        ],
      }),
    ).toEqual({
      text: "On it.",
      toolCalls: [{ id: "call_1", name: "ask_thread", args: { request: "fix it" } }],
    });
  });

  it.effect("posts chat completions with tool history", () =>
    Effect.gen(function* () {
      let seen: SeenRequest | undefined;
      const result = yield* generateOpenAiChat({
        model: "gpt-4.1-mini",
        apiKey: "sk-test",
        systemInstruction: "Be a bot.",
        messages: [
          { role: "user", text: "Please fix it" },
          {
            role: "assistant",
            text: "",
            toolCalls: [{ id: "call_1", name: "ask_thread", args: { request: "fix it" } }],
          },
          { role: "tool", callId: "call_1", name: "ask_thread", result: { status: "queued" } },
        ],
        tools,
      }).pipe(
        Effect.provide(
          mockHttp((request) => {
            seen = request;
            return new Response(
              JSON.stringify({ choices: [{ message: { content: "Queued." } }] }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }),
        ),
      );
      expect(result).toEqual({ text: "Queued.", toolCalls: [] });
      expect(seen?.headers["authorization"]).toBe("Bearer sk-test");
      expect(seen?.body).toEqual({
        model: "gpt-4.1-mini",
        messages: [
          { role: "system", content: "Be a bot." },
          { role: "user", content: "Please fix it" },
          {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: { name: "ask_thread", arguments: JSON.stringify({ request: "fix it" }) },
              },
            ],
          },
          { role: "tool", tool_call_id: "call_1", content: JSON.stringify({ status: "queued" }) },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "ask_thread",
              description: "Send a request to the open chat.",
              parameters: { type: "object", properties: { request: { type: "string" } } },
            },
          },
        ],
        tool_choice: "auto",
      });
    }),
  );

  it.effect("maps provider failures to LiveVoiceError reasons", () =>
    Effect.gen(function* () {
      const run = (status: number, detail: string) =>
        Effect.flip(
          generateOpenAiChat({
            model: "gpt-4.1-mini",
            apiKey: "sk-test",
            systemInstruction: "Be a bot.",
            messages: [{ role: "user", text: "Hi" }],
            tools,
          }).pipe(Effect.provide(mockHttp(() => new Response(detail, { status })))),
        );

      expect((yield* run(401, "bad key")).reason).toBe("rejected-key");
      expect((yield* run(429, "insufficient_quota")).reason).toBe("quota");
      expect((yield* run(429, "rate limit")).reason).toBe("rate-limit");
      expect((yield* run(503, "down")).reason).toBe("unavailable");
    }),
  );
});
