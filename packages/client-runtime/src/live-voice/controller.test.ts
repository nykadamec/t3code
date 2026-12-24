import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { LiveVoiceToken } from "@t3tools/contracts";

import {
  LiveVoiceController,
  type LiveVoiceControllerDependencies,
  type LiveVoiceControllerState,
  type LiveVoiceDiagnosticEntry,
  type LiveVoiceSocket,
} from "./controller.ts";

const token: LiveVoiceToken = {
  provider: "google",
  token: "secret-token-that-must-not-be-logged",
  websocketUrl: "wss://example.test/live",
  model: "gemini-2.5-flash",
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function harness(overrides: Partial<LiveVoiceControllerDependencies> = {}) {
  const states: LiveVoiceControllerState[] = [];
  const logs: LiveVoiceDiagnosticEntry[] = [];
  const sent: string[] = [];
  const socket: LiveVoiceSocket = {
    send: vi.fn((frame: string) => sent.push(frame)),
    close: vi.fn(),
  };
  const input = {
    start: vi.fn(async () => undefined),
    stop: vi.fn(),
    setMuted: vi.fn(),
  };
  const output = {
    play: vi.fn(),
    interrupt: vi.fn(),
    endReply: vi.fn(),
    stop: vi.fn(),
  };
  const transport = { open: vi.fn(() => socket) };
  const deps: LiveVoiceControllerDependencies = {
    getToken: vi.fn(async () => token),
    transport,
    input,
    output,
    systemInstruction: "test",
    functions: [],
    talkOverSpeaker: false,
    onToolCall: async () => ({ status: "ok" }),
    onState: (state) => states.push(state),
    onLog: (entry) => logs.push(entry),
    ...overrides,
  };
  return {
    controller: new LiveVoiceController(deps),
    states,
    logs,
    sent,
    socket,
    input,
    output,
    transport,
    deps,
  };
}

describe("LiveVoiceController diagnostics", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("walks through microphone, token, websocket and session stages before becoming active", async () => {
    const h = harness();
    await h.controller.start();

    expect(h.input.start).toHaveBeenCalledOnce();
    expect(h.states.map((state) => `${state.phase}:${state.stage ?? ""}`)).toEqual([
      "connecting:microphone",
      "connecting:token",
      "connecting:websocket",
      "connecting:session",
    ]);
    expect(h.transport.open).toHaveBeenCalledWith(
      "wss://example.test/live?access_token=secret-token-that-must-not-be-logged",
      undefined,
    );

    h.controller.handleMessage(JSON.stringify({ setupComplete: {} }));

    expect(h.states.at(-1)).toEqual({ phase: "listening", error: null, stage: "active" });
    expect(h.logs.map((entry) => entry.message).join("\n")).not.toContain(token.token);
    expect(h.logs.some((entry) => entry.message === "Realtime session ready")).toBe(true);
  });

  it("surfaces a denied microphone and does not request a credential", async () => {
    const h = harness({
      input: {
        start: vi.fn(async () => {
          throw new Error("Microphone access was denied.");
        }),
        stop: vi.fn(),
        setMuted: vi.fn(),
      },
    });
    await h.controller.start();

    expect(h.deps.getToken).not.toHaveBeenCalled();
    expect(h.states.at(-1)).toEqual({
      phase: "failed",
      error: "Microphone access was denied.",
      stage: null,
    });
    expect(h.logs.some((entry) => entry.level === "error")).toBe(true);
    expect(h.deps.input.stop).toHaveBeenCalled();
  });

  it("times out a hanging credential request instead of staying connecting forever", async () => {
    vi.useFakeTimers();
    const h = harness({ getToken: vi.fn(() => new Promise<LiveVoiceToken>(() => undefined)) });
    const started = h.controller.start();
    await vi.advanceTimersByTimeAsync(15_000);
    await started;

    expect(h.states.at(-1)).toMatchObject({
      phase: "failed",
      error: expect.stringContaining("voice credential"),
    });
    expect(h.logs.at(-1)?.level).toBe("error");
  });

  it("times out a provider that never finishes session setup and tears the socket down", async () => {
    vi.useFakeTimers();
    const h = harness();
    const started = h.controller.start();
    await vi.advanceTimersByTimeAsync(15_000);
    await started;

    expect(h.states.at(-1)).toMatchObject({
      phase: "failed",
      error: expect.stringContaining("did not finish connecting"),
    });
    expect(h.socket.close).toHaveBeenCalled();
    expect(h.input.stop).toHaveBeenCalled();
    expect(h.output.stop).toHaveBeenCalled();
    expect(h.logs.filter((entry) => entry.level === "error")).toHaveLength(1);
  });

  it("waits for setupComplete before streaming microphone audio", async () => {
    let emit = (_pcm: Int16Array) => {};
    const h = harness({
      input: {
        start: vi.fn((onPcm: (pcm: Int16Array) => void) => {
          emit = onPcm;
        }),
        stop: vi.fn(),
        setMuted: vi.fn(),
      },
    });
    await h.controller.start();
    expect(h.sent).toHaveLength(1);
    expect(JSON.parse(h.sent[0]!)).toHaveProperty("setup");

    emit(new Int16Array([1, 2]));
    expect(h.sent).toHaveLength(1);

    h.controller.handleMessage(JSON.stringify({ setupComplete: {} }));
    emit(new Int16Array([1, 2]));
    expect(h.sent).toHaveLength(2);
    expect(JSON.parse(h.sent[1]!)).toHaveProperty("realtimeInput");
  });

  it("surfaces a rejected provider session immediately instead of reconnecting", async () => {
    const h = harness();
    await h.controller.start();
    await h.controller.handleClose(1008, "models/gemini-3.8-live is not supported");

    expect(h.deps.getToken).toHaveBeenCalledOnce();
    expect(h.states.at(-1)).toMatchObject({
      phase: "failed",
      error: expect.stringContaining("models/gemini-3.8-live is not supported"),
    });
    expect(h.logs.filter((entry) => entry.level === "error")).toHaveLength(1);
    expect(h.logs.some((entry) => entry.message.includes("Reconnecting"))).toBe(false);
  });

  it("stops reconnect attempts in a visible failed state after the limit", async () => {
    vi.useFakeTimers();
    const h = harness();
    const started = h.controller.start();
    await vi.advanceTimersByTimeAsync(0);
    await started;
    h.controller.handleMessage(JSON.stringify({ setupComplete: {} }));

    for (let attempt = 0; attempt < 4; attempt += 1) {
      await h.controller.handleClose(1006, "network dropped");
    }

    expect(h.states.at(-1)).toMatchObject({
      phase: "failed",
      error: expect.stringContaining("3 reconnect attempts"),
    });
    expect(h.deps.getToken).toHaveBeenCalledTimes(4);
    expect(h.logs.some((entry) => entry.message.includes("attempt 3 of 3"))).toBe(true);
  });

  it("fails immediately on a fatal provider error frame", async () => {
    const h = harness({
      getToken: vi.fn(async () => ({ ...token, provider: "openai" as const })),
    });
    await h.controller.start();
    h.controller.handleMessage(
      JSON.stringify({ type: "error", error: { message: "API key rejected" } }),
    );

    expect(h.states.at(-1)).toEqual({
      phase: "failed",
      error: "API key rejected",
      stage: null,
    });
    expect(h.deps.getToken).toHaveBeenCalledOnce();
    expect(h.socket.close).toHaveBeenCalled();
    expect(h.logs.filter((entry) => entry.level === "error")).toHaveLength(1);
  });

  it("does not leave a failed state when stopped explicitly", async () => {
    const pending = deferred<LiveVoiceToken>();
    const h = harness({ getToken: vi.fn(() => pending.promise) });
    void h.controller.start();
    await Promise.resolve();
    await h.controller.stop();
    pending.resolve(token);
    await Promise.resolve();

    expect(h.states.at(-1)).toEqual({ phase: "idle", error: null, stage: null });
    expect(h.transport.open).not.toHaveBeenCalled();
  });
});
