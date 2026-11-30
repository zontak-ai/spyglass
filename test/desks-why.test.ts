import { describe, expect, it } from "vitest";
import { parseLine } from "../src/parser/index.js";
import { STOP_WORDS } from "../src/store/desks.js";
import { Board } from "../src/store/index.js";
import { CLIENT_END } from "../src/web/client-end.js";

// Invented lines in the exact shapes Claude Code writes (no real ids or text).
const RESET = 1_893_456_000;
const at = "2026-10-23T23:40:00.000Z";
const agent = { agentId: "agent-13", isSidechain: true };
const stopLine = (error: string, extra: object = {}) =>
  JSON.stringify({
    type: "assistant",
    sessionId: "s-demo-1",
    cwd: "/work/demo-app",
    timestamp: at,
    isApiErrorMessage: true,
    error,
    message: { content: [{ type: "text", text: "x" }] },
    ...agent,
    ...extra,
  });
const step = JSON.stringify({
  type: "assistant",
  sessionId: "s-demo-1",
  cwd: "/work/demo-app",
  timestamp: "2026-10-23T23:30:00.000Z",
  message: { content: [{ type: "tool_use", id: "t-1", name: "Edit", input: { file_path: "/work/demo-app/a.ts" } }] },
  ...agent,
});
const lastStep = (line: string) => {
  const board = new Board();
  for (const l of [step, line]) for (const e of parseLine(l).events) board.apply(e);
  const desk = board.desks(Date.parse(at) + 60_000, "").list?.find((d) => d.id === "agent:agent-13");
  return desk?.steps?.at(-1);
};
const two = (n: number) => String(n).padStart(2, "0");

describe("a desk says why it stopped in the page's words", () => {
  it("gives the usage limit with the reset as local HH:MM", () => {
    const reset = new Date(RESET * 1000);
    const line = stopLine("rate_limit", { quotaLimits: { status: "rejected", resetsAt: RESET } });
    expect(lastStep(line)).toBe(`Paused: usage limit, resumes ${two(reset.getHours())}:${two(reset.getMinutes())}`);
  });

  it("gives connection, login and api trouble their words, with no resumes part", () => {
    expect(lastStep(stopLine("server_error"))).toBe("Waiting on Claude: connection trouble");
    expect(lastStep(stopLine("authentication_failed"))).toBe("Logged out: run /login in Claude Code");
    expect(lastStep(stopLine("something_new"))).toBe("Stopped: an API error");
  });

  it("keeps the desk words equal to the page's WHY", () => {
    const match = /var WHY = \{([^}]*)\};/.exec(CLIENT_END);
    if (!match?.[1]) throw new Error("WHY not found in the page script");
    const page: Record<string, string> = {};
    for (const pair of match[1].matchAll(/(\w+): "([^"]*)"/g)) page[pair[1] as string] = pair[2] as string;
    expect(Object.keys(page)).toHaveLength(4);
    expect(page).toEqual(STOP_WORDS);
  });
});
