import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { memo } from "react";

import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useTriageReason } from "../triage/TriageReason";
import { useTriageLists } from "../triage/useTriageLists";
import { useOpenThreadPage } from "../workflows/WorkflowThreadPane";

const PREVIEW_COUNT = 5;

/**
 * What waits on the person, above the thread list: a digest that leads to Triage, so the rows
 * below keep their places.
 */
export const SidebarNeedsYou = memo(function SidebarNeedsYou() {
  const gt = useGT();
  const navigate = useNavigate();
  const openThreadPage = useOpenThreadPage();
  const reason = useTriageReason();
  const { needsYou } = useTriageLists();
  if (needsYou.length === 0) return null;
  const openTriage = (item?: string) =>
    void navigate({ to: "/board", search: item === undefined ? {} : { triageItem: item } });
  const shown = needsYou.slice(0, PREVIEW_COUNT);
  return (
    <div className="mx-0.5 mb-1" data-testid="sidebar-needs-you">
      <CollapsibleSectionHeader
        expanded
        tone="emphasized"
        onClick={() => openTriage()}
        accessory={<span className="font-normal tabular-nums">{needsYou.length}</span>}
      >
        {gt({ context: "sidebar group of threads waiting on the user" })`Needs you`}
      </CollapsibleSectionHeader>
      <ul className="flex flex-col gap-px">
        {shown.map((entry) => (
          <li key={entry.key} className="list-none">
            <button
              type="button"
              className="flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-xs text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              onClick={() =>
                entry.kind === "thread"
                  ? openThreadPage(scopeThreadRef(entry.thread.environmentId, entry.thread.id))
                  : openTriage(entry.key)
              }
            >
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
              <span className="min-w-0 flex-1 truncate">
                {entry.kind === "thread" ? entry.thread.title : entry.item.title}
              </span>
              <span className="shrink-0 text-2xs text-sidebar-muted-foreground">
                {reason(entry)}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {needsYou.length > shown.length ? (
        <button
          type="button"
          className="h-6 w-full cursor-pointer rounded-md px-2 text-left text-2xs text-sidebar-muted-foreground hover:text-sidebar-foreground"
          onClick={() => openTriage()}
        >
          {gt({ context: "sidebar: open Triage to see the rest" })`${{
            count: needsYou.length - shown.length,
          }} more in Triage`}
        </button>
      ) : null}
    </div>
  );
});
