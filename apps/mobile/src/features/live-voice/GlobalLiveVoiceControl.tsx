/**
 * Global live-call UI outside the navigator: a floating call bar with the transcript and, with
 * Bot Vision enabled, the environment mini-player. A call keeps running while the user navigates.
 */
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useSyncExternalStore, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { FullWindowOverlay } from "react-native-screens";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useThreadShell } from "../../state/entities";
import { mobilePreferencesAtom } from "../../state/preferences";
import { LiveVoiceBotVision } from "./LiveVoiceBotVision";
import { liveVoiceSession, type LiveVoiceCallSnapshot } from "./liveVoiceSession";
import { voiceBotColor } from "./voiceBots";

export function GlobalLiveVoiceControl() {
  const snapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const botVisionEnabled =
    AsyncResult.isSuccess(preferences) && preferences.value.botVisionEnabled === true;
  if (snapshot.state.phase === "idle") return null;
  const overlay = (
    <View pointerEvents="box-none" className="absolute inset-0">
      <LiveVoiceCallBar snapshot={snapshot} />
      {botVisionEnabled && snapshot.connectedThread !== null ? (
        <LiveVoiceBotVision threadRef={snapshot.connectedThread} />
      ) : null}
    </View>
  );
  return Platform.OS === "ios" ? (
    <FullWindowOverlay>{overlay}</FullWindowOverlay>
  ) : (
    overlay
  );
}

function LiveVoiceCallBar({ snapshot }: { readonly snapshot: LiveVoiceCallSnapshot }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { fabClearance } = useAndroidControlSizing();
  const [expanded, setExpanded] = useState(true);
  const shell = useThreadShell(snapshot.connectedThread);
  const assistantLabel =
    snapshot.botName ?? (snapshot.provider === "openai" ? gt`OpenAI` : gt`Gemini`);
  const status =
    snapshot.state.phase === "connecting"
      ? snapshot.state.stage === "microphone"
        ? gt`Checking microphone…`
        : snapshot.state.stage === "token"
          ? gt`Getting voice token…`
          : snapshot.state.stage === "websocket"
            ? gt`Opening connection…`
            : snapshot.state.stage === "session"
              ? gt`Starting voice session…`
              : gt`Connecting…`
      : snapshot.state.phase === "reconnecting"
        ? gt`Reconnecting…`
        : snapshot.state.phase === "listening"
          ? gt`Listening`
          : snapshot.state.phase === "speaking"
            ? gt`Speaking`
            : snapshot.state.phase === "ending"
              ? gt`Ending…`
              : snapshot.state.phase === "failed"
                ? (snapshot.state.error ?? gt`Call failed`)
                : gt`Live voice`;
  const bottom =
    Platform.OS === "android"
      ? insets.bottom + fabClearance + 16
      : Math.max(insets.bottom, 12) + 64;
  return (
    <View pointerEvents="box-none" className="absolute inset-x-3 items-center" style={{ bottom }}>
      <View className="w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-card shadow-md shadow-black/10">
        <View className="flex-row items-center gap-2 px-3 py-2">
          {snapshot.botColor ? (
            <View
              className="size-6 rounded-full"
              style={{ backgroundColor: voiceBotColor(snapshot.botColor) }}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={expanded ? gt`Hide call details` : gt`Show call details`}
            className="min-w-0 flex-1"
            onPress={() => setExpanded((value) => !value)}
          >
            <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
              {snapshot.botName ? `${snapshot.botName} · ${status}` : status}
            </Text>
            {shell ? (
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {shell.title}
              </Text>
            ) : null}
          </Pressable>
          {snapshot.state.phase === "failed" ? (
            <CallBarIconButton
              label={gt`Retry call`}
              icon="arrow.clockwise"
              onPress={() => void liveVoiceSession.retry()}
            />
          ) : (
            <CallBarIconButton
              label={snapshot.muted ? gt`Unmute` : gt`Mute`}
              icon={snapshot.muted ? "mic.slash" : "mic"}
              onPress={() => liveVoiceSession.toggleMute()}
            />
          )}
          <CallBarIconButton
            label={gt`End call`}
            icon="stop.fill"
            tone="danger"
            onPress={() => liveVoiceSession.stop()}
          />
          <CallBarIconButton
            label={expanded ? gt`Hide call details` : gt`Show call details`}
            icon={expanded ? "chevron.down" : "chevron.up"}
            onPress={() => setExpanded((value) => !value)}
          />
        </View>
        {expanded ? (
          <View className="border-t border-border-subtle">
            {snapshot.transcript.length > 0 ? (
              <ScrollView
                accessibilityLabel={gt`Live transcript`}
                style={{ maxHeight: 144 }}
                contentContainerStyle={{ gap: 4, paddingHorizontal: 12, paddingVertical: 8 }}
              >
                {snapshot.transcript.slice(-8).map((line, index) => (
                  <Text key={`${line.role}-${index}`} className="text-sm leading-5">
                    <Text className="font-t3-medium">
                      {line.role === "user" ? gt`You` : assistantLabel}
                      {": "}
                    </Text>
                    {line.text}
                  </Text>
                ))}
              </ScrollView>
            ) : null}
            {snapshot.cards.length > 0 ? (
              <View className="gap-0.5 border-t border-border-subtle px-3 py-2">
                <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                  {snapshot.cards.at(-1)?.title}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {snapshot.cards.at(-1)?.markdown}
                </Text>
              </View>
            ) : null}
            {snapshot.diagnostics.length > 0 ? (
              <View className="gap-0.5 border-t border-border-subtle px-3 py-2">
                {snapshot.diagnostics.slice(-4).map((entry) => (
                  <Text
                    key={entry.id}
                    className={
                      entry.level === "error"
                        ? "text-xs text-danger"
                        : "text-xs text-foreground-muted"
                    }
                    numberOfLines={2}
                  >
                    [{entry.stage}] {entry.message}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function CallBarIconButton(props: {
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly tone?: "default" | "danger";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      hitSlop={6}
      onPress={props.onPress}
      className={
        props.tone === "danger"
          ? "size-8 items-center justify-center rounded-full bg-danger active:opacity-70"
          : "size-8 items-center justify-center rounded-full bg-secondary active:opacity-70"
      }
    >
      <SymbolView
        name={props.icon}
        size={14}
        tintColorClassName={
          props.tone === "danger" ? "accent-danger-foreground" : "accent-foreground"
        }
      />
    </Pressable>
  );
}
