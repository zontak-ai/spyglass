import { basename } from "node:path";
import type { RootOf } from "./root.js";
import { QUIET_MS } from "./workers.js";

/** Where a main session's steps went in ONE project: its latest step there,. */
export type Spot = { folder: string; step: string | null; lastAt: string };

/**
 * Files one tool call of a main session by where it works (the same rule as a background agent: the repositories its
 * paths belong to, a worktree counting as its main repository). A step that names no repository stays with the
 * session's own folder. A step that touches two repositories counts in both.
 */
export function placeStep(
  places: Map<string, Spot>,
  ownFolder: string,
  paths: readonly string[],
  rootOf: RootOf,
  step: string,
  at: string,
): void {
  const folders = new Set<string>();
  for (const p of paths) {
    const root = rootOf(p);
    if (root) folders.add(root.root);
  }
  if (!folders.size) folders.add(ownFolder);
  for (const folder of folders) {
    const project = basename(folder) || folder;
    const spot = places.get(project) ?? { folder, step: null, lastAt: "" };
    spot.step = step;
    if (at > spot.lastAt) spot.lastAt = at;
    places.set(project, spot);
  }
}

export type NowRow = { who: string; what: string; at: string };

/** What is happening now: the sessions' own steps in this project. A step quiet for longer than `QUIET_MS` is over. */
export function nowRows(
  sessions: { title: string | null; places: Map<string, Spot> }[],
  project: string,
  nowMs: number,
): NowRow[] {
  const now: NowRow[] = [];
  for (const s of sessions) {
    const spot = s.places.get(project); // only the steps that worked in THIS project
    if (spot?.step && nowMs - Date.parse(spot.lastAt) <= QUIET_MS)
      now.push({ who: s.title ?? "Session", what: spot.step, at: spot.lastAt });
  }
  return now;
}
