import { describe, expect, it } from "vitest";
import { expand, homeHider } from "../src/store/home.js";

// A developer whose home is `<home>` also works in a neighbour folder, `<home>2`: only the real home becomes `~`.
// The sample home is invented (the rules check keeps real-looking home folders out of tests).
const home = "/srv/dev";

describe("the home folder is shown as ~ by one rule", () => {
  const hideHome = homeHider(home);

  it("leaves a neighbouring folder whose name starts the same as it is", () => {
    expect(hideHome(`${home}2/x`)).toBe(`${home}2/x`);
    expect(hideHome(`${home}-old/x`)).toBe(`${home}-old/x`);
    expect(hideHome(`${home}_b/x`)).toBe(`${home}_b/x`);
  });

  it("shows the home folder itself, and paths inside it, with ~", () => {
    expect(hideHome(`${home}/x`)).toBe("~/x");
    expect(hideHome(home)).toBe("~");
  });

  it("returns the text unchanged when no home is known", () => {
    expect(homeHider("")(`${home}/x`)).toBe(`${home}/x`);
  });
});

describe("a ~ in a pinned path is expanded by one rule", () => {
  it("turns ~ alone into the home folder", () => {
    expect(expand("~", home)).toBe(home);
  });

  it("joins a path under ~/ to the home folder", () => {
    expect(expand("~/Projects/app", home)).toBe(`${home}/Projects/app`);
  });

  it("returns another user's ~name path and an absolute path as they are", () => {
    expect(expand("~dev2/x", home)).toBe("~dev2/x");
    expect(expand("/abs/x", home)).toBe("/abs/x");
  });
});
