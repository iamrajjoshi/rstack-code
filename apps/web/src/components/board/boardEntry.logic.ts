import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

/** A coordinator's Open on board, which shows the channels of that coordinator's workers. */
export function openOnBoardVisible(state: {
  /** The thread's environment has rstack-board turned on in its settings. */
  readonly boardEnabled: boolean;
  /** This connection may open the board there. */
  readonly canOpen: boolean;
  readonly coordinator: boolean;
}): boolean {
  return state.coordinator && state.boardEnabled && state.canOpen;
}

export interface BoardEnvironmentCandidate {
  readonly environmentId: EnvironmentId;
  readonly connected: boolean;
  readonly boardEnabled: boolean;
}

/** Environments the Board page can show, in the order given; the footer shows Board when any. */
export function boardEnvironmentIds(
  candidates: ReadonlyArray<BoardEnvironmentCandidate>,
): ReadonlyArray<EnvironmentId> {
  return candidates
    .filter((candidate) => candidate.connected && candidate.boardEnabled)
    .map((candidate) => candidate.environmentId);
}

/** The footer badge's text: none at 0 or without a count, capped at 99+. */
export function needsYouBadgeText(count: number | null): string | null {
  if (count === null || count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/**
 * The board's address with `?theme=` set to the app's appearance, which the board's page uses
 * for that tab instead of the browser's `prefers-color-scheme`. Its `#/...` route is kept.
 */
export function boardUrlWithTheme(url: string, appearance: "light" | "dark"): string {
  const themed = new URL(url);
  themed.searchParams.set("theme", appearance);
  return themed.toString();
}

/**
 * `boardServer` and `boardThread` rather than generic names: the router merges every route's
 * search into one type for `navigate`. `boardThread` opens that coordinator's channels.
 */
export interface BoardSearch {
  readonly boardServer?: EnvironmentId | undefined;
  readonly boardThread?: ThreadId | undefined;
  /** The Triage entry to open, by its key. */
  readonly triageItem?: string | undefined;
}

const bounded = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, 200) : undefined;

// Every key is an own key, even when undefined: the router lays these over the parent route's
// unvalidated search, where a key left out would keep its raw value.
export const boardSearchFromUrl = (raw: Record<string, unknown>): BoardSearch => ({
  boardServer: bounded(raw.boardServer) as EnvironmentId | undefined,
  boardThread: bounded(raw.boardThread) as ThreadId | undefined,
  triageItem: bounded(raw.triageItem),
});
