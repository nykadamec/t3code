import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useGT } from "gt-react";
import { LoaderCircleIcon } from "lucide-react";
import { useMemo } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useRunningSubagentShells } from "../../state/entities";
import { cn } from "~/lib/utils";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import * as Schema from "effect/Schema";

const RUNNING_SUBAGENTS_EXPANDED_KEY = "t3code:sidebar-running-subagents-expanded";

interface RunningSubagentGroup {
  readonly key: string;
  readonly label: string;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
}

function projectMemberKey(environmentId: string, projectId: string): string {
  return `${environmentId}:${projectId}`;
}

function buildRunningSubagentGroups(
  groups: ReadonlyArray<SidebarProjectSnapshot>,
  shells: ReadonlyArray<EnvironmentThreadShell>,
): ReadonlyArray<RunningSubagentGroup> {
  if (shells.length === 0) return [];
  const groupByMemberKey = new Map<string, SidebarProjectSnapshot>();
  for (const group of groups) {
    for (const member of group.memberProjects) {
      groupByMemberKey.set(projectMemberKey(member.environmentId, member.id), group);
    }
  }
  const shellsByGroupKey = new Map<string, EnvironmentThreadShell[]>();
  const groupLabelByKey = new Map<string, string>();
  for (const group of groups) groupLabelByKey.set(group.projectKey, group.displayName);
  for (const shell of shells) {
    const group = groupByMemberKey.get(projectMemberKey(shell.environmentId, shell.projectId));
    const key = group?.projectKey ?? `project:${shell.environmentId}:${shell.projectId}`;
    const list = shellsByGroupKey.get(key);
    if (list) list.push(shell);
    else shellsByGroupKey.set(key, [shell]);
  }
  const ordered: RunningSubagentGroup[] = [];
  for (const group of groups) {
    const members = shellsByGroupKey.get(group.projectKey);
    if (!members || members.length === 0) continue;
    shellsByGroupKey.delete(group.projectKey);
    ordered.push({
      key: group.projectKey,
      label: group.displayName,
      shells: members.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    });
  }
  for (const [key, members] of shellsByGroupKey) {
    ordered.push({
      key,
      label: groupLabelByKey.get(key) ?? "",
      shells: members.sort((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
    });
  }
  return ordered;
}

function runningSubagentStatusLabel(shell: EnvironmentThreadShell): "waiting" | "working" {
  const status = shell.source.activityRunStatus ?? shell.source.status;
  return status === "waiting" || status === "queued" ? "waiting" : "working";
}

export function SidebarRunningSubagents(props: {
  readonly projectGroups: ReadonlyArray<SidebarProjectSnapshot>;
  readonly onOpenThread: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const shells = useRunningSubagentShells();
  const [expanded, setExpanded] = useLocalStorage(RUNNING_SUBAGENTS_EXPANDED_KEY, true, Schema.Boolean);
  const groups = useMemo(
    () => buildRunningSubagentGroups(props.projectGroups, shells),
    [props.projectGroups, shells],
  );
  if (groups.length === 0) return null;
  return (
    <section
      data-sidebar-running-subagents=""
      aria-label={gt`Running subagents`}
      className="mx-0.5 mb-1 border-b border-sidebar-border/50 pb-1"
    >
      <CollapsibleSectionHeader
        data-sidebar-row="running-subagents"
        data-testid="sidebar-running-subagents-toggle"
        expanded={expanded}
        tone="muted"
        accessory={<span className="font-normal tabular-nums">{shells.length}</span>}
        onClick={() => setExpanded((current) => !current)}
      >
        {gt`Running subagents`}
      </CollapsibleSectionHeader>
      {expanded ? (
        <ul className="flex flex-col gap-px pb-0.5" role="list">
          {groups.map((group) => (
            <li key={group.key} role="listitem" className="min-w-0">
              {group.label.length > 0 ? (
                <div className="flex h-6 items-center px-2 text-2xs font-medium text-sidebar-muted-foreground">
                  <span className="truncate">{group.label}</span>
                </div>
              ) : null}
              <ul className="flex flex-col gap-px" role="list">
                {group.shells.map((shell) => {
                  const statusLabel = runningSubagentStatusLabel(shell);
                  const title = shell.title.trim() || gt`Subagent`;
                  return (
                    <li key={shell.id} role="listitem" className="min-w-0">
                      <button
                        type="button"
                        data-sidebar-row={`running-subagent:${shell.environmentId}:${shell.id}`}
                        title={title}
                        onClick={() => props.onOpenThread(shell)}
                        className={cn(
                          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-md ps-3 pe-2 text-start text-sm text-sidebar-muted-foreground hover:bg-sidebar-row-hover hover:text-sidebar-foreground",
                        )}
                      >
                        <LoaderCircleIcon
                          aria-hidden
                          className={cn(
                            "size-3.5 shrink-0",
                            statusLabel === "waiting"
                              ? "text-amber-500"
                              : "animate-spin text-primary",
                          )}
                        />
                        <span className="min-w-0 flex-1 truncate">{title}</span>
                        <span className="shrink-0 text-2xs text-sidebar-muted-foreground/80">
                          {statusLabel === "waiting" ? gt`Waiting` : gt`Working`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
