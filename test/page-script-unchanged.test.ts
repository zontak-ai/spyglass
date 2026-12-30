import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CLIENT } from "../src/web/client.js";
import { boardPage } from "../src/web/index.js";

// Pinned so that a change to the page script text is seen.
const CLIENT_SHA256 = "9125d2edc86917205ed4b3ec6246d6528545f7ad374572e4625866e8258a8154";
const CLIENT_LENGTH = 17055;
const PAGE_SHA256 = "ba84899fc61e4cec1dade0bbedaab38b95d185df882e5b5e282d4d5c4658cca7";
const PAGE_LENGTH = 27968;

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

describe("the page script text", () => {
  it("is byte-for-byte what it was", () => {
    expect({ hash: sha256(CLIENT), length: CLIENT.length }).toEqual({ hash: CLIENT_SHA256, length: CLIENT_LENGTH });
  });

  it("is the same inside the served board page", () => {
    const page = boardPage();
    expect({ hash: sha256(page), length: page.length }).toEqual({ hash: PAGE_SHA256, length: PAGE_LENGTH });
  });
});
