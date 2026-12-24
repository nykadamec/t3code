import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { M } from "gt-react";

export function pluginUiErrorMessage(error: unknown, m: M, fallback: string): string {
  if (error instanceof Error) return thrownErrorMessage(error, m) ?? error.message;
  const text = String(error).trim();
  return text.length > 0 ? text : fallback;
}
