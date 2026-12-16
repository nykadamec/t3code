import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { getLiveVoiceKeys, setLiveVoiceKey } from "@t3tools/client-runtime/voice-input";
import {
  AuthSettingsWriteScope,
  CloudSpeechApiKey,
  LIVE_VOICE_LABELS,
  type SettingsSecretValue,
} from "@t3tools/contracts";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useId, useState } from "react";
import { T, useGT, Var } from "gt-react";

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

/** Manage the Gemini Live key on the selected environment. */
export function LiveVoiceConfiguration({
  environment,
  active,
  close,
  onEnable,
}: {
  environment: Pick<EnvironmentPresentation, "environmentId" | "label" | "serverConfig">;
  active: boolean;
  close: () => void;
  onEnable: () => void;
}) {
  const gt = useGT();
  const id = environment.environmentId;
  const name = LIVE_VOICE_LABELS.google;
  const formId = useId();
  const prepared = Option.getOrNull(usePreparedConnection(id));
  const canManage = useEnvironmentScope(id, AuthSettingsWriteScope);
  const [presence, refresh] = useKeyPresence(canManage ? prepared : null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const saved = AsyncResult.isSuccess(presence) ? presence.value?.google : undefined;
  const hasDraft = isApiKey(draft.trim());
  const canSubmit = remove || hasDraft || (saved === true && !active);
  const connected = canManage && prepared !== null;

  const save = async (value: SettingsSecretValue | null, enable: boolean) => {
    if (!prepared || !canManage || busy) return;
    setBusy(true);
    setError("");
    try {
      await runEnvironmentSpeech(setLiveVoiceKey(prepared, "google", value));
      refresh();
      if (enable) onEnable();
      close();
    } catch {
      setError(gt("Couldn’t save this change. Check your connection and try again."));
    }
    setBusy(false);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogPopup className="max-w-md" showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>
            {remove
              ? gt("Remove the {company} key?", { company: "Google" })
              : active
                ? gt("Manage {company} key", { company: "Google" })
                : gt("Use {name} for live voice?", { name })}
          </DialogTitle>
          <DialogDescription>
            {remove
              ? gt("Live voice on {environment} will stop until a key is added again.", {
                  environment: environment.label,
                })
              : gt(
                  "Google bills live conversations by the minute. The key stays on {environment}; this device gets only a short-lived token.",
                  { environment: environment.label },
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
                <Label htmlFor="live-voice-key">{gt("Google API key")}</Label>
                <SecretInput
                  id="live-voice-key"
                  name="key"
                  aria-label={gt("Google API key")}
                  autoFocus
                  placeholder={gt("Enter API key")}
                  value={draft}
                  configured={saved === true}
                  disabled={busy}
                  maxLength={4096}
                  onChange={(event) => setDraft(event.target.value)}
                />
                <p className="text-sm text-muted-foreground">
                  {saved && !draft
                    ? gt("Leave blank to keep the saved key.")
                    : gt("Anyone with voice access to {environment} can bill this key.", {
                        environment: environment.label,
                      })}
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
              {remove ? gt("Remove key") : active ? gt("Save") : gt("Save and enable")}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
