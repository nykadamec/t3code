/** Speaker safety: gate the mic while the model speaks unless talkOverSpeaker opts into platform AEC. */
/** The provider-neutral subset of server events that affects microphone gating. */
export interface LiveVoiceGateEvent {
  readonly type: string;
  readonly pcm?: string;
}

export type LiveVoiceAudioPhase = "idle" | "listening" | "speaking" | "ending";

export interface LiveVoiceAudioGateOptions {
  /** Experimental: keep the mic open while the model speaks, using platform AEC. */
  readonly talkOverSpeaker: boolean;
}

export class LiveVoiceAudioGate {
  #phase: LiveVoiceAudioPhase = "idle";
  #muted = false;
  #interrupted = false;
  private readonly options: LiveVoiceAudioGateOptions;

  constructor(options: LiveVoiceAudioGateOptions) {
    this.options = options;
  }

  get phase(): LiveVoiceAudioPhase {
    return this.#phase;
  }

  get muted(): boolean {
    return this.#muted;
  }

  /** True while microphone PCM may be sent to the provider. */
  get sending(): boolean {
    return (
      !this.#muted &&
      (this.#phase === "listening" || (this.#phase === "speaking" && this.options.talkOverSpeaker))
    );
  }

  start(): void {
    this.#phase = "listening";
    this.#muted = false;
    this.#interrupted = false;
  }

  stop(): void {
    this.#phase = "idle";
    this.#muted = false;
    this.#interrupted = false;
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
  }

  /**
   * Server frames drive the phase. Audio chunks mean the model is speaking;
   * an interruption stops playback and reopens the mic for barge-in.
   */
  observe(event: LiveVoiceGateEvent): void {
    switch (event.type) {
      case "ready":
        if (this.#phase === "idle") this.#phase = "listening";
        return;
      case "audio":
        this.#phase = "speaking";
        return;
      case "interrupted":
        this.#phase = "listening";
        this.#interrupted = true;
        return;
      case "turnComplete":
        this.#phase = "listening";
        this.#interrupted = false;
        return;
      default:
        return;
    }
  }

  /** Whether a newly received turn should drop queued playback first. */
  takeInterrupted(): boolean {
    const value = this.#interrupted;
    this.#interrupted = false;
    return value;
  }
}
