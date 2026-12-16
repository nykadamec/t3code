import type { LiveVoiceCallSnapshot } from "../../speech/liveVoiceSession";
import { liveVoiceSession } from "../../speech/liveVoiceSession";
import { usePreparedConnection } from "../../state/session";
import * as Option from "effect/Option";
import { T, useGT, useMessages } from "gt-react";
import { useSyncExternalStore } from "react";

import { useClientSettings } from "../../hooks/useSettings";
import { useEnvironments } from "../../state/environments";

import { Button } from "../ui/button";

/** Global live-call bar: survives navigation and stays reachable while minimized. */
export function LiveVoiceCallPanel({ hidden = false }: { hidden?: boolean }) {
  const gt = useGT();
  const messages = useMessages();
  const snapshot: LiveVoiceCallSnapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const active = snapshot.state.phase !== "idle";
  if (hidden || !active) return null;

  const phaseLabel =
    snapshot.state.phase === "connecting"
      ? gt("Connecting…")
      : snapshot.state.phase === "reconnecting"
        ? gt("Reconnecting…")
        : snapshot.state.phase === "listening"
          ? gt("Listening")
          : snapshot.state.phase === "speaking"
            ? gt("Speaking")
            : snapshot.state.phase === "ending"
              ? gt("Ending…")
              : snapshot.state.phase === "failed"
                ? (snapshot.state.error ?? gt("Call failed"))
                : gt("Live voice");

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-100 flex justify-center px-4">
      <div className="pointer-events-auto flex max-w-2xl flex-col gap-2 rounded-xl border border-border/60 bg-popover p-3 shadow-lg/5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" role="status">
            {phaseLabel}
          </span>
          {snapshot.connectedThreadLabel ? (
            <span className="max-w-40 truncate text-xs text-muted-foreground">
              {snapshot.connectedThreadLabel}
            </span>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => liveVoiceSession.toggleMute()}
            aria-label={snapshot.muted ? gt("Unmute") : gt("Mute")}
          >
            {snapshot.muted ? <T>Unmute</T> : <T>Mute</T>}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            onClick={() => liveVoiceSession.stop()}
            aria-label={gt("End call")}
          >
            <T>End</T>
          </Button>
        </div>
        {snapshot.transcript.length > 0 ? (
          <div
            className="max-h-32 overflow-y-auto rounded-lg bg-muted/30 p-2 text-sm"
            role="log"
            aria-label={gt("Live transcript")}
          >
            {snapshot.transcript.slice(-8).map((line) => (
              <p key={`${line.role}-${line.text}`} className="leading-relaxed">
                <span className="font-medium">
                  {line.role === "user" ? gt("You") : gt("Gemini")}:{" "}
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
  const gt = useGT();
  const settings = useClientSettings();
  const { environments } = useEnvironments();
  const snapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const destination = settings.liveVoiceDestination;
  const prepared = Option.getOrNull(
    usePreparedConnection(destination.kind === "google" ? destination.environmentId : null),
  );
  if (destination.kind !== "google" || snapshot.state.phase !== "idle") return null;
  const environment = environments.find((item) => item.environmentId === destination.environmentId);
  if (!environment || !prepared) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      aria-label={gt("Start live voice call")}
      onClick={() => void liveVoiceSession.start(prepared)}
    >
      <T>Start live voice</T>
    </Button>
  );
}
