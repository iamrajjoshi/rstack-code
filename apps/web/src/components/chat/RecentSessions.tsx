import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadActivityTimestamp } from "@t3tools/client-runtime/state/thread-sort";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type {
  EnvironmentMachineKind,
  ScopedProjectRef,
  ScopedThreadRef,
} from "@t3tools/contracts/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { GitBranchIcon } from "lucide-react";
import { memo, useEffect, useState, type MouseEvent as ReactMouseEvent } from "react";

import { contextMenuSourceOf } from "~/contextMenuSource";
import { useClientSettings } from "~/hooks/useSettings";
import { useSidebarProjectGroups } from "~/hooks/useSidebarProjectGroups";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useThreadActionMenu } from "~/hooks/useThreadActionMenu";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import {
  useDelegatedUnderParent,
  useProjects,
  useQuietThreadShells,
  useSubagentChildren,
  useSubagentDescendants,
} from "~/state/entities";
import {
  useConnectedEnvironmentIds,
  useEnvironmentIdentities,
  useEnvironmentMachines,
} from "~/state/environments";
import { buildThreadRouteParams } from "~/threadRoutes";
import { useUiStateStore } from "~/uiStateStore";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import { resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { prStatusIndicator, useLinkedThreadPullRequest } from "../ThreadStatusIndicators";
import { summarizeChildThreads } from "../sidebar/SidebarChildThreads.logic";
import { sidebarProviderEntriesAtom } from "../sidebar/sidebarProviderEntries";
import {
  CoordinatorMarker,
  RelativeTimeLabel,
  SidebarProviderStack,
  type SidebarProviderEntry,
} from "../sidebar/SidebarThreadRow";
import {
  SIDEBAR_THREAD_STATUS_COLOR,
  useChildThreadRollupSummary,
  useSidebarThreadStatusLabels,
} from "../sidebar/sidebarThreadStatus";
import { canShareWithGuestAtom } from "./guestShareAvailability";
import { RECENT_SESSIONS_PAGE_SIZE, selectRecentSessions } from "./RecentSessions.logic";

const EMPTY_PROVIDER_ENTRIES: ReadonlyMap<string, SidebarProviderEntry> = new Map();

type RowContextMenu = (
  threadRef: ScopedThreadRef,
  position: { x: number; y: number },
  source: ContextMenuSource,
) => void;

interface MenuRequest {
  readonly id: number;
  readonly threadRef: ScopedThreadRef;
  readonly position: { x: number; y: number };
  readonly source: ContextMenuSource;
}

/** Recently active threads under the new-thread composer; renders nothing when there are none. */
export function RecentSessions(props: { readonly activeProjectRef: ScopedProjectRef | null }) {
  const gt = useGT();
  const enabled = useClientSettings((settings) => settings.recentSessionsOnNewThread);
  // Held through streaming ticks, as the sidebar reads them, so a running turn never re-renders the list.
  const threads = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const projectGroups = useSidebarProjectGroups();
  const environments = useEnvironmentIdentities();
  const connectedEnvironmentIds = useConnectedEnvironmentIds();
  const environmentMachineById = useEnvironmentMachines();
  const providerEntriesByEnvironment = useAtomValue(sidebarProviderEntriesAtom);
  const navigate = useNavigate();
  const [limit, setLimit] = useState(RECENT_SESSIONS_PAGE_SIZE);
  const [menuRequest, setMenuRequest] = useState<MenuRequest | null>(null);

  const { activeProjectRef } = props;
  const activeGroup =
    activeProjectRef === null
      ? null
      : (projectGroups.find((group) =>
          group.memberProjectRefs.some(
            (ref) =>
              ref.environmentId === activeProjectRef.environmentId &&
              ref.projectId === activeProjectRef.projectId,
          ),
        ) ?? null);
  const { projectThreads, otherThreads, hasMore } = selectRecentSessions({
    threads,
    delegatedUnderParent,
    currentProjectKeys:
      activeGroup === null
        ? null
        : new Set(
            activeGroup.memberProjectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`),
          ),
    limit,
  });

  const openThread = useStableCallback((threadRef: ScopedThreadRef) => {
    void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(threadRef) });
  });
  const openContextMenu = useStableCallback<Parameters<RowContextMenu>, void>(
    (threadRef, position, source) =>
      setMenuRequest((previous) => ({ id: (previous?.id ?? 0) + 1, threadRef, position, source })),
  );

  if (!enabled || (projectThreads.length === 0 && otherThreads.length === 0)) return null;

  const projectDisplayNameByKey = new Map(
    projectGroups.flatMap((group) =>
      group.memberProjects.map(
        (project) => [`${project.environmentId}:${project.id}`, group.displayName] as const,
      ),
    ),
  );
  const environmentLabelById = new Map(
    environments.map((environment) => [environment.environmentId, environment.label] as const),
  );
  const showEnvironments = connectedEnvironmentIds.length > 1;
  const renderRows = (rows: ReadonlyArray<EnvironmentThreadShell>) => (
    <ul className="divide-y divide-border/60">
      {rows.map((thread) => (
        <RecentSessionRow
          key={scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))}
          thread={thread}
          projectName={
            projectDisplayNameByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null
          }
          environmentLabel={
            showEnvironments ? (environmentLabelById.get(thread.environmentId) ?? null) : null
          }
          environmentMachine={environmentMachineById.get(thread.environmentId) ?? "server"}
          providerEntryByInstanceId={
            providerEntriesByEnvironment.get(thread.environmentId) ?? EMPTY_PROVIDER_ENTRIES
          }
          onOpen={openThread}
          onContextMenu={openContextMenu}
        />
      ))}
    </ul>
  );
  const grouped = projectThreads.length > 0 && otherThreads.length > 0;
  const subheadClassName = "px-2 pt-3 pb-1 text-xs text-muted-foreground";
  const menuThread =
    menuRequest === null
      ? null
      : (threads.find(
          (thread) =>
            thread.environmentId === menuRequest.threadRef.environmentId &&
            thread.id === menuRequest.threadRef.threadId,
        ) ?? null);
  const menuProject =
    menuThread === null
      ? null
      : (projects.find(
          (project) =>
            project.environmentId === menuThread.environmentId &&
            project.id === menuThread.projectId,
        ) ?? null);

  return (
    <section
      data-recent-sessions=""
      aria-label={gt`Recent threads`}
      className="chat-composer-lane pointer-events-auto w-full pb-6"
    >
      <div className="mx-auto w-full max-w-(--chat-content-max-width)">
        <h2 className="px-2 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {gt({ context: "heading: recently active threads" })`Recent`}
        </h2>
        {grouped ? (
          <>
            <h3 className={subheadClassName}>{activeGroup?.displayName}</h3>
            {renderRows(projectThreads)}
            <h3 className={subheadClassName}>{gt`Other projects`}</h3>
            {renderRows(otherThreads)}
          </>
        ) : (
          renderRows(projectThreads.length > 0 ? projectThreads : otherThreads)
        )}
        {hasMore ? (
          <button
            type="button"
            onClick={() => setLimit((current) => current + RECENT_SESSIONS_PAGE_SIZE)}
            className="mt-1 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            {gt({ context: "recent threads list" })`Show more`}
          </button>
        ) : null}
      </div>
      {menuRequest === null ? null : (
        <RecentSessionMenu
          key={menuRequest.id}
          request={menuRequest}
          projectCwd={menuThread?.worktreePath ?? menuProject?.workspaceRoot ?? null}
        />
      )}
    </section>
  );
}

/** The thread's own context menu; stays mounted after opening so a chosen action can finish. */
function RecentSessionMenu(props: {
  readonly request: MenuRequest;
  readonly projectCwd: string | null;
}) {
  const { request } = props;
  const canShareWithGuest = useAtomValue(canShareWithGuestAtom(request.threadRef.environmentId));
  const { openMenu } = useThreadActionMenu({
    threadRef: request.threadRef,
    projectCwd: props.projectCwd,
    canShareWithGuest,
  });
  const open = useStableCallback(() => openMenu(request.position, request.source));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- shows the native menu once for the right-click that mounted this host
  useEffect(() => {
    open();
  }, [open]);
  return null;
}

const RecentSessionRow = memo(function RecentSessionRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly projectName: string | null;
  readonly environmentLabel: string | null;
  readonly environmentMachine: EnvironmentMachineKind;
  readonly providerEntryByInstanceId: ReadonlyMap<string, SidebarProviderEntry>;
  readonly onOpen: (threadRef: ScopedThreadRef) => void;
  readonly onContextMenu: RowContextMenu;
}) {
  const statusLabels = useSidebarThreadStatusLabels();
  const messages = useMessages();
  const { thread } = props;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const threadKey = scopedThreadKey(threadRef);
  const localLastVisitedAt = useUiStateStore((state) => state.threadLastVisitedAtById[threadKey]);
  // Only what the shell carries, as on a subagent row: no pull request read starts from here.
  const linkedPullRequest = useLinkedThreadPullRequest(
    thread.environmentId,
    thread.linkedPullRequest,
    false,
    thread.pullRequests,
    thread.branchPullRequest,
  );
  const prStatus = prStatusIndicator(
    linkedPullRequest?.pr ?? null,
    linkedPullRequest?.sourceControlProvider,
    messages,
  );
  const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localLastVisitedAt);
  const status = resolveThreadListRowStatus({ ...thread, lastVisitedAt });
  const isUnread = status === "ready" && hasUnseenCompletion({ ...thread, lastVisitedAt });
  const showsStatus = status !== "ready" || isUnread;
  const statusLabel = statusLabels[status];
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    props.onContextMenu(
      threadRef,
      { x: event.clientX, y: event.clientY },
      contextMenuSourceOf(event),
    );
  };
  return (
    <li>
      <button
        type="button"
        aria-label={showsStatus ? `${thread.title}, ${statusLabel}` : thread.title}
        onClick={() => props.onOpen(threadRef)}
        onContextMenu={handleContextMenu}
        className="flex min-h-12 w-full cursor-pointer items-center gap-3 px-2 py-2 text-left outline-none select-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            {thread.coordinator ? <CoordinatorMarker /> : null}
            <span dir="auto" className="min-w-0 truncate text-sm text-foreground">
              {thread.title}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            {props.projectName ? (
              <span className="min-w-0 shrink truncate">{props.projectName}</span>
            ) : null}
            {props.environmentLabel !== null ? (
              <span className="inline-flex min-w-0 shrink items-center gap-1">
                <EnvironmentMachineIcon
                  aria-hidden
                  kind={props.environmentMachine}
                  className="size-3.5 shrink-0 text-icon-muted"
                />
                <span className="min-w-0 truncate">{props.environmentLabel}</span>
              </span>
            ) : null}
            {prStatus ? (
              <span
                className={cn("inline-flex shrink-0 items-center gap-0.5", prStatus.colorClass)}
              >
                <prStatus.Icon aria-hidden className="size-3" />
                <span className="tabular-nums">#{linkedPullRequest?.pr?.number}</span>
              </span>
            ) : thread.branch ? (
              <span className="inline-flex max-w-[40%] min-w-0 items-center gap-0.5">
                <GitBranchIcon aria-hidden className="size-3 shrink-0" />
                <span className="min-w-0 truncate">{thread.branch}</span>
              </span>
            ) : null}
            {thread.coordinator ? <CoordinatorRollup threadRef={threadRef} /> : null}
          </span>
        </span>
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            showsStatus
              ? isUnread
                ? "text-success-foreground"
                : SIDEBAR_THREAD_STATUS_COLOR[status]
              : "text-muted-foreground",
          )}
        >
          {showsStatus ? statusLabel : <IdleLabel thread={thread} />}
        </span>
        <SidebarProviderStack
          thread={thread}
          providerEntryByInstanceId={props.providerEntryByInstanceId}
        />
      </button>
    </li>
  );
});

function CoordinatorRollup(props: { readonly threadRef: ScopedThreadRef }) {
  const children = useSubagentChildren(props.threadRef);
  const descendants = useSubagentDescendants(props.threadRef);
  const { rollup } = summarizeChildThreads(children, descendants);
  const summary = useChildThreadRollupSummary(rollup);
  if (summary === "") return null;
  return (
    <span
      className={cn("min-w-0 truncate tabular-nums", rollup.input > 0 && "text-warning-foreground")}
    >
      {summary}
    </span>
  );
}

// Ticks each minute on its own, so only this label re-renders as time passes.
function IdleLabel(props: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  if (effectiveSnoozed(props.thread, { now: `${nowMinute}:00.000Z` })) {
    return gt({ context: "thread status" })`Snoozed`;
  }
  return <RelativeTimeLabel timestamp={resolveThreadActivityTimestamp(props.thread)} />;
}
