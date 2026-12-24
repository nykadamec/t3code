/** Plain-text turn against a stored bot persona through Gemini generateContent. */
import type { BotChatMessage, BotChatResponse, BotChatToolCall } from "@t3tools/contracts";
import { LiveVoiceError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import { upperTypes, type FunctionDeclaration } from "./client.ts";

export interface GoogleBotChatInput {
  readonly model: string;
  readonly apiKey: string;
  readonly systemInstruction: string;
  readonly messages: ReadonlyArray<BotChatMessage>;
  readonly tools: ReadonlyArray<FunctionDeclaration>;
}

export function chatUrl(model: string): string {
  const id = model.startsWith("models/") ? model.slice("models/".length) : model;
  return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(id)}:generateContent`;
}

const argString = (value: unknown): string =>
  typeof value === "string" ? value : JSON.stringify(value ?? "");

function stringifyArgs(raw: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, argString(value)]));
}

type GooglePart =
  | { readonly text: string }
  | { readonly functionCall: { readonly id?: string; readonly name: string; readonly args: Record<string, unknown> } }
  | { readonly functionResponse: { readonly id?: string; readonly name: string; readonly response: Record<string, string> } };

function buildContents(messages: ReadonlyArray<BotChatMessage>) {
  const contents: Array<{ role: "user" | "model"; parts: GooglePart[] }> = [];
  const push = (role: "user" | "model", parts: ReadonlyArray<GooglePart>) => {
    if (parts.length === 0) return;
    const last = contents.at(-1);
    if (last && last.role === role) last.parts.push(...parts);
    else contents.push({ role, parts: [...parts] });
  };
  for (const message of messages) {
    if (message.role === "user") {
      push("user", [{ text: message.text }]);
    } else if (message.role === "assistant") {
      const parts: GooglePart[] = [];
      if (message.text.trim().length > 0) parts.push({ text: message.text });
      for (const call of message.toolCalls ?? []) {
        parts.push({
          functionCall: {
            id: call.id,
            name: call.name,
            args: call.args,
          },
        });
      }
      push("model", parts);
    } else {
      push("user", [
        {
          functionResponse: {
            id: message.callId,
            name: message.name,
            response: message.result,
          },
        },
      ]);
    }
  }
  return contents;
}

export function buildGoogleChatRequest(input: GoogleBotChatInput) {
  return {
    systemInstruction: { parts: [{ text: input.systemInstruction }] },
    contents: buildContents(input.messages),
    tools: [
      {
        functionDeclarations: input.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: upperTypes(tool.parameters),
        })),
      },
    ],
    toolConfig: { functionCallingConfig: { mode: "AUTO" } },
  };
}

const GooglePartSchema = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  thought: Schema.optionalKey(Schema.Boolean),
  functionCall: Schema.optionalKey(
    Schema.Struct({
      id: Schema.optionalKey(Schema.String),
      name: Schema.String,
      args: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
  ),
});

const GoogleResponseSchema = Schema.Struct({
  candidates: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        content: Schema.optionalKey(
          Schema.Struct({
            parts: Schema.optionalKey(Schema.Array(GooglePartSchema)),
          }),
        ),
      }),
    ),
  ),
});

export function parseGoogleChatPayload(payload: unknown): BotChatResponse {
  const decoded = Schema.decodeUnknownSync(GoogleResponseSchema)(payload);
  const parts = decoded.candidates?.[0]?.content?.parts ?? [];
  let text = "";
  const toolCalls: BotChatToolCall[] = [];
  for (const [index, part] of parts.entries()) {
    if (part.thought === true) continue;
    if (typeof part.text === "string") text += part.text;
    if (part.functionCall) {
      toolCalls.push({
        id: part.functionCall.id ?? `call_${index}_${part.functionCall.name}`,
        name: part.functionCall.name,
        args: stringifyArgs(part.functionCall.args ?? {}),
      });
    }
  }
  return { text, toolCalls };
}

export const generateGoogleChat = Effect.fn("GoogleLiveVoice.chat")(function* (
  input: GoogleBotChatInput,
) {
  const http = yield* HttpClient.HttpClient;
  const fail = (reason: LiveVoiceError["reason"]) =>
    new LiveVoiceError({ provider: "google", reason });
  const request = HttpClientRequest.post(chatUrl(input.model)).pipe(
    HttpClientRequest.setHeader("x-goog-api-key", input.apiKey),
    HttpClientRequest.bodyJsonUnsafe(buildGoogleChatRequest(input)),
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
    if (response.status === 400 && /api key/i.test(detail)) return yield* fail("rejected-key");
    return yield* fail("unavailable");
  }
  const parsed = yield* HttpClientResponse.schemaBodyJson(Schema.Unknown)(response).pipe(
    Effect.mapError(() => fail("malformed-response")),
  );
  return yield* Effect.try({
    try: () => parseGoogleChatPayload(parsed),
    catch: () => fail("malformed-response"),
  });
});
