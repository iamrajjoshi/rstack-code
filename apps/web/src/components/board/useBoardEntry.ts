import { useAtomValue } from "@effect/atom-react";
import type { BoardItem, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult, Atom } from "effect/reactivity";

import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironmentBoardEnabled, useServerConfigs } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { boardEnvironmentIds } from "./boardEntry.logic";

/** For menus built when they open, such as a sidebar row's. */
export function readBoardEntryState(environmentId: EnvironmentId) {
  return {
    boardEnabled: readEnvironmentBoardEnabled(environmentId),
    canOpen: appAtomRegistry.get(serverEnvironment.boardOpen.permissionAtom(environmentId)),
  };
}

export function useBoardEntryState(environmentId: EnvironmentId | null) {
  const serverConfigs = useServerConfigs();
  return {
    boardEnabled:
      environmentId !== null && serverConfigs.get(environmentId)?.settings.boardEnabled === true,
    canOpen: useAtomValue(serverEnvironment.boardOpen.permissionAtom(environmentId)),
  };
}

/** Connected environments with rstack-board turned on, which the Board page can show. */
export function useBoardEnvironments(): ReadonlyArray<{
  readonly environmentId: EnvironmentId;
  readonly label: string;
}> {
  const { environments } = useEnvironments();
  const ids = boardEnvironmentIds(
    environments.map((environment) => ({
      environmentId: environment.environmentId,
      connected: environment.connection.phase === "connected",
      boardEnabled: environment.serverConfig?.settings.boardEnabled === true,
    })),
  );
  return environments.filter((environment) => ids.includes(environment.environmentId));
}

const EMPTY_ITEMS: ReadonlyArray<BoardItem> = [];

const itemsAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    if (!get(serverEnvironment.boardOpen.permissionAtom(environmentId))) return EMPTY_ITEMS;
    const result = get(serverEnvironment.boardNeedsYou({ environmentId, input: {} }));
    return AsyncResult.isSuccess(result) ? (result.value.items ?? EMPTY_ITEMS) : EMPTY_ITEMS;
  }).pipe(Atom.withLabel(`board-items:${environmentId}`)),
);

const itemsTotalAtom = Atom.family((environmentIds: string) =>
  Atom.make((get) =>
    environmentIds
      .split(",")
      .filter((id) => id !== "")
      .flatMap((id) =>
        get(itemsAtom(id as EnvironmentId)).map((item) => ({
          ...item,
          boardEnvironmentId: id as EnvironmentId,
        })),
      ),
  ).pipe(Atom.withLabel(`board-items-total:${environmentIds}`)),
);

/** Board questions waiting on the person and ready tasks over these environments. */
export function useBoardItems(environmentIds: ReadonlyArray<EnvironmentId>) {
  return useAtomValue(itemsTotalAtom(environmentIds.join(",")));
}

/** Opens Triage; a coordinator's thread opens with that coordinator selected. */
export function useOpenBoardPage(): (coordinator?: ScopedThreadRef) => Promise<void> {
  const navigate = useNavigate();
  return async (coordinator) => {
    await navigate({
      to: "/board",
      search: coordinator
        ? { boardServer: coordinator.environmentId, boardThread: coordinator.threadId }
        : {},
    });
  };
}
