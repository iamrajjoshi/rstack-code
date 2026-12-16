import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { startThreadCycle, stepThreadCycle, type ThreadView } from "./threadViewHistory";

function view(id: string): ThreadView {
  const ref = scopeThreadRef(EnvironmentId.make("env"), ThreadId.make(id));
  return { ref, key: scopedThreadKey(ref), title: id };
}

const titles = (views: ReadonlyArray<ThreadView>) => views.map((entry) => entry.title);

describe("startThreadCycle", () => {
  const [a, b, c] = [view("a"), view("b"), view("c")];

  it("steps from the open thread to the one viewed before it, and backwards to the oldest", () => {
    const next = startThreadCycle([a, b, c], a.key, "next");
    expect(next && titles(next.views)).toEqual(["a", "b", "c"]);
    expect(next?.index).toBe(1);
    expect(startThreadCycle([a, b, c], a.key, "previous")?.index).toBe(2);
  });

  it("wraps while the modifier stays held", () => {
    const cycle = startThreadCycle([a, b, c], a.key, "next")!;
    const twice = stepThreadCycle(stepThreadCycle(cycle, "next"), "next");
    expect(twice.index).toBe(0);
    expect(stepThreadCycle(cycle, "previous").index).toBe(0);
  });

  it("lands on the most recent thread when none is open", () => {
    const cycle = startThreadCycle([a, b], null, "next");
    expect(cycle && titles(cycle.views)).toEqual(["a", "b"]);
    expect(cycle?.index).toBe(0);
  });

  it("has nothing to cycle to with only the open thread viewed", () => {
    expect(startThreadCycle([a], a.key, "next")).toBeNull();
    expect(startThreadCycle([], null, "next")).toBeNull();
  });
});
