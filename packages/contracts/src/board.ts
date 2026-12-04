import * as Schema from "effect/Schema";

import { ThreadId } from "./baseSchemas.ts";

/** From the board's README; Settings shows it while the CLI is missing. */
export const BOARD_INSTALL_COMMAND =
  "git clone https://github.com/iamrajjoshi/rstack-board.git && cd rstack-board && pnpm install && pnpm build && npm link";

/** What the server found when it last ran the rstack-board CLI. */
export const BoardStatus = Schema.Struct({
  /** Settings → Threads → Board → Connect. */
  enabled: Schema.Boolean,
  /** The CLI ran and answered. */
  installed: Schema.Boolean,
  /** The executable the server runs, once resolved. */
  cliPath: Schema.NullOr(Schema.String),
  version: Schema.NullOr(Schema.String),
  databasePath: Schema.NullOr(Schema.String),
  /** The board's browser page, when its local server is running. */
  webUrl: Schema.NullOr(Schema.String),
  /** Why the board is not usable, when it is not. */
  error: Schema.NullOr(Schema.String),
  /**
   * Whether the person's board replies reach threads: `update_needed` while the CLI predates the
   * features delivery relies on. Optional for servers that do not report it.
   */
  replies: Schema.optionalKey(Schema.Literals(["on", "off", "update_needed"])),
  /** Settings → Board → Automatic board status, as the server reads it. */
  autoStatus: Schema.optionalKey(Schema.Boolean),
});
export type BoardStatus = typeof BoardStatus.Type;

/**
 * Board threads waiting on the person: those carrying a `needs` label, as the board's own "needs
 * you" view counts them. `null` while the board is not connected.
 */
export const BoardItem = Schema.Struct({
  id: Schema.String,
  channel: Schema.String,
  title: Schema.String,
  /** A thread waiting on the person, or a task ready for someone to start. */
  kind: Schema.Literals(["question", "task"]),
  /** The `needs` label: what the question asks for, such as `approval`. */
  needs: Schema.NullOr(Schema.String),
  /** The latest message, cut short. */
  author: Schema.String,
  preview: Schema.String,
  updatedAt: Schema.String,
  /** The rstack-code thread that posted it, from its `t3` and `env` labels. */
  thread: Schema.NullOr(Schema.Struct({ threadId: ThreadId, environmentId: Schema.String })),
});
export type BoardItem = typeof BoardItem.Type;

export const BoardNeedsYou = Schema.Struct({
  needsYou: Schema.NullOr(Schema.Number),
  /** Questions not yet answered and ready tasks; servers before Triage omit it. */
  items: Schema.optionalKey(Schema.Array(BoardItem)),
});
export type BoardNeedsYou = typeof BoardNeedsYou.Type;

export const BoardOpenInput = Schema.Struct({
  /** A coordinator's thread, or one of its workers', opens that coordinator's channels. */
  threadId: Schema.optionalKey(ThreadId),
});
export type BoardOpenInput = typeof BoardOpenInput.Type;

export const BoardOpenResult = Schema.Struct({
  /** The board's page as the server's machine reaches it, such as `http://localhost:4477/#/needs`. */
  url: Schema.String,
});
export type BoardOpenResult = typeof BoardOpenResult.Type;

export class BoardOpenError extends Schema.TaggedError<BoardOpenError>()("BoardOpenError", {
  message: Schema.String,
}) {}

export const BoardMessageEntry = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  text: Schema.String,
  createdAt: Schema.String,
});
export type BoardMessageEntry = typeof BoardMessageEntry.Type;

export const BoardReadThreadInput = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(80)),
});
export type BoardReadThreadInput = typeof BoardReadThreadInput.Type;

export const BoardThreadDetail = Schema.Struct({
  id: Schema.String,
  channel: Schema.String,
  title: Schema.String,
  labels: Schema.Record(Schema.String, Schema.String),
  message: BoardMessageEntry,
  replies: Schema.Array(BoardMessageEntry),
});
export type BoardThreadDetail = typeof BoardThreadDetail.Type;

/**
 * The person's answer, written as the board's own page writes it, so it reaches the thread that
 * asked. `approve` sets `decision=approved`; `dismiss` clears `needs` without a decision.
 */
export const BoardRespondInput = Schema.Struct({
  id: Schema.String.check(Schema.isMaxLength(80)),
  action: Schema.Literals(["reply", "approve", "dismiss"]),
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8_000))),
});
export type BoardRespondInput = typeof BoardRespondInput.Type;

export class BoardActionError extends Schema.TaggedError<BoardActionError>()("BoardActionError", {
  message: Schema.String,
}) {}
