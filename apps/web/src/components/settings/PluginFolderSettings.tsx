import type { EnvironmentId, PluginFolder } from "@t3tools/contracts";
import { useGT, useMessages, T, msg } from "gt-react";
import { CopyIcon, FolderOpenIcon, RotateCcwIcon } from "lucide-react";
import { useState } from "react";

import { useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { ensureLocalApi } from "../../localApi";
import { desktopLocalBackendId } from "../../connection/desktopLocal";
import { useSettingsScope } from "./SettingsScopeContext";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

export function PluginFolderSettings({
  environmentId,
  folder,
  onChanged,
}: {
  readonly environmentId: EnvironmentId;
  readonly folder: PluginFolder;
  readonly onChanged: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const { environment } = useSettingsScope();
  const [draft, setDraft] = useState(folder.configuredPath);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // The native picker only returns a path that exists on this computer, so it is offered only
  // for the desktop app's own local (or WSL) backends. Remote folders are typed in by hand.
  const pickerBackendId =
    environment === null ? null : desktopLocalBackendId(environment.entry.target);
  const canPickFolder =
    pickerBackendId !== null && window.desktopBridge?.pickFolder !== undefined;
  const canUseDefault = folder.configuredPath.trim().length > 0 || !folder.isDefault;

  const saveFolder = (nextPath: string) => {
    setBusy(true);
    setNotice(null);
    updateSettings(
      { pluginsDirectory: nextPath.trim() },
      {
        onSaved: () => {
          setBusy(false);
          onChanged();
        },
        onFailed: () => setBusy(false),
      },
    );
  };

  const chooseFolder = async () => {
    if (pickerBackendId === null || !canPickFolder || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const picked = await ensureLocalApi().dialogs.pickFolder({
        initialPath: folder.path,
        targetEnvironmentId: pickerBackendId,
      });
      if (picked === null) {
        setBusy(false);
        return;
      }
      setDraft(picked);
      updateSettings(
        { pluginsDirectory: picked },
        {
          onSaved: () => {
            setBusy(false);
            onChanged();
          },
          onFailed: () => setBusy(false),
        },
      );
    } catch {
      setBusy(false);
      setNotice(m(msg`Could not open the folder picker.`));
    }
  };

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(folder.path);
      setNotice(m(msg`Copied the plugins folder path.`));
    } catch {
      setNotice(m(msg`Could not copy the plugins folder path.`));
    }
  };

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-border/70 bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">
            <T>Plugins folder</T>
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            <T>
              Where T3 Code reads local plugins on this environment. Leave empty to use the default
              folder.
            </T>
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge variant={folder.isDefault ? "secondary" : "outline"}>
            {folder.isDefault ? <T>Default</T> : <T>Custom</T>}
          </Badge>
          {canUseDefault ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => saveFolder("")}
            >
              <RotateCcwIcon className="size-3.5" />
              <T>Use default</T>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/35 px-3 py-2">
        <span className="shrink-0 text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          <T>Active folder</T>
        </span>
        <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
          {folder.path}
        </code>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={gt`Copy plugins folder path`}
          title={gt`Copy plugins folder path`}
          onClick={() => void copyPath()}
        >
          <CopyIcon className="size-3.5" />
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <label className="text-xs font-medium text-muted-foreground" htmlFor={`plugins-folder-${environmentId}`}>
          <T>Custom folder path</T>
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id={`plugins-folder-${environmentId}`}
            value={draft}
            disabled={busy}
            autoCapitalize="none"
            spellCheck={false}
            placeholder={folder.defaultPath}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!busy && draft.trim() !== folder.configuredPath) saveFolder(draft);
            }}
            className="min-w-56 flex-1 font-mono text-xs"
          />
          {canPickFolder ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void chooseFolder()}
            >
              <FolderOpenIcon className="size-4" />
              <T>Choose folder</T>
            </Button>
          ) : null}
          <Button
            type="button"
            disabled={busy || draft.trim() === folder.configuredPath}
            onClick={() => saveFolder(draft)}
          >
            <T>Save folder</T>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          <T>
            Use an absolute path or ~. Plugins are read from the active folder after you reload
            them.
          </T>
        </p>
      </div>

      {folder.error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-xs text-destructive"
        >
          {folder.error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {notice}
        </p>
      ) : null}
    </section>
  );
}
