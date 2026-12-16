/**
 * One logical Gemini Live conversation over one or more WebSockets.
 *
 * A token is single-use, so every reconnect mints a fresh one and resumes
 * the Google session with the last handle. Audio devices are injected: the
 * web uses Web Audio with platform echo cancellation, tests use fakes.
 */
import { mFallback, msg } from "gt-i18n";
import type {
  LiveVoiceToken,
  LiveVoiceToolCall,
  LiveVoiceToolScheduling,
} from "@t3tools/contracts";
import {
  audioMessage,
  audioStreamEnd,
  base64Pcm,
  contextNote,
  decode,
  imageMessage,
  setupMessage,
  textTurn,
  toolResponse,
  type FunctionDeclaration,
  type ServerEvent,
} from "@t3tools/live-voice-google/client";

import { LiveVoiceAudioGate, type LiveVoiceAudioPhase } from "./audioGate.ts";

export interface LiveVoiceSocket {
  send(frame: string): void;
  close(code?: number): void;
}

export interface LiveVoiceTransport {
  open(url: string): LiveVoiceSocket;
}

export interface LiveVoiceAudioInput {
  start(onPcm: (pcm: Int16Array) => void): void;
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

export interface LiveVoiceControllerState {
  readonly phase: LiveVoiceAudioPhase | "connecting" | "reconnecting" | "failed";
  readonly error: string | null;
}

export interface LiveVoiceControllerDependencies {
  /** Fresh single-use credential for every connection. */
  readonly getToken: () => Promise<LiveVoiceToken>;
  readonly transport: LiveVoiceTransport;
  readonly input: LiveVoiceAudioInput;
  readonly output: LiveVoiceAudioOutput;
  readonly systemInstruction: string;
  readonly functions: ReadonlyArray<FunctionDeclaration>;
  readonly voice?: string | null;
  readonly googleSearch?: boolean;
  readonly talkOverSpeaker: boolean;
  /** BLOCKING tool names whose answers must wait for the model to go quiet. */
  readonly blockingTools?: ReadonlySet<string>;
  readonly onToolCall: (call: LiveVoiceToolCall) => Promise<Record<string, string>>;
  readonly onState: (state: LiveVoiceControllerState) => void;
  readonly onEvent?: (event: ServerEvent) => void;
  readonly onTranscript?: (role: "user" | "model", text: string) => void;
}

const MAX_RECONNECT_ATTEMPTS = 3;

/** Adds the single-use token to Google's WSS URL. */
export function tokenizedUrl(token: LiveVoiceToken): string {
  const url = new URL(token.websocketUrl);
  url.searchParams.set("access_token", token.token);
  return url.toString();
}

export class LiveVoiceController {
  #socket: LiveVoiceSocket | null = null;
  #gate: LiveVoiceAudioGate;
  #handle: string | null = null;
  #started = false;
  #attempt = 0;
  #ended = false;
  #muted = false;
  #onPcm: (pcm: Int16Array) => void;
  private readonly deps: LiveVoiceControllerDependencies;

  constructor(deps: LiveVoiceControllerDependencies) {
    this.deps = deps;
    this.#gate = new LiveVoiceAudioGate({ talkOverSpeaker: deps.talkOverSpeaker });
    this.#onPcm = (pcm) => {
      if (!this.#gate.sending || !this.#socket) return;
      try {
        this.#socket.send(JSON.stringify(audioMessage(pcm)));
      } catch {
        // A socket that stopped taking frames is handled by its close handler.
      }
    };
  }

  get phase() {
    return this.#gate.phase;
  }

  async start(): Promise<void> {
    if (this.#started) return;
    this.#started = true;
    this.#ended = false;
    this.#gate.start();
    this.deps.input.start(this.#onPcm);
    await this.#connect();
  }

  async stop(): Promise<void> {
    this.#ended = true;
    this.#gate.stop();
    this.deps.input.stop();
    this.deps.output.stop();
    this.#socket?.close(1000);
    this.#socket = null;
    this.deps.onState({ phase: "idle", error: null });
  }

  setMuted(muted: boolean): void {
    this.#muted = muted;
    this.#gate.setMuted(muted);
    this.deps.input.setMuted(muted);
    // Without audioStreamEnd Google waits for the rest of the user's turn.
    if (muted && this.#gate.phase === "speaking") this.#send(audioStreamEnd());
  }

  get muted(): boolean {
    return this.#muted;
  }

  sendText(text: string): void {
    this.#send(textTurn(text));
  }

  addContext(text: string): void {
    this.#send(contextNote(text));
  }

  showPhoto(jpeg: Uint8Array): void {
    this.#send(imageMessage(jpeg));
  }

  answerTool(
    id: string,
    name: string,
    result: Record<string, string>,
    scheduling?: LiveVoiceToolScheduling,
  ): void {
    this.#send(toolResponse(id, name, result, scheduling));
  }

  #send(frame: Record<string, unknown>): void {
    if (!this.#socket) return;
    try {
      this.#socket.send(JSON.stringify(frame));
    } catch {
      // The close handler owns reconnection.
    }
  }

  async #connect(): Promise<void> {
    this.deps.onState({
      phase: this.#attempt === 0 ? "connecting" : "reconnecting",
      error: null,
    });
    try {
      const token = await this.deps.getToken();
      if (this.#ended) return;
      const socket = this.deps.transport.open(tokenizedUrl(token));
      this.#socket = socket;
      socket.send(
        JSON.stringify(
          setupMessage({
            model: token.model,
            systemInstruction: this.deps.systemInstruction,
            functions: this.deps.functions,
            ...(this.deps.googleSearch !== undefined
              ? { googleSearch: this.deps.googleSearch }
              : {}),
            voice: this.deps.voice ?? token.voice ?? null,
            resumptionHandle: this.#handle,
          }),
        ),
      );
    } catch (error) {
      if (this.#ended) return;
      this.deps.onState({
        phase: "failed",
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Call from the transport when a frame arrives. */
  handleMessage(frame: string): void {
    for (const event of decode(frame)) {
      this.deps.onEvent?.(event);
      this.#gate.observe(event);
      switch (event.type) {
        case "audio":
          this.deps.output.play(base64Pcm(event.pcm));
          if (this.#gate.takeInterrupted()) this.deps.output.interrupt();
          return;
        case "interrupted":
          this.deps.output.interrupt();
          return;
        case "turnComplete":
          this.deps.output.endReply();
          return;
        case "input":
          this.deps.onTranscript?.("user", event.text);
          return;
        case "output":
          this.deps.onTranscript?.("model", event.text);
          return;
        case "resumption":
          if (event.resumable && event.handle) this.#handle = event.handle;
          return;
        case "toolCall":
          void this.#answerTool(event.call);
          return;
        case "goAway":
          if (this.#handle) void this.#recover();
          return;
        default:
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
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** A GoAway or dropped socket: mint a fresh token and resume the session. */
  async #recover(): Promise<void> {
    if (this.#ended) return;
    if (this.#attempt >= MAX_RECONNECT_ATTEMPTS) {
      this.deps.onState({
        phase: "failed",
        error: mFallback(msg("The live connection closed.")),
      });
      void this.stop();
      return;
    }
    this.#attempt += 1;
    await this.#connect();
    this.#attempt = 0;
  }

  /** Call from the transport when the socket closes unexpectedly. */
  async handleClose(): Promise<void> {
    this.#socket = null;
    await this.#recover();
  }
}
