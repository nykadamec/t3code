/**
 * One logical realtime voice conversation over one or more WebSockets.
 *
 * Google mints single-use tokens and supports session resumption; OpenAI
 * client secrets ride in WebSocket subprotocols. Provider wire codecs stay in
 * their packages; audio devices are injected (web uses Web Audio, tests fakes).
 */
import { msg } from "gt-i18n";
import type {
  LiveVoiceToken,
  LiveVoiceToolCall,
  LiveVoiceToolScheduling,
} from "@t3tools/contracts";
import * as Google from "@t3tools/live-voice-google/client";
import * as OpenAi from "@t3tools/live-voice-openai/client";

import { LiveVoiceAudioGate, type LiveVoiceAudioPhase } from "./audioGate.ts";

export interface LiveVoiceSocket {
  send(frame: string): void;
  close(code?: number): void;
}

export interface LiveVoiceTransport {
  open(url: string, protocols?: ReadonlyArray<string>): LiveVoiceSocket;
}

export interface LiveVoiceAudioInput {
  /** May return a promise so callers can wait for microphone permission before connecting. */
  start(onPcm: (pcm: Int16Array) => void): void | Promise<void>;
  stop(): void;
  setMuted(muted: boolean): void;
}

export interface LiveVoiceAudioOutput {
  play(pcm: Int16Array): void;
  /** Drop everything queued now — the user started speaking. */
  interrupt(): void;
  /** The model's reply ended; an odd trailing PCM byte must not leak into the next reply. */
  endReply(): void;
  stop(): void;
}

export type LiveVoiceConnectionStage = "microphone" | "token" | "websocket" | "session" | "active";

export interface LiveVoiceControllerState {
  readonly phase: LiveVoiceAudioPhase | "connecting" | "reconnecting" | "failed";
  readonly error: string | null;
  readonly stage?: LiveVoiceConnectionStage | null;
}

export type LiveVoiceDiagnosticLevel = "info" | "warn" | "error";

/** A redacted, user-visible trace of the call setup and lifecycle. Never contains credentials or audio. */
export interface LiveVoiceDiagnosticEntry {
  readonly at: number;
  readonly level: LiveVoiceDiagnosticLevel;
  readonly stage: LiveVoiceConnectionStage;
  readonly message: string;
}

export interface LiveVoiceControllerTimeouts {
  readonly microphoneMs?: number;
  readonly tokenMs?: number;
  readonly connectionMs?: number;
}

export interface LiveVoiceControllerDependencies {
  /** Fresh single-use credential for every connection. */
  readonly getToken: () => Promise<LiveVoiceToken>;
  readonly transport: LiveVoiceTransport;
  readonly input: LiveVoiceAudioInput;
  readonly output: LiveVoiceAudioOutput;
  readonly systemInstruction: string;
  readonly functions: ReadonlyArray<Google.FunctionDeclaration>;
  readonly voice?: string | null;
  readonly googleSearch?: boolean;
  readonly talkOverSpeaker: boolean;
  /** BLOCKING tool names whose answers must wait for the model to go quiet. */
  readonly blockingTools?: ReadonlySet<string>;
  readonly onToolCall: (call: LiveVoiceToolCall) => Promise<Record<string, string>>;
  readonly onState: (state: LiveVoiceControllerState) => void;
  readonly onLog?: (entry: LiveVoiceDiagnosticEntry) => void;
  readonly onEvent?: (event: Google.ServerEvent) => void;
  readonly onTranscript?: (role: "user" | "model", text: string) => void;
  readonly timeouts?: LiveVoiceControllerTimeouts;
}

type Frame = Record<string, unknown>;
type ServerEvent = Google.ServerEvent;

interface ProviderCodec {
  setup(token: LiveVoiceToken, options: SetupOptions): Frame[];
  audio(pcm: Int16Array): Frame;
  streamEnd(): Frame | null;
  textTurn(text: string): Frame[];
  contextNote(text: string): Frame[];
  image(jpeg: Uint8Array): Frame[];
  toolResponse(
    id: string,
    name: string,
    result: Record<string, string>,
    scheduling?: LiveVoiceToolScheduling,
  ): Frame[];
  decode(frame: string): ReadonlyArray<ServerEvent>;
}

interface SetupOptions {
  readonly systemInstruction: string;
  readonly functions: ReadonlyArray<Google.FunctionDeclaration>;
  readonly voice?: string | null;
  readonly googleSearch?: boolean;
  readonly resumptionHandle?: string | null;
}

const googleCodec: ProviderCodec = {
  setup: (token, options) => [
    Google.setupMessage({
      model: token.model,
      systemInstruction: options.systemInstruction,
      functions: options.functions,
      ...(options.googleSearch !== undefined ? { googleSearch: options.googleSearch } : {}),
      voice: options.voice ?? token.voice ?? null,
      resumptionHandle: options.resumptionHandle ?? null,
    }),
  ],
  audio: (pcm) => Google.audioMessage(pcm),
  streamEnd: () => Google.audioStreamEnd(),
  textTurn: (text) => [Google.textTurn(text)],
  contextNote: (text) => [Google.contextNote(text)],
  image: (jpeg) => [Google.imageMessage(jpeg)],
  toolResponse: (id, name, result, scheduling) => [
    Google.toolResponse(id, name, result, scheduling),
  ],
  decode: (frame) => Google.decode(frame),
};

const openAiCodec: ProviderCodec = {
  setup: (token, options) => [
    OpenAi.sessionMessage({
      model: token.model,
      systemInstruction: options.systemInstruction,
      functions: options.functions,
      voice: options.voice ?? token.voice ?? null,
    }),
  ],
  audio: (pcm) => OpenAi.audioMessage(pcm),
  streamEnd: () => OpenAi.audioStreamEnd(),
  textTurn: (text) => [...OpenAi.textTurn(text)],
  contextNote: (text) => [OpenAi.contextNote(text)],
  image: (jpeg) => [OpenAi.imageMessage(jpeg)],
  toolResponse: (id, name, result, scheduling) => [
    ...OpenAi.toolResponse(id, name, result, scheduling),
  ],
  decode: (frame) => OpenAi.decode(frame),
};

const codecFor = (token: LiveVoiceToken): ProviderCodec =>
  (token.provider ?? "google") === "openai" ? openAiCodec : googleCodec;

const MAX_RECONNECT_ATTEMPTS = 3;
const DEFAULT_MICROPHONE_TIMEOUT_MS = 15_000;
const DEFAULT_TOKEN_TIMEOUT_MS = 15_000;
const DEFAULT_CONNECTION_TIMEOUT_MS = 15_000;

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { readonly message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message;
  }
  return String(error);
}

function safeReason(value: string | undefined): string {
  if (!value) return "";
  return value
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, 120);
}

/** Adds the single-use token to Google's WSS URL; OpenAI passes it as a subprotocol. */
export function tokenizedUrl(token: LiveVoiceToken): string {
  if ((token.provider ?? "google") === "openai") return token.websocketUrl;
  const url = new URL(token.websocketUrl);
  url.searchParams.set("access_token", token.token);
  return url.toString();
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export class LiveVoiceController {
  #socket: LiveVoiceSocket | null = null;
  #gate: LiveVoiceAudioGate;
  #codec: ProviderCodec = googleCodec;
  #handle: string | null = null;
  #started = false;
  #attempt = 0;
  #ended = false;
  #failed = false;
  #recovering = false;
  #generation = 0;
  #connectTimer: ReturnType<typeof setTimeout> | null = null;
  #muted = false;
  #inputStreaming = false;
  #onPcm: (pcm: Int16Array) => void;
  private readonly deps: LiveVoiceControllerDependencies;

  constructor(deps: LiveVoiceControllerDependencies) {
    this.deps = deps;
    this.#gate = new LiveVoiceAudioGate({ talkOverSpeaker: deps.talkOverSpeaker });
    this.#onPcm = (pcm) => {
      if (!this.#gate.sending || !this.#socket) return;
      this.#send(this.#codec.audio(pcm));
    };
  }

  get phase() {
    return this.#gate.phase;
  }

  #log(level: LiveVoiceDiagnosticLevel, stage: LiveVoiceConnectionStage, message: string): void {
    this.deps.onLog?.({ at: Date.now(), level, stage, message });
  }

  #timeout(name: "microphoneMs" | "tokenMs" | "connectionMs", fallback: number): number {
    const configured = this.deps.timeouts?.[name];
    return configured !== undefined && configured > 0 ? configured : fallback;
  }

  #clearConnectTimer(): void {
    if (this.#connectTimer !== null) {
      clearTimeout(this.#connectTimer);
      this.#connectTimer = null;
    }
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#ended = false;
    this.#failed = false;
    const generation = ++this.#generation;
    this.deps.onState({ phase: "connecting", error: null, stage: "microphone" });
    this.#log("info", "microphone", "Checking microphone access");
    try {
      await withTimeout(
        Promise.resolve(this.deps.input.start(this.#onPcm)),
        this.#timeout("microphoneMs", DEFAULT_MICROPHONE_TIMEOUT_MS),
        "Microphone permission timed out. Allow microphone access and try again.",
      );
    } catch (error) {
      if (generation !== this.#generation || this.#ended) return;
      this.#fail(errorMessage(error), "microphone");
      return;
    }
    if (generation !== this.#generation || this.#ended) return;
    this.#log("info", "microphone", "Microphone ready");
    await this.#connect();
  }

  async stop(): Promise<void> {
    this.#ended = true;
    this.#failed = false;
    this.#generation += 1;
    this.#clearConnectTimer();
    this.#gate.stop();
    this.deps.input.stop();
    this.deps.output.stop();
    const socket = this.#socket;
    this.#socket = null;
    try {
      socket?.close(1000);
    } catch {
      // Already closed.
    }
    this.deps.onState({ phase: "idle", error: null, stage: null });
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    this.#gate.setMuted(muted);
    this.deps.input.setMuted(muted);
    // Without audioStreamEnd Google waits for the rest of the user's turn.
    if (muted && this.#gate.phase === "speaking") {
      const frame = this.#codec.streamEnd();
      if (frame) this.#send(frame);
    }
  }

  get muted(): boolean {
    return this.#muted;
  }

  sendText(text: string): void {
    for (const frame of this.#codec.textTurn(text)) this.#send(frame);
  }

  addContext(text: string): void {
    for (const frame of this.#codec.contextNote(text)) this.#send(frame);
  }

  showPhoto(jpeg: Uint8Array): void {
    for (const frame of this.#codec.image(jpeg)) this.#send(frame);
  }

  answerTool(
    id: string,
    name: string,
    result: Record<string, string>,
    scheduling?: LiveVoiceToolScheduling,
  ): void {
    for (const frame of this.#codec.toolResponse(id, name, result, scheduling)) {
      this.#send(frame);
    }
  }

  #send(frame: Frame): void {
    if (!this.#socket) return;
    try {
      this.#socket.send(JSON.stringify(frame));
    } catch {
      // The close handler owns reconnection.
    }
  }

  /** Stops devices and sockets but keeps a visible, retryable failure in the UI. */
  #fail(error: string, stage: LiveVoiceConnectionStage = "session"): void {
    if (this.#failed || this.#ended) return;
    this.#failed = true;
    this.#generation += 1;
    this.#clearConnectTimer();
    this.#gate.stop();
    this.deps.input.stop();
    this.deps.output.stop();
    const socket = this.#socket;
    this.#socket = null;
    try {
      socket?.close(1000);
    } catch {
      // Already closed.
    }
    this.#log("error", stage, error);
    this.deps.onState({ phase: "failed", error, stage: null });
  }

  async #connect(): Promise<void> {
    if (this.#ended || this.#failed) return;
    this.#gate.stop();
    if (this.#muted) this.#gate.setMuted(true);
    const generation = this.#generation;
    const reconnecting = this.#attempt > 0;
    this.deps.onState({
      phase: reconnecting ? "reconnecting" : "connecting",
      error: null,
      stage: "token",
    });
    this.#log("info", "token", "Requesting single-use voice credential");
    let token: LiveVoiceToken;
    try {
      token = await withTimeout(
        this.deps.getToken(),
        this.#timeout("tokenMs", DEFAULT_TOKEN_TIMEOUT_MS),
        "Timed out waiting for a voice credential from this environment.",
      );
    } catch (error) {
      if (this.#ended || generation !== this.#generation) return;
      this.#fail(errorMessage(error), "token");
      return;
    }
    if (this.#ended || this.#failed || generation !== this.#generation) return;
    const provider = token.provider ?? "google";
    this.#log("info", "token", `Credential received for ${provider} (${token.model})`);
    const codec = codecFor(token);
    this.#codec = codec;
    this.deps.onState({
      phase: reconnecting ? "reconnecting" : "connecting",
      error: null,
      stage: "websocket",
    });
    this.#log("info", "websocket", `Opening realtime connection (${provider})`);
    const previous = this.#socket;
    this.#socket = null;
    try {
      previous?.close(1000);
    } catch {
      // Already closed.
    }
    let socket: LiveVoiceSocket;
    try {
      socket = this.deps.transport.open(
        tokenizedUrl(token),
        provider === "openai"
          ? (token.protocols ?? ["realtime", `openai-insecure-api-key.${token.token}`])
          : undefined,
      );
    } catch (error) {
      if (this.#ended || generation !== this.#generation) return;
      this.#fail(errorMessage(error), "websocket");
      return;
    }
    if (this.#ended || this.#failed || generation !== this.#generation) {
      try {
        socket.close(1000);
      } catch {
        // Already closed.
      }
      return;
    }
    this.#socket = socket;
    // Audio stays gated until setupComplete: the provider rejects input sent during setup.
    this.#clearConnectTimer();
    const connectionTimeout = this.#timeout("connectionMs", DEFAULT_CONNECTION_TIMEOUT_MS);
    this.#connectTimer = setTimeout(() => {
      this.#connectTimer = null;
      if (generation !== this.#generation || this.#ended || this.#failed) return;
      const message = `The voice provider did not finish connecting within ${Math.round(connectionTimeout / 1000)} seconds.`;
      this.#fail(message);
    }, connectionTimeout);
    try {
      for (const frame of codec.setup(token, {
        systemInstruction: this.deps.systemInstruction,
        functions: this.deps.functions,
        ...(this.deps.googleSearch !== undefined ? { googleSearch: this.deps.googleSearch } : {}),
        voice: this.deps.voice ?? token.voice ?? null,
        resumptionHandle: this.#handle,
      })) {
        socket.send(JSON.stringify(frame));
      }
      this.deps.onState({
        phase: reconnecting ? "reconnecting" : "connecting",
        error: null,
        stage: "session",
      });
    } catch (error) {
      if (this.#ended || generation !== this.#generation) return;
      this.#fail(errorMessage(error), "websocket");
    }
  }

  /** Call from the transport when the WebSocket handshake completed. */
  handleOpen(): void {
    if (this.#ended || this.#failed) return;
    this.#log("info", "websocket", "Realtime connection opened; waiting for session setup");
  }

  /** Call from the transport on a socket-level error. A close event owns recovery. */
  handleTransportError(message: string): void {
    if (this.#ended || this.#failed) return;
    this.#log("warn", "websocket", `Connection error: ${safeReason(message) || "unknown error"}`);
  }

  /** Call from the transport when a frame arrives. */
  handleMessage(frame: string): void {
    if (this.#ended || this.#failed) return;
    for (const event of this.#codec.decode(frame)) {
      this.deps.onEvent?.(event);
      const previousGatePhase = this.#gate.phase;
      this.#gate.observe(event);
      switch (event.type) {
        case "ready":
          this.#clearConnectTimer();
          this.#attempt = 0;
          this.#log("info", "session", "Realtime session ready");
          this.deps.onState({ phase: this.#gate.phase, error: null, stage: "active" });
          return;
        case "audio":
          if (previousGatePhase !== this.#gate.phase) {
            this.deps.onState({ phase: this.#gate.phase, error: null, stage: "active" });
          }
          this.deps.output.play(
            (this.#codec === openAiCodec ? OpenAi : Google).base64Pcm(event.pcm),
          );
          if (this.#gate.takeInterrupted()) this.deps.output.interrupt();
          return;
        case "interrupted":
          this.deps.output.interrupt();
          if (previousGatePhase !== this.#gate.phase) {
            this.deps.onState({ phase: this.#gate.phase, error: null, stage: "active" });
          }
          return;
        case "turnComplete":
          this.deps.output.endReply();
          if (previousGatePhase !== this.#gate.phase) {
            this.deps.onState({ phase: this.#gate.phase, error: null, stage: "active" });
          }
          return;
        case "input": {
          const final = "final" in event && event.final === true;
          if (final) {
            if (this.#inputStreaming) {
              this.#inputStreaming = false;
              return;
            }
          } else {
            this.#inputStreaming = true;
          }
          this.deps.onTranscript?.("user", event.text);
          return;
        }
        case "output":
          this.deps.onTranscript?.("model", event.text);
          return;
        case "resumption":
          if (event.resumable && event.handle) this.#handle = event.handle;
          return;
        case "toolCall":
          this.#log("info", "active", `Running tool ${event.call.name}`);
          void this.#answerTool(event.call);
          return;
        case "goAway":
          this.#log("warn", "active", "Provider requested a reconnect");
          void this.#recover();
          return;
        case "error": {
          const message = safeReason(event.message) || "The provider reported a live voice error.";
          this.#fail(message);
          return;
        }
        default:
          if (previousGatePhase !== this.#gate.phase) {
            this.deps.onState({ phase: this.#gate.phase, error: null, stage: "active" });
          }
          return;
      }
    }
  }

  async #answerTool(call: LiveVoiceToolCall): Promise<void> {
    try {
      const result = await this.deps.onToolCall(call);
      const blocking = this.deps.blockingTools?.has(call.name) ?? false;
      this.answerTool(call.id, call.name, result, blocking ? undefined : "WHEN_IDLE");
    } catch (error) {
      this.answerTool(call.id, call.name, {
        status: "error",
        error: errorMessage(error),
      });
    }
  }

  /** A GoAway or dropped socket: mint a fresh token and resume (or restart) the session. */
  async #recover(): Promise<void> {
    if (this.#ended || this.#failed || this.#recovering) return;
    this.#clearConnectTimer();
    if (this.#attempt >= MAX_RECONNECT_ATTEMPTS) {
      this.#fail(`The live connection closed after ${MAX_RECONNECT_ATTEMPTS} reconnect attempts.`);
      return;
    }
    this.#attempt += 1;
    this.#recovering = true;
    this.#log(
      "warn",
      "session",
      `Reconnecting (attempt ${this.#attempt} of ${MAX_RECONNECT_ATTEMPTS})`,
    );
    try {
      await this.#connect();
    } finally {
      this.#recovering = false;
    }
  }

  /** Call from the transport when the socket closes unexpectedly. */
  async handleClose(code?: number, reason?: string): Promise<void> {
    if (this.#ended || this.#failed) return;
    this.#socket = null;
    const detail = safeReason(reason);
    // 1007/1008 mean a rejected setup or credential; a fresh token and retry cannot fix it.
    if (code === 1007 || code === 1008) {
      this.#fail(
        `The voice provider rejected the session (code ${code})${detail ? `: ${detail}` : "."}`,
      );
      return;
    }
    this.#log(
      "warn",
      "websocket",
      `Connection closed${code !== undefined ? ` (code ${code})` : ""}${detail ? `: ${detail}` : ""}`,
    );
    await this.#recover();
  }
}
