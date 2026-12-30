// A history file that opens but has bad pages must not stop Spyglass: it says so once and runs without a history.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Engine, startEngine } from "../src/engine.js";
import { startServer } from "../src/server/index.js";
import { History } from "../src/store/index.js";
import { HOUR_MS, seen, step } from "./board-events.js";

const FIRST_PAGE_BYTES = 4096;

let dir = "";
let engine: Engine | undefined;
afterEach(() => {
  engine?.stop();
  engine = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

const newDir = () => {
  dir = mkdtempSync(join(tmpdir(), "spyglass-damaged-"));
  return { root: join(dir, "logs"), dbPath: join(dir, "data", "history.db") };
};
const errorsInto = (errors: string[]) => (e: unknown) => errors.push(e instanceof Error ? e.message : String(e));

/** A real history on disk with one recent session, then every page after the first zeroed. */
const zeroedHistory = (dbPath: string) => {
  const history = new History(dbPath);
  const who = { sessionId: "s-1", at: new Date().toISOString() };
  const events = [seen(who, "/work/lost-app"), step(who, "t-1", ["/work/lost-app/a.ts"])];
  for (const [n, e] of events.entries()) history.add(e, `s-1.jsonl#1.0@${n}.0`);
  history.close();
  for (const side of ["-wal", "-shm"]) rmSync(dbPath + side, { force: true });
  const bytes = readFileSync(dbPath);
  expect(bytes.length).toBeGreaterThan(FIRST_PAGE_BYTES);
  writeFileSync(dbPath, bytes.fill(0, FIRST_PAGE_BYTES));
};

const logLine = `${JSON.stringify({
  sessionId: "s-new",
  cwd: "/work/new-app",
  gitBranch: "main",
  timestamp: new Date().toISOString(),
  type: "assistant",
  message: { content: [{ type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/work/new-app/a.ts" } }] },
})}\n`;

describe("a developer's history file is damaged", () => {
  it("starts on zeroed pages, says so once, serves new work and leaves the file's bytes alone", async () => {
    const { root, dbPath } = newDir();
    zeroedHistory(dbPath);
    const probe = new History(dbPath); // it opens: the damage only shows when the pages are read
    expect(() => probe.prune(30)).toThrow("malformed");
    probe.close();
    const before = readFileSync(dbPath);
    const errors: string[] = [];
    const added = vi.spyOn(History.prototype, "add");

    engine = startEngine({ root, dbPath, everyMs: 40, onError: errorsInto(errors) });
    expect(errors).toEqual([expect.stringMatching(/history unavailable.*malformed/)]);
    expect(engine.board.projects()).toEqual([]);

    mkdirSync(join(root, "new-app"), { recursive: true });
    writeFileSync(join(root, "new-app", "s-new.jsonl"), logLine);
    const { board, history } = engine;
    await vi.waitFor(() => expect(board.projects().map((p) => p.project)).toEqual(["new-app"]), { timeout: 3000 });
    expect(added.mock.calls.length).toBeGreaterThan(0);
    expect(added.mock.calls.every(([event]) => event.sessionId === "s-new")).toBe(true);
    expect(history.count()).toBe(added.mock.calls.length);
    expect(errors).toHaveLength(1);

    engine.stop();
    expect(readFileSync(dbPath).equals(before)).toBe(true);
  });

  it("drops what a replay had already applied when it fails half way", () => {
    const { root, dbPath } = newDir();
    const good = new History(dbPath);
    const who = { sessionId: "s-good", at: new Date().toISOString() };
    good.add(seen(who, "/work/good-app"), `${who.sessionId}.jsonl#1.0@${0}.0`);
    good.close();
    // No time on this event: `Board.forget` never removes such a session, so only a new board is empty.
    const halfEvent = seen({ sessionId: "s-half", at: "" }, "/work/half-app");
    const replay = vi.spyOn(History.prototype, "replay").mockImplementation((each) => {
      each(halfEvent);
      throw new Error("database disk image is malformed");
    });
    const errors: string[] = [];

    engine = startEngine({ root, dbPath, onError: errorsInto(errors) });

    expect(replay).toHaveBeenCalledTimes(1);
    expect(errors).toEqual([expect.stringMatching(/history unavailable.*malformed/)]);
    expect(engine.board.projects()).toEqual([]);
  });

  it("reports an hourly prune that fails, and tries again the next hour", () => {
    const { root, dbPath } = newDir();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const errors: string[] = [];
    engine = startEngine({ root, dbPath, everyMs: 10 * HOUR_MS, onError: errorsInto(errors) });
    vi.spyOn(engine.history, "prune").mockImplementation(() => {
      throw new Error("database disk image is malformed");
    });

    expect(() => vi.advanceTimersByTime(HOUR_MS)).not.toThrow();
    expect(errors).toEqual([expect.stringMatching(/hourly prune failed.*malformed/)]);

    vi.advanceTimersByTime(HOUR_MS);
    expect(errors).toHaveLength(2);
  });
});

/** What a monitor gets from `GET /health` on a real server in front of this engine. */
const askHealth = async (running: Engine) => {
  const server = await startServer(0, { view: () => ({}), projects: () => [], health: () => running.health() });
  try {
    const res = await fetch(`http://127.0.0.1:${server.port}/health`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  } finally {
    await server.close();
  }
};

describe("/health says whether the history file is in use", () => {
  it('says history "on" when the history file works', async () => {
    const { root, dbPath } = newDir();
    engine = startEngine({ root, dbPath });

    const { status, body } = await askHealth(engine);

    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "ok", history: "on" });
  });

  it('says history "off", and still ok, when it runs without its damaged history file', async () => {
    const { root, dbPath } = newDir();
    zeroedHistory(dbPath);
    mkdirSync(root, { recursive: true });
    const errors: string[] = [];
    engine = startEngine({ root, dbPath, onError: errorsInto(errors) });

    const { status, body } = await askHealth(engine);

    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, status: "ok", history: "off" });
    for (const key of ["lastLineAt", "lastChangeAt", "unreadSince"]) expect(body).toHaveProperty(key);
    expect(errors).toEqual([expect.stringMatching(/history unavailable/)]);
  });
});
