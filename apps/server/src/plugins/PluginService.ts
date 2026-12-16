import type { PluginList, PluginSummary } from "@t3tools/contracts";
import { Effect } from "effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import {
  parseManifest,
  resolveSettings,
  validateManifestIssues,
  type PluginManifest,
} from "t3-plugins/registry";

import * as ServerConfig from "../config.ts";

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
}

export const make = Effect.fn("PluginService.make")(function* (): PluginService {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const statePath = path.join(config.stateDir, "plugins.json");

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

  const readManifest = Effect.fn("PluginService.readManifest")(function* (id: string) {
    const manifestPath = path.join(config.pluginsDir, id, "t3-plugin.json");
    const raw = yield* fs.readFileString(manifestPath);
    const json = yield* Effect.try({
      try: () => JSON.parse(raw) as unknown,
      catch: () => new Error("Invalid plugin manifest JSON."),
    });
    return parseManifest(json);
  });

  const list = Effect.fn("PluginService.list")(function* (): PluginList {
    const [state, entries] = yield* Effect.all([
      readState(),
      fs
        .readDirectory(config.pluginsDir)
        .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>)),
    ]);
    // The plugins folder is a plain folder users open in Finder; dotfiles and loose files are not plugins.
    const names = yield* Effect.forEach(
      entries.filter((entry) => !entry.startsWith(".")),
      (entry) =>
        fs.stat(path.join(config.pluginsDir, entry)).pipe(
          Effect.map((stat) => (stat.type === "Directory" ? entry : null)),
          Effect.orElseSucceed(() => null),
        ),
      { concurrency: "unbounded" },
    );
    const ids = names.filter((name): name is string => name !== null);
    const plugins = yield* Effect.forEach(
      ids,
      Effect.fn("PluginService.pluginSummary")(function* (id): PluginSummary {
        const stored = state.plugins[id] ?? emptyPlugin();
        const parsed = yield* readManifest(id).pipe(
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
    };
  });

  const mutate = Effect.fn("PluginService.mutate")(function* (
    id: string,
    update: (stored: StoredPlugin, manifest: PluginManifest | null) => StoredPlugin,
  ) {
    const state = yield* readState();
    const parsed = yield* readManifest(id).pipe(
      Effect.orElseSucceed(() => null as ReturnType<typeof parseManifest> | null),
    );
    const manifest = parsed !== null && parsed._tag === "ok" ? parsed.manifest : null;
    const current = state.plugins[id] ?? emptyPlugin();
    const next: StoredState = {
      ...state,
      plugins: { ...state.plugins, [id]: update(current, manifest) },
    };
    yield* writeState(next);
    return yield* list();
  });

  return {
    list,
    reload: list,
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
  };
});
