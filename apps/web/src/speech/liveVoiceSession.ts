/**
 * One global Gemini Live call, kept across navigation. The controller and the
 * browser audio devices live outside React; the panel subscribes through
 * `useSyncExternalStore`.
 */
import {
  LiveVoiceController,
  type LiveVoiceControllerState,
  type LiveVoiceControllerDependencies,
} from "@t3tools/client-runtime/live-voice";
import { getLiveVoiceToken } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { msg } from "gt-react";
import { m } from "../i18n/messages";
import type { LiveVoiceToolCall } from "@t3tools/contracts";
import { BLOCKING_TOOL_NAMES, LIVE_VOICE_TOOLS } from "@t3tools/live-voice-google/tools";

import { getClientSettings } from "../hooks/useSettings";
import { inEnvironmentSpeechRuntime, runEnvironmentSpeech } from "./runEnvironmentSpeech";
import {
  BrowserLiveVoiceInput,
  BrowserLiveVoiceOutput,
  BrowserLiveVoiceTransport,
} from "./liveVoiceAudio";

export interface LiveVoiceTranscriptLine {
  readonly role: "user" | "model";
  readonly text: string;
}

export interface LiveVoiceScreenCard {
  readonly title: string;
  readonly markdown: string;
}

export interface LiveVoiceCallSnapshot {
  readonly state: LiveVoiceControllerState;
  readonly transcript: ReadonlyArray<LiveVoiceTranscriptLine>;
  readonly cards: ReadonlyArray<LiveVoiceScreenCard>;
  readonly muted: boolean;
  readonly connectedThreadLabel: string | null;
}

export type LiveVoiceToolHandler = (call: LiveVoiceToolCall) => Promise<Record<string, string>>;

const idle: LiveVoiceCallSnapshot = {
  state: { phase: "idle", error: null },
  transcript: [],
  cards: [],
  muted: false,
  connectedThreadLabel: null,
};

class LiveVoiceSession {
  #snapshot: LiveVoiceCallSnapshot = idle;
  #listeners = new Set<() => void>();
  #controller: LiveVoiceController | null = null;
  #toolHandlers = new Map<string, LiveVoiceToolHandler>();

  getSnapshot = (): LiveVoiceCallSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  registerTool(name: string, handler: LiveVoiceToolHandler): void {
    this.#toolHandlers.set(name, handler);
  }

  setConnectedThread(label: string | null): void {
    this.#publish({ ...this.#snapshot, connectedThreadLabel: label });
  }

  isActive(): boolean {
    return this.#controller !== null && this.#snapshot.state.phase !== "idle";
  }

  async start(connection: PreparedConnection): Promise<void> {
    if (this.#controller) return;
    const settings = getClientSettings();
    const transport = new BrowserLiveVoiceTransport({
      message: (frame) => this.#controller?.handleMessage(frame),
      close: () => void this.#controller?.handleClose(),
      error: (message) => this.#publishState({ phase: "failed", error: message }),
      open: () => undefined,
    });
    const input = new BrowserLiveVoiceInput();
    const output = new BrowserLiveVoiceOutput();
    const deps: LiveVoiceControllerDependencies = {
      getToken: async () =>
        runEnvironmentSpeech(inEnvironmentSpeechRuntime(getLiveVoiceToken(connection, "google"))),
      transport,
      input,
      output,
      systemInstruction: this.#systemInstruction(settings),
      functions: LIVE_VOICE_TOOLS,
      ...(settings.liveVoiceVoice ? { voice: settings.liveVoiceVoice } : {}),
      googleSearch: settings.liveVoiceSearchMode === "google",
      talkOverSpeaker: settings.liveVoiceTalkOverSpeaker,
      blockingTools: BLOCKING_TOOL_NAMES,
      onToolCall: (call) => this.#handleTool(call),
      onState: (state) => this.#publishState(state),
      onEvent: (event) => {
        if (event.type === "toolCall" && event.call.name === "show_on_screen") {
          const title = event.call.args.title ?? "On screen";
          const markdown = event.call.args.markdown ?? "";
          this.#publish({
            ...this.#snapshot,
            cards: [...this.#snapshot.cards, { title, markdown }].slice(-5),
          });
        }
      },
      onTranscript: (role, text) => {
        const lines = this.#snapshot.transcript;
        const last = lines.at(-1);
        const next =
          last && last.role === role
            ? [...lines.slice(0, -1), { role, text: last.text + text }]
            : [...lines, { role, text }];
        this.#publish({ ...this.#snapshot, transcript: next.slice(-200) });
      },
    };

    const controller = new LiveVoiceController(deps);
    this.#controller = controller;
    this.#publish({ ...idle, state: { phase: "connecting", error: null } });
    await controller.start();
  }

  #systemInstruction(settings: ReturnType<typeof getClientSettings>): string {
    const parts = [
      "You are the voice of the user's T3 Code agent. Speak naturally in full spoken sentences; this is speech, not text.",
      "Never speak while the user is speaking. If interrupted, stop and listen.",
      "Use ask_thread for work that needs the agent; its reply arrives later on this call. Do not guess it.",
      "Call end_conversation after a short goodbye when the user wants to hang up.",
    ];
    if (settings.liveVoiceAskFirst) {
      parts.push(
        "Ask first: tell the user in a few words what you will send to T3 and call send_request only after their yes.",
      );
    }
    if (settings.liveVoiceGreeting.trim())
      parts.push(`Greet the user with: ${settings.liveVoiceGreeting.trim()}`);
    return parts.join("\n");
  }

  async #handleTool(call: LiveVoiceToolCall): Promise<Record<string, string>> {
    if (call.name === "end_conversation") {
      queueMicrotask(() => void this.stop());
      return { status: "ended" };
    }
    if (call.name === "show_on_screen") return { status: "shown" };
    const handler = this.#toolHandlers.get(call.name);
    if (handler) return handler(call);
    return {
      status: "error",
      error: m(msg("{name} is not connected to this T3 chat yet."), {
        name: call.name,
      }),
    };
  }

  stop(): void {
    const controller = this.#controller;
    this.#controller = null;
    if (controller) void controller.stop();
    this.#publish(idle);
  }

  toggleMute(): void {
    if (!this.#controller) return;
    this.#controller.setMuted(!this.#controller.muted);
    this.#publish({ ...this.#snapshot, muted: this.#controller.muted });
  }

  #publishState(state: LiveVoiceControllerState): void {
    this.#publish({ ...this.#snapshot, state });
  }

  #publish(next: LiveVoiceCallSnapshot): void {
    this.#snapshot = next;
    for (const listener of this.#listeners) listener();
  }
}

export const liveVoiceSession = new LiveVoiceSession();
