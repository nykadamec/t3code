/** OpenAI Realtime wire codec only: no sockets, devices or credentials, so frames stay testable. */
import { msg } from "gt-i18n";
import type {
  LiveVoiceToolCall,
  LiveVoiceToolScheduling,
} from "@t3tools/contracts";

export const INPUT_RATE = 24_000;
export const OUTPUT_RATE = 24_000;
export const START_TIMEOUT_MS = 15_000;

type Frame = Record<string, unknown>;
const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/** Base64 of interleaved little-endian PCM16 samples. */
export function pcmBase64(samples: Uint8Array | Int16Array): string {
  const bytes =
    samples instanceof Int16Array
      ? new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength)
      : samples;
  let binary = "";
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

/** Inverse of `pcmBase64`, for decoded output audio. */
export function base64Pcm(value: string): Int16Array {
  const binary = atob(value);
  const length = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(length);
  for (let index = 0; index < length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Int16Array(bytes.buffer);
}

export type FunctionBehavior = "BLOCKING" | "NON_BLOCKING";

export interface FunctionDeclaration {
  readonly name: string;
  readonly description: string;
  readonly parameters: Frame;
  readonly behavior?: FunctionBehavior;
}

export interface SetupOptions {
  readonly model: string;
  readonly systemInstruction: string;
  readonly functions: ReadonlyArray<FunctionDeclaration>;
  readonly voice?: string | null;
  readonly inputTranscription?: boolean;
  readonly outputTranscription?: boolean;
}

/** The session.update event sent right after the socket opens. */
export function sessionMessage(options: SetupOptions): Frame {
  const audio: Frame = {
    input: {
      format: { type: "audio/pcm", rate: INPUT_RATE },
      turn_detection: {
        type: "semantic_vad",
        create_response: true,
        interrupt_response: true,
        eagerness: "auto",
      },
      ...(options.inputTranscription !== false
        ? { transcription: { model: "gpt-realtime-whisper" } }
        : {}),
    },
    output: {
      format: { type: "audio/pcm", rate: OUTPUT_RATE },
      voice: options.voice || "marin",
    },
  };
  return {
    type: "session.update",
    session: {
      type: "realtime",
      model: options.model,
      instructions: options.systemInstruction,
      output_modalities: ["audio"],
      audio,
      tools: options.functions.map((fn) => ({
        type: "function",
        name: fn.name,
        description: fn.description,
        parameters: fn.parameters,
      })),
      tool_choice: "auto",
    },
  };
}

export const audioMessage = (pcm16: Uint8Array | Int16Array): Frame => ({
  type: "input_audio_buffer.append",
  audio: pcmBase64(pcm16),
});

/** OpenAI VAD commits the user's turn itself; there is no "end of stream" frame. */
export const audioStreamEnd = (): Frame | null => null;

/** A text turn from a background job whose function call is no longer open. */
export const textTurn = (content: string): ReadonlyArray<Frame> => [
  {
    type: "conversation.item.create",
    item: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: content }],
    },
  },
  { type: "response.create" },
];

/** Add context without asking for a reply. */
export const contextNote = (content: string): Frame => ({
  type: "conversation.item.create",
  item: {
    type: "message",
    role: "system",
    content: [{ type: "input_text", text: content }],
  },
});

/** A still JPEG shown to the call as a user image item. */
export const imageMessage = (jpeg: Uint8Array): Frame => ({
  type: "conversation.item.create",
  item: {
    type: "message",
    role: "user",
    content: [
      {
        type: "input_image",
        image_url: `data:image/jpeg;base64,${pcmBase64(jpeg)}`,
      },
    ],
  },
});

export function toolResponse(
  id: string,
  _name: string,
  result: Frame,
  _scheduling?: LiveVoiceToolScheduling,
): ReadonlyArray<Frame> {
  return [
    {
      type: "conversation.item.create",
      item: {
        type: "function_call_output",
        call_id: id,
        output: JSON.stringify(result),
      },
    },
    { type: "response.create" },
  ];
}

export type ServerEvent =
  | { type: "ready" }
  | { type: "audio"; pcm: string }
  | { type: "input"; text: string; final?: boolean }
  | { type: "output"; text: string }
  | { type: "interrupted" }
  | { type: "turnComplete" }
  | { type: "toolCall"; call: LiveVoiceToolCall }
  | { type: "toolCancel"; ids: ReadonlyArray<string> }
  | { type: "goAway" }
  | { type: "resumption"; handle: string | null; resumable: boolean }
  | { type: "error"; message: string };

function argsRecord(raw: string): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const args: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed as Frame)) {
      if (value === null || value === undefined) continue;
      args[key] = typeof value === "string" ? value : JSON.stringify(value);
    }
    return args;
  } catch {
    return {};
  }
}

export function decode(frame: string): ReadonlyArray<ServerEvent> {
  let event: Frame;
  try {
    event = JSON.parse(frame) as Frame;
  } catch {
    return [];
  }
  if (event === null || typeof event !== "object") return [];
  const events: ServerEvent[] = [];
  const type = text(event.type);

  switch (type) {
    case "session.created":
    case "session.updated":
      events.push({ type: "ready" });
      break;
    case "response.output_audio.delta":
    case "response.audio.delta": {
      const delta = text(event.delta);
      if (delta) events.push({ type: "audio", pcm: delta });
      break;
    }
    case "response.output_audio_transcript.delta":
    case "response.audio_transcript.delta": {
      const delta = text(event.delta);
      if (delta) events.push({ type: "output", text: delta });
      break;
    }
    case "conversation.item.input_audio_transcription.delta": {
      const delta = text(event.delta);
      if (delta) events.push({ type: "input", text: delta });
      break;
    }
    case "conversation.item.input_audio_transcription.completed": {
      const transcript = text(event.transcript);
      if (transcript) events.push({ type: "input", text: transcript, final: true });
      break;
    }
    case "input_audio_buffer.speech_started":
      events.push({ type: "interrupted" });
      break;
    case "response.done":
      events.push({ type: "turnComplete" });
      break;
    case "response.function_call_arguments.done": {
      const id = text(event.call_id) ?? text(event.item_id);
      const name = text(event.name);
      if (id && name) {
        events.push({
          type: "toolCall",
          call: { id, name, args: argsRecord(typeof event.arguments === "string" ? event.arguments : "") },
        });
      }
      break;
    }
    case "error": {
      const error = event.error as Frame | undefined;
      const message = text(error?.message) ?? "OpenAI Realtime returned an error.";
      events.push({ type: "error", message });
      break;
    }
    default:
      break;
  }
  return events;
}

export function closeReason(code: number, reason: string): string | null {
  if (code === 1000 || code === 1005) return null;
  return reason.trim() || null;
}

/** OpenAI Realtime built-in voices, with translated style labels. */
export const VOICES: ReadonlyArray<readonly [string, string]> = [
  ["marin", msg("Natural")],
  ["cedar", msg("Grounded")],
  ["alloy", msg("Balanced")],
  ["ash", msg("Clear")],
  ["ballad", msg("Warm")],
  ["coral", msg("Bright")],
  ["echo", msg("Steady")],
  ["sage", msg("Calm")],
  ["shimmer", msg("Light")],
  ["verse", msg("Expressive")],
];
