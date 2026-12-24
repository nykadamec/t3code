/** Running subagent threads grouped by project, shown above the thread list like on web. */
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { useRunningSubagentShells } from "../../state/entities";
import type { HomeProjectScope } from "../home/homeThreadList";

interface RunningSubagentGroup {
  readonly key: string;
  readonly label: string;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
}

function buildRunningSubagentGroups(
  scopes: ReadonlyArray<HomeProjectScope>,
  shells: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<RunningSubagentGroup> {
  if (shells.length === 0) return [];
  const scopeByProjectKey = new Map<string, HomeProjectScope>();
  for (const scope of scopes) {
    for (const projectRef of scope.projectRefs) {
      scopeByProjectKey.set(
        scopedProjectKey(projectRef.environmentId, projectRef.projectId),
        scope,
      );
    }
  }
  const shellsByScopeKey = new Map<string, EnvironmentThreadShell[]>();
  for (const shell of shells) {
    const scope = scopeByProjectKey.get(scopedProjectKey(shell.environmentId, shell.projectId));
    const key = scope?.key ?? `project:${shell.environmentId}:${shell.projectId}`;
    const members = shellsByScopeKey.get(key);
    if (members) members.push(shell);
    else shellsByScopeKey.set(key, [shell]);
  }
  const ordered: RunningSubagentGroup[] = [];
  for (const scope of scopes) {
    const members = shellsByScopeKey.get(scope.key);
    if (!members || members.length === 0) continue;
    shellsByScopeKey.delete(scope.key);
    ordered.push({
      key: scope.key,
      label: scope.title,
      shells: members.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    });
  }
  for (const [key, members] of shellsByScopeKey) {
    ordered.push({
      key,
      label: "",
      shells: members.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    });
  }
  return ordered;
}

function runningSubagentStatusLabel(shell: EnvironmentThreadShell): "waiting" | "working" {
  const status = shell.source.activityRunStatus ?? shell.source.status;
  return status === "waiting" || status === "queued" ? "waiting" : "working";
}

export function RunningSubagentsSection(props: {
  readonly projectScopes: ReadonlyArray<HomeProjectScope>;
  readonly onOpenThread: (shell: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const shells = useRunningSubagentShells();
  const [expanded, setExpanded] = useState(true);
  const groups = useMemo(
    () => buildRunningSubagentGroups(props.projectScopes, shells),
    [props.projectScopes, shells],
  );
  if (groups.length === 0) return null;
  return (
    <View className="border-b border-border-subtle pb-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Running subagents`}
        onPress={() => setExpanded((value) => !value)}
        className="flex-row items-center gap-2 px-3 py-2 active:opacity-70"
      >
        <SymbolView
          name={expanded ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-foreground-muted"
        />
        <Text
          className="min-w-0 flex-1 text-2xs font-t3-bold tracking-[0.8px] text-foreground-muted"
          numberOfLines={1}
        >
          {gt`Running subagents`}
        </Text>
        <Text className="text-2xs text-foreground-muted">{shells.length}</Text>
      </Pressable>
      {expanded
        ? groups.map((group) => (
            <View key={group.key}>
              {group.label.length > 0 ? (
                <Text
                  className="px-3 pb-0.5 pt-1 text-2xs font-t3-medium text-foreground-muted"
                  numberOfLines={1}
                >
                  {group.label}
                </Text>
              ) : null}
              {group.shells.map((shell) => {
                const statusLabel = runningSubagentStatusLabel(shell);
                const title = shell.title.trim() || gt`Subagent`;
                return (
                  <Pressable
                    key={shell.id}
                    accessibilityRole="button"
                    accessibilityLabel={title}
                    onPress={() => props.onOpenThread(shell)}
                    className="flex-row items-center gap-2 py-1.5 ps-6 pe-3 active:opacity-70"
                  >
                    {statusLabel === "waiting" ? (
                      <SymbolView
                        name="clock"
                        size={13}
                        tintColorClassName="accent-warning-foreground"
                      />
                    ) : (
                      <AppActivityIndicator size={12} colorClassName="accent-primary" />
                    )}
                    <Text className="min-w-0 flex-1 text-sm text-foreground-muted" numberOfLines={1}>
                      {title}
                    </Text>
                    <Text className="text-2xs text-foreground-muted">
                      {statusLabel === "waiting" ? gt`Waiting` : gt`Working`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))
        : null}
    </View>
  );
}
