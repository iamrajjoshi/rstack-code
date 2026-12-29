import { CommandId, MessageId } from "@t3tools/contracts/baseSchemas";
import {
  isCompactionCommandMessage,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { unsentManualContinuationSource } from "@t3tools/shared/orchestrationV2ManualContinuation";
import {
  isTransientProviderFailure,
  latestRootProviderFailure,
  retryableFailedRun,
} from "@t3tools/shared/orchestrationV2ThreadError";

const TRANSIENT_RETRY_MAX_ATTEMPTS = 3;

const TRANSIENT_RETRY_MESSAGE = /^transient-retry:(\d+):/u;

/** The retry a continuation's message id records; zero for a run someone else started. */
function transientRetryAttempt(messageId: string): number {
  const match = TRANSIENT_RETRY_MESSAGE.exec(messageId);
  return match === null ? 0 : Number(match[1]);
}

export function transientRetrySummary(messageId: string): string | undefined {
  const attempt = transientRetryAttempt(messageId);
  return attempt === 0
    ? undefined
    : `Retrying after a provider error (${attempt}/${TRANSIENT_RETRY_MAX_ATTEMPTS})`;
}

export type TransientRetryProjection = Pick<
  OrchestrationV2ThreadProjection,
  | "thread"
  | "runs"
  | "turnItems"
  | "messages"
  | "attempts"
  | "providerTurns"
  | "providerThreads"
  | "providerSessions"
  | "runtimeRequests"
>;

/**
 * Continues a run a transient provider error ended, from the provider's own history, like a
 * manual Resume. Without native resume only a message the provider never received is resent.
 */
export function transientRetryCommand(projection: TransientRetryProjection): {
  readonly command: Extract<OrchestrationV2Command, { readonly type: "message.dispatch" }>;
  readonly delayMs: number;
} | null {
  const { thread } = projection;
  const run = retryableFailedRun(projection.runs, projection.turnItems, thread.worktreePath);
  if (
    run === null ||
    thread.archivedAt !== null ||
    thread.deletedAt !== null ||
    thread.lineage.relationshipToParent === "subagent" ||
    projection.runtimeRequests.some((request) => request.status === "pending")
  )
    return null;
  const failure = latestRootProviderFailure(run, projection.turnItems);
  const attempt = transientRetryAttempt(run.userMessageId) + 1;
  const message = projection.messages.find((candidate) => candidate.id === run.userMessageId);
  if (
    failure === null ||
    !isTransientProviderFailure(failure) ||
    attempt > TRANSIENT_RETRY_MAX_ATTEMPTS ||
    (message !== undefined && isCompactionCommandMessage(message))
  )
    return null;
  const sessionId = projection.providerThreads.find(
    (candidate) => candidate.id === run.providerThreadId,
  )?.providerSessionId;
  const session = projection.providerSessions.find((candidate) => candidate.id === sessionId);
  if (
    session?.capabilities.turns.supportsNativeResume !== true &&
    unsentManualContinuationSource({ manualContinuationOfRunId: run.id }, projection) === undefined
  )
    return null;
  return {
    delayMs: Math.min(10_000 * 2 ** (attempt - 1), 60_000),
    command: {
      type: "message.dispatch",
      commandId: CommandId.make(`transient-retry:${run.id}`),
      messageId: MessageId.make(`transient-retry:${attempt}:${run.id}`),
      threadId: thread.id,
      manualContinuationOfRunId: run.id,
      text: "",
      attachments: [],
      dispatchMode: { type: "start_immediately" },
      createdBy: "agent",
      creationSource: "server",
    },
  };
}
