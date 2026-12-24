import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages, T, msg } from "gt-react";
import { PlusIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { pluginsCreate } from "../../state/plugins";
import { useAtomCommand } from "../../state/use-atom-command";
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
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { pluginUiErrorMessage } from "./pluginsUi";

export function CreatePluginDialog({
  environmentId,
  folderPath,
  onClose,
  onCreated,
}: {
  readonly environmentId: EnvironmentId;
  readonly folderPath: string;
  readonly onClose: () => void;
  readonly onCreated: (pluginId: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const inputId = useId();
  const createPlugin = useAtomCommand(pluginsCreate);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmedName = name.trim();

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (trimmedName.length === 0 || busy) return;
    setBusy(true);
    setError(null);
    const result = await createPlugin({
      environmentId,
      input: { name: trimmedName },
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setError(
          pluginUiErrorMessage(
            squashAtomCommandFailure(result),
            m,
            m(msg`Could not create the plugin.`),
          ),
        );
      }
      setBusy(false);
      return;
    }
    setBusy(false);
    if (result.value.pluginId === null) {
      setError(result.value.error ?? m(msg`Could not create the plugin.`));
      return;
    }
    onCreated(result.value.pluginId);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup className="max-w-md" showCloseButton={!busy}>
        <form className="flex min-h-0 flex-col" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>
              <T>Create plugin</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Adds a starter plugin folder with a manifest and one sample setting. Edit its files
                later to build your plugin.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <label className="block space-y-1.5 text-sm" htmlFor={inputId}>
              <span>
                <T>Plugin name</T>
              </span>
              <Input
                id={inputId}
                autoFocus
                required
                maxLength={120}
                value={name}
                disabled={busy}
                placeholder={gt`My plugin`}
                onChange={(event) => setName(event.currentTarget.value)}
              />
            </label>
            <p className="text-xs text-muted-foreground">
              <T>Created in</T> <code className="break-all font-mono">{folderPath}</code>
            </p>
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={busy || trimmedName.length === 0}>
              {busy ? <Spinner size="xs" /> : <PlusIcon className="size-4" />}
              <T>Create plugin</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
