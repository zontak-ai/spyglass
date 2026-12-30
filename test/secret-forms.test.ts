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
    ["password: 'cut off before the quote…", "password: •••", "quote"],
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
    ["Token: 'twas fixed today", "Token: ••• fixed today", "'twas"], // an apostrophe takes one word, not the text
    ["secrets: [see the list below", "secrets: ••• the list below", "[see"],
  ])("%s → %s", (text, expected, secret) => {
    expect(shown(text)).toBe(expected);
    expect(shown(text)).not.toContain(secret);
    expect(shown(shown(text))).toBe(expected); // through the filter twice is the same as once
  });

  // One value in every way that people, Markdown, code, YAML and shells write it.
  it.each([
    "**password:** Zq9xw",
    "**Password**: Zq9xw",
    "`password`: Zq9xw",
    "__password__: Zq9xw",
    "*password*: Zq9xw",
    "| password | Zq9xw |",
    "| password: | Zq9xw |",
    "password:\n  Zq9xw",
    '{"password":\n"Zq9xw"}',
    "password: |\n  Zq9xw",
    "password: >-\n  Zq9xw",
    "login --password \\\n Zq9xw",
    "password : Zq9xw",
    "password = Zq9xw",
    'password = "Zq9xw"',
    'const apiKey = "Zq9xw";',
    'process.env.API_KEY = "Zq9xw"',
    'env["API_KEY"] = "Zq9xw"',
    'password := "Zq9xw"',
    "password => 'Zq9xw'",
    '"password" => "Zq9xw"',
    "API Key: Zq9xw",
    "DB_PASS: Zq9xw",
    "passwords: Zq9xw",
    "password1: Zq9xw",
    "SECRET_KEY_BASE: Zq9xw",
    "client_secret_value: Zq9xw",
    '"db.password": "Zq9xw"',
    '"api key": "Zq9xw"',
    'password: "ab\\"cd Zq9xw"',
    'x --password "a\\"b Zq9xw"',
    "password: 'it''s Zq9xw'",
    "password=$'a Zq9xw'",
    "password: “two Zq9xw”",
    '"passwords": ["a","Zq9xw"]',
    '"secret": {"value": "Zq9xw"}',
    "Authorization: Token Zq9xw",
    "Authorization: ApiKey Zq9xw",
    "Run `--password Zq9xw`",
    "(--password Zq9xw)",
    '["--token","Zq9xw"]',
    "x --password -Zq9xw",
    "x --client-secret-value Zq9xw",
    "postgres://admin:pa/ssZq9xw@example.com/x",
    "admin:Zq9xw@example.com",
    "postgres://admin:Zq9xw…",
    "glpat-FAKEZq9xw…",
    "run: password=Zq9xw",
    "url=token:Zq9xw",
    "PASSWORD=Zq9xw",
    "mysql://u:Zq9xw@localhost:3306/a?b=c",
    "a https://a.example.com,https://u:Zq9xw@example.com",
    '{\\"token\\": \\"Zq9xw\\"}',
    "password: Zq9xw, user: bob",
    "config.password = Zq9xw",
    "$password = 'Zq9xw';",
    "MYPASSWORD=Zq9xw",
    "x-api-key: Zq9xw",
    "--api-key=Zq9xw",
    "PGPASSWORD='Zq9xw' psql",
    `config=${AWS}`,
    `export X="${AWS}"`,
  ])("%j does not show the value", (text) => {
    expect(shown(text)).not.toMatch(/Zq9xw|aB3/);
    expect(shown(shown(text))).toBe(shown(text));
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
    "| token | The session token | 1 day |",
    "| password | --- |",
    "Fixed the secret: ```ts const a = 1; ```",
    `open http://localhost:\${PORT}/@vite/client`,
    "open http://[::1]:3000/@vite/client",
    "compass=north",
    "monkey=banana",
    "keyboard=us",
    "AUTHOR=Ann",
    "git log --author=ann",
    "passed=13",
    "max_tokens=1000",
    "BYPASS=1",
    "PWD=/srv/app",
    "SSH_AUTH_SOCK=/tmp/a",
    '{"author": "Ann"}',
    '"passed": 12,',
    '"tokens": 1200',
    '"passport": "^0.7"',
    "src/auth/token:42",
    "token: string",
    "std::token::Token",
    "use crate::secret::Secret;",
    "sort_key: created_at",
    "cache-key: deps",
    "foreign_key: true",
    "x --sort-key name",
    "x --primary-key id",
    "x --bypass y",
    "x --compass north",
    "ssh://git@example.com/a",
    "Editing src/components/Auth2/LoginForm/useLogins.tsx",
    "The secret is out",
    "a token expired",
    "if (token === other)",
    "cat password | grep x",
    "mailto:ann@example.com",
    "cc:ann@example.com",
    "npm:react@18",
    "node:22@sha256:abc",
    "https://example.com/a",
    "at 10:23@home",
    "password policy: strict",
    "Reset password form: done",
    "tests pass: all green",
    '{"key": "ArrowDown"}',
    "key: value",
    "token != other",
    "Fix login: password reset mail",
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
    ["addresses", "http://".repeat(HALF / 5)],
    ["addresses with a colon", "http://a:".repeat(HALF / 5)],
    ["table cells", "| a ".repeat(HALF / 2)],
    ["spaces after a pipe", `cat a |${" ".repeat(HALF)}(done)`],
    ["spaces in a table row", `| a ${" ".repeat(HALF)}|`],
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

  it("keeps no text of rows that an older Spyglass deleted", () => {
    const path = oldHistory();
    const db = new DatabaseSync(path);
    db.exec("PRAGMA secure_delete = OFF;");
    const add = db.prepare("INSERT INTO events (key, session_id, ts, kind, data) VALUES (?, 's-0', 1, 'reply', ?)");
    db.exec("BEGIN;");
    for (let n = 0; n < 3000; n++) add.run(`old-${n}`, `{"text":"password: hunter2 ${n}"}`);
    db.exec("COMMIT; DELETE FROM events WHERE session_id = 's-0'; PRAGMA wal_checkpoint(TRUNCATE);");
    db.close();
    expect(readFileSync(path, "latin1")).toContain("hunter2 2"); // the fault: deleted, yet still in the file
    new History(path).close();
    for (const file of readdirSync(dir)) expect(readFileSync(join(dir, file), "latin1")).not.toContain("hunter2");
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
