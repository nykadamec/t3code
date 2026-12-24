import type {
  PluginCreateResult,
  PluginFolder,
  PluginList,
  PluginSummary,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { Effect } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as NodeOS from "node:os";
import type { PluginManifest } from "t3-plugins/manifest";
import { parseManifest, resolveSettings, validateManifestIssues } from "t3-plugins/registry";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { isFilesystemRoot } from "../worktreesDirectory.ts";
import { pluginSlug, starterPluginManifest } from "./starterPlugin.ts";

interface StoredPlugin {
  readonly enabled: boolean;
  readonly settings: Record<string, unknown>;
  readonly consentedVersion: string | null;
  readonly consentedCapabilities: ReadonlyArray<string>;
  readonly hiddenSettingsPages: ReadonlyArray<string>;
}

interface StoredState {
  readonly schemaVersion: 1;
  readonly plugins: Record<string, StoredPlugin>;
}

const emptyState: StoredState = { schemaVersion: 1, plugins: {} };

const emptyPlugin = (): StoredPlugin => ({
  enabled: false,
  settings: {},
  consentedVersion: null,
  consentedCapabilities: [],
  hiddenSettingsPages: [],
});

export interface PluginService {
  readonly list: () => Effect.Effect<PluginList>;
  readonly reload: () => Effect.Effect<PluginList>;
  readonly setEnabled: (id: string, enabled: boolean) => Effect.Effect<PluginList>;
  readonly updateSettings: (
    id: string,
    settings: Record<string, unknown>,
  ) => Effect.Effect<PluginList>;
  readonly setPageVisible: (
    id: string,
    pageId: string,
    visible: boolean,
  ) => Effect.Effect<PluginList>;
  readonly create: (name: string) => Effect.Effect<PluginCreateResult>;
}

function appendError(current: string | null, next: string): string {
  return current === null || current.length === 0 ? next : `${current} ${next}`;
}

export const make = Effect.fn("PluginService.make")(function* (): Effect.fn.Return<
  PluginService,
  never,
  ServerConfig.ServerConfig | ServerSettings.ServerSettingsService | FileSystem.FileSystem | Path.Path
> {
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const statePath = path.join(config.stateDir, "plugins.json");

  const visibleEntries = (directory: string) =>
    fs.readDirectory(directory).pipe(
      Effect.map((entries) => entries.filter((entry) => !entry.startsWith("."))),
      Effect.orElseSucceed(() => [] as ReadonlyArray<string>),
    );

  const migrateLegacyPlugins = Effect.fn("PluginService.migrateLegacyPlugins")(
    function* (folder: PluginFolder) {
      if (folder.path !== folder.defaultPath) return folder;
      if (path.resolve(folder.path) === path.resolve(config.legacyPluginsDir)) return folder;
      const existing = yield* visibleEntries(folder.path);
      if (existing.length > 0) return folder;
      const legacy = yield* visibleEntries(config.legacyPluginsDir);
      if (legacy.length === 0) return folder;

      const failures: Array<string> = [];
      for (const entry of legacy) {
        const result = yield* fs
          .copy(path.join(config.legacyPluginsDir, entry), path.join(folder.path, entry))
          .pipe(Effect.exit);
        if (result._tag === "Failure") failures.push(entry);
      }
      if (failures.length === 0) return folder;
      return {
        ...folder,
        error: appendError(
          folder.error,
          `Some plugins could not be copied from the old folder ${config.legacyPluginsDir}: ${failures.join(", ")}. The old folder was left untouched.`,
        ),
      };
    },
  );

  const resolveFolder = Effect.fn("PluginService.resolveFolder")(function* () {
    const configuredPath = yield* settingsService.getSettings.pipe(
      Effect.map((settings) => settings.pluginsDirectory.trim()),
      Effect.orElseSucceed(() => ""),
    );
    let effectivePath = config.pluginsDir;
    let error: string | null = null;
    let isDefault = true;

    if (configuredPath.length > 0) {
      const expanded = expandHomePath(configuredPath, NodeOS.homedir());
      const resolved = path.resolve(expanded);
      if (!path.isAbsolute(expanded) || isFilesystemRoot(resolved, path)) {
        error = `Plugins folder "${configuredPath}" must be an absolute folder, not a filesystem root. Using the default folder instead.`;
      } else {
        const ready = yield* fs
          .makeDirectory(resolved, { recursive: true })
          .pipe(Effect.as(true), Effect.orElseSucceed(() => false));
        if (ready) {
          effectivePath = resolved;
          isDefault = resolved === config.pluginsDir;
        } else {
          error = `Could not open plugins folder "${resolved}". Choose a writable folder or reset to the default. Using the default folder instead.`;
        }
      }
    }

    const defaultReady = yield* fs
      .makeDirectory(effectivePath, { recursive: true })
      .pipe(Effect.as(true), Effect.orElseSucceed(() => false));
    if (!defaultReady) {
      error = appendError(
        error,
        `Could not create or open the plugins folder "${effectivePath}". Check its permissions.`,
      );
    }

    const folder: PluginFolder = {
      path: effectivePath,
      defaultPath: config.pluginsDir,
      configuredPath,
      isDefault,
      error,
    };
    return yield* migrateLegacyPlugins(folder);
  });

  const readState = Effect.fn("PluginService.readState")(function* () {
    const raw = yield* fs.readFileString(statePath).pipe(Effect.orElseSucceed(() => ""));
    if (raw.trim() === "") return emptyState;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("plugins" in parsed) ||
        typeof parsed.plugins !== "object" ||
        parsed.plugins === null
      ) {
        return emptyState;
      }
      const plugins: Record<string, StoredPlugin> = {};
      for (const [id, value] of Object.entries(parsed.plugins)) {
        if (typeof value !== "object" || value === null) continue;
        const stored = value as Partial<StoredPlugin>;
        plugins[id] = {
          enabled: stored.enabled === true,
          settings:
            typeof stored.settings === "object" && stored.settings !== null
              ? (stored.settings as Record<string, unknown>)
              : {},
          consentedVersion:
            typeof stored.consentedVersion === "string" ? stored.consentedVersion : null,
          consentedCapabilities: Array.isArray(stored.consentedCapabilities)
            ? stored.consentedCapabilities.filter(
                (item): item is string => typeof item === "string",
              )
            : [],
          hiddenSettingsPages: Array.isArray(stored.hiddenSettingsPages)
            ? stored.hiddenSettingsPages.filter((item): item is string => typeof item === "string")
            : [],
        };
      }
      return { schemaVersion: 1 as const, plugins };
    } catch {
      return emptyState;
    }
  });

  const writeState = Effect.fn("PluginService.writeState")(function* (state: StoredState) {
    yield* fs
      .writeFileString(statePath, JSON.stringify(state, null, 2))
      .pipe(Effect.catch(() => Effect.logWarning("Could not save plugin state.")));
  });

  const readManifest = Effect.fn("PluginService.readManifest")(function* (
    folderPath: string,
    id: string,
  ) {
    const manifestPath = path.join(folderPath, id, "t3-plugin.json");
    const raw = yield* fs.readFileString(manifestPath);
    const json = yield* Effect.try({
      try: () => JSON.parse(raw) as unknown,
      catch: () => new Error("Invalid plugin manifest JSON."),
    });
    return parseManifest(json);
  });

  const listWithFolder = Effect.fn("PluginService.list")(function* () {
    const folder = yield* resolveFolder();
    const [state, entries] = yield* Effect.all([
      readState(),
      fs
        .readDirectory(folder.path)
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>)),
    ]);
    // The plugins folder is a plain folder users open in Finder; dotfiles and loose files are not plugins.
    const names = yield* Effect.forEach(
      entries.filter((entry) => !entry.startsWith(".")),
      (entry) =>
        fs.stat(path.join(folder.path, entry)).pipe(
          Effect.map((stat) => (stat.type === "Directory" ? entry : null)),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: "unbounded" },
    );
    const ids = names.filter((name): name is string => name !== null);
    const plugins = yield* Effect.forEach(
      ids,
      Effect.fn("PluginService.pluginSummary")(function* (id): Effect.fn.Return<PluginSummary> {
        const stored = state.plugins[id] ?? emptyPlugin();
        const parsed = yield* readManifest(folder.path, id).pipe(
          Effect.orElseSucceed(() => ({ _tag: "error" as const, message: "Unreadable manifest." })),
        );
        if (parsed._tag === "error") {
          return {
            id,
            manifest: {},
            enabled: false,
            status: "invalid",
            issues: [parsed.message],
            consentedVersion: stored.consentedVersion,
            consentedCapabilities:
              stored.consentedCapabilities as PluginSummary["consentedCapabilities"],
            settings: {},
            hiddenSettingsPages: [...stored.hiddenSettingsPages],
            iconUrl: null,
          };
        }
        const manifest: PluginManifest = parsed.manifest;
        const issues = [...validateManifestIssues(manifest)];
        const hasConsent =
          stored.consentedVersion === manifest.version &&
          manifest.capabilities.every((capability) =>
            (stored.consentedCapabilities as ReadonlyArray<string>).includes(capability),
          );
        const status =
          issues.length > 0 ? "invalid" : hasConsent || !stored.enabled ? "ok" : "needs-consent";
        return {
          id,
          manifest,
          enabled: stored.enabled && status === "ok",
          status,
          issues,
          consentedVersion: stored.consentedVersion,
          consentedCapabilities:
            stored.consentedCapabilities as PluginSummary["consentedCapabilities"],
          settings: resolveSettings(manifest, stored.settings),
          hiddenSettingsPages: [...stored.hiddenSettingsPages],
          iconUrl: null,
        };
      }),
      { concurrency: "unbounded" },
    );
    return {
      plugins: plugins
        .filter((plugin) => typeof plugin.id === "string")
        .toSorted((left, right) => left.id.localeCompare(right.id)),
      folder,
    };
  });

  const create = Effect.fn("PluginService.create")(function* (rawName: string) {
    const displayName = rawName.trim() || "My plugin";
    const folder = yield* resolveFolder();
    const entries = yield* fs
      .readDirectory(folder.path)
      .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
    const baseId = pluginSlug(displayName);
    let id = baseId;
    for (let suffix = 2; entries.includes(id); suffix += 1) {
      id = `${baseId}-${suffix}`;
    }
    const pluginDir = path.join(folder.path, id);
    const created = yield* fs
      .makeDirectory(pluginDir, { recursive: true })
      .pipe(Effect.as(true), Effect.orElseSucceed(() => false));
    if (!created) {
      const list = yield* listWithFolder();
      return {
        pluginId: null,
        error: `Could not create the plugin folder in ${folder.path}. Check its permissions.`,
        list,
      } satisfies PluginCreateResult;
    }
    const manifest = starterPluginManifest({ id, name: displayName });
    const written = yield* fs
      .writeFileString(
        path.join(pluginDir, "t3-plugin.json"),
        `${JSON.stringify(manifest, null, 2)}\n`,
      )
      .pipe(Effect.as(true), Effect.orElseSucceed(() => false));
    if (!written) {
      yield* fs.remove(pluginDir, { recursive: true }).pipe(Effect.ignore);
      const list = yield* listWithFolder();
      return {
        pluginId: null,
        error: `Could not write the starter manifest in ${pluginDir}.`,
        list,
      } satisfies PluginCreateResult;
    }
    return { pluginId: id, error: null, list: yield* listWithFolder() };
  });

  const mutate = Effect.fn("PluginService.mutate")(function* (
    id: string,
    update: (stored: StoredPlugin, manifest: PluginManifest | null) => StoredPlugin,
  ) {
    const folder = yield* resolveFolder();
    const state = yield* readState();
    const parsed = yield* readManifest(folder.path, id).pipe(
      Effect.orElseSucceed(() => null as ReturnType<typeof parseManifest> | null),
    );
    const manifest = parsed !== null && parsed._tag === "ok" ? parsed.manifest : null;
    const current = state.plugins[id] ?? emptyPlugin();
    const next: StoredState = {
      ...state,
      plugins: { ...state.plugins, [id]: update(current, manifest) },
    };
    yield* writeState(next);
    return yield* listWithFolder();
  });

  return {
    list: listWithFolder,
    reload: listWithFolder,
    setEnabled: (id, enabled) =>
      mutate(id, (stored, manifest) => ({
        ...stored,
        enabled,
        consentedVersion: enabled && manifest !== null ? manifest.version : stored.consentedVersion,
        consentedCapabilities:
          enabled && manifest !== null ? [...manifest.capabilities] : stored.consentedCapabilities,
      })),
    updateSettings: (id, settings) =>
      mutate(id, (stored, manifest) => ({
        ...stored,
        settings: manifest === null ? stored.settings : resolveSettings(manifest, settings),
      })),
    setPageVisible: (id, pageId, visible) =>
      mutate(id, (stored) => ({
        ...stored,
        hiddenSettingsPages: visible
          ? stored.hiddenSettingsPages.filter((entry) => entry !== pageId)
          : [...new Set([...stored.hiddenSettingsPages, pageId])],
      })),
    create,
  };
});
