import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { BoardThreadDetail, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { part, plural, T, useGT } from "gt-react";
import { ExternalLinkIcon, InboxIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { browserReachesEnvironmentLoopback } from "../../browser/browserTargetResolver";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useRenderedAppearance } from "../../hooks/useTheme";
import { m } from "../../i18n/messages";
import { isEditableFocused } from "../../lib/editableFocus";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { readProjects, readThreadShell } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { boardUrlWithTheme } from "../board/boardEntry.logic";
import { useBoardEnvironments } from "../board/useBoardEntry";
import { resolveSnoozePresets } from "../Sidebar.snooze";
import { getMainAppThreadTarget } from "../sidebar/mainAppLocation";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Kbd } from "../ui/kbd";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import WorkflowThreadPane, { useOpenThreadPage } from "../workflows/WorkflowThreadPane";
import {
  nextTriageKey,
  TRIAGE_GROUPS,
  type TriageBoardItem,
  type TriageEntry,
  type TriageGroup,
} from "./triage.logic";
import { useTriageReason } from "./TriageReason";
import { useTriageLists } from "./useTriageLists";

const threadRefOf = (entry: Extract<TriageEntry, { kind: "thread" }>): ScopedThreadRef =>
  scopeThreadRef(entry.thread.environmentId, entry.thread.id);

/** The rstack-code thread a board item came from, when this client has it. */
const boardThreadRef = (item: TriageBoardItem): ScopedThreadRef | null =>
  item.thread === null
    ? null
    : scopeThreadRef(item.thread.environmentId as EnvironmentId, item.thread.threadId);

export function TriagePage() {
  const gt = useGT();
  const search = useSearch({ from: "/_chat/board" });
  const navigate = useNavigate();
  const openThreadPage = useOpenThreadPage();
  const { settleThread, snoozeThread } = useThreadActions();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const requested =
    search.triageItem ??
    (search.boardServer !== undefined && search.boardThread !== undefined
      ? `${search.boardServer}:${search.boardThread}`
      : null);
  const [selection, setSelection] = useState<{
    readonly key: string;
    readonly group: TriageGroup;
  } | null>(null);
  const [parkedOpen, setParkedOpen] = useState(false);
  const lists = useTriageLists(selection);
  const ordered = TRIAGE_GROUPS.flatMap((group) =>
    group === "parked" && !parkedOpen ? [] : lists[group],
  );
  const selectedKey = selection?.key ?? requested ?? lists.needsYou[0]?.key ?? null;
  const selected = ordered.find((entry) => entry.key === selectedKey) ?? null;

  const select = (key: string | null) => {
    const entry = ordered.find((candidate) => candidate.key === key);
    setSelection(entry === undefined ? null : { key: entry.key, group: entry.group });
    // Keys stay with the list after acting, rather than with a pane that just went away.
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(
        `[data-triage-key="${CSS.escape(key ?? "")}"]`,
      );
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    });
    if (search.triageItem !== undefined || search.boardThread !== undefined) {
      void navigate({ to: "/board", search: {}, replace: true });
    }
  };
  // The list without the entry just acted on, so the next one is the one that moves up.
  const advance = (from: string) =>
    select(
      nextTriageKey(
        ordered.map((entry) => entry.key),
        from,
      ) ?? null,
    );

  const settle = async (entry: TriageEntry) => {
    if (entry.kind !== "thread") return;
    advance(entry.key);
    const result = await settleThread(threadRefOf(entry));
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not settle the thread`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
    }
  };
  const snooze = async (entry: TriageEntry) => {
    if (entry.kind !== "thread") return;
    const preset = resolveSnoozePresets(new Date(), timestampFormat, entry.thread.environmentId)[0];
    if (preset === undefined) return;
    advance(entry.key);
    const result = await snoozeThread(threadRefOf(entry), preset.snoozedUntil);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Could not snooze the thread`,
        description: thrownErrorMessage(squashAtomCommandFailure(result), m) ?? undefined,
      });
    }
  };
  const openEntry = (entry: TriageEntry) => {
    const ref = entry.kind === "thread" ? threadRefOf(entry) : boardThreadRef(entry.item);
    if (ref !== null) openThreadPage(ref);
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableFocused(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === "j" || key === "k") {
      event.preventDefault();
      const next =
        selectedKey === null
          ? (ordered[0]?.key ?? null)
          : nextTriageKey(
              ordered.map((entry) => entry.key),
              selectedKey,
              key === "j" ? 1 : -1,
            );
      if (next !== null) select(next);
      return;
    }
    if (selected === null) return;
    if (key === "enter") {
      event.preventDefault();
      openEntry(selected);
    } else if (key === "e") {
      event.preventDefault();
      void settle(selected);
    } else if (key === "s") {
      event.preventDefault();
      void snooze(selected);
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the page's J/K/Enter/E/S keys on the document, which no element owns
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  const groupLabel: Record<TriageGroup, string> = {
    needsYou: gt({ context: "triage group: waiting on the user" })`Needs you`,
    review: gt({ context: "triage group: finished threads not yet looked at" })`Ready to review`,
    tasks: gt({ context: "triage group: board tasks nobody has started" })`Tasks`,
    working: gt({ context: "triage group: threads at work" })`Working`,
    parked: gt({ context: "triage group: threads idle and already seen" })`Parked`,
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Triage breadcrumb`}>
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                <T context="page title: everything waiting on the user">Triage</T>
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {lists.needsYou.length === 0
              ? gt`Nothing needs you`
              : gt({
                  context: "threads and board questions waiting on you",
                })`${plural({ count: lists.needsYou.length }, { one: part`${{ count: lists.needsYou.length }} needs you`, other: part`${{ count: lists.needsYou.length }} need you` })}`}
          </span>
          <TriageKeyHints />
          <OpenBoardButton />
        </WorkspacePageHeader>
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label={gt`Triage list`}
            className="flex w-80 shrink-0 flex-col overflow-y-auto border-r border-border px-2 py-2"
          >
            {TRIAGE_GROUPS.map((group) =>
              lists[group].length === 0 && group !== "needsYou" ? null : (
                <section key={group} className="mb-2">
                  <CollapsibleSectionHeader
                    expanded={group !== "parked" || parkedOpen}
                    tone={group === "needsYou" ? "emphasized" : "muted"}
                    onClick={() =>
                      group === "parked" ? setParkedOpen((open) => !open) : undefined
                    }
                    accessory={
                      <span className="font-normal tabular-nums">{lists[group].length}</span>
                    }
                  >
                    {groupLabel[group]}
                  </CollapsibleSectionHeader>
                  {group === "needsYou" && lists.needsYou.length === 0 ? (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      <T>You're caught up.</T>
                    </p>
                  ) : null}
                  {group === "parked" && !parkedOpen ? null : (
                    <ul className="flex flex-col gap-px">
                      {lists[group].map((entry) => (
                        <TriageRow
                          key={entry.key}
                          entry={entry}
                          selected={entry.key === selectedKey}
                          when={formatDayAwareTimestamp(entry.since, timestampFormat)}
                          onSelect={() => select(entry.key)}
                        />
                      ))}
                    </ul>
                  )}
                </section>
              ),
            )}
          </nav>
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {selected === null ? (
              <Empty>
                <EmptyMedia variant="icon">
                  <InboxIcon />
                </EmptyMedia>
                <EmptyHeader>
                  <EmptyTitle>
                    <T>Pick something to triage</T>
                  </EmptyTitle>
                  <EmptyDescription>
                    <T>Approvals, questions, failures and board questions collect here.</T>
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <TriageDetail
                key={selected.key}
                entry={selected}
                onOpen={() => openEntry(selected)}
                onSettle={() => void settle(selected)}
                onSnooze={() => void snooze(selected)}
                onResolved={() => advance(selected.key)}
              />
            )}
          </main>
        </div>
      </div>
    </SidebarInset>
  );
}

function TriageKeyHints() {
  return (
    <span className="hidden items-center gap-1 text-2xs text-muted-foreground lg:flex">
      <Kbd>J</Kbd>
      <Kbd>K</Kbd>
      <T context="keyboard hint: J and K move through the list">move</T>
      <Kbd className="ms-2">E</Kbd>
      <T context="keyboard hint: E settles the thread">settle</T>
      <Kbd className="ms-2">S</Kbd>
      <T context="keyboard hint: S snoozes the thread">snooze</T>
    </span>
  );
}

/** The board's own page, for its channels and feed, when this client can reach it. */
function OpenBoardButton() {
  const gt = useGT();
  const appearance = useRenderedAppearance();
  const environmentId = useBoardEnvironments().find((environment) =>
    browserReachesEnvironmentLoopback(environment.environmentId),
  )?.environmentId;
  const canOpen = useAtomValue(serverEnvironment.boardOpen.permissionAtom(environmentId ?? null));
  const runOpen = useAtomCommand(serverEnvironment.boardOpen);
  if (environmentId === undefined || !canOpen) return null;
  return (
    <div className="[-webkit-app-region:no-drag]" data-workspace-titlebar-controls>
      <Button
        variant="ghost"
        size="xs"
        onClick={() =>
          void runOpen({ environmentId, input: {} }).then((result) => {
            if (result._tag !== "Success") return;
            const url = boardUrlWithTheme(result.value.url, appearance);
            const api = readLocalApi();
            if (api) void api.shell.openExternal(url);
            else window.open(url, "_blank", "noopener");
          })
        }
      >
        <ExternalLinkIcon />
        {gt({ context: "button: open rstack-board's own page in the browser" })`Open board`}
      </Button>
    </div>
  );
}

function TriageRow(props: {
  readonly entry: TriageEntry;
  readonly selected: boolean;
  readonly when: string;
  readonly onSelect: () => void;
}) {
  const reason = useTriageReason();
  const { entry } = props;
  const title = entry.kind === "thread" ? entry.thread.title : entry.item.title;
  const detail = entry.kind === "thread" ? reason(entry) : entry.item.channel;
  return (
    <li className="list-none">
      <button
        type="button"
        data-triage-key={entry.key}
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onSelect}
        className={cn(
          "flex w-full cursor-pointer flex-col gap-0.5 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          props.selected ? "bg-accent" : "hover:bg-accent/60",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {entry.group === "needsYou" ? (
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
          ) : null}
          <span className="min-w-0 flex-1 truncate text-sm">{title}</span>
        </span>
        <span className="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {entry.kind === "board" ? `${reason(entry)} · ${detail}` : detail}
          </span>
          <span className="shrink-0 tabular-nums">{props.when}</span>
        </span>
      </button>
    </li>
  );
}

function TriageDetail(props: {
  readonly entry: TriageEntry;
  readonly onOpen: () => void;
  readonly onSettle: () => void;
  readonly onSnooze: () => void;
  readonly onResolved: () => void;
}) {
  const gt = useGT();
  const reason = useTriageReason();
  const { entry } = props;
  const board = entry.kind === "thread" ? entry.board : entry.item;
  const linked = entry.kind === "thread" ? threadRefOf(entry) : boardThreadRef(entry.item);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {entry.kind === "thread" ? entry.thread.title : entry.item.title}
          </div>
          {reason(entry) === "" ? null : (
            <div className="truncate text-xs text-muted-foreground">{reason(entry)}</div>
          )}
        </div>
        {linked !== null ? (
          <Button variant="outline" size="xs" onClick={props.onOpen}>
            {gt({ context: "triage: open the thread in its own page" })`Open thread`}
            <Kbd>↵</Kbd>
          </Button>
        ) : null}
        {entry.kind === "thread" ? (
          <>
            <Button variant="outline" size="xs" onClick={props.onSnooze}>
              {gt({ context: "triage: snooze the thread" })`Snooze`}
              <Kbd>S</Kbd>
            </Button>
            <Button variant="outline" size="xs" onClick={props.onSettle}>
              {gt({ context: "triage: settle the thread and move on" })`Settle`}
              <Kbd>E</Kbd>
            </Button>
          </>
        ) : null}
      </div>
      {board !== null ? (
        <BoardThreadPanel
          item={board}
          compact={entry.kind === "thread"}
          onResolved={props.onResolved}
        />
      ) : null}
      {entry.kind === "thread" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <WorkflowThreadPane
            viaEnvironmentId={entry.thread.environmentId}
            threadRef={threadRefOf(entry)}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A board thread from rstack-board: its messages and the person's answer. Replies and decisions
 * are the person's, as on the board's own page, so they reach the thread that asked.
 */
function BoardThreadPanel(props: {
  readonly item: TriageBoardItem;
  /** Shown above the thread that asked, so it takes less room. */
  readonly compact: boolean;
  readonly onResolved: () => void;
}) {
  const gt = useGT();
  const { item } = props;
  const environmentId = item.boardEnvironmentId;
  const runRespond = useAtomCommand(serverEnvironment.boardRespond);
  const newThread = useNewThreadHandler();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  const respond = async (action: "reply" | "approve" | "dismiss") => {
    setBusy(true);
    const result = await runRespond({
      environmentId,
      input: { id: item.id, action, ...(action === "reply" ? { text } : {}) },
    });
    setBusy(false);
    if (result._tag !== "Success") return;
    setText("");
    props.onResolved();
  };

  const startTask = async () => {
    // The project of the last thread open on that environment, else its first.
    const lastThread = getMainAppThreadTarget();
    const lastProjectId =
      lastThread?.kind === "server" && lastThread.threadRef.environmentId === environmentId
        ? readThreadShell(lastThread.threadRef)?.projectId
        : undefined;
    const projects = readProjects().filter((project) => project.environmentId === environmentId);
    const project = projects.find((candidate) => candidate.id === lastProjectId) ?? projects[0];
    if (project === undefined) {
      toastManager.add({ type: "error", title: gt`Add a project on that environment first` });
      return;
    }
    await newThread(scopeProjectRef(project.environmentId, project.id), {
      prompt: `Take board task ${item.id} in ${item.channel}: claim it with board_claim first, do it, then finish with board_complete.\n\n${item.preview}`,
    });
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-2 border-b border-border px-3 py-2",
        props.compact ? "max-h-[45%] shrink-0" : "min-h-0 flex-1",
      )}
    >
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {gt({
            context: "triage: where a board thread lives",
          })`On the board in ${{ channel: item.channel }}`}
        </span>
      </div>
      <BoardMessages
        // Read again whenever the board reports the thread changed.
        key={`${item.id}:${item.updatedAt}`}
        environmentId={environmentId}
        id={item.id}
        compact={props.compact}
      />
      {item.kind === "task" ? (
        <div className="flex gap-2">
          <Button size="xs" onClick={() => void startTask()}>
            {gt({ context: "triage: start a thread that takes this board task" })`Start a thread`}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim() !== "") void respond("reply");
          }}
        >
          <Textarea
            value={text}
            rows={2}
            placeholder={gt`Answer on the board…`}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                if (text.trim() !== "") void respond("reply");
              }
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button size="xs" type="submit" disabled={busy || text.trim() === ""}>
              {gt({ context: "triage: send the reply to the board" })`Reply`}
            </Button>
            {item.needs === "approval" || item.needs === "decision" ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busy}
                onClick={() => void respond("approve")}
              >
                {gt({ context: "triage: approve a board question" })`Approve`}
              </Button>
            ) : null}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void respond("dismiss")}
            >
              {gt({ context: "triage: clear a board question without answering" })`Resolve`}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function BoardMessages(props: {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly compact: boolean;
}) {
  const runRead = useAtomCommand(serverEnvironment.boardReadThread, { reportFailure: false });
  const [detail, setDetail] = useState<BoardThreadDetail | "failed" | null>(null);
  const load = useEffectEvent((isCurrent: () => boolean) => {
    void runRead({ environmentId: props.environmentId, input: { id: props.id } }).then((result) => {
      if (isCurrent()) setDetail(result._tag === "Success" ? result.value : "failed");
    });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the board thread from the server once mounted; the parent remounts it when the thread changes
  useEffect(() => {
    let current = true;
    load(() => current);
    return () => {
      current = false;
    };
  }, []);
  const messages =
    detail !== null && detail !== "failed" ? [detail.message, ...detail.replies] : [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      {detail === "failed" ? (
        <p className="text-xs text-muted-foreground">
          <T>Could not read this board thread.</T>
        </p>
      ) : detail === null ? (
        <p className="text-xs text-muted-foreground">
          <T>Loading the board thread…</T>
        </p>
      ) : (
        <ol className="flex flex-col gap-2">
          {(props.compact ? messages.slice(-3) : messages).map((message) => (
            <li key={message.id} className="text-sm">
              <div className="text-2xs text-muted-foreground">{message.author}</div>
              <div className="whitespace-pre-wrap break-words">{message.text}</div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
