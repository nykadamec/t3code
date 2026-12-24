import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import {
  pluginsList,
  pluginsReload,
  pluginsSetEnabled,
  pluginsSetPageVisible,
  pluginsUpdateSettings,
} from "../../state/plugins";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import type { PluginExecution, PluginSummary } from "@t3tools/contracts";
import type { PluginManifest } from "t3-plugins/manifest";
import { parseManifest } from "t3-plugins/registry";
import { useGT, useMessages, T, msg, type Msg } from "gt-react";
import {
  BlocksIcon,
  BotIcon,
  ChevronLeftIcon,
  EllipsisIcon,
  FileTextIcon,
  PlusIcon,
  PuzzleIcon,
  RefreshCwIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import { useMemo, useState, type ComponentType } from "react";

import { RenderErrorBoundary } from "../RenderErrorBoundary";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { CreatePluginDialog } from "./CreatePluginDialog";
import { PluginFolderSettings } from "./PluginFolderSettings";
import { pluginUiErrorMessage } from "./pluginsUi";
import { SettingsPageContainer, SettingsRow } from "./settingsLayout";
import { useSettingsScope } from "./SettingsScopeContext";

type Filter = "all" | "installed" | "needs-review" | "invalid";

interface PluginView {
  readonly summary: PluginSummary;
  readonly manifest: PluginManifest | null;
  readonly issue: string | null;
}

const FILTERS: ReadonlyArray<{ readonly id: Filter; readonly label: string | Msg }> = [
  { id: "all", label: msg("All") },
  { id: "installed", label: msg("Installed") },
  { id: "needs-review", label: msg("Needs review") },
  { id: "invalid", label: msg("Invalid") },
];

const EXECUTION_ICONS: Readonly<Record<PluginExecution, ComponentType<{ className?: string }>>> = {
  declarative: FileTextIcon,
  "sandboxed-ui": PuzzleIcon,
  "trusted-worker": BotIcon,
};

function artIcon(view: PluginView) {
  const id = view.summary.id;
  if (id.includes("note")) return FileTextIcon;
  if (id.includes("terminal") || id.includes("script")) return TerminalIcon;
  if (view.manifest?.contributes.commands?.length) return BlocksIcon;
  return EXECUTION_ICONS[view.manifest?.execution ?? "declarative"] ?? PuzzleIcon;
}

function artClass(id: string): string {
  const palettes = [
    "from-sky-500/25 to-indigo-500/10 text-sky-700 dark:text-sky-300",
    "from-emerald-500/25 to-teal-500/10 text-emerald-700 dark:text-emerald-300",
    "from-amber-500/25 to-orange-500/10 text-amber-700 dark:text-amber-300",
    "from-violet-500/25 to-fuchsia-500/10 text-violet-700 dark:text-violet-300",
  ];
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return palettes[Math.abs(hash) % palettes.length] ?? palettes[0]!;
}

function StatusBadge({ view }: { readonly view: PluginView }) {
  const gt = useGT();
  if (view.summary.status === "invalid") {
    return <Badge variant="destructive">{gt`Invalid`}</Badge>;
  }
  if (view.summary.status === "needs-consent") {
    return <Badge variant="secondary">{gt`Needs review`}</Badge>;
  }
  if (view.summary.enabled) {
    return <Badge>{gt`Installed`}</Badge>;
  }
  return <Badge variant="outline">{gt`Disabled`}</Badge>;
}

function PluginCard({
  view,
  onOpen,
  onToggle,
  busy,
}: {
  readonly view: PluginView;
  readonly onOpen: () => void;
  readonly onToggle: () => void;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const Icon = artIcon(view);
  const manifest = view.manifest;
  const description =
    view.issue ??
    (typeof manifest?.description === "string" ? m(manifest.description) : view.summary.id);

  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-border/70 bg-card shadow-xs transition-colors hover:border-foreground/20">
      <button
        type="button"
        onClick={onOpen}
        className={`group flex aspect-[16/10] w-full items-center justify-center bg-linear-to-br ${artClass(view.summary.id)}`}
        aria-label={gt`Open ${{ name: manifest?.name ?? view.summary.id }} details`}
      >
        <Icon className="size-10 transition-transform group-hover:scale-110" aria-hidden="true" />
      </button>
      <div className="flex flex-1 flex-col gap-1 px-3.5 pt-3 pb-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpen}
            className="min-w-0 truncate text-left text-sm font-semibold hover:underline"
          >
            {manifest?.name ?? view.summary.id}
          </button>
          <span className="ms-auto shrink-0">
            <StatusBadge view={view} />
          </span>
        </div>
        <p className="h-4 truncate text-xs text-muted-foreground">
          {view.summary.id}
          {manifest?.version ? ` · ${manifest.version}` : ""}
        </p>
        <p className="line-clamp-2 h-9 text-xs leading-[18px] text-muted-foreground">
          {description}
        </p>
        <div className="mt-auto flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-1 pt-1.5">
          <Badge variant="outline" className="text-2xs">
            {manifest?.execution ?? "unknown"}
          </Badge>
          {manifest?.capabilities.map((capability) => (
            <Badge key={capability} variant="outline" className="text-2xs">
              {capability}
            </Badge>
          ))}
          <div className="ms-auto flex shrink-0 items-center gap-1.5">
            <Switch
              checked={view.summary.enabled}
              disabled={busy || view.summary.status === "invalid"}
              onCheckedChange={onToggle}
              aria-label={gt`Enable ${{ name: manifest?.name ?? view.summary.id }}`}
            />
          </div>
        </div>
      </div>
    </li>
  );
}

function PluginArtNotice() {
  const gt = useGT();
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border/50 bg-muted/40 py-2.5 pr-3 pl-4">
      <PuzzleIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">
          <T>Plugins are installed from a local folder</T>
        </p>
        <p className="text-xs text-muted-foreground">
          {gt`Copy a plugin into the active plugins folder or create a starter plugin here, then reload the list. Nothing runs until you enable it.`}
        </p>
      </div>
    </div>
  );
}

function SettingsField({
  view,
  fieldKey,
  onSave,
}: {
  readonly view: PluginView;
  readonly fieldKey: string;
  readonly onSave: (key: string, value: unknown) => void;
}) {
  const gt = useGT();
  const field = view.manifest?.contributes.settings?.[fieldKey];
  if (field === undefined) return null;
  const saved = view.summary.settings[fieldKey];

  if (field.type === "boolean") {
    return (
      <SettingsRow
        title={field.title}
        description={field.description}
        control={
          <Switch
            checked={Boolean(saved ?? field.default)}
            onCheckedChange={(checked) => onSave(fieldKey, Boolean(checked))}
            aria-label={field.title}
          />
        }
      />
    );
  }
  if (field.type === "select") {
    return (
      <SettingsRow
        title={field.title}
        description={field.description}
        control={
          <select
            className="rounded-md border border-border bg-background px-2 py-1 text-sm"
            value={String(saved ?? field.default)}
            onChange={(event) => onSave(fieldKey, event.currentTarget.value)}
            aria-label={field.title}
          >
            {field.options.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        }
      />
    );
  }
  return (
    <SettingsRow
      title={field.title}
      description={field.description}
      control={
        <Input
          type={field.type === "number" ? "number" : "text"}
          min={field.type === "number" ? field.min : undefined}
          max={field.type === "number" ? field.max : undefined}
          defaultValue={String(saved ?? field.default)}
          onBlur={(event) =>
            onSave(
              fieldKey,
              field.type === "number"
                ? Number(event.currentTarget.value)
                : event.currentTarget.value,
            )
          }
          aria-label={field.title}
          className="max-w-64"
        />
      }
    />
  );
}

function PluginDetail({
  view,
  onBack,
  onToggle,
  onSaveSetting,
  onPageVisible,
  busy,
}: {
  readonly view: PluginView;
  readonly onBack: () => void;
  readonly onToggle: () => void;
  readonly onSaveSetting: (key: string, value: unknown) => void;
  readonly onPageVisible: (pageId: string, visible: boolean) => void;
  readonly busy: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const manifest = view.manifest;
  const Icon = artIcon(view);
  const hiddenPages = view.summary.hiddenSettingsPages;

  return (
    <div className="flex flex-col gap-6">
      <Button variant="ghost" size="sm" onClick={onBack} className="self-start">
        <ChevronLeftIcon className="size-4" />
        <T>Back to plugins</T>
      </Button>

      <div className="flex items-start gap-4">
        <div
          className={`flex size-16 shrink-0 items-center justify-center rounded-xl bg-linear-to-br ${artClass(view.summary.id)}`}
        >
          <Icon className="size-8" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold">{manifest?.name ?? view.summary.id}</h2>
            <StatusBadge view={view} />
          </div>
          <p className="text-xs text-muted-foreground">
            {view.summary.id}
            {manifest?.version ? ` · v${manifest.version}` : ""}
          </p>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            {view.issue ??
              (typeof manifest?.description === "string" ? m(manifest.description) : null)}
          </p>
        </div>
        <Button onClick={onToggle} disabled={busy || view.summary.status === "invalid"}>
          {view.summary.enabled ? gt`Disable` : gt`Enable`}
        </Button>
      </div>

      {view.summary.issues.length > 0 ? (
        <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          <p className="font-medium">
            <T>Problems in this plugin</T>
          </p>
          <ul className="mt-1 list-inside list-disc text-xs">
            {view.summary.issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {!view.summary.enabled && manifest?.capabilities.length ? (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">
            <T>Access this plugin will request</T>
          </p>
          <ul className="mt-1 list-inside list-disc text-xs text-muted-foreground">
            {manifest.capabilities.map((capability) => (
              <li key={capability}>
                {capability === "settings:own"
                  ? gt`Read and write its own settings`
                  : capability === "network"
                    ? gt`Network access (full-access plugins only)`
                    : gt`Run the shell command declared in its manifest`}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {manifest?.contributes.settings && Object.keys(manifest.contributes.settings).length > 0 ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            <T>Settings</T>
          </h3>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {Object.keys(manifest.contributes.settings).map((key) => (
              <SettingsField key={key} view={view} fieldKey={key} onSave={onSaveSetting} />
            ))}
          </div>
        </section>
      ) : null}

      {manifest?.contributes.settingsPages?.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            <T>Settings pages</T>
          </h3>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {manifest.contributes.settingsPages.map((page) => (
              <SettingsRow
                key={page.id}
                title={page.title}
                description={gt`Show this page in the settings sidebar.`}
                control={
                  <Switch
                    checked={!hiddenPages.includes(page.id)}
                    onCheckedChange={(checked) => onPageVisible(page.id, Boolean(checked))}
                    aria-label={gt`Show ${{ title: page.title }} in the sidebar`}
                  />
                }
              />
            ))}
          </div>
        </section>
      ) : null}

      {manifest?.contributes.panels?.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            <T>Right panel surfaces</T>
          </h3>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {manifest.contributes.panels.map((panel) => (
              <SettingsRow key={panel.id} title={panel.title} description={panel.description}>
                {gt`Open from Open a surface. No keyboard shortcut.`}
              </SettingsRow>
            ))}
          </div>
        </section>
      ) : null}

      {manifest?.contributes.commands?.length ? (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            <T>Commands</T>
          </h3>
          <div className="divide-y divide-border/60 rounded-lg border border-border/70">
            {manifest.contributes.commands.map((command) => (
              <SettingsRow key={command.id} title={command.title} description={command.id}>
                {command.action?.type === "shell" ? command.action.command : command.handler}
              </SettingsRow>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function PluginsSettingsPanelContent() {
  const gt = useGT();
  const m = useMessages();
  const { environment } = useSettingsScope();
  const environmentId = environment?.environmentId ?? null;
  const query = useEnvironmentQuery(
    environmentId === null ? null : pluginsList({ environmentId, input: {} }),
    m,
  );
  const reload = useAtomCommand(pluginsReload);
  const setEnabled = useAtomCommand(pluginsSetEnabled);
  const updateSettings = useAtomCommand(pluginsUpdateSettings);
  const setPageVisible = useAtomCommand(pluginsSetPageVisible);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [creatingPlugin, setCreatingPlugin] = useState(false);
  const folder = query.data?.folder ?? null;

  const views = useMemo<ReadonlyArray<PluginView>>(
    () =>
      (query.data?.plugins ?? []).map((summary) => {
        const parsed = parseManifest(summary.manifest);
        const manifest = parsed._tag === "ok" ? parsed.manifest : null;
        return {
          summary,
          manifest,
          issue: parsed._tag === "error" ? parsed.message : (summary.issues[0] ?? null),
        };
      }),
    [query.data],
  );

  const visible = views.filter((view) => {
    if (filter === "installed" && !view.summary.enabled) return false;
    if (filter === "needs-review" && view.summary.status !== "needs-consent") return false;
    if (filter === "invalid" && view.summary.status !== "invalid") return false;
    const text =
      `${view.summary.id} ${view.manifest?.name ?? ""} ${view.manifest?.description ?? ""}`.toLowerCase();
    return text.includes(search.trim().toLowerCase());
  });

  const selected = views.find((view) => view.summary.id === selectedId) ?? null;

  const mutate = async (
    id: string,
    run: () => Promise<AtomCommandResult<unknown, unknown>>,
  ) => {
    setBusyId(id);
    setActionError(null);
    try {
      const result = await run();
      if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        setActionError(
          pluginUiErrorMessage(
            squashAtomCommandFailure(result),
            m,
            gt`Could not update plugins.`,
          ),
        );
      }
    } finally {
      setBusyId(null);
      query.refresh();
    }
  };

  const copyFolderPath = async () => {
    if (folder === null) return;
    try {
      await navigator.clipboard.writeText(folder.path);
      setActionError(null);
    } catch {
      setActionError(gt`Could not copy the plugins folder path.`);
    }
  };

  const toggle = (view: PluginView) =>
    mutate(view.summary.id, () =>
      setEnabled({
        environmentId: environmentId!,
        input: { id: view.summary.id, enabled: !view.summary.enabled },
      }),
    );

  if (environmentId === null) {
    return (
      <SettingsPageContainer>
        <p className="text-sm text-muted-foreground">
          <T>Connect an environment to manage its plugins.</T>
        </p>
      </SettingsPageContainer>
    );
  }

  return (
    <SettingsPageContainer>
      {selected === null ? (
        <div className="flex flex-col gap-6">
          <div className="flex items-end justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold">
                <T>Plugins</T>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                <T>Extend T3 Code with local plugins.</T>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {folder !== null ? (
                <Button size="sm" onClick={() => setCreatingPlugin(true)} disabled={busyId !== null}>
                  <PlusIcon className="size-4" />
                  <T>Create plugin</T>
                </Button>
              ) : null}
              <Menu>
                <MenuTrigger
                  render={
                    <Button variant="outline" size="icon-sm" aria-label={gt`Plugin actions`}>
                      <EllipsisIcon className="size-4" />
                    </Button>
                  }
                />
                <MenuPopup align="end" className="w-64">
                  <MenuItem
                    disabled={busyId !== null}
                    onClick={() => void mutate("", () => reload({ environmentId, input: {} }))}
                  >
                    <RefreshCwIcon className="size-4" />
                    <T>Reload plugins</T>
                  </MenuItem>
                  <MenuItem disabled={folder === null} onClick={() => void copyFolderPath()}>
                    <FileTextIcon className="size-4" />
                    <T>Copy plugins folder path</T>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            </div>
          </div>

          {folder !== null ? (
            <PluginFolderSettings
              key={`${environmentId}:${folder.configuredPath}`}
              environmentId={environmentId}
              folder={folder}
              onChanged={() => query.refresh()}
            />
          ) : null}

          <PluginArtNotice />

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-48 flex-1">
              <SearchIcon className="pointer-events-none absolute start-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.currentTarget.value)}
                placeholder={gt`Search plugins`}
                aria-label={gt`Search plugins`}
                className="ps-8"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {FILTERS.map((entry) => (
                <Button
                  key={entry.id}
                  size="xs"
                  variant={filter === entry.id ? "secondary" : "ghost"}
                  onClick={() => setFilter(entry.id)}
                >
                  {m(entry.label)}
                </Button>
              ))}
            </div>
          </div>

          {query.error !== null ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              <span className="min-w-0 flex-1">{query.error}</span>
              <Button size="xs" variant="outline" onClick={() => query.refresh()}>
                <RefreshCwIcon className="size-3.5" />
                <T>Retry</T>
              </Button>
            </div>
          ) : null}
          {actionError ? (
            <p
              role="alert"
              className="rounded-lg border border-destructive/35 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            >
              {actionError}
            </p>
          ) : null}

          {visible.length === 0 ? (
            <div className="rounded-xl border border-dashed border-border/70 px-4 py-10 text-center text-sm text-muted-foreground">
              {query.isPending ? <T>Loading plugins…</T> : <T>No plugins found</T>}
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {visible.map((view) => (
                <PluginCard
                  key={view.summary.id}
                  view={view}
                  busy={busyId === view.summary.id}
                  onOpen={() => setSelectedId(view.summary.id)}
                  onToggle={() => void toggle(view)}
                />
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <WrenchIcon className="size-3.5" />
            <T>Plugins are Alpha. Review capabilities before enabling a plugin.</T>
          </div>
        </div>
      ) : (
        <PluginDetail
          view={selected}
          busy={busyId === selected.summary.id}
          onBack={() => setSelectedId(null)}
          onToggle={() => void toggle(selected)}
          onSaveSetting={(key, value) =>
            mutate(selected.summary.id, () =>
              updateSettings({
                environmentId: environmentId,
                input: { id: selected.summary.id, settings: { [key]: value } },
              }),
            )
          }
          onPageVisible={(pageId, visiblePage) =>
            mutate(selected.summary.id, () =>
              setPageVisible({
                environmentId: environmentId,
                input: { id: selected.summary.id, pageId, visible: visiblePage },
              }),
            )
          }
        />
      )}
      {creatingPlugin && folder !== null ? (
        <CreatePluginDialog
          environmentId={environmentId}
          folderPath={folder.path}
          onClose={() => setCreatingPlugin(false)}
          onCreated={(pluginId) => {
            setCreatingPlugin(false);
            setActionError(null);
            setSelectedId(pluginId);
            query.refresh();
          }}
        />
      ) : null}
    </SettingsPageContainer>
  );
}

export function PluginsSettingsPanel() {
  const gt = useGT();
  const { environment } = useSettingsScope();
  const [retryKey, setRetryKey] = useState(0);
  return (
    <RenderErrorBoundary
      resetKeys={[retryKey, environment?.environmentId]}
      fallback={
        <SettingsPageContainer>
          <div
            role="alert"
            className="flex flex-col items-start gap-3 rounded-xl border border-destructive/35 bg-destructive/5 p-4"
          >
            <div>
              <h2 className="text-base font-semibold">
                <T>Plugins settings failed to render</T>
              </h2>
              <p className="mt-1 text-sm text-muted-foreground">
                <T>
                  Your plugins and their files are safe. Reload this panel to try again.
                </T>
              </p>
            </div>
            <Button size="sm" onClick={() => setRetryKey((value) => value + 1)}>
              <RefreshCwIcon className="size-4" />
              {gt`Try again`}
            </Button>
          </div>
        </SettingsPageContainer>
      }
    >
      <PluginsSettingsPanelContent />
    </RenderErrorBoundary>
  );
}
