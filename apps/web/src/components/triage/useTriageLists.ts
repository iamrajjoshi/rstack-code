import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";

import { useDelegatedUnderParent, useQuietThreadShells } from "../../state/entities";
import { useUiStateStore } from "../../uiStateStore";
import { useBoardEnvironments, useBoardItems } from "../board/useBoardEntry";
import { filterSidebarV2VisibleThreads, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { buildTriageLists, type TriageGroup } from "./triage.logic";

/** Every listed thread and board item, grouped by what it needs from the person. */
export function useTriageLists(
  held: { readonly key: string; readonly group: TriageGroup } | null = null,
) {
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const boardEnvironmentIds = useBoardEnvironments().map(
    (environment) => environment.environmentId,
  );
  const boardItems = useBoardItems(boardEnvironmentIds);
  const threads = filterSidebarV2VisibleThreads(shells, null, delegatedUnderParent).map(
    (thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    }),
  );
  return buildTriageLists({ threads, boardItems, held });
}
