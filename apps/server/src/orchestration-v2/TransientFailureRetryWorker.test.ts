import { assert, it } from "@effect/vitest";

import { Provider, Story, Thread } from "../../testkit/story/Story.ts";

const story = Story.make({
  name: "transient-failure-retry",
  retriesTransientFailures: true,
  providers: { codex: { supportsResumeTurn: true } },
});

const overloaded = {
  message: "Claude API is overloaded (529). Try again shortly.",
  code: "api_error_529",
  retryable: true,
};

it.effect("continues an overloaded run once after its backoff", () => {
  const thread = Thread.ref("overloaded");
  return story(
    Story.runningTurn(thread, "Start work"),
    // The failure item and the run update both report the same failed run.
    Story.emit(Provider.turnFailed(thread, overloaded)),
    Story.advance("9 seconds"),
    Story.runs(thread, ["failed"]),
    Story.advance("1 second"),
    Story.call(Provider.resumeTurn, { threadId: thread }),
    Story.succeed(Provider.resumeTurn),
    Story.emit(Provider.turnRunning(thread)),
    Story.runs(thread, ["failed", "running"]),
    Story.projection(thread, ({ runs }) => {
      assert.equal(runs[1]?.manualContinuationOfRunId, runs[0]?.id);
      assert.equal(runs[1]?.userMessageId, `transient-retry:1:${runs[0]?.id}`);
    }),
    Story.advance("1 minute"),
    Story.runs(thread, ["failed", "running"]),
  );
});

it.effect("does not retry a run the user stopped", () => {
  const thread = Thread.ref("stopped");
  return story(
    Story.runningTurn(thread, "Start work"),
    Story.when(Thread.stop(thread)),
    Story.call(Provider.interruptTurn, { threadId: thread }),
    Story.emit(Provider.noWait(Provider.turnFailed(thread, overloaded))),
    Story.succeed(Provider.interruptTurn),
    Story.advance("2 minutes"),
    Story.projection(thread, ({ runs }) => assert.lengthOf(runs, 1)),
  );
});
