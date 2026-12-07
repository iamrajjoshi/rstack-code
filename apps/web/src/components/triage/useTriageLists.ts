import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { filterSidebarV2VisibleThreads, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { buildTriageLists, type TriageGroup } from "./triage.logic";

/** Every listed thread, grouped by what it needs from the person. */
export function useTriageLists(
  held: { readonly key: string; readonly group: TriageGroup } | null = null,
) {
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const threads = filterSidebarV2VisibleThreads(shells, null, delegatedUnderParent).map(
    (thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    }),
  );
  return buildTriageLists({ threads, held });
}
