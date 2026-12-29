import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { part, plural, T, useGT, useMessages } from "gt-react";
import { InboxIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { isEditableFocused } from "../../lib/editableFocus";
import { cn } from "../../lib/utils";
import { formatDayAwareTimestamp } from "../../timestampFormat";
import { resolveSnoozePresets } from "../Sidebar.snooze";
import { Button } from "../ui/button";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "../ui/empty";
import { Kbd } from "../ui/kbd";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import WorkflowThreadPane, { useOpenThreadPage } from "../workflows/WorkflowThreadPane";
import { nextTriageKey, TRIAGE_GROUPS, type TriageEntry, type TriageGroup } from "./triage.logic";
import { useTriageReason } from "./TriageReason";
import { useTriageLists } from "./useTriageLists";

const threadRefOf = (entry: TriageEntry): ScopedThreadRef =>
  scopeThreadRef(entry.thread.environmentId, entry.thread.id);

export function TriagePage() {
  const gt = useGT();
  const m = useMessages();
  const search = useSearch({ from: "/_chat/triage" });
  const navigate = useNavigate();
  const openThreadPage = useOpenThreadPage();
  const { settleThread, snoozeThread } = useThreadActions();
  const timestampFormat = useClientSettings((s) => s.timestampFormat);
  const requested = search.triageItem ?? null;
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
    if (search.triageItem !== undefined) {
      void navigate({ to: "/triage", search: {}, replace: true });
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
  const openEntry = (entry: TriageEntry) => openThreadPage(threadRefOf(entry));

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
                  context: "threads waiting on you",
                })`${plural({ count: lists.needsYou.length }, { one: part`${{ count: lists.needsYou.length }} needs you`, other: part`${{ count: lists.needsYou.length }} need you` })}`}
          </span>
          <TriageKeyHints />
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
                    <T>Approvals, questions and failures collect here.</T>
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

function TriageRow(props: {
  readonly entry: TriageEntry;
  readonly selected: boolean;
  readonly when: string;
  readonly onSelect: () => void;
}) {
  const reason = useTriageReason();
  const { entry } = props;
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
          <span className="min-w-0 flex-1 truncate text-sm">{entry.thread.title}</span>
        </span>
        <span className="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{reason(entry)}</span>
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
}) {
  const gt = useGT();
  const reason = useTriageReason();
  const { entry } = props;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">{entry.thread.title}</div>
          {reason(entry) === "" ? null : (
            <div className="truncate text-xs text-muted-foreground">{reason(entry)}</div>
          )}
        </div>
        <Button variant="outline" size="xs" onClick={props.onOpen}>
          {gt({ context: "triage: open the thread in its own page" })`Open thread`}
          <Kbd>↵</Kbd>
        </Button>
        <Button variant="outline" size="xs" onClick={props.onSnooze}>
          {gt({ context: "triage: snooze the thread" })`Snooze`}
          <Kbd>S</Kbd>
        </Button>
        <Button variant="outline" size="xs" onClick={props.onSettle}>
          {gt({ context: "triage: settle the thread and move on" })`Settle`}
          <Kbd>E</Kbd>
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">
        <WorkflowThreadPane
          viaEnvironmentId={entry.thread.environmentId}
          threadRef={threadRefOf(entry)}
        />
      </div>
    </div>
  );
}
