// The board shows only what runs now: a step or a stop that is long over leaves it by itself (ticket 98).
import { describe, expect, it } from "vitest";
import { parseLine } from "../src/parser/index.js";
import { Board } from "../src/store/index.js";

const START = Date.parse("2026-12-20T22:00:00.000Z");
const MIN = 60_000;
const HOUR = 60 * MIN;
const at = (ms: number) => new Date(START + ms).toISOString();
type Line = { session: string; ms: number; cwd?: string };
const step = ({ session, ms, cwd = "/work/demo-app" }: Line) =>
  JSON.stringify({
    type: "assistant",
    sessionId: session,
    cwd,
    timestamp: at(ms),
    message: {
      content: [{ type: "tool_use", id: `t-${session}-${ms}`, name: "Edit", input: { file_path: `${cwd}/a.ts` } }],
    },
  });
const stop = ({ session, ms }: Line, error: string, resetMs?: number) =>
  JSON.stringify({
    type: "assistant",
    sessionId: session,
    cwd: "/work/demo-app",
    timestamp: at(ms),
    isApiErrorMessage: true,
    error,
    ...(resetMs === undefined ? {} : { quotaLimits: { resetsAt: (START + resetMs) / 1000 } }),
    message: { content: [{ type: "text", text: "It stopped." }] },
  });
const boardOf = (...lines: string[]) => {
  const board = new Board();
  for (const line of lines) for (const event of parseLine(line).events) board.apply(event);
  return (ms: number, project = "demo-app") => board.view(project, START + ms);
};

describe("work that ended long ago", () => {
  it("is no longer shown as running, though its session never said that it ended", () => {
    const view = boardOf(step({ session: "s-1", ms: 0 }));
    expect(view(10 * MIN).now).toHaveLength(1);
    expect(view(10 * MIN + 1).now).toEqual([]);
    expect(view(72 * HOUR).now).toEqual([]);
  });

  it("shows again with the session's next step", () => {
    const view = boardOf(step({ session: "s-1", ms: 0 }), step({ session: "s-1", ms: HOUR }));
    expect(view(HOUR).now).toHaveLength(1);
  });
});

describe("an old STOPPED alert", () => {
  it("ends when another session works in the same project after it, so what runs now is visible", () => {
    const view = boardOf(
      step({ session: "s-old", ms: 0 }),
      stop({ session: "s-old", ms: MIN }, "server_error"),
      step({ session: "s-new", ms: 5 * MIN }),
    );
    expect(view(6 * MIN).alerts).toEqual([]);
    expect(view(6 * MIN).now).toHaveLength(2);
  });

  it("stays when the other session worked before the stop, or only in another project", () => {
    const view = boardOf(
      step({ session: "s-new", ms: 0 }),
      stop({ session: "s-old", ms: MIN }, "server_error"),
      stop({ session: "s-new", ms: MIN }, "server_error"),
      step({ session: "s-far", ms: 90_000, cwd: "/work/other-app" }),
    );
    expect(view(2 * MIN).alerts).toHaveLength(2);
  });

  it("is still there after a night, and gone 12 hours after the stop", () => {
    const view = boardOf(stop({ session: "s-old", ms: 0 }, "authentication_failed"));
    expect(view(9 * HOUR).alerts).toEqual([expect.objectContaining({ reason: "login", since: at(0) })]);
    expect(view(12 * HOUR + 1).alerts).toEqual([]);
  });

  it("of a usage limit stays until 12 hours after the reset", () => {
    const view = boardOf(stop({ session: "s-old", ms: 0 }, "rate_limit", 48 * HOUR));
    expect(view(47 * HOUR).alerts).toHaveLength(1);
    expect(view(60 * HOUR).alerts).toHaveLength(1);
    expect(view(60 * HOUR + 1).alerts).toEqual([]);
  });
});
