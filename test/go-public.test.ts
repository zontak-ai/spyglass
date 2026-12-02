import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Scenario: a stranger checks the repo before it goes public.
const ROOT = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("a stranger checks the repo before it goes public", () => {
  it("decisions.md names the bakery site, not the client project", () => {
    const text = read("docs/decisions.md");
    expect(text).not.toContain("magsmith");
    expect(text).not.toContain("Loader");
    expect(text).toContain("bakery");
  });

  it("the gitleaks config extends the defaults and allow-lists test data", () => {
    const text = read(".gitleaks.toml");
    expect(text).toContain("useDefault = true");
    expect(text).toContain("^test/fixtures/");
    expect(text).toContain("FAKE");
  });

  it("every bearer token on a curl line of the parser test is marked FAKE", () => {
    const lines = read("test/parser.test.ts")
      .split("\n")
      .filter((line) => line.includes("curl") && line.includes("Bearer "));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) expect(line).toMatch(/Bearer \S*FAKE/);
  });
});
