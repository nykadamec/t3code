/** Connects the live-call function declarations to the thread the user is looking at. */
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { MessageId } from "@t3tools/contracts";
import { getMessages, msg } from "gt-react-native";
import { useEffect, useRef } from "react";

import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadSelection } from "../../state/use-thread-selection";
import { liveVoiceSession } from "./liveVoiceSession";

export function useLiveVoiceTools(): void {
  const { selectedThread } = useThreadSelection();
  const startTurn = useAtomCommand(threadEnvironment.startTurn, {
    label: "live voice turn",
    reportFailure: false,
  });
  // useAtomCommand returns a fresh closure each render; the effect must not re-register on it.
  const startTurnRef = useRef(startTurn);
  startTurnRef.current = startTurn;

  const environmentId = selectedThread?.environmentId ?? null;
  const threadId = selectedThread?.id ?? null;
  const runtimeMode = selectedThread?.runtimeMode ?? null;
  const interactionMode = selectedThread?.interactionMode ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers handlers in the non-React tool registry for async callbacks
  useEffect(() => {
    if (
      environmentId === null ||
      threadId === null ||
      runtimeMode === null ||
      interactionMode === null
    ) {
      return;
    }
    const send = async (text: string): Promise<Record<string, string>> => {
      const result = await startTurnRef.current({
        environmentId,
        input: {
          threadId,
          message: { messageId: MessageId.make(uuidv4()), role: "user", text, attachments: [] },
          runtimeMode,
          interactionMode,
          dispatchMode: "queue",
        },
      });
      if (result._tag === "Success") return { status: "queued" };
      const m = await getMessages();
      return { status: "error", error: m(msg("T3 could not queue the request.")) };
    };
    const attached: ReadonlyArray<
      readonly [string, (args: Record<string, string>) => Promise<Record<string, string>>]
    > = [
      ["ask_thread", (args) => send(args["request"] ?? "")],
      ["send_request", (args) => send(args["request"] ?? "")],
      ["start_job", (args) => send(args["request"] ?? "")],
      [
        "read_last_reply",
        async (): Promise<Record<string, string>> => {
          const projection = appAtomRegistry.get(
            environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadId)),
          )?.projection;
          const reply = projection?.messages.findLast((message) => message.role === "assistant");
          if (reply) return { status: "ok", text: String(reply.text ?? "") };
          const m = await getMessages();
          return { status: "error", error: m(msg("There is no reply in this chat yet.")) };
        },
      ],
    ];
    for (const [name, handler] of attached) {
      liveVoiceSession.registerTool(name, (call) => handler(call.args));
    }
    liveVoiceSession.setConnectedThread(scopeThreadRef(environmentId, threadId));
    return () => {
      for (const [name] of attached) {
        liveVoiceSession.registerTool(name, async () => {
          const m = await getMessages();
          return {
            status: "error",
            error: m(msg("The call is no longer attached to this chat.")),
          };
        });
      }
    };
  }, [environmentId, threadId, runtimeMode, interactionMode]);
}
