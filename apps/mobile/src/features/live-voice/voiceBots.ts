import type { LiveVoiceProvider, VoiceBot } from "@t3tools/contracts";
import type { Msg } from "gt-react-native";
import { VOICES as GOOGLE_VOICES } from "@t3tools/live-voice-google/client";
import { VOICES as OPENAI_VOICES } from "@t3tools/live-voice-openai/client";

/** Named colors a stored bot can pick for the call-bar avatar. */
export const VOICE_BOT_COLORS = [
  { id: "blue", hex: "#3b82f6" },
  { id: "violet", hex: "#8b5cf6" },
  { id: "emerald", hex: "#10b981" },
  { id: "amber", hex: "#f59e0b" },
  { id: "rose", hex: "#f43f5e" },
  { id: "slate", hex: "#64748b" },
] as const;

const BY_ID: ReadonlyMap<string, string> = new Map(
  VOICE_BOT_COLORS.map((color) => [color.id, color.hex]),
);

export function voiceBotColor(color: string | undefined): string {
  const value = color?.trim() ?? "";
  return BY_ID.get(value) ?? (value.length > 0 ? value : VOICE_BOT_COLORS[0]!.hex);
}

export const EMPTY_VOICE_BOT: VoiceBot = {
  id: "",
  name: "",
  description: "",
  instructions: "",
  provider: "google",
  voice: "",
  greeting: "",
  color: "blue",
};

export function findActiveVoiceBot(
  bots: ReadonlyArray<VoiceBot>,
  activeVoiceBotId: string,
): VoiceBot | null {
  if (!activeVoiceBotId) return null;
  return bots.find((bot) => bot.id === activeVoiceBotId) ?? null;
}

export function voiceBotProviderLabel(provider: LiveVoiceProvider): string {
  return provider === "google" ? "Google Gemini Live" : "OpenAI Realtime";
}

/** The provider voices shown for a bot or live-call setting. */
export function voiceBotVoiceOptions(
  provider: LiveVoiceProvider,
): ReadonlyArray<readonly [string, Msg]> {
  return (provider === "google" ? GOOGLE_VOICES : OPENAI_VOICES) as unknown as ReadonlyArray<
    readonly [string, Msg]
  >;
}
