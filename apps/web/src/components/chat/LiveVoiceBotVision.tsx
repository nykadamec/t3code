import {
  createPreviewFramePainter,
  createPreviewStreamClient,
  type PreviewStreamClient,
} from "@t3tools/client-runtime/preview/server-browser-stream";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { PictureInPicture2, XIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  closeServerPictureInPicture,
  openServerPictureInPicture,
  serverPictureInPictureKey,
  supportsServerPictureInPicture,
  useServerPictureInPictureKey,
} from "~/browser/serverPictureInPicture";
import { useClientSettings } from "~/hooks/useSettings";
import { useShownThreadRouteTarget } from "~/hooks/useShownThreadRouteTarget";
import { useThreadPreviewState } from "~/previewStateStore";
import { usePreviewStreamAccess } from "~/state/previewStream";
import type { LiveVoiceCallSnapshot } from "~/speech/liveVoiceSession";
import { liveVoiceSession } from "~/speech/liveVoiceSession";
import { Button } from "~/components/ui/button";

/**
 * Experimental Bot Vision: while a live call runs, stream the shown thread's
 * active preview tab into a floating mini-player that can pop out to PiP.
 */
export function LiveVoiceBotVision({ hidden = false }: { readonly hidden?: boolean }) {
  const gt = useGT();
  const botVisionEnabled = useClientSettings((settings) => settings.botVisionEnabled);
  const snapshot: LiveVoiceCallSnapshot = useSyncExternalStore(
    liveVoiceSession.subscribe,
    liveVoiceSession.getSnapshot,
    liveVoiceSession.getSnapshot,
  );
  const { shownTarget } = useShownThreadRouteTarget();
  const threadRef = shownTarget?.kind === "server" ? shownTarget.threadRef : null;
  const previewState = useThreadPreviewState(threadRef);
  const [minimized, setMinimized] = useState(false);
  const active = snapshot.state.phase !== "idle";
  if (hidden || !botVisionEnabled || !active) return null;
  const tabId = previewState.activeTabId ?? previewState.snapshot?.tabId ?? null;

  return (
    <div className="pointer-events-none fixed right-4 top-16 z-90 flex w-72 justify-end px-1">
      <div className="pointer-events-auto flex w-full flex-col gap-2 rounded-xl border border-border/60 bg-popover p-2 shadow-lg/10">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs font-medium">
            <T>Bot Vision</T>{" "}
            <span className="font-normal text-muted-foreground">
              <T>(experimental)</T>
            </span>
          </span>
          {threadRef && tabId ? (
            <BotVisionPictureInPictureButton threadRef={threadRef} tabId={tabId} />
          ) : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={minimized ? gt`Show Bot Vision` : gt`Minimize Bot Vision`}
            onClick={() => setMinimized((value) => !value)}
          >
            {minimized ? <PictureInPicture2 className="size-3.5" /> : <XIcon className="size-3.5" />}
          </Button>
        </div>
        {minimized ? null : threadRef && tabId ? (
          <BotVisionStream
            key={`${threadRef.environmentId}:${threadRef.threadId}:${tabId}`}
            threadRef={threadRef}
            tabId={tabId}
          />
        ) : (
          <div className="flex aspect-[16/10] items-center justify-center rounded-lg border border-dashed border-border/70 bg-muted/20 p-3 text-center text-xs text-muted-foreground">
            <T>
              Open a preview tab in this thread to see the environment during the call.
            </T>
          </div>
        )}
      </div>
    </div>
  );
}

function BotVisionPictureInPictureButton({
  threadRef,
  tabId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
}) {
  const gt = useGT();
  const supported = supportsServerPictureInPicture();
  const pictureInPicture =
    useServerPictureInPictureKey() === serverPictureInPictureKey(threadRef.threadId, tabId);
  if (!supported) return null;
  return (
    <Button
      type="button"
      size="icon-xs"
      variant={pictureInPicture ? "secondary" : "ghost"}
      aria-label={pictureInPicture ? gt`Exit picture-in-picture` : gt`Picture-in-picture`}
      onClick={() => {
        if (pictureInPicture) {
          closeServerPictureInPicture();
          return;
        }
        void openServerPictureInPicture({
          ...threadRef,
          tabId,
          seed: document.querySelector<HTMLCanvasElement>(
            `canvas[data-bot-vision-seed="${CSS.escape(threadRef.threadId)}:${CSS.escape(tabId)}"]`,
          ),
        }).catch(() => undefined);
      }}
    >
      <PictureInPicture2 className="size-3.5" />
    </Button>
  );
}

function BotVisionStream({
  threadRef,
  tabId,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly tabId: string;
}) {
  const gt = useGT();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "unavailable" | "setup">(
    "connecting",
  );
  const access = usePreviewStreamAccess(threadRef.environmentId, { retry: true });
  const accessDenied = access === null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the preview stream client and paints its frames onto the canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!access || !canvas) return;
    let stopped = false;
    let painter: ReturnType<typeof createPreviewFramePainter> | null = null;
    let client: PreviewStreamClient | null = null;
    try {
      painter = createPreviewFramePainter(canvas, () => {
        if (!stopped) setStatus("live");
      });
      client = createPreviewStreamClient(
        {
          access,
          threadId: threadRef.threadId,
          tabId,
          maxWidth: 960,
          maxHeight: 720,
          interactive: false,
        },
        {
          onFrame: (jpeg) => {
            painter?.paint(jpeg);
          },
          onViewport: () => undefined,
          onConnectedChange: (connected) => {
            if (!stopped) setStatus((current) => (connected ? current : "connecting"));
          },
          onUnauthorized: () => {
            if (!stopped) setStatus("unavailable");
          },
          onGone: () => {
            if (!stopped) setStatus("unavailable");
          },
          onHostSetup: () => {
            if (!stopped) setStatus("setup");
          },
          onUnavailable: () => {
            if (!stopped) setStatus("unavailable");
          },
        },
      );
    } catch {
      setStatus("unavailable");
    }
    return () => {
      stopped = true;
      client?.stop();
      painter?.stop();
    };
  }, [access, tabId, threadRef.threadId]);

  return (
    <div className="relative aspect-[16/10] overflow-hidden rounded-lg border border-border/60 bg-black/90">
      <canvas
        ref={canvasRef}
        data-bot-vision-seed={`${threadRef.threadId}:${tabId}`}
        aria-label="Environment preview during the call"
        className="size-full object-contain"
      />
      {status !== "live" ? (
        <div className="absolute inset-0 flex items-center justify-center bg-black/55 p-3 text-center text-xs text-white">
          {accessDenied
            ? gt`Preview stream is not connected to this environment yet.`
            : status === "setup"
              ? gt`The preview host needs setup before the environment image can stream.`
              : status === "unavailable"
                ? gt`The environment preview is not available right now.`
                : gt`Connecting to the environment preview…`}
        </div>
      ) : null}
    </div>
  );
}
