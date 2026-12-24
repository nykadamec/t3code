import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-react";
import { useEffect } from "react";

import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import type { SettingsPath } from "./settingsSearch";

const SEEN_STORAGE_KEY = "t3code:settings-feature-notices-seen";
const SeenVersions = Schema.Record(Schema.String, Schema.Number);
const EMPTY_SEEN: Record<string, number> = {};

export type SettingsFeatureBadgeKind = "new" | "updated";

export interface SettingsFeatureNotice {
  readonly id: string;
  readonly path: SettingsPath;
  /** Bump to show an Updated badge to everyone who already viewed the previous version. */
  readonly version: number;
}

/** Features worth pointing out in the Settings sidebar until the user opens their page. */
export const SETTINGS_FEATURE_NOTICES: ReadonlyArray<SettingsFeatureNotice> = [
  { id: "voice-bots-live-voice", path: "/settings/voice", version: 1 },
  { id: "plugins-folder-create", path: "/settings/plugins", version: 1 },
];

export const SETTINGS_FEATURE_BADGE_LABELS: Readonly<
  Record<SettingsFeatureBadgeKind, string | Msg>
> = {
  new: msg({ context: "settings navigation badge" })`New`,
  updated: msg({ context: "settings navigation badge" })`Updated`,
};

export function settingsFeatureBadge(
  notice: SettingsFeatureNotice,
  seen: Readonly<Record<string, number>>,
): SettingsFeatureBadgeKind | null {
  const seenVersion = seen[notice.id];
  if (seenVersion === undefined) return "new";
  return seenVersion < notice.version ? "updated" : null;
}

export function settingsFeatureNoticeForPath(path: string): SettingsFeatureNotice | null {
  return SETTINGS_FEATURE_NOTICES.find((notice) => notice.path === path) ?? null;
}

export function resolveSettingsFeatureBadges(
  seen: Readonly<Record<string, number>>,
  activePath: string,
): ReadonlyMap<SettingsPath, { readonly kind: SettingsFeatureBadgeKind; readonly notice: SettingsFeatureNotice }> {
  const badges = new Map<
    SettingsPath,
    { readonly kind: SettingsFeatureBadgeKind; readonly notice: SettingsFeatureNotice }
  >();
  for (const notice of SETTINGS_FEATURE_NOTICES) {
    if (notice.path === activePath) continue;
    const kind = settingsFeatureBadge(notice, seen);
    if (kind !== null) badges.set(notice.path, { kind, notice });
  }
  return badges;
}

/**
 * Tracks which Settings pages have unseen feature notices. Opening a page records the current
 * notice version in local storage; other tabs pick it up through the storage change event.
 */
export function useSettingsFeatureBadges(activePath: string) {
  const [seen] = useLocalStorage(SEEN_STORAGE_KEY, EMPTY_SEEN, SeenVersions);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the viewed feature notice after route navigation
  useEffect(() => {
    const notice = settingsFeatureNoticeForPath(activePath);
    if (notice === null) return;
    if ((seen[notice.id] ?? 0) >= notice.version) return;
    writeLocalStorageValue(
      SEEN_STORAGE_KEY,
      (current) => ({
        ...current,
        [notice.id]: Math.max(current[notice.id] ?? 0, notice.version),
      }),
      EMPTY_SEEN,
      SeenVersions,
    );
  }, [activePath, seen]);

  return resolveSettingsFeatureBadges(seen, activePath);
}
