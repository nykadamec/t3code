/**
 * Separate text chat with a stored bot persona. It talks to the provider through the
 * environment (so keys stay there) and runs the same thread tools as a live call on the
 * chat the user opened this page from.
 */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { generateBotChat } from "@t3tools/client-runtime/voice-input";
import {
  type BotChatMessage,
  type BotChatToolCall,
  type EnvironmentId,
  type ScopedThreadRef,
  type VoiceBot,
} from "@t3tools/contracts";
import { T, msg, useGT, useMessages } from "gt-react";
import { SendIcon, Trash2Icon } from "lucide-react";
import * as Option from "effect/Option";
import { useEffect, useRef, useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import {
  inEnvironmentSpeechRuntime,
  runEnvironmentSpeech,
} from "../../speech/runEnvironmentSpeech";
import { voiceBotColor } from "../../speech/voiceBots";
import { getAppModalReturnThreadTarget } from "../sidebar/mainAppLocation";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useThreadShell } from "../../state/entities";
import { usePreparedConnection } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Textarea } from "../ui/textarea";

interface ChatEntry {
  readonly id: string;
  readonly role: "user" | "assistant" | "error";
  readonly text: string;
}

function entryId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function providerLabel(provider: VoiceBot["provider"], m: ReturnType<typeof useMessages>): string {
  return provider === "google" ? m(msg`Google Gemini Live`) : m(msg`OpenAI Realtime`);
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

export function BotChatPage() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const modalTarget = getAppModalReturnThreadTarget();
  const threadRef = modalTarget?.kind === "server" ? modalTarget.threadRef : null;
  const defaultEnvironmentId =
    threadRef?.environmentId ?? primaryEnvironmentId ?? environments[0]?.environmentId ?? null;
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState<EnvironmentId | null>(null);
  const environmentId = chosenEnvironmentId ?? defaultEnvironmentId;

  return (
    <AppRouteModal label={gt`Chat with bots`}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            <T>Chat with bots</T>
          </h1>
          {environments.length > 1 && environmentId ? (
            <Select
              value={environmentId}
              onValueChange={(next) => {
                if (typeof next === "string") setChosenEnvironmentId(next as EnvironmentId);
              }}
            >
              <SelectTrigger size="sm" aria-label={gt`Environment`} className="max-w-52">
                <SelectValue>
                  {environments.find((environment) => environment.environmentId === environmentId)
                    ?.label ?? environmentId}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end">
                {environments.map((environment) => (
                  <SelectItem key={environment.environmentId} value={environment.environmentId}>
                    {environment.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <AppRouteModalClose />
        </header>
        {environmentId ? (
          <BotChatEnvironment
            key={environmentId}
            environmentId={environmentId}
            threadRef={threadRef}
          />
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-sm text-muted-foreground">
            <T>Connect an environment to chat with a bot.</T>
          </div>
        )}
      </div>
    </AppRouteModal>
  );
}

function BotChatEnvironment({
  environmentId,
  threadRef,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadRef: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const settings = useEnvironmentSettings(environmentId);
  const connection = Option.getOrNull(usePreparedConnection(environmentId));
  const bots = settings.voiceBots;
  const [selectedBotId, setSelectedBotId] = useState<string>(
    () =>
      bots.find((bot) => bot.id === settings.activeVoiceBotId)?.id ?? bots[0]?.id ?? "",
  );
  useEffect(() => {
    if (bots.length === 0) {
      if (selectedBotId !== "") setSelectedBotId("");
    } else if (!bots.some((bot) => bot.id === selectedBotId)) {
      setSelectedBotId(bots.find((bot) => bot.id === settings.activeVoiceBotId)?.id ?? bots[0]!.id);
    }
  }, [bots, selectedBotId, settings.activeVoiceBotId]);
  const bot = bots.find((item) => item.id === selectedBotId) ?? null;
  const attachedRef = threadRef && threadRef.environmentId === environmentId ? threadRef : null;
  const attachedShell = useThreadShell(attachedRef);

  if (!bot) {
    return (
      <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted-foreground">
        <div className="max-w-sm space-y-2">
          <p className="text-base font-medium text-foreground">
            <T>No bots yet</T>
          </p>
          <p>
            <T>
              Create a bot in Settings → Voice → AI bots, then come back here to chat with it.
            </T>
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-5 py-2.5">
        <Select value={bot.id} onValueChange={(next) => typeof next === "string" && setSelectedBotId(next)}>
          <SelectTrigger size="sm" aria-label={gt`Bot`} className="min-w-44 max-w-72">
            <SelectValue>
              <span className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="size-2.5 rounded-full"
                  style={{ backgroundColor: voiceBotColor(bot.color) }}
                />
                <span className="truncate">{bot.name}</span>
              </span>
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {bots.map((item) => (
              <SelectItem key={item.id} value={item.id}>
                {item.name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <span className="text-xs text-muted-foreground">
          {providerLabel(bot.provider, m)}
        </span>
        <span className="ms-auto min-w-0 max-w-72 truncate text-xs text-muted-foreground">
          {attachedRef
            ? gt`Open chat: ${{ title: attachedShell?.title ?? attachedRef.threadId }}`
            : gt`No open chat`}
        </span>
      </div>
      <BotChatConversation
        key={bot.id}
        environmentId={environmentId}
        bot={bot}
        attachedRef={attachedRef}
        connection={connection}
      />
    </div>
  );
}

function BotChatConversation({
  environmentId,
  bot,
  attachedRef,
  connection,
}: {
  readonly environmentId: EnvironmentId;
  readonly bot: VoiceBot;
  readonly attachedRef: ScopedThreadRef | null;
  readonly connection: PreparedConnection | null;
}) {
  const gt = useGT();
  const shell = useThreadShell(attachedRef);
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const startTurnRef = useRef(startTurn);
  startTurnRef.current = startTurn;
  const threadTitleRef = useRef<string | null>(shell?.title ?? null);
  threadTitleRef.current = shell?.title ?? null;

  const [entries, setEntries] = useState<ReadonlyArray<ChatEntry>>(() =>
    bot.greeting.trim()
      ? [{ id: entryId(), role: "assistant", text: bot.greeting.trim() }]
      : [],
  );
  const transcriptRef = useRef<ReadonlyArray<BotChatMessage>>(
    bot.greeting.trim() ? [{ role: "assistant", text: bot.greeting.trim() }] : [],
  );
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const runTool = async (call: BotChatToolCall): Promise<Record<string, string>> => {
    if (!attachedRef) {
      return {
        status: "error",
        error: "No chat is open in this environment. Ask the user to open the chat they mean first.",
      };
    }
    const queue = async (text: string): Promise<Record<string, string>> => {
      if (text.trim().length === 0) {
        return { status: "error", error: "The request was empty." };
      }
      const result = await startTurnRef.current({
        environmentId,
        input: {
          threadId: attachedRef.threadId,
          message: {
            messageId: newMessageId(),
            role: "user",
            text,
            attachments: [],
          },
          runtimeMode: shell?.runtimeMode ?? "full-access",
          interactionMode: shell?.interactionMode ?? "default",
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
        const projection = appAtomRegistry.get(
          environmentThreadDetails.threadAtom(attachedRef),
        )?.projection;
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
    if (busyRef.current || text.length === 0 || !connection) return;
    busyRef.current = true;
    setBusy(true);
    setInput("");
    setEntries((current) => [...current, { id: entryId(), role: "user", text }]);
    const transcript: BotChatMessage[] = [...transcriptRef.current, { role: "user", text }];
    try {
      for (let round = 0; round < 6; round += 1) {
        const threadTitle = threadTitleRef.current;
        const result = await runEnvironmentSpeech(
          inEnvironmentSpeechRuntime(
            generateBotChat(connection, {
              bot,
              messages: transcript,
              ...(threadTitle ? { threadTitle } : {}),
            }),
          ),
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
              text: "The bot kept calling tools without finishing. Try rephrasing the request.",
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
          text: failureMessage(error, "The bot could not answer. Check the provider key in Settings → Voice."),
        },
      ]);
    } finally {
      transcriptRef.current = transcript;
      busyRef.current = false;
      setBusy(false);
    }
  };

  const reset = () => {
    if (busyRef.current) return;
    const greeting = bot.greeting.trim();
    transcriptRef.current = greeting ? [{ role: "assistant", text: greeting }] : [];
    setEntries(greeting ? [{ id: entryId(), role: "assistant", text: greeting }] : []);
  };

  return (
    <>
      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-5 py-6">
          {entries.length === 0 ? (
            <p className="pt-10 text-center text-sm text-muted-foreground">
              <T>Type a message to start chatting with this bot.</T>
            </p>
          ) : (
            entries.map((entry) =>
              entry.role === "error" ? (
                <div
                  key={entry.id}
                  role="alert"
                  className="self-center rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
                >
                  {entry.text}
                </div>
              ) : (
                <div
                  key={entry.id}
                  className={
                    entry.role === "user"
                      ? "ms-auto max-w-[85%] rounded-2xl bg-primary px-4 py-2.5 text-sm text-primary-foreground"
                      : "me-auto max-w-[85%] rounded-2xl border border-border bg-card px-4 py-2.5 text-sm"
                  }
                >
                  {entry.role === "assistant" ? (
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <span
                        aria-hidden="true"
                        className="size-2 rounded-full"
                        style={{ backgroundColor: voiceBotColor(bot.color) }}
                      />
                      {bot.name}
                    </div>
                  ) : null}
                  <p className="whitespace-pre-wrap break-words">{entry.text}</p>
                </div>
              ),
            )
          )}
          {busy ? (
            <p className="me-auto text-xs text-muted-foreground" role="status">
              <T>Thinking…</T>
            </p>
          ) : null}
        </div>
      </ScrollArea>
      <form
        className="border-t px-5 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <div className="mx-auto flex w-full max-w-3xl items-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={gt`Clear conversation`}
            disabled={busy || entries.length === 0}
            onClick={reset}
          >
            <Trash2Icon className="size-4" />
          </Button>
          <Textarea
            value={input}
            aria-label={gt`Message`}
            placeholder={gt`Message ${{ name: bot.name }}…`}
            rows={1}
            className="max-h-40 min-h-10 flex-1 resize-none"
            disabled={!connection || busy}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
          />
          <Button
            type="submit"
            size="icon"
            aria-label={gt`Send message`}
            disabled={!connection || busy || input.trim().length === 0}
          >
            <SendIcon className="size-4" />
          </Button>
        </div>
        {!connection ? (
          <p className="mx-auto mt-2 w-full max-w-3xl text-xs text-muted-foreground">
            <T>Waiting for a connection to this environment…</T>
          </p>
        ) : null}
      </form>
    </>
  );
}
