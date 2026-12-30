import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseLine } from "../src/parser/index.js";
import { Board, loadPinned, type Pinned, projectTiles } from "../src/store/index.js";

// Scenarios for "projects everywhere": a session started in one folder works in another, and the start page shows a
// fixed list of projects. Every name, path and text below is invented; log lines have the real shape.
const NOW = Date.parse("2026-10-24T02:50:00.000Z");
const SESSION = "s-main-1";
let home = "";
let line = 0;

/**
 * A developer's own list in projects.json (Lens ships an empty one). One line still has the Sentinel site key
 * older versions read (the Sentinel link is Motherboard's now): Lens ignores it.
 */
const PINNED_LINES = [
  { path: "~/Projects/my-app", name: "My App" },
  { path: "~/Projects/demo-app", name: "Demo App", watchSite: "demo-app" },
  { path: "~/Projects/shop-app", name: "Shop App" },
  { path: "~/Projects/tools", name: "Tools" },
];
const PINNED: Pinned[] = PINNED_LINES;
/** Everything a start page tile carries, sorted. */
const TILE_KEYS = ["active", "agents", "folder", "lastAt", "name", "pinned", "project"];

const repo = (name: string) => mkdirSync(join(home, "Projects", name, ".git"), { recursive: true });
const at = (minute: number) => `2026-10-24T02:${String(minute).padStart(2, "0")}:00.000Z`;
const use = (cwd: string, minute: number, name: string, input: Record<string, unknown>) =>
  JSON.stringify({
    type: "assistant",
    uuid: `u-${++line}`,
    timestamp: at(minute),
    cwd,
    sessionId: SESSION,
    gitBranch: "main",
    message: {
      role: "assistant",
      stop_reason: null,
      content: [{ type: "tool_use", id: `tu-${line}`, name, input }],
    },
  });

function feed(board: Board, lines: string[]) {
  for (const l of lines) for (const e of parseLine(l).events) board.apply(e);
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "ns-projects-"));
  line = 0;
  for (const name of ["demo-app", "my-app", "shop-app", "tools", "sideproject"]) repo(name);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("a session that works in another repository", () => {
  const real = () => new Board(); // the default: walks up to the folder holding .git

  function night(b: Board) {
    const own = join(home, "Projects", "demo-app");
    const other = join(home, "Projects", "my-app");
    feed(b, [
      use(own, 10, "Bash", { command: "git status" }), // no path: stays with the session's own project
      use(own, 20, "Bash", { command: `cd ${other} && npm test` }),
      use(own, 30, "Edit", { file_path: join(other, "src", "board.ts"), old_string: "a", new_string: "b" }),
      use(own, 40, "Bash", { command: `git -C ${other} status && ls ${join(own, "src")}` }), // two repos in one step
    ]);
  }

  it("shows its steps on the board of the repository where they happened", () => {
    const b = real();
    night(b);
    const myApp = b.view("my-app", NOW);
    expect(myApp.now).toHaveLength(1);
    expect(myApp.now[0]?.at).toBe(at(40));
    expect(myApp.now[0]?.what).toBe("Running git");
    expect(myApp.folder).toBe(join(home, "Projects", "my-app"));
    expect(myApp.branch).toBeNull(); // the session did not start here
  });

  it("keeps the session on its own project too, with only the steps that worked there", () => {
    const b = real();
    night(b);
    const own = b.view("demo-app", NOW);
    expect(own.now).toHaveLength(1);
    expect(own.now[0]?.at).toBe(at(40)); // the last step touched both repositories
    expect(own.branch).toBe("main");
  });

  it("splits the steps: a step with no path stays at home, a step in two repositories counts in both", () => {
    const b = real();
    feed(b, [
      use(join(home, "Projects", "demo-app"), 10, "Bash", { command: "git status" }),
      use(join(home, "Projects", "demo-app"), 11, "Edit", { file_path: join(home, "Projects", "my-app", "a.ts") }),
    ]);
    const nowMs = Date.parse(at(12));
    expect(b.view("demo-app", nowMs).now.map((r) => r.at)).toEqual([at(10)]);
    expect(b.view("my-app", nowMs).now.map((r) => r.at)).toEqual([at(11)]);
  });

  it("lists the other repository on the start page and a worktree counts as its main repository", () => {
    const b = real();
    night(b);
    const wt = join(home, "Projects", "my-app", ".claude", "worktrees", "x", "a.ts");
    feed(b, [use(join(home, "Projects", "demo-app"), 45, "Edit", { file_path: wt })]);
    const rows = b.projects(NOW);
    expect(rows.map((r) => r.project).sort()).toEqual(["demo-app", "my-app"]);
    expect(rows.find((r) => r.project === "my-app")?.lastAt).toBe(at(45));
  });
});

describe("the fixed project list on the start page", () => {
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  beforeEach(() => {
    warnings.length = 0;
  });

  it("creates an empty file when it is missing: a new install pins nothing", () => {
    const file = join(home, ".nightshift", "projects.json");
    expect(loadPinned(file, warn)).toEqual([]);
    expect(existsSync(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("with an empty list still shows a recent repo under ~/Projects and a busy project", () => {
    const b = new Board();
    const elsewhere = mkdtempSync(join(tmpdir(), "ns-busy-"));
    mkdirSync(join(elsewhere, ".git"));
    feed(b, [
      use(join(home, "Projects", "sideproject"), 20, "Edit", {
        file_path: join(home, "Projects", "sideproject", "a.ts"),
      }),
      use(elsewhere, 48, "Edit", { file_path: join(elsewhere, "a.ts") }),
    ]);
    const tiles = projectTiles(b.projects(NOW), [], { home, nowMs: NOW });
    expect(tiles.map((t) => t.project)).toEqual([elsewhere.split("/").pop(), "sideproject"]);
    expect(tiles[0]).toMatchObject({ active: true, pinned: false });
    expect(Object.keys(tiles[0] ?? {}).sort()).toEqual(TILE_KEYS);
    expect(tiles[1]).toMatchObject({ active: false, pinned: false, name: "sideproject" });
    rmSync(elsewhere, { recursive: true, force: true });
  });

  it("shows pinned projects even when idle, with the display name, dimmer and after the busy ones", () => {
    const b = new Board();
    feed(b, [
      use(join(home, "Projects", "demo-app"), 48, "Edit", { file_path: join(home, "Projects", "demo-app", "a.ts") }),
    ]);
    const tiles = projectTiles(b.projects(NOW), PINNED, { home, nowMs: NOW });
    expect(tiles.map((t) => t.name)).toEqual(["Demo App", "My App", "Shop App", "Tools"]);
    expect(tiles[0]?.active).toBe(true);
    const myApp = tiles.find((t) => t.name === "My App");
    expect(myApp).toMatchObject({
      project: "my-app",
      active: false,
      lastAt: "",
      folder: join(home, "Projects", "my-app"),
    });
  });

  it("shows My App as active, with last active time, once a session works there from another folder", () => {
    const b = new Board();
    feed(b, [
      use(join(home, "Projects", "demo-app"), 44, "Edit", { file_path: join(home, "Projects", "my-app", "x.ts") }),
    ]);
    const myApp = projectTiles(b.projects(NOW), PINNED, { home, nowMs: NOW }).find((t) => t.name === "My App");
    expect(myApp).toMatchObject({ active: true, lastAt: at(44) });
  });

  it("adds a repo under ~/Projects with activity in the last 30 days, and leaves a hidden or old one out", () => {
    const b = new Board();
    const old = JSON.stringify({
      ...JSON.parse(use(join(home, "Projects", "shop-app"), 1, "Bash", { command: "ls" })),
      timestamp: "2026-08-01T00:00:00.000Z",
    });
    feed(b, [
      use(join(home, "Projects", "sideproject"), 30, "Edit", {
        file_path: join(home, "Projects", "sideproject", "a.ts"),
      }),
      old,
    ]);
    const rows = b.projects(NOW + 3600_000 * 2);
    const names = (pinned = PINNED) =>
      projectTiles(rows, pinned, { home, nowMs: NOW + 3600_000 * 2 }).map((t) => t.name);
    expect(names()).toContain("sideproject");
    const hide = [...PINNED, { path: "~/Projects/sideproject", name: "x", hide: true }];
    expect(names(hide)).not.toContain("sideproject");
    expect(names(hide)).not.toContain("x");
    // A repo outside ~/Projects is not added by itself unless it is busy right now.
    const elsewhere = mkdtempSync(join(tmpdir(), "ns-else-"));
    mkdirSync(join(elsewhere, ".git"));
    const c = new Board();
    feed(c, [use(elsewhere, 30, "Edit", { file_path: join(elsewhere, "a.ts") })]);
    expect(
      projectTiles(c.projects(NOW + 3600_000 * 2), PINNED, { home, nowMs: NOW + 3600_000 * 2 }).map((t) => t.project),
    ).not.toContain(elsewhere.split("/").pop());
    rmSync(elsewhere, { recursive: true, force: true });
  });

  it("counts working background agents on a tile, and no tickets (pipelines are Forge's, issue 28)", () => {
    const b = new Board();
    feed(b, [use(join(home, "Projects", "demo-app"), 40, "Bash", { command: "ls" })]);
    const tile = projectTiles(b.projects(NOW), PINNED, { home, nowMs: NOW }).find((t) => t.name === "Demo App");
    expect(tile).toMatchObject({ project: "demo-app", agents: 0, active: true });
    expect(tile).not.toHaveProperty("open");
    expect(tile).not.toHaveProperty("running");
  });

  it("falls back to an empty list and says so when the file is damaged", () => {
    const file = join(home, "projects.json");
    for (const bad of ["{not json", '{"a":1}', '[{"name":"no path"}]']) {
      writeFileSync(file, bad);
      expect(loadPinned(file, warn)).toEqual([]);
    }
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toMatch(/; using an empty list$/);
    expect(readFileSync(file, "utf8")).toBe('[{"name":"no path"}]'); // never overwritten
  });

  it("reads a good file: the name falls back to the folder name", () => {
    const file = join(home, "projects.json");
    writeFileSync(
      file,
      JSON.stringify([{ path: "~/Projects/sideproject" }, { path: "~/Projects/my-app", name: "My App" }]),
    );
    expect(loadPinned(file, warn).map((p) => p.name)).toEqual(["sideproject", "My App"]);
    expect(warnings).toHaveLength(0);
  });

  it("loads an older file whose line still names a Sentinel site, with no warning, and its tile has no site keys", () => {
    const file = join(home, "projects.json");
    writeFileSync(file, JSON.stringify(PINNED_LINES));
    const pinned = loadPinned(file, warn);
    expect(warnings).toEqual([]);
    expect(pinned[1]).toEqual({ path: "~/Projects/demo-app", name: "Demo App" });
    repo("demo-app");
    const tile = projectTiles([], pinned, { home, nowMs: NOW }).find((t) => t.project === "demo-app");
    expect(tile).toMatchObject({ name: "Demo App", pinned: true, active: false });
    expect(Object.keys(tile ?? {}).sort()).toEqual(TILE_KEYS); // no site key, no Sentinel status
  });
});

describe("a session that starts in a worktree or a subfolder", () => {
  it("belongs to the main repository, not to a project named after the worktree", () => {
    const b = new Board();
    const wt = join(home, "Projects", "demo-app", ".claude", "worktrees", "feature-y");
    mkdirSync(wt, { recursive: true });
    feed(b, [use(wt, 12, "Edit", { file_path: join(wt, "a.ts") })]);
    expect(b.projects(NOW).map((r) => r.project)).toEqual(["demo-app"]);
    expect(b.view("demo-app", Date.parse(at(10))).now).toHaveLength(1);
  });
});
