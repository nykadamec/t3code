/**
 * One global live voice call, kept across navigation. The controller and the
 * browser audio devices live outside React; the panel subscribes through
 * `useSyncExternalStore`.
 */
import {
  LiveVoiceController,
  type LiveVoiceControllerState,
  type LiveVoiceControllerDependencies,
  type LiveVoiceDiagnosticEntry,
} from "@t3tools/client-runtime/live-voice";
import { getLiveVoiceToken } from "@t3tools/client-runtime/voice-input";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import type { LiveVoiceProvider, LiveVoiceToolCall, VoiceBot } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";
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

export interface LiveVoiceDiagnosticLine extends LiveVoiceDiagnosticEntry {
  readonly id: number;
}

export interface LiveVoiceCallSnapshot {
  readonly state: LiveVoiceControllerState;
  readonly transcript: ReadonlyArray<LiveVoiceTranscriptLine>;
  readonly cards: ReadonlyArray<LiveVoiceScreenCard>;
  readonly diagnostics: ReadonlyArray<LiveVoiceDiagnosticLine>;
  readonly muted: boolean;
  readonly connectedThreadLabel: string | null;
  readonly provider: LiveVoiceProvider | null;
  readonly botName: string | null;
  readonly botColor: string | null;
}

export type LiveVoiceToolHandler = (call: LiveVoiceToolCall) => Promise<Record<string, string>>;

export interface LiveVoiceStartOptions {
  readonly provider: LiveVoiceProvider;
  readonly bot?: VoiceBot | null;
}

const idle: LiveVoiceCallSnapshot = {
  state: { phase: "idle", error: null, stage: null },
  transcript: [],
  cards: [],
  diagnostics: [],
  muted: false,
  connectedThreadLabel: null,
  provider: null,
  botName: null,
  botColor: null,
};

const MAX_DIAGNOSTIC_LINES = 200;

interface LastStart {
  readonly connection: PreparedConnection;
  readonly options: LiveVoiceStartOptions;
}

class LiveVoiceSession {
  #snapshot: LiveVoiceCallSnapshot = idle;
  #listeners = new Set<() => void>();
  #controller: LiveVoiceController | null = null;
  #toolHandlers = new Map<string, LiveVoiceToolHandler>();
  #lastStart: LastStart | null = null;
  #nextDiagnosticId = 1;

  getSnapshot = (): LiveVoiceCallSnapshot => this.#snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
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

  async start(
    connection: PreparedConnection,
    options: LiveVoiceStartOptions = { provider: "google" },
  ): Promise<void> {
    const existing = this.#controller;
    if (existing && this.#snapshot.state.phase !== "failed") return;
    if (existing) {
      this.#controller = null;
      void existing.stop();
    }
    const lastStart: LastStart = { connection, options };
    this.#lastStart = lastStart;
    const settings = getClientSettings();
    const provider = options.provider;
    const bot = options.bot ?? null;
    const base: LiveVoiceCallSnapshot = {
      ...idle,
      state: { phase: "connecting", error: null, stage: "microphone" },
      provider,
      botName: bot?.name ?? null,
      botColor: bot?.color ?? null,
    };
    this.#publish(base);

    const appendDiagnostic = (entry: LiveVoiceDiagnosticEntry): void => {
      const line: LiveVoiceDiagnosticLine = { ...entry, id: this.#nextDiagnosticId++ };
      this.#publish({
        ...this.#snapshot,
        diagnostics: [...this.#snapshot.diagnostics, line].slice(-MAX_DIAGNOSTIC_LINES),
      });
    };
    const failImmediately = (message: string): void => {
      appendDiagnostic({
        at: Date.now(),
        level: "error",
        stage: "microphone",
        message,
      });
      this.#publish({
        ...this.#snapshot,
        state: { phase: "failed", error: message, stage: null },
      });
    };

    appendDiagnostic({
      at: Date.now(),
      level: "info",
      stage: "microphone",
      message: `Starting live call (${provider}${bot ? `, bot ${bot.name}` : ""})`,
    });

    const askForMicrophoneAccess = window.desktopBridge?.askForMicrophoneAccess;
    if (askForMicrophoneAccess) {
      appendDiagnostic({
        at: Date.now(),
        level: "info",
        stage: "microphone",
        message: "Requesting desktop microphone permission",
      });
      let granted = false;
      try {
        granted = await askForMicrophoneAccess();
      } catch {
        granted = false;
      }
      if (!granted) {
        failImmediately(
          "Microphone access was denied. Allow T3 Code to use the microphone in System Settings, then try again.",
        );
        return;
      }
      if (this.#lastStart !== lastStart) return;
      appendDiagnostic({
        at: Date.now(),
        level: "info",
        stage: "microphone",
        message: "Desktop microphone permission granted",
      });
    }

    let controller: LiveVoiceController | null = null;
    const currentController = () => (this.#controller === controller ? controller : null);
    const isCurrent = () => currentController() !== null;
    const transport = new BrowserLiveVoiceTransport({
      message: (frame) => {
        currentController()?.handleMessage(frame);
      },
      close: (code, reason) => {
        const active = currentController();
        if (active !== null) void active.handleClose(code, reason);
      },
      error: (message) => {
        currentController()?.handleTransportError(message);
      },
      open: () => {
        currentController()?.handleOpen();
      },
    });
    const input = new BrowserLiveVoiceInput();
    const output = new BrowserLiveVoiceOutput();
    const voice =
      bot?.voice.trim() ||
      (provider === "openai" ? settings.liveVoiceOpenAiVoice : settings.liveVoiceVoice) ||
      null;
    const deps: LiveVoiceControllerDependencies = {
      getToken: async () =>
        runEnvironmentSpeech(
          inEnvironmentSpeechRuntime(getLiveVoiceToken(connection, provider)),
        ),
      transport,
      input,
      output,
      systemInstruction: this.#systemInstruction(settings, bot),
      functions: LIVE_VOICE_TOOLS,
      ...(voice ? { voice } : {}),
      googleSearch: settings.liveVoiceSearchMode === "google",
      talkOverSpeaker: settings.liveVoiceTalkOverSpeaker,
      blockingTools: BLOCKING_TOOL_NAMES,
      onToolCall: (call) => this.#handleTool(call),
      onState: (state) => {
        if (isCurrent()) this.#publishState(state);
      },
      onLog: (entry) => {
        if (isCurrent()) appendDiagnostic(entry);
      },
      onEvent: (event) => {
        if (!isCurrent()) return;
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
        if (!isCurrent()) return;
        const lines = this.#snapshot.transcript;
        const last = lines.at(-1);
        const next =
          last && last.role === role
            ? [...lines.slice(0, -1), { role, text: last.text + text }]
            : [...lines, { role, text }];
        this.#publish({ ...this.#snapshot, transcript: next.slice(-200) });
      },
    };

    controller = new LiveVoiceController(deps);
    this.#controller = controller;
    await controller.start();
  }

  #systemInstruction(
    settings: ReturnType<typeof getClientSettings>,
    bot: VoiceBot | null,
  ): string {
    const parts = [
      "You are the voice of the user's T3 Code agent. Speak naturally in full spoken sentences; this is speech, not text.",
      "Never speak while the user is speaking. If interrupted, stop and listen.",
      "Use ask_thread for work that needs the agent; its reply arrives later on this call. Do not guess it.",
      "Call end_conversation after a short goodbye when the user wants to hang up.",
    ];
    if (bot) {
      parts.unshift(
        `You are ${bot.name}, a stored voice persona in the user's T3 Code app. Stay in character as ${bot.name}.`,
      );
      if (bot.description.trim()) parts.push(`About you: ${bot.description.trim()}`);
      if (bot.instructions.trim()) parts.push(`Your instructions:\n${bot.instructions.trim()}`);
    }
    const askFirst = bot?.askFirst ?? settings.liveVoiceAskFirst;
    if (askFirst) {
      parts.push(
        "Ask first: tell the user in a few words what you will send to T3 and call send_request only after their yes.",
      );
    }
    const greeting = bot?.greeting.trim() || settings.liveVoiceGreeting.trim();
    if (greeting) parts.push(`Greet the user with: ${greeting}`);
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
    const m = await getMessages();
    return {
      status: "error",
      error: m(msg`${{ name: call.name }} is not connected to this T3 chat yet.`),
    };
  }

  async retry(): Promise<void> {
    if (this.#snapshot.state.phase !== "failed") return;
    const last = this.#lastStart;
    if (!last) return;
    await this.start(last.connection, last.options);
  }

  stop(): void {
    const controller = this.#controller;
    this.#controller = null;
    this.#lastStart = null;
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
