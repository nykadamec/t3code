import { describe, expect, it } from "vite-plus/test";

import { LiveVoiceAudioGate } from "./audioGate.ts";

describe("LiveVoiceAudioGate", () => {
  it("closes the microphone while the model speaks on a loudspeaker", () => {
    const gate = new LiveVoiceAudioGate({ talkOverSpeaker: false });
    gate.start();
    expect(gate.sending).toBe(true);
    gate.observe({ type: "audio", pcm: "AA==" });
    expect(gate.phase).toBe("speaking");
    expect(gate.sending).toBe(false);
    gate.observe({ type: "turnComplete" });
    expect(gate.sending).toBe(true);
  });

  it("reopens after an interruption so the user can barge in", () => {
    const gate = new LiveVoiceAudioGate({ talkOverSpeaker: false });
    gate.start();
    gate.observe({ type: "audio", pcm: "AA==" });
    expect(gate.sending).toBe(false);
    gate.observe({ type: "interrupted" });
    expect(gate.phase).toBe("listening");
    expect(gate.sending).toBe(true);
    expect(gate.takeInterrupted()).toBe(true);
    expect(gate.takeInterrupted()).toBe(false);
  });

  it("keeps the microphone open with talk-over-speaker, relying on AEC", () => {
    const gate = new LiveVoiceAudioGate({ talkOverSpeaker: true });
    gate.start();
    gate.observe({ type: "audio", pcm: "AA==" });
    expect(gate.sending).toBe(true);
    gate.setMuted(true);
    expect(gate.sending).toBe(false);
    gate.setMuted(false);
    expect(gate.sending).toBe(true);
  });

  it("never sends audio once stopped or muted", () => {
    const gate = new LiveVoiceAudioGate({ talkOverSpeaker: true });
    gate.start();
    gate.setMuted(true);
    expect(gate.sending).toBe(false);
    gate.setMuted(false);
    gate.stop();
    expect(gate.sending).toBe(false);
  });
});
