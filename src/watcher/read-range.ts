import { closeSync, constants, fstatSync, openSync, readSync, type Stats, statSync } from "node:fs";

/** The bytes from `from` to `to`; fewer when the file shrank meanwhile (never zero padding). Sync, so a read always
 * returns (decisions.md); read only (Lens never writes to Claude Code's files) and non-blocking, so a pipe with no
 * writer can never freeze Lens. */
export function readRange(path: string, from: number, to: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    // Before the empty-range shortcut: a pipe has size 0, so a shortcut taken first would never see it.
    if (!fstatSync(fd).isFile()) throw new Error("not a regular file");
    if (to <= from) return Buffer.alloc(0);
    const buf = Buffer.alloc(to - from);
    const bytesRead = readSync(fd, buf, 0, buf.length, from);
    return buf.subarray(0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

/** A file's facts, or null when it is gone. */
export function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}
