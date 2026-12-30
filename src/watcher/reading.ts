/**
 * Does Spyglass understand what it reads? About four in ten lines of healthy session logs mean nothing to the board
 * (Claude Code's own bookkeeping), so the share of skipped lines says little. A long stretch in which NO line gave an
 * event does: in 897,000 lines of real logs (2026-12-30) the longest such stretch was 211 lines.
 */
import { basename } from "node:path";

/** So many lines in a row without one event: the log format has changed, or this is no log of Claude Code. */
export const BLIND_LINES = 1_000;

/** What one read of a log came to; `sinceEvent` = the lines after the last one that gave an event (all, when none did). */
export type Parsed = { lines: number; skipped: number; sinceEvent: number };

/** `<session id>.jsonl` and `agent-<id>.jsonl`. Another tool may keep a file of its own beside them; it proves nothing. */
const SESSION_LOG = /^(?:agent-.+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl$/i;

export function readingTracker() {
  const now = { linesRead: 0, linesSkipped: 0, blind: false };
  let stretch = 0;
  return {
    now: () => ({ ...now }),
    /** Counts one read; true at the moment the stretch without an event becomes too long (once per stretch). */
    look(path: string, { lines, skipped, sinceEvent }: Parsed): boolean {
      if (!SESSION_LOG.test(basename(path))) return false;
      now.linesRead += lines;
      now.linesSkipped += skipped;
      stretch = sinceEvent < lines ? sinceEvent : stretch + lines;
      const was = now.blind;
      now.blind = stretch >= BLIND_LINES;
      return now.blind && !was;
    },
  };
}
