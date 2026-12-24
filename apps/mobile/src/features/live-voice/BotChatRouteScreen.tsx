/**
 * Separate text chat with a stored bot persona. It calls the provider through the
 * environment's Live-voice credentials and can run the same thread tools as a call on
 * the chat the user had open before coming here.
 */
import { generateBotChat } from "@t3tools/client-runtime/voice-input";
import {
  MessageId,
  type BotChatMessage,
  type BotChatToolCall,
  type EnvironmentId,
  type ScopedThreadRef,
  type VoiceBot,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import type { StaticScreenProps } from "@react-navigation/native";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  TextInput,
  View,
} from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { useThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { usePreparedConnection } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { runSpeech } from "../voice-input/voiceDestination";
import { liveVoiceSession } from "./liveVoiceSession";
import { voiceBotColor } from "./voiceBots";

interface ChatEntry {
  readonly id: string;
  readonly role: "user" | "assistant" | "error";
  readonly text: string;
}

function entryId(): string {
  return uuidv4();
}

function failureMessage(error: unknown, fallback: string): string {
  const candidates: unknown[] = [error];
  if (error !== null && typeof error === "object") {
    const record = error as Record<string, unknown>;
    candidates.push(record.cause, record.error, record.failure);
    if (record.cause !== null && typeof record.cause === "object") {
      const cause = record.cause as Record<string, unknown>;
      candidates.push(cause.error, cause.failure);
    }
  }
  for (const candidate of candidates) {
    if (candidate !== null && typeof candidate === "object" && "message" in candidate) {
      const message = (candidate as { readonly message?: unknown }).message;
      if (typeof message === "string" && message.trim().length > 0) return message;
    }
  }
  return fallback;
}

export function BotChatRouteScreen({
  route,
}: StaticScreenProps<{
  readonly environmentId: string;
  readonly botId?: string;
}>) {
  return (
    <BotChatScreen
      key={`${route.params.environmentId}:${route.params.botId ?? ""}`}
      environmentId={route.params.environmentId}
      initialBotId={route.params.botId}
    />
  );
}

function BotChatScreen({
  environmentId: rawEnvironmentId,
  initialBotId,
}: {
  readonly environmentId: string;
  readonly initialBotId?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const environmentId = rawEnvironmentId as EnvironmentId;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const bots = settings?.voiceBots ?? [];
  const [selectedBotId, setSelectedBotId] = useState(() => initialBotId ?? "");
  useEffect(() => {
    if (bots.length === 0) {
      if (selectedBotId !== "") setSelectedBotId("");
    } else if (!bots.some((bot) => bot.id === selectedBotId)) {
      setSelectedBotId(
        bots.find((bot) => bot.id === settings?.activeVoiceBotId)?.id ?? bots[0]!.id,
      );
    }
  }, [bots, selectedBotId, settings?.activeVoiceBotId]);
  const bot = bots.find((item) => item.id === selectedBotId) ?? null;
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const callSnapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const attachedRef: ScopedThreadRef | null =
    callSnapshot.connectedThread?.environmentId === environmentId
      ? callSnapshot.connectedThread
      : null;
  const shell = useThreadShell(attachedRef);
  const startTurn = useAtomCommand(threadEnvironment.startTurn, {
    label: "bot chat turn",
    reportFailure: false,
  });
  const startTurnRef = useRef(startTurn);
  startTurnRef.current = startTurn;
  const shellRef = useRef(shell);
  shellRef.current = shell;
  const refRef = useRef(attachedRef);
  refRef.current = attachedRef;

  const [entries, setEntries] = useState<ReadonlyArray<ChatEntry>>([]);
  const transcriptRef = useRef<ReadonlyArray<BotChatMessage>>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const pickBot = (next: VoiceBot) => {
    if (busyRef.current || next.id === selectedBotId) return;
    setSelectedBotId(next.id);
    const greeting = next.greeting.trim();
    setEntries(greeting ? [{ id: entryId(), role: "assistant", text: greeting }] : []);
    transcriptRef.current = greeting ? [{ role: "assistant", text: greeting }] : [];
  };

  useEffect(() => {
    const greeting = bot?.greeting.trim() ?? "";
    setEntries(greeting ? [{ id: entryId(), role: "assistant", text: greeting }] : []);
    transcriptRef.current = greeting ? [{ role: "assistant", text: greeting }] : [];
    // Only a different bot starts a fresh conversation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bot?.id]);

  const runTool = async (call: BotChatToolCall): Promise<Record<string, string>> => {
    const ref = refRef.current;
    if (!ref) {
      return {
        status: "error",
        error: "No chat is open. Ask the user to open the chat they mean first.",
      };
    }
    const queue = async (text: string): Promise<Record<string, string>> => {
      if (text.trim().length === 0) return { status: "error", error: "The request was empty." };
      const currentShell = shellRef.current;
      const result = await startTurnRef.current({
        environmentId: ref.environmentId,
        input: {
          threadId: ref.threadId,
          message: {
            messageId: MessageId.make(uuidv4()),
            role: "user",
            text,
            attachments: [],
          },
          runtimeMode: currentShell?.runtimeMode ?? "full-access",
          interactionMode: currentShell?.interactionMode ?? "default",
          dispatchMode: "queue",
        },
      });
      if (result._tag === "Success") return { status: "queued" };
      return { status: "error", error: "T3 could not queue the request." };
    };
    switch (call.name) {
      case "ask_thread":
      case "send_request":
      case "start_job":
        return queue(call.args.request ?? "");
      case "read_last_reply": {
        const projection = appAtomRegistry.get(environmentThreadDetails.threadAtom(ref))?.projection;
        const reply = projection?.messages.findLast((message) => message.role === "assistant");
        if (reply) return { status: "ok", text: String(reply.text ?? "") };
        return { status: "error", error: "There is no reply in this chat yet." };
      }
      default:
        return { status: "error", error: `${call.name} is not available in bot chat.` };
    }
  };

  const send = async () => {
    const text = input.trim();
    if (busyRef.current || text.length === 0 || !prepared || !bot) return;
    busyRef.current = true;
    setBusy(true);
    setInput("");
    setEntries((current) => [...current, { id: entryId(), role: "user", text }]);
    const transcript: BotChatMessage[] = [...transcriptRef.current, { role: "user", text }];
    try {
      for (let round = 0; round < 6; round += 1) {
        const threadTitle = shellRef.current?.title;
        const result = await runSpeech(
          generateBotChat(prepared, {
            bot,
            messages: transcript,
            ...(threadTitle ? { threadTitle } : {}),
          }),
        );
        if (result.text.trim().length > 0) {
          const answer = result.text.trim();
          setEntries((current) => [...current, { id: entryId(), role: "assistant", text: answer }]);
        }
        if (result.toolCalls.length === 0) {
          transcript.push({ role: "assistant", text: result.text });
          break;
        }
        transcript.push({ role: "assistant", text: result.text, toolCalls: result.toolCalls });
        for (const call of result.toolCalls) {
          const toolResult = await runTool(call);
          transcript.push({ role: "tool", callId: call.id, name: call.name, result: toolResult });
        }
        if (round === 5) {
          setEntries((current) => [
            ...current,
            {
              id: entryId(),
              role: "error",
              text: m(msg("The bot kept calling tools without finishing. Try rephrasing.")),
            },
          ]);
        }
      }
    } catch (error) {
      setEntries((current) => [
        ...current,
        {
          id: entryId(),
          role: "error",
          text: failureMessage(
            error,
            m(msg("The bot could not answer. Check the provider key in Settings → Voice.")),
          ),
        },
      ]);
    } finally {
      transcriptRef.current = transcript;
      busyRef.current = false;
      setBusy(false);
      scrollRef.current?.scrollToEnd({ animated: true });
    }
  };

  if (!bot) {
    return (
      <SettingsScreen title={gt`Chat with bots`}>
        <View className="flex-1 items-center justify-center px-8">
          <Text className="text-center text-sm text-foreground-muted">
            <Text className="text-base font-t3-medium text-foreground">
              {gt`No bots yet`}
            </Text>
            {"\n\n"}
            {gt`Create a bot in Settings → Voice → AI bots, then come back here to chat with it.`}
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  return (
    <SettingsScreen title={gt`Chat with bots`}>
      <View className="flex-1">
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-2 px-4 py-3"
          className="grow-0 border-b border-border-subtle"
        >
          {bots.map((item) => {
            const selected = item.id === bot.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityLabel={item.name}
                accessibilityState={{ selected }}
                disabled={busy}
                onPress={() => pickBot(item)}
                className={
                  selected
                    ? "flex-row items-center gap-2 rounded-full border border-primary bg-primary/12 px-3 py-1.5"
                    : "flex-row items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5"
                }
              >
                <View
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: voiceBotColor(item.color) }}
                />
                <Text className="text-sm font-t3-medium text-foreground">{item.name}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <View className="flex-row items-center gap-2 px-4 py-2">
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {attachedRef && shell
              ? gt`Open chat: ${{ title: shell.title }}`
              : gt`No open chat — tools need an open chat.`}
          </Text>
        </View>
        <ScrollView
          ref={scrollRef}
          className="flex-1"
          contentContainerClassName="gap-3 px-4 py-3"
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {entries.length === 0 ? (
            <Text className="pt-8 text-center text-sm text-foreground-muted">
              {gt`Type a message to start chatting with this bot.`}
            </Text>
          ) : (
            entries.map((entry) =>
              entry.role === "error" ? (
                <View
                  key={entry.id}
                  className="self-center rounded-xl border border-danger/30 bg-danger/10 px-3 py-2"
                >
                  <Text className="text-sm text-danger">{entry.text}</Text>
                </View>
              ) : (
                <View
                  key={entry.id}
                  className={
                    entry.role === "user"
                      ? "max-w-[85%] self-end rounded-2xl bg-primary px-3.5 py-2.5"
                      : "max-w-[85%] self-start rounded-2xl border border-border bg-card px-3.5 py-2.5"
                  }
                >
                  {entry.role === "assistant" ? (
                    <View className="mb-1 flex-row items-center gap-1.5">
                      <View
                        className="size-2 rounded-full"
                        style={{ backgroundColor: voiceBotColor(bot.color) }}
                      />
                      <Text className="text-xs font-t3-medium text-foreground-muted">
                        {bot.name}
                      </Text>
                    </View>
                  ) : null}
                  <Text
                    className={
                      entry.role === "user"
                        ? "text-sm text-primary-foreground"
                        : "text-sm text-foreground"
                    }
                  >
                    {entry.text}
                  </Text>
                </View>
              ),
            )
          )}
          {busy ? (
            <Text className="self-start text-xs text-foreground-muted" accessibilityRole="text">
              {gt`Thinking…`}
            </Text>
          ) : null}
        </ScrollView>
        <View
          className="flex-row items-end gap-2 border-t border-border-subtle px-3 pt-2"
          style={{ paddingBottom: Math.max(insets.bottom, 8) + keyboardHeight }}
        >
          <TextInput
            value={input}
            onChangeText={setInput}
            multiline
            editable={prepared !== null && !busy}
            placeholder={gt`Message ${{ name: bot.name }}…`}
            placeholderTextColor="#8b8b93"
            accessibilityLabel={gt`Message`}
            className="max-h-32 min-h-10 flex-1 rounded-2xl border border-border bg-card px-3 py-2 text-base text-foreground"
            style={{ textAlignVertical: "center" }}
          />
          <Button
            tone="primary"
            size="compact"
            icon="arrow.up"
            label={gt`Send`}
            disabled={prepared === null || busy || input.trim().length === 0}
            onPress={() => void send()}
          />
        </View>
        {prepared === null ? (
          <Text className="px-4 pb-2 text-xs text-foreground-muted">
            {gt`Waiting for a connection to this environment…`}
          </Text>
        ) : null}
      </View>
    </SettingsScreen>
  );
}
