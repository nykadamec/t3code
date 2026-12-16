/** Capture always requests platform AEC; the runtime gate also stops mic PCM while the model speaks. */
import type {
  LiveVoiceAudioInput,
  LiveVoiceAudioOutput,
  LiveVoiceSocket,
  LiveVoiceTransport,
} from "@t3tools/client-runtime/live-voice";

export class BrowserLiveVoiceInput implements LiveVoiceAudioInput {
  #stream: MediaStream | null = null;
  #context: AudioContext | null = null;
  #source: MediaStreamAudioSourceNode | null = null;
  #processor: ScriptProcessorNode | null = null;
  #muted = false;

  start(onPcm: (pcm: Int16Array) => void): void {
    this.stop();
    const context = new AudioContext({ sampleRate: 16_000 });
    const constraints: MediaStreamConstraints = {
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };
    const stream = navigator.mediaDevices.getUserMedia(constraints);
    // The caller awaits permission through `ready`; audio starts when granted.
    void stream.then((granted) => {
      if (this.#context !== context) {
        granted.getTracks().forEach((track) => track.stop());
        return;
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
    });
    this.#context = context;
  }

  stop(): void {
    this.#processor?.disconnect();
    this.#source?.disconnect();
    this.#stream?.getTracks().forEach((track) => track.stop());
    void this.#context?.close();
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
    void this.#context?.close();
    this.#context = null;
  }
}

export interface BrowserLiveVoiceEvents {
  readonly message: (frame: string) => void;
  readonly close: () => void;
  readonly open?: () => void;
  readonly error?: (message: string) => void;
}

export class BrowserLiveVoiceTransport implements LiveVoiceTransport {
  constructor(private readonly events: BrowserLiveVoiceEvents) {}

  open(url: string): LiveVoiceSocket {
    const socket = new WebSocket(url);
    socket.addEventListener("open", () => this.events.open?.());
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.events.message(event.data);
    });
    socket.addEventListener("close", () => this.events.close());
    socket.addEventListener("error", () =>
      this.events.error?.("The live voice connection failed."),
    );
    return {
      send: (frame) => socket.send(frame),
      close: (code) => socket.close(code ?? 1000),
    };
  }
}
