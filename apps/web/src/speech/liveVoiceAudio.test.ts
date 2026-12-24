import { afterEach, expect, it, vi } from "vite-plus/test";

import { BrowserLiveVoiceTransport } from "./liveVoiceAudio";

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = FakeWebSocket.CONNECTING;
  binaryType = "blob";
  readonly sent: string[] = [];
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  send(frame: string) {
    this.sent.push(frame);
  }

  close() {
    this.readyState = FakeWebSocket.CLOSED;
  }

  emit(type: string, event: unknown) {
    if (type === "open") this.readyState = FakeWebSocket.OPEN;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeWebSocket.instances = [];
});

it("queues setup until open and decodes binary server frames", () => {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const messages: string[] = [];
  const transport = new BrowserLiveVoiceTransport({
    message: (frame) => messages.push(frame),
    close: () => undefined,
    open: () => undefined,
  });

  const socket = transport.open("wss://example.test/live");
  const setup = JSON.stringify({ setup: { model: "models/gemini-3.8-live" } });
  socket.send(setup);
  const fake = FakeWebSocket.instances[0]!;
  expect(fake.binaryType).toBe("arraybuffer");
  expect(fake.sent).toEqual([]);

  fake.emit("open", {});
  expect(fake.sent).toEqual([setup]);

  const encoded = new TextEncoder().encode(JSON.stringify({ setupComplete: {} }));
  const frame = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(frame).set(encoded);
  fake.emit("message", { data: frame });
  expect(messages).toEqual(['{"setupComplete":{}}']);
});
