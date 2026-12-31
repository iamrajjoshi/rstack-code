import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useGT } from "gt-react";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useQuietThreadProjection } from "../../state/entities";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { ComposerControl, type ComposerControlSize } from "./ComposerControl";

/** Whether this thread, or the draft it will be created from, settles when its PR merges. */
export function ComposerSettleOnMergeToggle(props: {
  environmentId: EnvironmentId;
  routeKind: "server" | "draft";
  routeThreadRef: ScopedThreadRef;
  draftId: DraftId | null;
  size: ComposerControlSize;
}) {
  const gt = useGT();
  const serverThread =
    useQuietThreadProjection(props.routeKind === "server" ? props.routeThreadRef : null)?.projection
      .thread ?? null;
  const draftSession = useComposerDraftStore((store) =>
    props.routeKind === "server"
      ? store.getDraftSessionByRef(props.routeThreadRef)
      : props.draftId
        ? store.getDraftSession(props.draftId)
        : null,
  );
  const updateThreadMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata);
  const projectId = serverThread?.projectId ?? draftSession?.projectId ?? null;
  const setting = useEnvironmentSettings(
    props.environmentId,
    (settings) => resolveProjectSettings(settings, projectId).settings.sidebarAutoSettleOnMerge,
  );
  const autoSettleOff = serverThread?.autoSettleDisabledAt != null;
  const settleOnMerge =
    !autoSettleOff &&
    ((serverThread ? serverThread.settleOnMergeOverride : draftSession?.settleOnMerge) ?? setting);
  const label = autoSettleOff
    ? gt`Auto-settle is off for this thread`
    : settleOnMerge
      ? gt`Settles when its pull request merges`
      : gt`Stays open when its pull request merges`;
  const toggle = () => {
    // Back at the setting's value, the thread follows the setting again.
    const next = !settleOnMerge === setting ? null : !settleOnMerge;
    if (serverThread !== null) {
      void updateThreadMetadata({
        environmentId: props.environmentId,
        input: { threadId: serverThread.id, settleOnMerge: next },
      });
      return;
    }
    const target = props.routeKind === "server" ? props.routeThreadRef : props.draftId;
    if (target) {
      useComposerDraftStore.getState().setDraftThreadContext(target, { settleOnMerge: next });
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ComposerControl
            size={props.size}
            aria-label={label}
            aria-pressed={settleOnMerge}
            disabled={autoSettleOff || (serverThread === null && draftSession === null)}
            onClick={toggle}
          />
        }
      >
        <PullRequestGlyph.merged aria-hidden="true" />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}
