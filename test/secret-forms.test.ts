// Every form a secret was seen in is hidden before it is shown or stored; ordinary text stays. All values are invented.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { type NightEvent, parseLine } from "../src/parser/index.js";
import { History } from "../src/store/index.js";

const shown = (text: string): string => {
  const line = JSON.stringify({ type: "assistant", sessionId: "s", message: { content: [{ type: "text", text }] } });
  const reply = parseLine(line).events.find((e) => e.kind === "reply");
  return reply?.kind === "reply" ? reply.text : "";
};
// Built from parts, so that no scanner takes the invented values for real ones.
const GITLAB = `glpat-${"FAKEfake1234".repeat(2).slice(0, 20)}`;
const AWS = `FAKE/fake+1234${"aB3/".repeat(7)}`.slice(0, 40);

describe("a developer's reply or prompt holds a secret", () => {
  it.each([
    ["password: hunter2", "password: •••", "hunter2"],
    ["the db_password:hunter2 is old", "the db_password:••• is old", "hunter2"],
    ['password: "two words"', "password: •••", "words"],
    ["password: 'cut off before the quote", "password: •••", "quote"],
    ["Authorization: Basic abc", "Authorization: •••", "abc"],
    ["STRIPE_KEY: abc12", "STRIPE_KEY: •••", "abc12"],
    ['{"password": "x1", "port": 3000}', '{"password": •••, "port": 3000}', "x1"],
    ['{"apiKey":"x1"}', '{"apiKey":•••}', "x1"],
    ['{\\"token\\": \\"x1\\"}', '{\\"token\\": •••}', "x1"],
    ["postgres://admin:hunter2@example.com/shop", "postgres://•••@example.com/shop", "hunter2"],
    ["https://bob:p@ss#1@example.com/a", "https://•••@example.com/a", "ss"],
    ["https://x1y2@example.com/repo.git", "https://•••@example.com/repo.git", "x1y2"],
    ["mysql --user bob --password hunter2 shop", "mysql --user bob --password ••• shop", "hunter2"],
    ["login --api-key 'a b' now", "login --api-key ••• now", "a b"],
    [`use ${GITLAB} here`, "use ••• here", GITLAB],
    [`use ${AWS} here`, "use ••• here", AWS],
    ['PASSWORD="cut off before the quote', "PASSWORD=•••", "quote"],
  ])("%s → %s", (text, expected, secret) => {
    expect(shown(text)).toBe(expected);
    expect(shown(text)).not.toContain(secret);
    expect(shown(shown(text))).toBe(expected); // through the filter twice is the same as once
  });

  it.each([
    "status: ok",
    "Done at 10:23, see src/app.ts:42",
    "Author: Ann Example",
    "tokens: 1200, tests pass: 13",
    "git@example.com:team/app.git",
    "Open http://localhost:3000/@ann/settings",
    "Run login --password-stdin, then npm run ci --silent",
    "Reset --token --force",
    "Moved src/components/dashboard/report/YearVisuals to src/web",
    "The password field is empty",
  ])("%s stays as it is", (text) => {
    expect(shown(text)).toBe(text);
  });
});

describe("a huge line in the log", () => {
  const HALF = 500_000;
  it.each([
    ["dashes", "a-".repeat(HALF)],
    ["dots", "a.".repeat(HALF)],
    ["an open quote", `password="${"x ".repeat(HALF)}`],
    ["an address", `http://${"a:".repeat(HALF)}`],
    ["quoted names", '"key":'.repeat(HALF / 3)],
    ["slashes", "a/b+".repeat(HALF / 2)],
  ])("of %s is read in under two seconds", (_name, text) => {
    const start = performance.now();
    expect(shown(text).length).toBeLessThanOrEqual(120);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe("a history written before the filter knew these forms", () => {
  let dir = "";
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const who = { sessionId: "s-1", at: new Date().toISOString() };
  const OLD: NightEvent[] = [
    { ...who, kind: "prompt", text: "password: hunter2" },
    { ...who, kind: "session.title", title: "Login with password: hunter2" },
    { ...who, kind: "tool.use", toolUseId: "t1", tool: "Bash", summary: "Log in --password hunter2" },
    { ...who, kind: "reply", text: "status: ok" },
  ];
  const stored = (history: History) => {
    const events: NightEvent[] = [];
    history.replay((e) => events.push(e));
    return events;
  };
  const oldHistory = () => {
    dir = mkdtempSync(join(tmpdir(), "spyglass-secret-"));
    const path = join(dir, "history.db");
    const history = new History(path);
    for (const [n, e] of OLD.entries()) history.add(e, `s-1.jsonl#1.0@${n}.0`);
    history.close();
    const db = new DatabaseSync(path);
    db.exec("INSERT INTO events (key, session_id, ts, kind, data) VALUES ('bad', 's-1', 1, 'reply', '{cut');");
    db.exec("PRAGMA user_version = 0;");
    db.close();
    return path;
  };

  it("is cleaned on the next start: no value in the board's events, none left in the files on disk", () => {
    const path = oldHistory();
    const history = new History(path);
    expect(stored(history)).toEqual([
      { ...OLD[0], text: "password: •••" },
      { ...OLD[1], title: "Login with password: •••" },
      { ...OLD[2], summary: "Log in --password •••" },
      OLD[3],
    ]);
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), "latin1")).not.toContain("hunter2");
    expect(history.count()).toBe(OLD.length + 1);
    history.close();
  });

  it("is cleaned once: a start after that leaves the rows alone", () => {
    const path = oldHistory();
    new History(path).close();
    const db = new DatabaseSync(path);
    db.exec(`UPDATE events SET data = replace(data, 'status: ok', 'password: left') WHERE kind = 'reply';`);
    db.close();
    const history = new History(path);
    expect(JSON.stringify(stored(history))).toContain("password: left");
    history.close();
  });
});
