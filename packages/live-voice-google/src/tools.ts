/** Gemini Live function declarations. BLOCKING waits; NON_BLOCKING answers with WHEN_IDLE. */
import type { FunctionDeclaration, FunctionBehavior } from "./client.ts";

const object = (properties: Record<string, unknown>, required: ReadonlyArray<string> = []) => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required: [...required] } : {}),
});
const string = (description: string) => ({ type: "string", description });

const declared = (
  behavior: FunctionBehavior,
  tools: ReadonlyArray<FunctionDeclaration>,
): ReadonlyArray<FunctionDeclaration> => tools.map((tool) => ({ ...tool, behavior }));

export const ASK_THREAD = "ask_thread";
export const READ_LAST_REPLY = "read_last_reply";
export const END_CONVERSATION = "end_conversation";
export const SHOW_ON_SCREEN = "show_on_screen";
export const START_JOB = "start_job";
export const LIST_JOBS = "list_jobs";
export const CANCEL_JOB = "cancel_job";
export const INTERRUPT_JOB = "interrupt_job";
export const CALL_ME_WHEN_DONE = "call_me_when_done";
export const FIND_CHAT = "find_chat";
export const READ_CHAT = "read_chat";
export const ANSWER_APPROVAL = "answer_approval";
export const ANSWER_QUESTION = "answer_question";
export const SEND_REQUEST = "send_request";
export const SET_ASK_FIRST = "set_ask_first";
export const RECALL_MEMORY = "recall_memory";
export const WEB_SEARCH = "web_search";

const blocking = declared("BLOCKING", [
  {
    name: READ_LAST_REPLY,
    description:
      "Get the latest reply in the chat this call is attached to, without starting new work. Use when the user asks to hear a reply again, word for word or in full. Read what it returns, all of it, once.",
    parameters: object({}),
  },
  {
    name: END_CONVERSATION,
    description:
      "End this voice conversation and close it. Call only after the user says goodbye or asks to hang up, and after a short goodbye.",
    parameters: object({}),
  },
  {
    name: SHOW_ON_SCREEN,
    description:
      "Show something better seen than heard (tables, steps, comparisons, code, images, links) in a card above the call. Write Markdown. Then say in one sentence that it is on screen and give the gist instead of reading it out.",
    parameters: object(
      {
        title: string("A short heading."),
        markdown: string("The content, as Markdown."),
      },
      ["title", "markdown"],
    ),
  },
  {
    name: ANSWER_APPROVAL,
    description:
      "Answer a pending permission request in the attached chat, only on the user's own yes or no. Never approve anything on their behalf.",
    parameters: object(
      {
        requestId: string("The pending request's id."),
        answer: string("The user's answer: approve or deny."),
      },
      ["requestId", "answer"],
    ),
  },
  {
    name: ANSWER_QUESTION,
    description:
      "Answer a pending question in the attached chat with choices the user gave aloud. Ask first when their answer is unclear.",
    parameters: object(
      {
        requestId: string("The pending question's id."),
        answers: { type: "object", description: "Question id to chosen value." },
      },
      ["requestId", "answers"],
    ),
  },
  {
    name: SET_ASK_FIRST,
    description: "Turn asking before sending work to T3 on or off, only when the user asks for it.",
    parameters: object({ enabled: { type: "boolean" } }, ["enabled"]),
  },
]);

const nonBlocking = declared("NON_BLOCKING", [
  {
    name: ASK_THREAD,
    description:
      "Send the user's request to the attached T3 chat as its next message. Use for real work that needs the agent; not for quick facts. Do not guess the reply; it arrives later on this call.",
    parameters: object({ request: string("The request, in the user's words plus context.") }, [
      "request",
    ]),
  },
  {
    name: START_JOB,
    description:
      "Start background work in a new T3 thread. Pass the complete task. Acknowledge it out loud, then carry on talking; its result arrives on this call later.",
    parameters: object({ request: string("The complete task.") }, ["request"]),
  },
  {
    name: LIST_JOBS,
    description: "List the background jobs this call started and whether they are still running.",
    parameters: object({}),
  },
  {
    name: INTERRUPT_JOB,
    description:
      "Interrupt a running background job with the user's correction or change, in their words.",
    parameters: object(
      {
        jobId: string("The job id from list_jobs."),
        request: string("What the user said to change."),
      },
      ["jobId", "request"],
    ),
  },
  {
    name: CANCEL_JOB,
    description: "Cancel a background job, only when the user asks to cancel it.",
    parameters: object({ jobId: string("The job id from list_jobs.") }, ["jobId"]),
  },
  {
    name: CALL_ME_WHEN_DONE,
    description: "Ask T3 to notify the user when a background job finishes.",
    parameters: object({ jobId: string("The job id from list_jobs.") }, ["jobId"]),
  },
  {
    name: FIND_CHAT,
    description: "Find the user's earlier T3 chats from a few words about the topic.",
    parameters: object({ query: string("A few words from the topic.") }, ["query"]),
  },
  {
    name: READ_CHAT,
    description: "Read the chat that find_chat matched, when several could match ask which one.",
    parameters: object({ chatId: string("The chat id from find_chat.") }, ["chatId"]),
  },
  {
    name: SEND_REQUEST,
    description: "Send a request the user has explicitly approved with 'yes' or 'send it'.",
    parameters: object({ request: string("The approved request.") }, ["request"]),
  },
  {
    name: RECALL_MEMORY,
    description:
      "Search what T3 knows about the user (preferences, projects, past conversations). Answer from it naturally; do not read it out.",
    parameters: object({ query: string("What to look up, in a few words.") }, ["query"]),
  },
  {
    name: WEB_SEARCH,
    description:
      "Look up current facts with the host's web search. Say a few words before calling it, once only; the answer arrives later as its own turn.",
    parameters: object({ query: string("The search query.") }, ["query"]),
  },
]);

/** The full tool set, in the order shown to Gemini. */
export const LIVE_VOICE_TOOLS: ReadonlyArray<FunctionDeclaration> = [...blocking, ...nonBlocking];

/** Tools the separate text chat can run against the open T3 thread. */
export const BOT_CHAT_TOOL_NAMES = new Set([
  ASK_THREAD,
  READ_LAST_REPLY,
  START_JOB,
  SEND_REQUEST,
]);
export const BOT_CHAT_TOOLS: ReadonlyArray<FunctionDeclaration> = LIVE_VOICE_TOOLS.filter((tool) =>
  BOT_CHAT_TOOL_NAMES.has(tool.name),
);

export const BLOCKING_TOOL_NAMES = new Set(blocking.map((tool) => tool.name));

export type LiveVoiceToolResult = Record<string, string>;

/** A tool call dispatcher whose handlers are supplied by the host application. */
export type LiveVoiceToolHandlers = {
  readonly [name: string]: (args: Record<string, string>) => Promise<LiveVoiceToolResult>;
};

export const unavailable = (name: string): LiveVoiceToolResult => ({
  status: "error",
  error: `${name} is not available in this T3 environment.`,
});

export async function dispatchToolCall(
  handlers: LiveVoiceToolHandlers,
  name: string,
  args: Record<string, string>,
): Promise<LiveVoiceToolResult> {
  const handler = handlers[name];
  if (!handler) return unavailable(name);
  return handler(args);
}
