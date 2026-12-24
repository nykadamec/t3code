import type {
  LiveVoiceAudioInput,
  LiveVoiceAudioOutput,
  LiveVoiceSocket,
  LiveVoiceTransport,
} from "@t3tools/client-runtime/live-voice";
import { requireOptionalNativeModule } from "expo";

interface NativeAudioModule {
  startCapture(): Promise<void>;
  setCaptureMuted(muted: boolean): void;
  stopCapture(): void;
  playPcm(bytes: Uint8Array): void;
  interruptPlayback(): void;
  endReply(): void;
  stopPlayback(): void;
  stop(): void;
  addListener(
    event: "onPcm",
    listener: (event: { readonly data: unknown }) => void,
  ): {
    remove(): void;
  };
  addListener(
    event: "onPlaybackError",
    listener: (event: { readonly message: string }) => void,
  ): { remove(): void };
}

interface NativeWebSocketModule {
  connect(url: string, protocols: ReadonlyArray<string>): number;
  sendText(id: number, text: string): void;
  close(id: number, code: number, reason: string): void;
  addListener(
    event: "open",
    listener: (event: { readonly id: number }) => void,
  ): {
    remove(): void;
  };
  addListener(
    event: "message",
    listener: (event: {
      readonly id: number;
      readonly text?: string;
      readonly data?: unknown;
    }) => void,
  ): { remove(): void };
  addListener(
    event: "error",
    listener: (event: { readonly id: number; readonly message: string }) => void,
  ): { remove(): void };
  addListener(
    event: "close",
    listener: (event: {
      readonly id: number;
      readonly code?: number;
      readonly reason?: string;
    }) => void,
  ): { remove(): void };
}

const audio = requireOptionalNativeModule<NativeAudioModule>("T3LiveVoiceAudio");
const sockets = requireOptionalNativeModule<NativeWebSocketModule>("T3WebSocket");

export function isLiveVoiceNativeAvailable(): boolean {
  return audio !== null && sockets !== null;
}

function bytesToInt16(data: unknown): Int16Array {
  let bytes: Uint8Array;
  if (data instanceof Uint8Array) {
    bytes = data;
  } else if (data instanceof ArrayBuffer) {
    bytes = new Uint8Array(data);
  } else if (Array.isArray(data)) {
    bytes = Uint8Array.from(data as number[]);
  } else {
    return new Int16Array(0);
  }
  const length = bytes.byteLength - (bytes.byteLength % 2);
  if (bytes.byteOffset % 2 === 0 && bytes.byteLength === length) {
    return new Int16Array(bytes.buffer, bytes.byteOffset, length / 2);
  }
  const copy = new Uint8Array(length);
  copy.set(bytes.subarray(0, length));
  return new Int16Array(copy.buffer, 0, length / 2);
}

function int16ToBytes(pcm: Int16Array): Uint8Array {
  return new Uint8Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength));
}

export interface MobileLiveVoiceAudioEvents {
  readonly onError: (message: string) => void;
}

export class MobileLiveVoiceInput implements LiveVoiceAudioInput {
  #listener: { remove(): void } | null = null;
  #onPcm: ((pcm: Int16Array) => void) | null = null;

  constructor(private readonly events: MobileLiveVoiceAudioEvents) {}

  start(onPcm: (pcm: Int16Array) => void): void {
    if (!audio) {
      this.events.onError("Live voice calls need the iOS app.");
      return;
    }
    this.stop();
    this.#onPcm = onPcm;
    this.#listener = audio.addListener("onPcm", (event) => {
      const pcm = bytesToInt16(event.data);
      if (pcm.length > 0) this.#onPcm?.(new Int16Array(pcm));
    });
    void audio.startCapture().catch((cause: unknown) => {
      if (this.#onPcm === null) return;
      this.events.onError(cause instanceof Error ? cause.message : String(cause));
    });
  }

  stop(): void {
    this.#onPcm = null;
    this.#listener?.remove();
    this.#listener = null;
    audio?.stopCapture();
  }

  setMuted(muted: boolean): void {
    audio?.setCaptureMuted(muted);
  }
}

export class MobileLiveVoiceOutput implements LiveVoiceAudioOutput {
  constructor(private readonly events: MobileLiveVoiceAudioEvents) {}

  play(pcm: Int16Array): void {
    if (pcm.length === 0) return;
    if (!audio) {
      this.events.onError("Live voice calls need the iOS app.");
      return;
    }
    audio.playPcm(int16ToBytes(pcm));
  }

  interrupt(): void {
    audio?.interruptPlayback();
  }

  endReply(): void {
    audio?.endReply();
  }

  stop(): void {
    audio?.stop();
  }
}

const utf8Decoder = new TextDecoder();

function socketFrameText(event: {
  readonly text?: string;
  readonly data?: unknown;
}): string | null {
  if (typeof event.text === "string") return event.text;
  const data = event.data;
  if (data instanceof ArrayBuffer) return utf8Decoder.decode(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return utf8Decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  if (Array.isArray(data)) return utf8Decoder.decode(Uint8Array.from(data as number[]));
  return null;
}

export interface MobileLiveVoiceTransportEvents {
  readonly message: (frame: string) => void;
  readonly close: (code?: number, reason?: string) => void;
  readonly open?: () => void;
  readonly error?: (message: string) => void;
}

/** Live voice WebSocket on top of the native T3WebSocket module. */
export class MobileLiveVoiceTransport implements LiveVoiceTransport {
  constructor(private readonly events: MobileLiveVoiceTransportEvents) {}

  open(url: string, protocols?: ReadonlyArray<string>): LiveVoiceSocket {
    if (!sockets) {
      throw new Error("Live voice calls need the iOS app.");
    }
    const native = sockets;
    const id = native.connect(url, protocols ? [...protocols] : []);
    let opened = false;
    let closed = false;
    const queued: string[] = [];
    const subscriptions = [
      native.addListener("open", (event) => {
        if (event.id !== id) return;
        opened = true;
        const frames = queued.splice(0);
        for (const frame of frames) native.sendText(id, frame);
        this.events.open?.();
      }),
      native.addListener("message", (event) => {
        if (event.id !== id || closed) return;
        // Gemini Live sends server frames as binary; decode them instead of dropping them.
        const text = socketFrameText(event);
        if (text !== null) this.events.message(text);
      }),
      native.addListener("error", (event) => {
        if (event.id !== id) return;
        this.events.error?.(event.message || "The live voice connection failed.");
      }),
      native.addListener("close", (event) => {
        if (event.id !== id || closed) return;
        closed = true;
        queued.length = 0;
        for (const subscription of subscriptions) subscription.remove();
        this.events.close(event.code, event.reason);
      }),
    ];
    return {
      send: (frame) => {
        if (closed) return;
        if (opened) native.sendText(id, frame);
        else queued.push(frame);
      },
      close: (code) => {
        if (closed) return;
        closed = true;
        queued.length = 0;
        for (const subscription of subscriptions) subscription.remove();
        native.close(id, code ?? 1000, "");
      },
    };
  }
}
