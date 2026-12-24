import type { LiveVoiceDestination, VoiceBot } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useClientSettings, useEnvironmentSettings } from "../../hooks/useSettings";
import type { LiveVoiceCallSnapshot } from "../../speech/liveVoiceSession";
import { liveVoiceSession } from "../../speech/liveVoiceSession";
import { findActiveVoiceBot, voiceBotColor } from "../../speech/voiceBots";
import { useEnvironments } from "../../state/environments";
import { usePreparedConnection } from "../../state/session";

import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

function diagnosticText(snapshot: LiveVoiceCallSnapshot): string {
  const header = [
    `T3 Code live call diagnostics`,
    `phase=${snapshot.state.phase}`,
    `stage=${snapshot.state.stage ?? "-"}`,
    `provider=${snapshot.provider ?? "-"}`,
    `bot=${snapshot.botName ?? "-"}`,
  ].join(" ");
  const lines = snapshot.diagnostics.map((entry) => {
    const time = new Date(entry.at).toISOString();
    return `${time} [${entry.level}] [${entry.stage}] ${entry.message}`;
  });
  return [header, ...lines].join("\n");
}

/** Global live-call bar: survives navigation and stays reachable while minimized. */
export function LiveVoiceCallPanel({ hidden = false }: { hidden?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const snapshot: LiveVoiceCallSnapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const [showLog, setShowLog] = useState(false);
  const active = snapshot.state.phase !== "idle";
  useEffect(() => {
    if (snapshot.state.phase === "connecting" || snapshot.state.phase === "failed") {
      setShowLog(true);
    }
  }, [snapshot.state.phase]);
  if (hidden || !active) return null;

  const phaseLabel =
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
        ? snapshot.state.stage === "token"
          ? gt`Reconnecting: getting token…`
          : snapshot.state.stage === "websocket"
            ? gt`Reconnecting: opening connection…`
            : gt`Reconnecting…`
        : snapshot.state.phase === "listening"
          ? gt`Listening`
          : snapshot.state.phase === "speaking"
            ? gt`Speaking`
            : snapshot.state.phase === "ending"
              ? gt`Ending…`
              : snapshot.state.phase === "failed"
                ? (snapshot.state.error ?? gt`Call failed`)
                : gt`Live voice`;
  const assistantLabel =
    snapshot.botName ?? (snapshot.provider === "openai" ? gt`OpenAI` : gt`Gemini`);
  const failed = snapshot.state.phase === "failed";
  const latestDiagnostic = snapshot.diagnostics.at(-1);

  const copyLog = () => {
    const text = diagnosticText(snapshot);
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        toastManager.add({ type: "success", title: gt`Call log copied` });
      })
      .catch(() => {
        toastManager.add({
          type: "error",
          title: gt`Couldn’t copy the call log`,
          description: gt`Select the log text and copy it manually.`,
        });
      });
  };

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-100 flex justify-center px-4">
      <div className="pointer-events-auto flex w-full max-w-2xl flex-col gap-2 rounded-xl border border-border/60 bg-popover p-3 shadow-lg/5">
        <div className="flex items-center gap-2">
          {snapshot.botColor ? (
            <span
              aria-hidden="true"
              className="size-6 shrink-0 rounded-full ring-2 ring-background"
              style={{ backgroundColor: voiceBotColor(snapshot.botColor) }}
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <div
              className={`truncate text-sm font-medium ${failed ? "text-destructive" : ""}`}
              role="status"
            >
              {snapshot.botName ? `${snapshot.botName} · ${phaseLabel}` : phaseLabel}
            </div>
            {latestDiagnostic && !showLog ? (
              <div className="truncate text-xs text-muted-foreground">
                {latestDiagnostic.message}
              </div>
            ) : null}
          </div>
          {snapshot.connectedThreadLabel ? (
            <span className="max-w-40 truncate text-xs text-muted-foreground">
              {snapshot.connectedThreadLabel}
            </span>
          ) : null}
          {failed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void liveVoiceSession.retry()}
            >
              <T>Retry</T>
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={snapshot.state.stage !== "active"}
              onClick={() => liveVoiceSession.toggleMute()}
              aria-label={snapshot.muted ? gt`Unmute` : gt`Mute`}
            >
              {snapshot.muted ? <T>Unmute</T> : <T>Mute</T>}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant={failed ? "outline" : "destructive"}
            onClick={() => liveVoiceSession.stop()}
            aria-label={gt`End call`}
          >
            <T>End</T>
          </Button>
        </div>
        {snapshot.diagnostics.length > 0 ? (
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <button
              type="button"
              className="rounded px-1 py-0.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={showLog}
              onClick={() => setShowLog((value) => !value)}
            >
              {showLog ? gt`Hide diagnostics` : gt`Show diagnostics`} (
              {snapshot.diagnostics.length})
            </button>
            <button
              type="button"
              className="rounded px-1 py-0.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              onClick={copyLog}
            >
              <T>Copy log</T>
            </button>
          </div>
        ) : null}
        {showLog && snapshot.diagnostics.length > 0 ? (
          <div
            className="max-h-40 overflow-y-auto rounded-lg bg-muted/40 p-2 font-mono text-[11px] leading-relaxed"
            role="log"
            aria-label={gt`Live call diagnostics`}
          >
            {snapshot.diagnostics.map((entry) => (
              <div
                key={entry.id}
                className={
                  entry.level === "error"
                    ? "text-destructive"
                    : entry.level === "warn"
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-muted-foreground"
                }
              >
                <span className="opacity-70">
                  {new Date(entry.at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </span>{" "}
                [{entry.stage}] {entry.message}
              </div>
            ))}
          </div>
        ) : null}
        {snapshot.transcript.length > 0 ? (
          <div
            className="max-h-32 overflow-y-auto rounded-lg bg-muted/30 p-2 text-sm"
            role="log"
            aria-label={gt`Live transcript`}
          >
            {snapshot.transcript.slice(-8).map((line, index) => (
              <p key={`${line.role}-${index}-${line.text}`} className="leading-relaxed">
                <span className="font-medium">
                  {line.role === "user" ? gt`You` : assistantLabel}:{" "}
                </span>
                {line.text}
              </p>
            ))}
          </div>
        ) : null}
        {snapshot.cards.length > 0 ? (
          <div className="max-h-24 overflow-y-auto rounded-lg border border-border/60 p-2 text-xs">
            <span className="font-medium">{snapshot.cards.at(-1)?.title}</span>
            <p className="whitespace-pre-wrap">{messages(snapshot.cards.at(-1)?.markdown ?? "")}</p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Start control shown when a destination is configured and no call is running. */
export function LiveVoiceStartButton() {
  const settings = useClientSettings();
  const snapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const destination = settings.liveVoiceDestination;
  if (destination.kind === "off" || snapshot.state.phase !== "idle") return null;
  return (
    <ActiveLiveVoiceStartButton
      destination={destination}
      clientBotId={settings.liveVoiceBotId}
    />
  );
}

function ActiveLiveVoiceStartButton({
  destination,
  clientBotId,
}: {
  readonly destination: Exclude<LiveVoiceDestination, { kind: "off" }>;
  readonly clientBotId: string;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const environmentId = destination.environmentId;
  const environment = environments.find((item) => item.environmentId === environmentId);
  const prepared = Option.getOrNull(usePreparedConnection(environmentId));
  const settings = useEnvironmentSettings(environmentId);
  const bots = settings.voiceBots;
  const bot: VoiceBot | null =
    findActiveVoiceBot(bots, clientBotId) ?? findActiveVoiceBot(bots, settings.activeVoiceBotId);
  if (!environment || !prepared) return null;
  const provider = bot?.provider ?? destination.kind;
  const label = bot ? gt`Start call with ${bot.name}` : gt`Start live voice`;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="relative inline-flex h-7 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-(--control-radius) border border-transparent px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-64 pointer-coarse:after:absolute pointer-coarse:after:size-full pointer-coarse:after:min-h-11 pointer-coarse:after:min-w-11 [&:active]:scale-[0.97]"
      onClick={() => {
        void liveVoiceSession.start(prepared, { provider, bot });
      }}
    >
      {bot ? (
        <span
          aria-hidden="true"
          className="size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: voiceBotColor(bot.color) }}
        />
      ) : null}
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="size-3.5 shrink-0"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
        <line x1="12" x2="12" y1="19" y2="22" />
      </svg>
      <span className="hidden sm:inline">{bot ? label : gt`Start live voice`}</span>
    </button>
  );
}
