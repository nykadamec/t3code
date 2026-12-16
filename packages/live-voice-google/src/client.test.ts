import { describe, expect, it } from "vite-plus/test";

import {
  audioMessage,
  audioStreamEnd,
  base64Pcm,
  decode,
  pcmBase64,
  qualifiedModel,
  setupMessage,
  toolResponse,
  websocketUrl,
} from "./client.ts";

describe("Gemini Live codec", () => {
  it("qualifies models and builds the constrained stream URL", () => {
    expect(qualifiedModel("gemini-3.8-live")).toBe("models/gemini-3.8-live");
    expect(qualifiedModel("models/gemini-3.8-live")).toBe("models/gemini-3.8-live");
    expect(websocketUrl("v1alpha")).toContain(
      "v1alpha.GenerativeService.BidiGenerateContentConstrained",
    );
  });

  it("builds a setup that keeps transcriptions, resumption and barge-in", () => {
    const frame = setupMessage({
      model: "gemini-3.8-live",
      systemInstruction: "Speak naturally.",
      functions: [
        { name: "ask_thread", description: "Ask the agent", parameters: { type: "object" } },
      ],
      googleSearch: true,
      voice: "Aoede",
      resumptionHandle: "handle-1",
    }) as { setup: Record<string, any> };
    expect(frame.setup.model).toBe("models/gemini-3.8-live");
    expect(frame.setup.realtimeInputConfig.activityHandling).toBe("START_OF_ACTIVITY_INTERRUPTS");
    expect(frame.setup.tools.length).toBe(2);
    expect(frame.setup.tools[1].googleSearch).toEqual({});
    expect(frame.setup.sessionResumption).toEqual({ handle: "handle-1" });
    expect(
      frame.setup.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName,
    ).toBe("Aoede");
    expect(frame.setup.inputAudioTranscription).toEqual({});
    expect(frame.setup.outputAudioTranscription).toEqual({});
  });

  it("round-trips PCM16 audio", () => {
    const pcm = new Int16Array([0, 1, -1, 32767]);
    const encoded = pcmBase64(pcm);
    expect(Array.from(base64Pcm(encoded))).toEqual(Array.from(pcm));
    const frame = audioMessage(pcm) as {
      realtimeInput: { audio: { mimeType: string; data: string } };
    };
    expect(frame.realtimeInput.audio.mimeType).toBe("audio/pcm;rate=16000");
    expect(audioStreamEnd()).toEqual({ realtimeInput: { audioStreamEnd: true } });
  });

  it("decodes several events from one frame", () => {
    const events = decode(
      JSON.stringify({
        setupComplete: {},
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { mimeType: "audio/pcm;rate=24000", data: "AA==" } }],
          },
          outputTranscription: { text: "Hello" },
          interrupted: true,
          turnComplete: true,
        },
        toolCall: { functionCalls: [{ id: "1", name: "ask_thread", args: { request: "hi" } }] },
      }),
    );
    expect(events.map((event) => event.type)).toEqual([
      "ready",
      "audio",
      "output",
      "interrupted",
      "turnComplete",
      "toolCall",
    ]);
  });

  it("puts scheduling in both places Google reads it", () => {
    const frame = toolResponse("1", "ask_thread", { status: "started" }, "WHEN_IDLE") as {
      toolResponse: { functionResponses: Array<Record<string, any>> };
    };
    const response = frame.toolResponse.functionResponses[0]!;
    expect(response.scheduling).toBe("WHEN_IDLE");
    expect(response.response.scheduling).toBe("WHEN_IDLE");
  });
});
