/**
 * One global live voice call on mobile, kept across navigation. The controller
 * and native audio session live outside React; UI subscribes through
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
import type {
  LiveVoiceProvider,
  LiveVoiceToolCall,
  ScopedThreadRef,
  VoiceBot,
} from "@t3tools/contracts";
import { getMessages, msg } from "gt-react-native";
import { BLOCKING_TOOL_NAMES, LIVE_VOICE_TOOLS } from "@t3tools/live-voice-google/tools";
import { AsyncResult } from "effect/reactivity";

import type * as MobilePreferences from "../../persistence/mobile-preferences";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { runSpeech } from "../voice-input/voiceDestination";
import {
  MobileLiveVoiceInput,
  MobileLiveVoiceOutput,
  MobileLiveVoiceTransport,
  isLiveVoiceNativeAvailable,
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
  readonly connectedThread: ScopedThreadRef | null;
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
  state: { phase: "idle", error: null },
  transcript: [],
  cards: [],
  diagnostics: [],
  muted: false,
  connectedThread: null,
  provider: null,
  botName: null,
  botColor: null,
};

function currentPreferences(): MobilePreferences.Preferences {
  const result = appAtomRegistry.get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(result) ? result.value : {};
}

class LiveVoiceSession {
  #snapshot: LiveVoiceCallSnapshot = idle;
  #listeners = new Set<() => void>();
  #controller: LiveVoiceController | null = null;
  #toolHandlers = new Map<string, LiveVoiceToolHandler>();
  #lastStart: {
    readonly prepared: PreparedConnection;
    readonly options: LiveVoiceStartOptions;
  } | null = null;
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

  setConnectedThread(ref: ScopedThreadRef | null): void {
    this.#publish({ ...this.#snapshot, connectedThread: ref });
  }

  isActive(): boolean {
    return this.#snapshot.state.phase !== "idle";
  }

  async start(
    prepared: PreparedConnection,
    options: LiveVoiceStartOptions = { provider: "google" },
  ): Promise<void> {
    if (this.#snapshot.state.phase !== "idle" && this.#snapshot.state.phase !== "failed") return;
    const existing = this.#controller;
    if (existing) {
      this.#controller = null;
      void existing.stop();
    }
    this.#lastStart = { prepared, options };
    const prefs = currentPreferences();
    const provider = options.provider;
    const bot = options.bot ?? null;
    if (!isLiveVoiceNativeAvailable()) {
      this.#publish({
        ...idle,
        state: { phase: "failed", error: "Live voice calls need the iOS app." },
        provider,
        botName: bot?.name ?? null,
        botColor: bot?.color ?? null,
      });
      return;
    }
    let controller: LiveVoiceController | null = null;
    const currentController = () => (this.#controller === controller ? controller : null);
    const isCurrent = () => currentController() !== null;
    const appendDiagnostic = (entry: LiveVoiceDiagnosticEntry): void => {
      const line: LiveVoiceDiagnosticLine = { ...entry, id: this.#nextDiagnosticId++ };
      this.#publish({
        ...this.#snapshot,
        diagnostics: [...this.#snapshot.diagnostics, line].slice(-200),
      });
    };
    const fail = (message: string) => {
      if (currentController() === null) return;
      appendDiagnostic({ at: Date.now(), level: "error", stage: "session", message });
      this.#publishState({ phase: "failed", error: message, stage: null });
    };
    const transport = new MobileLiveVoiceTransport({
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
    const input = new MobileLiveVoiceInput({ onError: fail });
    const output = new MobileLiveVoiceOutput({ onError: fail });
    const voice =
      bot?.voice.trim() ||
      (provider === "openai" ? prefs.liveVoiceOpenAiVoice : prefs.liveVoiceVoice) ||
      null;
    const deps: LiveVoiceControllerDependencies = {
      getToken: async () => runSpeech(getLiveVoiceToken(prepared, provider)),
      transport,
      input,
      output,
      systemInstruction: this.#systemInstruction(prefs, bot),
      functions: LIVE_VOICE_TOOLS,
      ...(voice ? { voice } : {}),
      googleSearch: prefs.liveVoiceSearchMode === "google",
      talkOverSpeaker: prefs.liveVoiceTalkOverSpeaker === true,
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
    this.#publish({
      ...idle,
      state: { phase: "connecting", error: null },
      provider,
      botName: bot?.name ?? null,
      botColor: bot?.color ?? null,
    });
    try {
      await controller.start();
    } catch (error) {
      fail(error instanceof Error ? error.message : String(error));
    }
  }

  async retry(): Promise<void> {
    if (this.#snapshot.state.phase !== "failed") return;
    const last = this.#lastStart;
    if (!last) return;
    await this.start(last.prepared, last.options);
  }

  #systemInstruction(prefs: MobilePreferences.Preferences, bot: VoiceBot | null): string {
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
    const askFirst = bot?.askFirst ?? prefs.liveVoiceAskFirst ?? true;
    if (askFirst) {
      parts.push(
        "Ask first: tell the user in a few words what you will send to T3 and call send_request only after their yes.",
      );
    }
    const greeting = bot?.greeting.trim() || (prefs.liveVoiceGreeting ?? "").trim();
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
