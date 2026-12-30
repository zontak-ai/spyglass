import type { Stats } from "node:fs";
import { parseAgentMeta, parseLine } from "../parser/index.js";
import { hasFolder, type LogFile, logFiles } from "./files.js";
import { isQuiet, pathsToForget } from "./forget.js";
import { readRange, statOrNull } from "./read-range.js";
import { advance, committed, START, startAt, type TailState } from "./tail.js";
import type { Followed, Read, WatchOptions } from "./watch-types.js";

/** Follows every session log under `root`; returns a function that stops it. */
export function watchLogs(opts: WatchOptions): () => void {
  const {
    root,
    everyMs = 1000,
    recentMs = 10 * 60_000,
    tailBytes = 256_000,
    onEvent,
    onParsed,
    onError,
    resume,
    onRead,
    onLines,
    onPlace,
    onUnreadable,
    chunkBytes = 8_000_000,
    forgetAfterMs,
    onForget,
  } = opts;
  const files = new Map<string, Followed>();
  /** meta file -> the size last read (it is written once, then left alone). */
  const metas = new Map<string, number>();
  let first = true;
  let busy = false;
  let stopped = false;
  /** File and folder problems are said once each: the same unreadable file must not fill the log every second. */
  const said = new Set<string>();
  function reportOnce(where: string, error: unknown): void {
    const message = `${where}: ${error instanceof Error ? error.message : String(error)}`;
    if (said.has(message)) return;
    said.add(message);
    onError?.(new Error(message));
  }
  /** Forgets the problems said about one file, so a new one is said again. */
  function unsay(path: string): void {
    for (const message of said) if (message.startsWith(`${path}: `)) said.delete(message);
  }

  let folderGone = false;
  /** A log folder that is not there is said once, and once more each time it goes away again. */
  function checkFolder(): void {
    const gone = !hasFolder(root);
    if (gone && !folderGone) onError?.(new Error(`the log folder ${root} does not exist; waiting for it to appear`));
    folderGone = gone;
  }

  /** Listed files left quiet at the last look (forgotten, or quiet since before the start); rebuilt on every look. */
  let waiting = new Set<string>();
  /** A whole small file, or the last `tailBytes` of a big one. */
  const recentEnd = (size: number) => (size > tailBytes ? startAt(size - tailBytes) : START);

  function firstTail(path: string, size: number, mtimeMs: number): TailState {
    // A quiet log that grew again has lost its history mark: only its end is "now". A brand-new file is read whole.
    if (!first) return waiting.has(path) ? recentEnd(size) : START;
    if (Date.now() - mtimeMs > recentMs) return startAt(size); // quiet: only new lines from now on
    return recentEnd(size);
  }

  /** One failing listener must not lose the rest of the lines. */
  function safely(call: () => void): boolean {
    try {
      call();
      return false;
    } catch (error) {
      onError?.(error);
      return true;
    }
  }

  /** Delivers the events of a read; true when any `onEvent` call threw. */
  function emit(read: Read): boolean {
    let failed = false;
    let skipped = 0;
    let sinceEvent = 0;
    const at = `${read.path}#${read.ino}.${read.epoch}`;
    read.lines.forEach((line, i) => {
      if (stopped) return;
      const key = (n: number) => ({ key: `${at}@${read.ends[i]}.${n}` });
      const r = parseLine(line);
      skipped += r.skipped;
      sinceEvent = r.events.length ? 0 : sinceEvent + 1;
      for (const [n, e] of r.events.entries()) failed = safely(() => onEvent(e, key(n))) || failed;
    });
    // A read that failed comes again: counted then, not twice.
    if (!failed) safely(() => onParsed?.(read.path, { lines: read.lines.length, skipped, sinceEvent }));
    return failed;
  }

  /** What was remembered about a file before this run, if it is still the same file and has not shrunk. */
  function remembered(path: string, ino: number, size: number): Followed | null {
    const saved = resume?.(path);
    if (!saved) return null;
    if (saved.ino === ino && size >= saved.offset) {
      return { tail: { offset: saved.offset, partial: Buffer.alloc(0), skipping: false }, ino, epoch: saved.epoch };
    }
    return { tail: START, ino, epoch: saved.epoch + 1 }; // replaced or cut short while we were away: read it anew
  }

  /** Where to read from and which epoch the file is in: carried on, read from the top, or a first look. */
  function placeFor(path: string, known: Followed | null, info: Stats): { tail: TailState; epoch: number } {
    // A different file under the same name (replaced, not appended to), or one that shrank: read it from the top.
    const replaced = known && (known.ino !== info.ino || info.size < known.tail.offset);
    if (known && !replaced) return { tail: known.tail, epoch: known.epoch };
    if (known) return { tail: START, epoch: known.epoch + 1 };
    return { tail: firstTail(path, info.size, info.mtimeMs), epoch: 0 };
  }

  /** Reads what one file gained since the last look and returns its complete new lines. */
  function newLines({ path }: LogFile, info: Stats): Read | null {
    const known = files.get(path) ?? remembered(path, info.ino, info.size);
    if (known && known.ino === info.ino && info.size === known.tail.offset) return null;
    const { tail, epoch } = placeFor(path, known, info);
    const to = Math.min(info.size, tail.offset + chunkBytes);
    let chunk: Buffer | null = null;
    try {
      chunk = readRange(path, tail.offset, to);
    } catch (error) {
      reportOnce(path, error); // and try again on the next look
    }
    // Keep the place for the retry (never start the file over), but it is not unread work: a restart cannot fix it.
    if (!chunk) {
      files.set(path, { tail, ino: info.ino, epoch });
      safely(() => onUnreadable?.(path));
      return null;
    }
    unsay(path); // it reads again
    const step = advance(tail, chunk);
    files.set(path, { tail: step.state, ino: info.ino, epoch });
    safely(() => onPlace?.(path, step.state.offset));
    const mark = step.state.skipping ? null : { ino: info.ino, epoch, offset: committed(step.state) };
    return { path, ino: info.ino, epoch, lines: step.lines, ends: step.ends, mark, from: tail };
  }

  /** An agent's description, read once per change of the file (a half-written one is retried on the next look). */
  function readMeta(file: LogFile & { meta: NonNullable<LogFile["meta"]> }, info: Stats): void {
    if (metas.get(file.path) === info.size) return;
    let text: string;
    try {
      text = readRange(file.path, 0, info.size).toString("utf8");
    } catch (error) {
      // A pipe or device is said once (by look); a meta that vanished or is not readable yet is retried quietly.
      if (error instanceof Error && error.message.includes("not a regular file")) throw error;
      return;
    }
    const event = parseAgentMeta(text, file.meta.sessionId, file.meta.agentId);
    const key = `${file.path}#meta@${info.size}.${Math.floor(info.mtimeMs)}.0`;
    if (event) safely(() => onEvent({ ...event, agentId: file.meta.agentId }, { key }));
    metas.set(file.path, info.size);
  }

  function follow(file: LogFile, info: Stats): void {
    const read = newLines(file, info);
    if (!read) return;
    if (read.lines.length) safely(() => onLines?.(read.lines.length));
    if (emit(read) && !stopped) {
      // Back to where this read started, so the next look reads the same lines again.
      files.set(read.path, { tail: read.from, ino: read.ino, epoch: read.epoch });
      safely(() => onPlace?.(read.path, read.from.offset));
      return;
    }
    const mark = read.mark;
    if (mark && !stopped) safely(() => onRead?.(read.path, mark));
  }

  /** One file at a time. A file that fails is reported once and skipped, so one file can never stop the others. */
  function look(file: LogFile, info: Stats): void {
    try {
      if (file.meta) readMeta({ ...file, meta: file.meta }, info);
      else follow(file, info);
    } catch (error) {
      reportOnce(file.path, error);
    }
  }

  /** Drops everything kept about these paths, and says so. */
  function forget(paths: string[]): void {
    for (const path of paths) {
      files.delete(path);
      metas.delete(path);
      unsay(path);
      safely(() => onForget?.(path));
    }
  }

  /** Is this a quiet file the watcher does not know (forgotten, or quiet since before the start)? It waits for a change. */
  const isUnknownQuiet = (path: string, info: Stats, cutoffMs: number | undefined) =>
    isQuiet(info.mtimeMs, cutoffMs) && !files.has(path) && !metas.has(path);

  function tick(): void {
    if (busy || stopped) return;
    busy = true;
    try {
      checkFolder();
      const paths = logFiles(root, (error) => reportOnce(root, error));
      if (!paths) return;
      const listed = new Map(paths.map((file) => [file.path, statOrNull(file.path)]));
      const cutoffMs = forgetAfterMs === undefined ? undefined : Date.now() - forgetAfterMs;
      forget(pathsToForget([...files.keys(), ...metas.keys()], listed, cutoffMs));
      const quiet = new Set<string>();
      for (const file of paths) {
        if (stopped) return;
        const info = listed.get(file.path);
        if (!info) continue;
        if (isUnknownQuiet(file.path, info, cutoffMs)) quiet.add(file.path);
        else look(file, info);
      }
      waiting = quiet;
      first = false; // a folder that appears later is new work: read it all
    } finally {
      busy = false;
    }
  }

  const run = () => {
    try {
      tick();
    } catch (error) {
      onError?.(error);
    }
  };
  // The first look runs just after watchLogs returns (as when reads were async), so a caller has wired everything
  // before the first event arrives.
  const soon = setImmediate(run);
  const timer = setInterval(run, everyMs);
  return () => {
    stopped = true;
    clearImmediate(soon);
    clearInterval(timer);
  };
}
