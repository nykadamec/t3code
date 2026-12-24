/** Plain-text turn against a stored bot persona through OpenAI chat completions. */
import type { BotChatMessage, BotChatResponse, BotChatToolCall } from "@t3tools/contracts";
import { LiveVoiceError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { FunctionDeclaration } from "./client.ts";

export interface OpenAiBotChatInput {
  readonly model: string;
  readonly apiKey: string;
  readonly systemInstruction: string;
  readonly messages: ReadonlyArray<BotChatMessage>;
  readonly tools: ReadonlyArray<FunctionDeclaration>;
}

export function chatUrl(): string {
  return "https://api.openai.com/v1/chat/completions";
}

const argString = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value ?? "");

function stringifyArgs(raw: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, argString(value)]));
}

export function buildOpenAiChatRequest(input: OpenAiBotChatInput) {
  const messages: Array<Record<string, unknown>> = [
    { role: "system", content: input.systemInstruction },
  ];
  for (const message of input.messages) {
    if (message.role === "user") {
      messages.push({ role: "user", content: message.text });
    } else if (message.role === "assistant") {
      const toolCalls = message.toolCalls ?? [];
      if (message.text.length > 0 || toolCalls.length > 0) {
        const entry: Record<string, unknown> = {
          role: "assistant",
          content: message.text.length > 0 ? message.text : null,
        };
        if (toolCalls.length > 0) {
          entry.tool_calls = toolCalls.map((call) => ({
            id: call.id,
            type: "function",
            function: { name: call.name, arguments: JSON.stringify(call.args) },
          }));
        }
        messages.push(entry);
      }
    } else {
      messages.push({
        role: "tool",
        tool_call_id: message.callId,
        content: JSON.stringify(message.result),
      });
    }
  }
  return {
    model: input.model,
    messages,
    tools: input.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    })),
    tool_choice: "auto",
  };
}

const OpenAiToolCall = Schema.Struct({
  id: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  function: Schema.Struct({
    name: Schema.String,
    arguments: Schema.optionalKey(Schema.String),
  }),
});

const OpenAiResponseSchema = Schema.Struct({
  choices: Schema.Array(
    Schema.Struct({
      message: Schema.Struct({
        content: Schema.optionalKey(Schema.NullOr(Schema.String)),
        tool_calls: Schema.optionalKey(Schema.Array(OpenAiToolCall)),
      }),
    }),
  ),
});

export function parseOpenAiChatPayload(payload: unknown): BotChatResponse {
  const decoded = Schema.decodeUnknownSync(OpenAiResponseSchema)(payload);
  const message = decoded.choices[0]?.message;
  const toolCalls: BotChatToolCall[] = [];
  for (const [index, call] of (message?.tool_calls ?? []).entries()) {
    let args: Record<string, unknown> = {};
    if (call.function.arguments) {
      try {
        const parsed: unknown = JSON.parse(call.function.arguments);
        if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>;
        }
      } catch {
        args = {};
      }
    }
    toolCalls.push({
      id: call.id ?? `call_${index}_${call.function.name}`,
      name: call.function.name,
      args: stringifyArgs(args),
    });
  }
  return { text: message?.content ?? "", toolCalls };
}

export const generateOpenAiChat = Effect.fn("OpenAiLiveVoice.chat")(function* (
  input: OpenAiBotChatInput,
) {
  const http = yield* HttpClient.HttpClient;
  const fail = (reason: LiveVoiceError["reason"]) =>
    new LiveVoiceError({ provider: "openai", reason });
  const request = HttpClientRequest.post(chatUrl()).pipe(
    HttpClientRequest.setHeader("Authorization", `Bearer ${input.apiKey}`),
    HttpClientRequest.bodyJsonUnsafe(buildOpenAiChatRequest(input)),
  );
  const response = yield* http
    .execute(request)
    .pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.mapError(() => fail("unavailable")),
    );
  if (response.status < 200 || response.status >= 300) {
    const detail = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (response.status === 401 || response.status === 403) return yield* fail("rejected-key");
    if (response.status === 429) return yield* fail(/quota|billing|insufficient/i.test(detail) ? "quota" : "rate-limit");
    return yield* fail("unavailable");
  }
  const parsed = yield* HttpClientResponse.schemaBodyJson(Schema.Unknown)(response).pipe(
    Effect.mapError(() => fail("malformed-response")),
  );
  return yield* Effect.try({
    try: () => parseOpenAiChatPayload(parsed),
    catch: () => fail("malformed-response"),
  });
});
