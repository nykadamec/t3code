/** Gemini Live wire codec only: no sockets, devices or credentials, so frames stay testable. */
import { msg } from "gt-i18n";
import type {
  LiveVoiceApiVersion,
  LiveVoiceToolCall,
  LiveVoiceToolScheduling,
} from "@t3tools/contracts";

export const INPUT_RATE = 16_000;
export const OUTPUT_RATE = 24_000;
export const INPUT_MIME_TYPE = `audio/pcm;rate=${INPUT_RATE}`;
export const START_TIMEOUT_MS = 15_000;

type Frame = Record<string, unknown>;
const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;

/** `gemini-3.8-live` → `models/gemini-3.8-live`. */
export const qualifiedModel = (model: string): string =>
  model.startsWith("models/") ? model : `models/${model}`;

export function websocketUrl(apiVersion: LiveVoiceApiVersion): string {
  return (
    "wss://generativelanguage.googleapis.com/ws/" +
    `google.ai.generativelanguage.${apiVersion}.GenerativeService.BidiGenerateContentConstrained`
  );
}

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
  // Google can end a reply on an odd trailing byte. Drop it rather than let
  // Int16Array throw or shift it into the next reply.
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

export function upperTypes(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(upperTypes);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Frame).map(([key, item]) => [
        key,
        key === "type" && typeof item === "string" ? item.toUpperCase() : upperTypes(item),
      ]),
    );
  }
  return value;
}

export interface SetupOptions {
  readonly model: string;
  readonly systemInstruction: string;
  readonly functions: ReadonlyArray<FunctionDeclaration>;
  /** Gemini's metered Google Search tool; separate from the host's web search. */
  readonly googleSearch?: boolean;
  readonly voice?: string | null;
  readonly resumptionHandle?: string | null;
  readonly inputTranscription?: boolean;
  readonly outputTranscription?: boolean;
}

export function setupMessage(options: SetupOptions): Frame {
  const tools: Frame[] = [
    {
      functionDeclarations: options.functions.map((fn) => ({
        name: fn.name,
        description: fn.description,
        parameters: upperTypes(fn.parameters),
        ...(fn.behavior ? { behavior: fn.behavior } : {}),
      })),
    },
  ];
  if (options.googleSearch) tools.push({ googleSearch: {} });
  const generationConfig: Frame = { responseModalities: ["AUDIO"] };
  if (options.voice) {
    generationConfig.speechConfig = {
      voiceConfig: { prebuiltVoiceConfig: { voiceName: options.voice } },
    };
  }
  const realtimeInputConfig: Frame = {
    automaticActivityDetection: { disabled: false },
    // The user's speech always interrupts the model: it must never talk over them.
    activityHandling: "START_OF_ACTIVITY_INTERRUPTS",
  };
  const setup: Frame = {
    model: qualifiedModel(options.model),
    generationConfig,
    systemInstruction: { parts: [{ text: options.systemInstruction }] },
    tools,
    realtimeInputConfig,
    contextWindowCompression: { slidingWindow: {} },
    sessionResumption: options.resumptionHandle ? { handle: options.resumptionHandle } : {},
  };
  if (options.inputTranscription !== false) setup.inputAudioTranscription = {};
  if (options.outputTranscription !== false) setup.outputAudioTranscription = {};
  return { setup };
}

export const audioMessage = (pcm16: Uint8Array | Int16Array): Frame => ({
  realtimeInput: { audio: { mimeType: INPUT_MIME_TYPE, data: pcmBase64(pcm16) } },
});

/** The microphone was muted mid-utterance: end the user's turn now. */
export const audioStreamEnd = (): Frame => ({ realtimeInput: { audioStreamEnd: true } });

/** A text turn from a background job whose function call is no longer open. */
export const textTurn = (content: string): Frame => ({
  clientContent: { turns: [{ role: "user", parts: [{ text: content }] }], turnComplete: true },
});

/** Add context without asking for a reply: `turnComplete: false`. */
export const contextNote = (content: string): Frame => ({
  clientContent: { turns: [{ role: "user", parts: [{ text: content }] }], turnComplete: false },
});

/** A still JPEG shown to the call, as one video frame. */
export const imageMessage = (jpeg: Uint8Array): Frame => ({
  realtimeInput: {
    video: { mimeType: "image/jpeg", data: pcmBase64(jpeg) },
  },
});

export function toolResponse(
  id: string,
  name: string,
  result: Frame,
  scheduling?: LiveVoiceToolScheduling,
): Frame {
  const response: Frame = { ...result };
  const functionResponse: Frame = { id, name };
  if (scheduling) {
    // Google reads scheduling in both places depending on the tool's shape.
    response.scheduling = scheduling;
    functionResponse.scheduling = scheduling;
  }
  functionResponse.response = response;
  return { toolResponse: { functionResponses: [functionResponse] } };
}

export type ServerEvent =
  | { type: "ready" }
  | { type: "audio"; pcm: string }
  | { type: "input"; text: string }
  | { type: "output"; text: string }
  | { type: "interrupted" }
  | { type: "turnComplete" }
  | { type: "toolCall"; call: LiveVoiceToolCall }
  | { type: "toolCancel"; ids: ReadonlyArray<string> }
  | { type: "goAway" }
  | { type: "resumption"; handle: string | null; resumable: boolean }
  | { type: "error"; message: string };

/** One frame can carry audio, a transcription and turnComplete together. */
export function decode(frame: string): ReadonlyArray<ServerEvent> {
  let frameValue: Frame;
  try {
    frameValue = JSON.parse(frame) as Frame;
  } catch {
    return [];
  }
  if (frameValue === null || typeof frameValue !== "object") return [];
  const events: ServerEvent[] = [];

  if (frameValue.setupComplete !== undefined) events.push({ type: "ready" });

  const content = frameValue.serverContent;
  if (content !== null && typeof content === "object") {
    const body = content as Frame;
    const parts = (body.modelTurn as Frame | undefined)?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part === null || typeof part !== "object") continue;
        const inline = (part as Frame).inlineData as Frame | undefined;
        const mime = text(inline?.mimeType);
        const data = text(inline?.data);
        if (mime?.startsWith("audio/pcm") && data) events.push({ type: "audio", pcm: data });
      }
    }
    const heard = text((body.inputTranscription as Frame | undefined)?.text);
    if (heard) events.push({ type: "input", text: heard });
    const said = text((body.outputTranscription as Frame | undefined)?.text);
    if (said) events.push({ type: "output", text: said });
    if (body.interrupted === true) events.push({ type: "interrupted" });
    if (body.turnComplete === true) events.push({ type: "turnComplete" });
  }

  const calls = (frameValue.toolCall as Frame | undefined)?.functionCalls;
  if (Array.isArray(calls)) {
    for (const item of calls) {
      if (item === null || typeof item !== "object") continue;
      const row = item as Frame;
      const id = text(row.id);
      const name = text(row.name);
      if (!id || !name) continue;
      const args: Record<string, string> = {};
      if (row.args !== null && typeof row.args === "object") {
        for (const [key, value] of Object.entries(row.args as Frame)) {
          if (value === null || value === undefined) continue;
          args[key] =
            typeof value === "string"
              ? value
              : typeof value === "object"
                ? JSON.stringify(value)
                : String(value);
        }
      }
      events.push({ type: "toolCall", call: { id, name, args } });
    }
  }

  const cancelled = (frameValue.toolCallCancellation as Frame | undefined)?.ids;
  if (Array.isArray(cancelled)) {
    const ids = cancelled.filter((id): id is string => typeof id === "string" && id.length > 0);
    if (ids.length > 0) events.push({ type: "toolCancel", ids });
  }

  if (frameValue.goAway !== undefined) events.push({ type: "goAway" });
  const update = frameValue.sessionResumptionUpdate as Frame | undefined;
  if (update !== null && typeof update === "object") {
    events.push({
      type: "resumption",
      handle: text(update.newHandle),
      resumable: update.resumable === true,
    });
  }
  return events;
}

/** Why Google closed the socket; null for an ordinary close. */
export function closeReason(code: number, reason: string): string | null {
  if (code === 1000 || code === 1005) return null;
  return reason.trim() || null;
}

/** Google's prebuilt voices for native-audio models, with translated style labels. */
export const VOICES: ReadonlyArray<readonly [string, string]> = [
  ["Zephyr", msg("Bright")],
  ["Puck", msg("Upbeat")],
  ["Charon", msg("Informative")],
  ["Kore", msg("Firm")],
  ["Fenrir", msg("Excitable")],
  ["Leda", msg("Youthful")],
  ["Orus", msg("Firm")],
  ["Aoede", msg("Breezy")],
  ["Callirrhoe", msg("Easy-going")],
  ["Autonoe", msg("Bright")],
  ["Enceladus", msg("Breathy")],
  ["Iapetus", msg("Clear")],
  ["Umbriel", msg("Easy-going")],
  ["Algieba", msg("Smooth")],
  ["Despina", msg("Smooth")],
  ["Erinome", msg("Clear")],
  ["Algenib", msg("Gravelly")],
  ["Rasalgethi", msg("Informative")],
  ["Laomedeia", msg("Upbeat")],
  ["Achernar", msg("Soft")],
  ["Alnilam", msg("Firm")],
  ["Schedar", msg("Even")],
  ["Gacrux", msg("Mature")],
  ["Pulcherrima", msg("Forward")],
  ["Achird", msg("Friendly")],
  ["Zubenelgenubi", msg("Casual")],
  ["Vindemiatrix", msg("Gentle")],
  ["Sadachbia", msg("Lively")],
  ["Sadaltager", msg("Knowledgeable")],
  ["Sulafat", msg("Warm")],
];
