import { createFileRoute } from "@tanstack/react-router";

import { BotChatPage } from "../components/botChat/BotChatPage";

export const Route = createFileRoute("/_chat/bot-chat")({
  component: BotChatPage,
});
