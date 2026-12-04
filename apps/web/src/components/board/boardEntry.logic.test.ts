import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  boardEnvironmentIds,
  boardSearchFromUrl,
  boardUrlWithTheme,
  needsYouBadgeText,
  openOnBoardVisible,
} from "./boardEntry.logic";

const local = "local" as EnvironmentId;
const devbox = "devbox" as EnvironmentId;
const laptop = "laptop" as EnvironmentId;

describe("openOnBoardVisible", () => {
  it("offers Open on board only to coordinators whose environment has the board", () => {
    const ready = { boardEnabled: true, canOpen: true, coordinator: true };
    expect(openOnBoardVisible(ready)).toBe(true);
    expect(openOnBoardVisible({ ...ready, coordinator: false })).toBe(false);
    expect(openOnBoardVisible({ ...ready, boardEnabled: false })).toBe(false);
    expect(openOnBoardVisible({ ...ready, canOpen: false })).toBe(false);
  });
});

describe("boardEnvironmentIds", () => {
  it("keeps connected environments with the board turned on", () => {
    expect(
      boardEnvironmentIds([
        { environmentId: local, connected: true, boardEnabled: false },
        { environmentId: devbox, connected: true, boardEnabled: true },
        { environmentId: laptop, connected: false, boardEnabled: true },
      ]),
    ).toEqual([devbox]);
  });
});

describe("needsYouBadgeText", () => {
  it("shows nothing at zero and caps at 99+", () => {
    expect(needsYouBadgeText(0)).toBeNull();
    expect(needsYouBadgeText(3)).toBe("3");
    expect(needsYouBadgeText(120)).toBe("99+");
  });
});

describe("boardUrlWithTheme", () => {
  it("adds the app's appearance before the board's hash route", () => {
    expect(boardUrlWithTheme("http://127.0.0.1:4477/#/c/artemis/", "dark")).toBe(
      "http://127.0.0.1:4477/?theme=dark#/c/artemis/",
    );
    expect(boardUrlWithTheme("http://127.0.0.1:4477/", "light")).toBe(
      "http://127.0.0.1:4477/?theme=light",
    );
  });

  it("replaces a theme already in the address", () => {
    expect(boardUrlWithTheme("http://127.0.0.1:4477/?theme=light", "dark")).toBe(
      "http://127.0.0.1:4477/?theme=dark",
    );
  });
});

describe("boardSearchFromUrl", () => {
  it("keeps every key, trimmed, and drops what is not text", () => {
    expect(
      boardSearchFromUrl({ boardServer: " devbox ", boardThread: 7, triageItem: "env:t1" }),
    ).toEqual({
      boardServer: "devbox",
      boardThread: undefined,
      triageItem: "env:t1",
    });
  });
});
