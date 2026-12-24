import { describe, expect, it } from "vite-plus/test";

import {
  audioMessage,
  audioStreamEnd,
  base64Pcm,
  contextNote,
  decode,
  pcmBase64,
  sessionMessage,
  textTurn,
  toolResponse,
} from "./client.ts";

describe("OpenAI Realtime codec", () => {
  it("builds a session.update with voice, tools and 24 kHz PCM", () => {
    const frame = sessionMessage({
      model: "gpt-realtime-2.1",
      systemInstruction: "Speak naturally.",
      functions: [
        { name: "ask_thread", description: "Ask the agent", parameters: { type: "object" } },
      ],
      voice: "cedar",
    }) as { type: string; session: Record<string, any> };
    expect(frame.type).toBe("session.update");
    expect(frame.session.model).toBe("gpt-realtime-2.1");
    expect(frame.session.instructions).toBe("Speak naturally.");
    expect(frame.session.output_modalities).toEqual(["audio"]);
    expect(frame.session.audio.input.format).toEqual({ type: "audio/pcm", rate: 24000 });
    expect(frame.session.audio.output.format).toEqual({ type: "audio/pcm", rate: 24000 });
    expect(frame.session.audio.output.voice).toBe("cedar");
    expect(frame.session.audio.input.turn_detection.type).toBe("semantic_vad");
    expect(frame.session.audio.input.transcription.model).toBe("gpt-realtime-whisper");
    expect(frame.session.tools[0]).toMatchObject({
      type: "function",
      name: "ask_thread",
      description: "Ask the agent",
    });
    expect(frame.session.tool_choice).toBe("auto");
  });

  it("round-trips PCM16 audio and appends it as base64", () => {
    const pcm = new Int16Array([0, 1, -1, 32767]);
    const encoded = pcmBase64(pcm);
    expect(Array.from(base64Pcm(encoded))).toEqual(Array.from(pcm));
    const frame = audioMessage(pcm) as { type: string; audio: string };
    expect(frame.type).toBe("input_audio_buffer.append");
    expect(frame.audio).toBe(encoded);
    expect(audioStreamEnd()).toBeNull();
  });

  it("sends text turns, context notes and image frames safely", () => {
    expect(textTurn("hello")).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "hello" }],
        },
      },
      { type: "response.create" },
    ]);
    expect(contextNote("job finished")).toMatchObject({
      type: "conversation.item.create",
      item: { role: "system" },
    });
  });

  it("decodes streaming audio, transcripts, barge-in and tool calls", () => {
    const events = [
      ...decode(JSON.stringify({ type: "session.updated", session: {} })),
      ...decode(
        JSON.stringify({
          type: "response.output_audio.delta",
          delta: "AA==",
        }),
      ),
      ...decode(
        JSON.stringify({
          type: "response.output_audio_transcript.delta",
          delta: "Hi",
        }),
      ),
      ...decode(
        JSON.stringify({
          type: "conversation.item.input_audio_transcription.delta",
          delta: "Hello",
        }),
      ),
      ...decode(JSON.stringify({ type: "input_audio_buffer.speech_started" })),
      ...decode(JSON.stringify({ type: "response.done" })),
      ...decode(
        JSON.stringify({
          type: "response.function_call_arguments.done",
          call_id: "call_1",
          name: "ask_thread",
          arguments: '{"request":"fix it"}',
        }),
      ),
      ...decode(
        JSON.stringify({
          type: "error",
          error: { message: "model error" },
        }),
      ),
    ];
    expect(events).toEqual([
      { type: "ready" },
      { type: "audio", pcm: "AA==" },
      { type: "output", text: "Hi" },
      { type: "input", text: "Hello" },
      { type: "interrupted" },
      { type: "turnComplete" },
      { type: "toolCall", call: { id: "call_1", name: "ask_thread", args: { request: "fix it" } } },
      { type: "error", message: "model error" },
    ]);
  });

  it("answers a function call with output then response.create", () => {
    const frames = toolResponse("call_1", "ask_thread", { status: "queued" });
    expect(frames).toEqual([
      {
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: "call_1",
          output: JSON.stringify({ status: "queued" }),
        },
      },
      { type: "response.create" },
    ]);
  });
});
