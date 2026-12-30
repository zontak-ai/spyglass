import type { NightEvent } from "../parser/index.js";
import type { Parsed } from "./reading.js";
import type { TailState } from "./tail.js";

/** Where an event came from: a key that is the same every time the same line is read, so a store can tell a repeat. */
export type Origin = { key: string };
/** What a file looked like when the watcher last finished with it (kept by the store, handed back after a restart). */
export type FileMark = { ino: number; epoch: number; offset: number };

/** What watchLogs is given: the folder, timings and the callbacks it calls. */
export type WatchOptions = {
  /** Claude Code's projects folder (one sub-folder per project, one .jsonl log per session). */
  root: string;
  /** How often to look for new lines, in ms. Once a second keeps "Now" under the spec's 2 seconds. */
  everyMs?: number;
  /** On start, files changed within this window are read, so a running session shows at once. */
  recentMs?: number;
  /** A file bigger than this, when first seen, is read from its last `tailBytes` only (old history is not "now"). */
  tailBytes?: number;
  /** A throw here is reported, and that read is not saved: the same lines (same keys) come again on the next look. */
  onEvent: (event: NightEvent, origin: Origin) => void;
  /** Where a file got to last time: carry on from there (same file, not shorter) instead of guessing from its age. */
  resume?: (path: string) => FileMark | null;
  /** A file was read up to `offset` (the end of its last whole line): remember it. Called after its events, and not when one of them threw. */
  onRead?: (path: string, mark: FileMark) => void;
  /** The lines of one read of `path` were parsed and taken: how many, how many meant nothing, how many since an event. */
  onParsed?: (path: string, parsed: Parsed) => void;
  /** A log was looked at and its read place is `offset` (bytes read, a half-written line too). */
  onPlace?: (path: string, offset: number) => void;
  /** A read of `path` failed: it is reported once through `onError` and is not counted as unread work until it reads again. */
  onUnreadable?: (path: string) => void;
  /** Whole lines were read (any lines, events or not): the watcher is alive and keeping up. */
  onLines?: (count: number) => void;
  /** A problem that did not stop the watcher (an unreadable folder or file, a failing `onEvent`). */
  onError?: (error: unknown) => void;
  /** At most this many bytes of one file per look: a huge log is caught up over several looks, never read whole. */
  chunkBytes?: number;
  /** A followed file unchanged for this long is forgotten (and not followed again until it changes); unset: never. */
  forgetAfterMs?: number;
  /** The watcher dropped what it knew about `path` (gone from the folder, or quiet past `forgetAfterMs`). */
  onForget?: (path: string) => void;
};

/** Where the watcher is in one followed file: its tail state, inode and epoch. */
export type Followed = { tail: TailState; ino: number; epoch: number };

/** What one look at a session or agent log found: its complete new lines and where each one ends. */
export type Read = {
  path: string;
  ino: number;
  epoch: number;
  lines: string[];
  ends: number[];
  mark: FileMark | null;
  /** Where the read started, to go back to when an event was not taken. */
  from: TailState;
};
