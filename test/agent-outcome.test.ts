// The board said "finished" and drew "✓" for agents that stopped and for steps that failed (#100). Real-shaped log
// lines go in here, and what the drawn page says is read back.
import { describe, expect, it } from "vitest";
import { parseLine } from "../src/parser/index.js";
import { Board } from "../src/store/index.js";
import { all, drawBoard } from "./draw-page.js";

const SESSION = "s-parent-1";
const MINUTE = 60_000;
/** The page uses the computer's clock, so the lines are written relative to now. */
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE).toISOString();
const clock = (minutes: number) => {
  const d = new Date(Date.now() - minutes * MINUTE);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

type Who = { agentId?: string };
const line = (minutes: number, who: Who, o: Record<string, unknown>) =>
  JSON.stringify({
    sessionId: SESSION,
    cwd: "/work/shop-app",
    gitBranch: "main",
    timestamp: ago(minutes),
    isSidechain: who.agentId !== undefined,
    ...who,
    ...o,
  });
const step = (minutes: number, who: Who, id: string, command: string) =>
  line(minutes, who, {
    type: "assistant",
    message: { content: [{ type: "tool_use", id, name: "Bash", input: { command } }] },
  });
const result = (minutes: number, who: Who, id: string, failed: boolean) =>
  line(minutes, who, {
    type: "user",
    message: { content: [{ type: "tool_result", tool_use_id: id, is_error: failed, content: "output" }] },
  });
const answer = (minutes: number, who: Who) =>
  line(minutes, who, {
    type: "assistant",
    message: { stop_reason: "end_turn", content: [{ type: "text", text: "All done." }] },
  });
const refused = (minutes: number, who: Who, error: string) =>
  line(minutes, who, {
    type: "assistant",
    isApiErrorMessage: true,
    error,
    message: { stop_reason: "stop_sequence", content: [{ type: "text", text: "The API refused." }] },
  });

async function page(lines: string[]) {
  const board = new Board(() => null);
  board.apply({ kind: "session.seen", at: ago(60), sessionId: SESSION, cwd: "/work/shop-app", branch: "main" });
  for (const l of lines) for (const e of parseLine(l).events) board.apply(e);
  const nodes = all(await drawBoard(board.view("shop-app")));
  return {
    count: nodes.find((n) => n.className === "count")?.textContent,
    agents: nodes.filter((n) => n.className.split(" ")[0] === "agent").map((n) => n.children[2]?.textContent),
    steps: nodes
      .filter((n) => n.className.split(" ")[0] === "blk")
      .map((n) => [n.children[1]?.children[3]?.textContent, n.children[0]?.children[1]?.textContent]),
  };
}

describe("three agents are quiet for different reasons", () => {
  it("says finished only of the one whose turn ended", async () => {
    const [done, limited, waiting] = [{ agentId: "aaa111" }, { agentId: "bbb222" }, { agentId: "ccc333" }];
    const { count, agents } = await page([
      step(30, waiting, "w1", "npm test"),
      step(25, limited, "l1", "npm run build"),
      refused(24, limited, "rate_limit"),
      step(20, done, "d1", "git status"),
      answer(19, done),
    ]);
    expect(agents).toEqual([
      `finished ${clock(20)}`,
      `Paused: usage limit since ${clock(24)}`,
      `quiet since ${clock(30)} · last: Running npm test`,
    ]);
    expect(count).toBe("none working");
  });

  it("counts an agent as finished at once when it handed its result back, and not when that failed", async () => {
    const handBack = (who: Who) =>
      line(2, who, {
        type: "assistant",
        message: {
          stop_reason: "tool_use",
          content: [{ type: "tool_use", id: "h1", name: "SubagentHandback", input: {} }],
        },
      });
    const who = { agentId: "ddd444" };
    const good = await page([step(3, who, "s1", "npm test"), handBack(who), result(2, who, "h1", false)]);
    expect([good.count, good.agents]).toEqual(["all finished", [`finished ${clock(2)}`]]);
    const failed = await page([step(3, who, "s1", "npm test"), handBack(who), result(2, who, "h1", true)]);
    expect(failed.count).toBe("1 agent working");
  });

  it("does not count an agent as working once a refusal stopped it, and counts it again when it goes on", async () => {
    const who = { agentId: "bbb222" };
    const stopped = [step(3, who, "l1", "npm test"), refused(2, who, "authentication_failed")];
    const before = await page(stopped);
    expect(before.count).toBe("none working");
    expect(before.agents).toEqual([`Logged out: run /login in Claude Code since ${clock(2)}`]);
    const after = await page([...stopped, step(1, who, "l2", "npm run lint")]);
    expect(after.count).toBe("1 agent working");
    expect(after.agents).toEqual(["Running npm run lint"]);
  });

  it("names its session's trouble when that came after the agent's last step", async () => {
    const who = { agentId: "ccc333" };
    const { agents } = await page([step(30, who, "w1", "npm test"), refused(28, {}, "server_error")]);
    expect(agents).toEqual([`Waiting on Claude: connection trouble since ${clock(28)}`]);
    const older = await page([refused(40, {}, "server_error"), step(30, who, "w1", "npm test")]);
    expect(older.agents).toEqual([`quiet since ${clock(30)} · last: Running npm test`]);
  });
});

describe("an agent's steps in the Terminal view", () => {
  it("marks each step by its result: a failed one as failed, an unknown one not at all", async () => {
    const who = { agentId: "aaa111" };
    const { steps } = await page([
      step(5, who, "t1", "npm run lint"),
      result(5, who, "t1", false),
      step(4, who, "t2", "npm test"),
      result(4, who, "t2", true),
      step(3, who, "t3", "git status"),
      step(2, who, "t4", "npm run build"),
    ]);
    expect(steps).toEqual([
      ["Running npm run lint", "✓"],
      ["Running npm test", "✗ failed"],
      ["Running git status", ""],
      ["Running npm run build", "⠋ running"],
    ]);
  });
});
