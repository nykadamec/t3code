/** Capture always requests platform AEC; the runtime gate also stops mic PCM while the model speaks. */
import type {
  LiveVoiceAudioInput,
  LiveVoiceAudioOutput,
  LiveVoiceSocket,
  LiveVoiceTransport,
} from "@t3tools/client-runtime/live-voice";

function microphoneErrorMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError") {
    return "Microphone access was denied. Allow microphone access for T3 Code and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found. Connect a microphone and try again.";
  }
  if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
    return "The microphone is busy or couldn’t be read. Close other apps using it and try again.";
  }
  return error instanceof Error && error.message.trim()
    ? error.message
    : "The microphone couldn’t be started.";
}

export class BrowserLiveVoiceInput implements LiveVoiceAudioInput {
  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #source: MediaStreamAudioSourceNode | null = null;
  #processor: ScriptProcessorNode | null = null;
  #muted = false;
  #generation = 0;

  async start(onPcm: (pcm: Int16Array) => void): Promise<void> {
    this.stop();
    const generation = this.#generation;
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone access is unavailable in this browser.");
    }
    let context: AudioContext;
    try {
      context = new AudioContext({ sampleRate: 16_000 });
    } catch (error) {
      throw new Error(
        error instanceof Error && error.message.trim()
          ? `Couldn’t initialize audio capture: ${error.message}`
          : "Couldn’t initialize audio capture.",
        { cause: error },
      );
    }
    this.#context = context;
    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };
    let granted: MediaStream;
    try {
      granted = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (error) {
      if (this.#context === context) this.stop();
      else void context.close();
      throw new Error(microphoneErrorMessage(error), { cause: error });
    }
    if (this.#generation !== generation || this.#context !== context) {
      granted.getTracks().forEach((track) => track.stop());
      throw new Error("The call was cancelled before the microphone started.");
    }
    try {
      await context.resume();
    } catch (error) {
      granted.getTracks().forEach((track) => track.stop());
      if (this.#context === context) this.stop();
      throw new Error(
        error instanceof Error && error.message.trim()
          ? `Couldn’t start audio capture: ${error.message}`
          : "Couldn’t start audio capture.",
        { cause: error },
      );
    }
    if (this.#generation !== generation || this.#context !== context) {
      granted.getTracks().forEach((track) => track.stop());
      throw new Error("The call was cancelled before the microphone started.");
    }
    this.#stream = granted;
    const source = context.createMediaStreamSource(granted);
    // ScriptProcessor is deprecated but remains the portable route to raw
    // PCM in every browser we support; AudioWorklet can replace it later.
    const processor = context.createScriptProcessor(1024, 1, 1);
    processor.onaudioprocess = (event) => {
      if (this.#muted) return;
      const input = event.inputBuffer.getChannelData(0);
      const pcm = new Int16Array(input.length);
      for (let index = 0; index < input.length; index += 1) {
        const sample = input[index]!;
        pcm[index] = Math.round(sample * (sample < 0 ? 32768 : 32767));
      }
      onPcm(pcm);
    };
    source.connect(processor);
    // A zero-gain node keeps the processor running without feeding the speaker.
    const sink = context.createGain();
    sink.gain.value = 0;
    processor.connect(sink);
    sink.connect(context.destination);
    this.#source = source;
    this.#processor = processor;
    if (this.#muted) {
      granted.getAudioTracks().forEach((track) => {
        track.enabled = false;
      });
    }
  }

  stop(): void {
    this.#generation += 1;
    this.#processor?.disconnect();
    this.#source?.disconnect();
    this.#stream?.getTracks().forEach((track) => track.stop());
    void this.#context?.close().catch(() => undefined);
    this.#processor = null;
    this.#source = null;
    this.#stream = null;
    this.#context = null;
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    this.#stream?.getAudioTracks().forEach((track) => {
      track.enabled = !muted;
    });
  }

  /** Resolves once the microphone is actually granted, for UI state. */
  async ready(): Promise<void> {
    if (!this.#context) throw new Error("Audio capture did not start.");
    await this.#context.resume();
  }
}

export class BrowserLiveVoiceOutput implements LiveVoiceAudioOutput {
  #context: AudioContext | null = null;
  #active: AudioBufferSourceNode[] = [];

  #ensureContext(): AudioContext {
    if (!this.#context) this.#context = new AudioContext({ sampleRate: 24_000 });
    return this.#context;
  }

  play(pcm: Int16Array): void {
    if (pcm.length === 0) return;
    const context = this.#ensureContext();
    const buffer = context.createBuffer(1, pcm.length, 24_000);
    const channel = buffer.getChannelData(0);
    for (let index = 0; index < pcm.length; index += 1) channel[index] = pcm[index]! / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    this.#active.push(source);
    source.onended = () => {
      this.#active = this.#active.filter((item) => item !== source);
    };
    source.start();
  }

  interrupt(): void {
    for (const source of this.#active) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.#active = [];
  }

  endReply(): void {
    // Queued buffers play out; only interrupt() drops them.
  }

  stop(): void {
    this.interrupt();
    void this.#context?.close().catch(() => undefined);
    this.#context = null;
  }
}

const utf8Decoder = new TextDecoder();

function socketFrameText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return utf8Decoder.decode(new Uint8Array(data));
  if (ArrayBuffer.isView(data)) {
    return utf8Decoder.decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  return null;
}

export interface BrowserLiveVoiceEvents {
  readonly message: (frame: string) => void;
  readonly close: (code?: number, reason?: string) => void;
  readonly open?: () => void;
  readonly error?: (message: string) => void;
}

export class BrowserLiveVoiceTransport implements LiveVoiceTransport {
  constructor(private readonly events: BrowserLiveVoiceEvents) {}

  open(url: string, protocols?: ReadonlyArray<string>): LiveVoiceSocket {
    const socket = protocols ? new WebSocket(url, [...protocols]) : new WebSocket(url);
    // Gemini Live sends server frames as binary; decode them instead of dropping them.
    socket.binaryType = "arraybuffer";
    const queued: string[] = [];
    let closedLocally = false;
    socket.addEventListener("open", () => {
      const frames = queued.splice(0);
      for (const frame of frames) {
        if (socket.readyState === WebSocket.OPEN) socket.send(frame);
      }
      this.events.open?.();
    });
    socket.addEventListener("message", (event) => {
      if (closedLocally) return;
      const text = socketFrameText(event.data);
      if (text !== null) this.events.message(text);
      else if (typeof Blob !== "undefined" && event.data instanceof Blob) {
        void event.data.text().then(
          (frame) => {
            if (!closedLocally) this.events.message(frame);
          },
          () => undefined,
        );
      }
    });
    socket.addEventListener("close", (event) => {
      queued.length = 0;
      if (closedLocally) return;
      this.events.close(event.code, event.reason);
    });
    socket.addEventListener("error", () => {
      if (closedLocally) return;
      this.events.error?.("The live voice connection failed.");
    });
    return {
      send: (frame) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(frame);
        else if (socket.readyState === WebSocket.CONNECTING) queued.push(frame);
      },
      close: (code) => {
        closedLocally = true;
        queued.length = 0;
        if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
          socket.close(code ?? 1000);
        }
      },
    };
  }
}
