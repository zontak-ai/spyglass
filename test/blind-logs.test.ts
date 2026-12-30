// Spyglass could read nothing and still say that all is well (#101). These scenarios run the real engine on real files.
import { spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type Engine, startEngine } from "../src/engine.js";
import { freePort } from "./free-port.js";

const SESSION = "0a1b2c3d-0000-4000-8000-000000000001";
const json = (o: Record<string, unknown>) =>
  `${JSON.stringify({ sessionId: SESSION, timestamp: new Date().toISOString(), ...o })}\n`;
const step = (file: string) =>
  json({
    type: "assistant",
    cwd: "/work/demo-app",
    message: {
      content: [{ type: "tool_use", id: file, name: "Edit", input: { file_path: `/work/demo-app/${file}` } }],
    },
  });
/** Claude Code's own bookkeeping, or a step in a format that Spyglass does not know: it cannot tell them apart. */
const unknown = (count: number) => json({ type: "a-new-kind", data: {} }).repeat(count);

let dir = "";
let engine: Engine | undefined;
afterEach(() => {
  engine?.stop();
  engine = undefined;
  rmSync(dir, { recursive: true, force: true });
});
function start(root: string): string[] {
  const said: string[] = [];
  engine = startEngine({
    root,
    dbPath: ":memory:",
    everyMs: 10,
    onError: (e) => said.push(e instanceof Error ? e.message : String(e)),
  });
  return said;
}
const health = () => (engine as Engine).health() as Record<string, unknown>;
async function until(check: () => boolean): Promise<boolean> {
  const end = Date.now() + 5_000;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
  return check();
}
function project(name = `${SESSION}.jsonl`): { root: string; log: string } {
  dir = mkdtempSync(join(tmpdir(), "spyglass-blind-"));
  mkdirSync(join(dir, "demo-app"));
  return { root: dir, log: join(dir, "demo-app", name) };
}

describe("Claude Code changes the format of its logs", () => {
  it("says so once in the service log and in /health, and stops saying it when a step is understood again", async () => {
    const { root, log } = project();
    writeFileSync(log, step("a.ts"));
    const said = start(root);
    expect(await until(() => health().linesRead === 1)).toBe(true);
    appendFileSync(log, unknown(999));
    expect(await until(() => health().linesRead === 1_000)).toBe(true);
    expect(health()).toMatchObject({ logs: "ok", linesSkipped: 999 });
    expect(said).toEqual([]);

    appendFileSync(log, unknown(1));
    expect(await until(() => health().logs === "not understood")).toBe(true);
    appendFileSync(log, unknown(500));
    expect(await until(() => health().linesSkipped === 1_500)).toBe(true);
    expect(said).toEqual(["no step in the last 1000 log lines; Claude Code may have changed its log format"]);
    expect(health().ok).toBe(true); // `ok: false` makes Spyglass kill itself, and a restart reads no better

    appendFileSync(log, step("b.ts"));
    expect(await until(() => health().logs === "ok")).toBe(true);
  });

  it("stays calm in a healthy log, where most lines are Claude Code's own bookkeeping", async () => {
    const { root, log } = project();
    const said = start(root);
    await new Promise((r) => setTimeout(r, 40)); // Spyglass runs before the session starts, so it reads it whole
    writeFileSync(log, Array.from({ length: 12 }, (_, i) => unknown(211) + step(`f${i}.ts`)).join(""));
    expect(await until(() => health().linesRead === 12 * 212)).toBe(true);
    expect(health()).toMatchObject({ logs: "ok", linesSkipped: 12 * 211 });
    expect(said).toEqual([]);
  });

  it("does not judge by a file that another tool keeps beside the logs", async () => {
    const { root, log } = project("activity-2026-12-30.jsonl");
    writeFileSync(log, unknown(3_000));
    const said = start(root);
    writeFileSync(join(root, "demo-app", `${SESSION}.jsonl`), step("a.ts"));
    expect(await until(() => health().linesRead === 1)).toBe(true);
    expect(health()).toMatchObject({ logs: "ok", linesSkipped: 0 });
    expect(said).toEqual([]);
  });
});

describe("the log folder in the settings does not exist", () => {
  it("says so once, and reads the logs as soon as the folder appears", async () => {
    const { root } = project();
    const missing = join(root, "typing-error");
    const said = start(missing);
    expect(await until(() => said.length > 0)).toBe(true);
    await new Promise((r) => setTimeout(r, 60)); // several looks later it is still said once
    expect(said).toEqual([`the log folder ${missing} does not exist; waiting for it to appear`]);
    expect(health()).toMatchObject({ ok: true, logs: "missing" });

    mkdirSync(join(missing, "demo-app"), { recursive: true });
    writeFileSync(join(missing, "demo-app", `${SESSION}.jsonl`), step("a.ts"));
    expect(await until(() => health().linesRead === 1)).toBe(true);
    expect(health().logs).toBe("ok");

    rmSync(missing, { recursive: true });
    expect(await until(() => said.length === 2)).toBe(true);
    expect(health().logs).toBe("missing");
  });
});

describe("a service file says SPYGLASS_LOGS=~/logs, where no shell expands the ~", () => {
  it("reads the folder in the home folder", async () => {
    const { root } = project();
    mkdirSync(join(root, "logs", "demo-app"), { recursive: true });
    writeFileSync(join(root, "logs", "demo-app", `${SESSION}.jsonl`), step("a.ts"));
    const port = await freePort();
    const child = spawn(process.execPath, ["--import", "tsx", "src/cli.ts"], {
      env: { ...process.env, HOME: root, SPYGLASS_LOGS: "~/logs", SPYGLASS_DATA: "~/data", SPYGLASS_PORT: `${port}` },
      stdio: "ignore",
    });
    try {
      let body: Record<string, unknown> = {};
      const end = Date.now() + 15_000;
      while (body.linesRead !== 1 && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
        body = await fetch(`http://127.0.0.1:${port}/health`).then(
          (r) => r.json() as Promise<Record<string, unknown>>,
          () => ({}),
        );
      }
      expect(body).toMatchObject({ logs: "ok", history: "on", linesRead: 1 });
    } finally {
      const exited = new Promise((r) => child.once("exit", r));
      child.kill("SIGTERM");
      await exited;
    }
  }, 30_000);
});
