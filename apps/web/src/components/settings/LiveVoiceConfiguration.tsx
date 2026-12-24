import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { getLiveVoiceKeys, setLiveVoiceKey } from "@t3tools/client-runtime/voice-input";
import {
  AuthSettingsWriteScope,
  CloudSpeechApiKey,
  type LiveVoiceProvider,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";
import { T, msg, useGT, useMessages, Var } from "gt-react";

import {
  inEnvironmentSpeechRuntime,
  runEnvironmentSpeech,
} from "../../speech/runEnvironmentSpeech";
import type { EnvironmentPresentation } from "../../state/environments";
import { useEnvironmentScope, usePreparedConnection } from "../../state/session";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Label } from "../ui/label";
import { SecretInput } from "./SecretInput";

const isApiKey = Schema.is(CloudSpeechApiKey);

function useKeyPresence(prepared: PreparedConnection | null) {
  const atom = Atom.make(
    prepared ? inEnvironmentSpeechRuntime(getLiveVoiceKeys(prepared)) : Effect.succeed(null),
  );
  return [useAtomValue(atom), useAtomRefresh(atom)] as const;
}

/** Manage a live-voice provider key on the selected environment. */
export function LiveVoiceConfiguration({
  environment,
  provider,
  active,
  close,
  onEnable,
}: {
  environment: Pick<EnvironmentPresentation, "environmentId" | "label" | "serverConfig">;
  provider: LiveVoiceProvider;
  active: boolean;
  close: () => void;
  onEnable: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = environment.environmentId;
  const providerName = provider === "google" ? m(msg`Google`) : m(msg`OpenAI`);
  const productName =
    provider === "google" ? m(msg`Google Gemini Live`) : m(msg`OpenAI Realtime`);
  const formId = useId();
  const prepared = Option.getOrNull(usePreparedConnection(id));
  const canManage = useEnvironmentScope(id, AuthSettingsWriteScope);
  const [presence, refresh] = useKeyPresence(canManage ? prepared : null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const saved = AsyncResult.isSuccess(presence)
    ? presence.value
      ? presence.value[provider]
      : undefined
    : undefined;
  const hasDraft = isApiKey(draft.trim());
  const canSubmit = remove || hasDraft || (saved === true && !active);
  const connected = canManage && prepared !== null;
  const apiKeyLabel = m(msg`${{ provider: providerName }} API key`);

  const save = async (value: SettingsSecretValue | null, enable: boolean) => {
    if (!prepared || !canManage || busy) return;
    setBusy(true);
    setError("");
    try {
      await runEnvironmentSpeech(setLiveVoiceKey(prepared, provider, value));
      refresh();
      if (enable) onEnable();
      close();
    } catch {
      setError(m(msg`Couldn’t save this change. Check your connection and try again.`));
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogPopup className="max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {remove
              ? m(msg`Remove the ${{ company: providerName }} key?`)
              : active
                ? m(msg`Manage ${{ company: providerName }} key`)
                : m(msg`Use ${{ name: productName }} for live voice?`)}
          </DialogTitle>
          <DialogDescription>
            {remove
              ? m(msg`Live voice on ${{ environment: environment.label }} will stop until a key is added again.`)
              : provider === "google"
                ? m(
                    msg`Google bills live conversations by the minute. The key stays on ${{ environment: environment.label }}; this device gets only a short-lived token.`,
                  )
                : m(
                    msg`OpenAI bills live conversations to your OpenAI account. The key stays on ${{ environment: environment.label }}; this device gets only a short-lived token.`,
                  )}
          </DialogDescription>
        </DialogHeader>
        {!remove && (
          <DialogPanel>
            {!connected ? (
              <p>
                <T>
                  Connect to <Var>{environment.label}</Var> with voice access to continue.
                </T>
              </p>
            ) : saved === undefined ? (
              <p role="status">
                <T>Checking for an API key…</T>
              </p>
            ) : (
              <form
                id={formId}
                className="grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (canSubmit && !busy)
                    void save(remove ? null : hasDraft ? draft.trim() : null, !active);
                }}
              >
                <Label htmlFor="live-voice-key">{apiKeyLabel}</Label>
                <SecretInput
                  id="live-voice-key"
                  name="key"
                  aria-label={apiKeyLabel}
                  autoFocus
                  placeholder={gt`Enter API key`}
                  value={draft}
                  configured={saved === true}
                  disabled={busy}
                  maxLength={4096}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                  {saved && !draft
                    ? m(msg`Leave blank to keep the saved key.`)
                    : m(
                        msg`Anyone with voice access to ${{ environment: environment.label }} can bill this key.`,
                      )}
                </p>
              </form>
            )}
          </DialogPanel>
        )}
        {error && (
          <p className="px-6 text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <DialogFooter>
          {connected && canManage && saved && active && !remove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setRemove(true)}
            >
              <T>Remove key…</T>
            </Button>
          )}
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={close}>
            <T>Cancel</T>
          </Button>
          {connected && (remove || hasDraft || (saved && !active)) && (
            <Button type="submit" form={formId} size="sm" disabled={busy || !canSubmit}>
              {remove
                ? m(msg`Remove key`)
                : active
                  ? m(msg`Save`)
                  : m(msg`Save and enable`)}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
