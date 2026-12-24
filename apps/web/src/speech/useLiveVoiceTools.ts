/** Connects the live-call function declarations to the thread the user is looking at. */
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ProviderInteractionMode,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { getMessages, msg } from "gt-react";
import { useEffect } from "react";

import { newMessageId } from "~/lib/utils";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails } from "../state/threads";
import { liveVoiceSession } from "./liveVoiceSession";

interface StartTurnResult {
  readonly _tag: "Success" | "Failure";
}

export function useLiveVoiceTools(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly runtimeMode: RuntimeMode;
  readonly interactionMode: ProviderInteractionMode;
  readonly connection: PreparedConnection | null;
  readonly startTurn: (value: {
    environmentId: EnvironmentId;
    input: {
      threadId: ThreadId;
      message: {
        messageId: ReturnType<typeof newMessageId>;
        role: "user";
        text: string;
        attachments: ReadonlyArray<never>;
      };
      runtimeMode: RuntimeMode;
      interactionMode: ProviderInteractionMode;
      dispatchMode: "queue";
    };
  }) => Promise<StartTurnResult>;
}): void {
  const { environmentId, threadId, runtimeMode, interactionMode, connection, startTurn } = input;

  // Keeps the external tool registry in sync with the thread while this view is mounted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers handlers in the non-React tool registry for async callbacks
  useEffect(() => {
    if (!threadId || !connection) return;
    const ref = scopeThreadRef(environmentId, threadId);
    const send = async (text: string) => {
      const result = await startTurn({
        environmentId,
        input: {
          threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          runtimeMode,
          interactionMode,
          dispatchMode: "queue",
        },
      });
      if (result._tag === "Success") return { status: "queued" };
      const m = await getMessages();
      return { status: "error", error: m(msg("T3 could not queue the request.")) };
    };

    const attached = {
      ask_thread: async (args: Record<string, string>) => send(args["request"] ?? ""),
      send_request: async (args: Record<string, string>) => send(args["request"] ?? ""),
      start_job: async (args: Record<string, string>) => send(args["request"] ?? ""),
      read_last_reply: async () => {
        const projection = appAtomRegistry.get(
          environmentThreadDetails.threadAtom(ref),
        )?.projection;
        const reply = projection?.messages.findLast((message) => message.role === "assistant");
        if (reply) return { status: "ok", text: String(reply.text ?? "") };
        const m = await getMessages();
        return { status: "error", error: m(msg("There is no reply in this chat yet.")) };
      },
    };
    for (const [name, handler] of Object.entries(attached)) {
      liveVoiceSession.registerTool(name, (call) => handler(call.args));
    }
    return () => {
      for (const name of Object.keys(attached)) {
        liveVoiceSession.registerTool(name, async () => {
          const m = await getMessages();
          return { status: "error", error: m(msg("The call is no longer attached to this chat.")) };
        });
      }
    };
  }, [environmentId, threadId, runtimeMode, interactionMode, connection, startTurn]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the attached thread label into the external call store
  useEffect(() => {
    liveVoiceSession.setConnectedThread(threadId ? (threadId as string) : null);
  }, [threadId]);
}
