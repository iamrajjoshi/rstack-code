import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { useThreadRouteRef } from "../hooks/useThreadRouteTarget";
import { getClientSettings } from "../hooks/useSettings";
import { resolveShortcutCommand, threadCycleDirectionFromCommand } from "../keybindings";
import { cn } from "../lib/utils";
import { isModelPickerOpen } from "../modelPickerVisibility";
import { isInsideKeybindingCapture } from "../shortcuts/dispatcher";
import { readThreadShell } from "../state/entities";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  readThreadViews,
  recordThreadView,
  startThreadCycle,
  stepThreadCycle,
  type ThreadCycle,
  type ThreadView,
} from "../threadViewHistory";
import { buildThreadRouteParams } from "../threadRoutes";
import { threadShortcutContext } from "./Sidebar.logic";

interface HeldModifiers {
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

interface CycleSession {
  readonly cycle: ThreadCycle;
  readonly held: HeldModifiers;
  /** Without the switcher, each step opens its thread at once. */
  readonly shown: boolean;
}

// Archived threads cannot be opened, so they sit out until they are restored.
function openableThreadViews(): ReadonlyArray<ThreadView> {
  return readThreadViews().flatMap((visit) => {
    const shell = readThreadShell(visit.ref);
    if (shell === null || shell.archivedAt !== null || shell.deletedAt !== null) return [];
    return [{ ...visit, title: shell.title }];
  });
}

// Some synthesized keyups (CDP, remote desktops) still flag the modifier being released.
function releasedHeldModifier(event: KeyboardEvent | PointerEvent, held: HeldModifiers): boolean {
  const key = event instanceof KeyboardEvent && event.type === "keyup" ? event.key : null;
  return (
    (held.ctrlKey && (!event.ctrlKey || key === "Control")) ||
    (held.metaKey && (!event.metaKey || key === "Meta")) ||
    (held.altKey && (!event.altKey || key === "Alt"))
  );
}

/**
 * Thread: Cycle Next and Previous in recently viewed order. Holding the shortcut's modifier
 * keeps the order still while Tab steps through it; releasing it lands on the highlighted thread.
 * Sidebar handles the commands when the setting asks for sidebar order.
 */
export function ThreadSwitcher() {
  const gt = useGT();
  const router = useRouter();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const routeThreadRef = useThreadRouteRef();
  const routeThreadKey = routeThreadRef ? scopedThreadKey(routeThreadRef) : null;
  const sessionRef = useRef<CycleSession | null>(null);
  const [shownCycle, setShownCycle] = useState<ThreadCycle | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records the routed thread into the module-level view history
  useEffect(() => {
    // While a cycle without the switcher steps through threads, only the landing one counts.
    if (routeThreadRef === null || sessionRef.current !== null) return;
    recordThreadView({ ref: routeThreadRef, key: scopedThreadKey(routeThreadRef) });
  }, [routeThreadRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to window key events to drive the cycle while its modifier is held
  useEffect(() => {
    const navigateTo = (view: ThreadView) =>
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(view.ref),
      });
    const end = (land: boolean) => {
      const session = sessionRef.current;
      if (session === null) return;
      sessionRef.current = null;
      setShownCycle(null);
      const view = session.cycle.views[session.cycle.index];
      if (!land || view === undefined) return;
      recordThreadView(view);
      if (view.key !== routeThreadKey) navigateTo(view);
    };
    const show = (session: CycleSession) => {
      sessionRef.current = session;
      if (session.shown) {
        setShownCycle(session.cycle);
        return;
      }
      const view = session.cycle.views[session.cycle.index];
      if (view && view.key !== routeThreadKey) navigateTo(view);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (sessionRef.current !== null && event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        // Without the switcher the thread is already open, so Escape keeps it.
        end(!sessionRef.current.shown);
        return;
      }
      // A keyup lost to another window or app leaves the next key without the modifier.
      if (sessionRef.current !== null && releasedHeldModifier(event, sessionRef.current.held)) {
        end(true);
      }
      const session = sessionRef.current;
      if (event.defaultPrevented || event.isComposing) return;
      if (getClientSettings().threadCycleOrder !== "recent") return;
      if (isCommandPaletteOpen() || isModelPickerOpen()) return;
      if (isInsideKeybindingCapture(event.target)) return;
      const direction = threadCycleDirectionFromCommand(
        resolveShortcutCommand(event, keybindings, {
          platform: navigator.platform,
          matchCommand: (candidate) => threadCycleDirectionFromCommand(candidate) !== null,
          readContext: () => threadShortcutContext(routeThreadRef),
        }),
      );
      if (direction === null) return;
      event.preventDefault();
      event.stopPropagation();
      if (session !== null) {
        show({ ...session, cycle: stepThreadCycle(session.cycle, direction) });
        return;
      }
      const cycle = startThreadCycle(openableThreadViews(), routeThreadKey, direction);
      if (cycle === null) return;
      const held = { ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey };
      const shown = getClientSettings().threadCycleSwitcher;
      // A shortcut without a modifier has nothing to hold, so each press lands at once.
      if (!held.ctrlKey && !held.metaKey && !held.altKey) {
        sessionRef.current = { cycle, held, shown };
        end(true);
        return;
      }
      show({ cycle, held, shown });
    };
    const onKeyUp = (event: KeyboardEvent) => {
      const session = sessionRef.current;
      if (session !== null && releasedHeldModifier(event, session.held)) end(true);
    };
    const onPointer = (event: PointerEvent) => {
      const session = sessionRef.current;
      if (session !== null && releasedHeldModifier(event, session.held)) end(true);
    };
    const onBlur = () => end(true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("pointermove", onPointer, true);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("pointermove", onPointer, true);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [keybindings, routeThreadKey, routeThreadRef, router]);

  if (shownCycle === null) return null;
  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 top-[12vh] z-50 flex justify-center px-4">
      <div
        role="listbox"
        aria-label={gt`Recently viewed threads`}
        className="max-h-[60vh] w-full max-w-md overflow-y-auto rounded-xl border bg-popover p-1 text-popover-foreground shadow-lg"
      >
        {shownCycle.views.map((view, index) => {
          const active = index === shownCycle.index;
          return (
            <div
              key={view.key}
              role="option"
              aria-selected={active}
              ref={active ? (node) => node?.scrollIntoView({ block: "nearest" }) : undefined}
              className={cn(
                "truncate rounded-lg px-2.5 py-1.5 text-sm",
                active
                  ? "bg-(--contrast-command-highlight) text-foreground forced-colors:outline"
                  : "text-muted-foreground",
              )}
            >
              {view.title}
            </div>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}
