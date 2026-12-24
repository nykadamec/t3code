import { describe, it } from "@effect/vitest";
import { expect } from "vite-plus/test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as GoogleLive from "@t3tools/live-voice-google/server";
import * as OpenAiLive from "@t3tools/live-voice-openai/server";
import type { BotChatRequest, VoiceBot } from "@t3tools/contracts";

import * as LiveVoice from "./liveVoice.ts";

const bot = (provider: VoiceBot["provider"]): VoiceBot => ({
  id: "bot-1",
  name: "Nova",
  description: "A careful reviewer.",
  instructions: "Always be brief.",
  provider,
  voice: "",
  greeting: "",
  color: "blue",
});

const request = (provider: VoiceBot["provider"], extra: Partial<BotChatRequest> = {}): BotChatRequest => ({
  bot: bot(provider),
  messages: [{ role: "user", text: "Hello" }],
  ...extra,
});

const fakeGoogle = (calls: Array<{ systemInstruction: string; tools: ReadonlyArray<string> }>) =>
  Layer.succeed(
    GoogleLive.GoogleLiveVoice,
    GoogleLive.GoogleLiveVoice.of({
      configured: Effect.succeed({ google: true }),
      status: Effect.succeed({ available: true, provider: "google", model: "gemini-2.5-flash" }),
      setKey: () => Effect.void,
      mintToken: () => Effect.die("not used"),
      chat: (input) => {
        calls.push({
          systemInstruction: input.systemInstruction,
          tools: input.tools.map((tool) => tool.name),
        });
        return Effect.succeed({ text: "from google", toolCalls: [] });
      },
    }),
  );

const fakeOpenAi = (calls: Array<{ systemInstruction: string; tools: ReadonlyArray<string> }>) =>
  Layer.succeed(
    OpenAiLive.OpenAiLiveVoice,
    OpenAiLive.OpenAiLiveVoice.of({
      configured: Effect.succeed({ openai: true }),
      status: Effect.succeed({ available: true, provider: "openai", model: "gpt-4.1-mini" }),
      setKey: () => Effect.void,
      mintToken: () => Effect.die("not used"),
      chat: (input) => {
        calls.push({
          systemInstruction: input.systemInstruction,
          tools: input.tools.map((tool) => tool.name),
        });
        return Effect.succeed({ text: "from openai", toolCalls: [] });
      },
    }),
  );

describe("LiveVoice bot text chat", () => {
  it("puts the persona, rules, open thread title, and tool names in the system instruction", () => {
    const instruction = LiveVoice.botChatSystemInstruction(
      request("google", { threadTitle: "Fix login" }),
    );
    expect(instruction).toContain("You are Nova");
    expect(instruction).toContain("About you: A careful reviewer.");
    expect(instruction).toContain("Instructions:\nAlways be brief.");
    expect(instruction).toContain('The open chat is titled "Fix login".');
    expect(instruction).toContain("read_last_reply");
  });

  it.effect("dispatches to the bot's own provider and passes the chat tool set", () =>
    Effect.gen(function* () {
      const googleCalls: Array<{ systemInstruction: string; tools: ReadonlyArray<string> }> = [];
      const openAiCalls: Array<{ systemInstruction: string; tools: ReadonlyArray<string> }> = [];
      const layer = LiveVoice.makeLayer(fakeGoogle(googleCalls), fakeOpenAi(openAiCalls));
      const service = yield* LiveVoice.LiveVoice.pipe(Effect.provide(layer));

      expect(yield* service.chat(request("google"))).toEqual({
        text: "from google",
        toolCalls: [],
      });
      expect(yield* service.chat(request("openai"))).toEqual({
        text: "from openai",
        toolCalls: [],
      });
      expect(googleCalls).toHaveLength(1);
      expect(openAiCalls).toHaveLength(1);
      expect(googleCalls[0]!.tools).toEqual(
        expect.arrayContaining(["ask_thread", "send_request", "start_job", "read_last_reply"]),
      );
      expect(googleCalls[0]!.tools).not.toContain("end_conversation");
    }),
  );
});
