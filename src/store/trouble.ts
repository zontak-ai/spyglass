import type { NightEvent } from "../parser/index.js";
import type { Spot } from "./places.js";

/** Work stopped by the API: shown until the next real step clears it (ticket 5). */
export type Trouble = {
  reason: "usage_limit" | "connection" | "login" | "api";
  since: string;
  resetsAt: string | null;
  text: string;
};
/** One thing stopped, for the message line: who, why, since when, and when a usage limit resets. */
export type Alert = Trouble & { who: string };
type TroubleEvent = Extract<NightEvent, { kind: "session.trouble" }>;

export const troubleFrom = (e: TroubleEvent): Trouble => ({
  reason: e.reason,
  since: e.at,
  resetsAt: e.resetsAt,
  text: e.text,
});

/** A stop nobody went on with leaves the board after this long: a night's stop is still there in the morning. */
export const ALERT_MS = 12 * 3600_000;
type Stoppable = { title: string | null; trouble: Trouble | null; places: Map<string, Spot> };

/**
 * Everything stopped right now in one project: the sessions' trouble, newest first. A stop is over once a session
 * took a step in the project after it, or `ALERT_MS` after it began (for a usage limit: after its reset).
 */
export function alertsOf(sessions: Stoppable[], project: string, nowMs: number): Alert[] {
  const lastStep = Math.max(...sessions.map((s) => Date.parse(s.places.get(project)?.lastAt ?? "") || 0));
  const out: Alert[] = [];
  for (const { title, trouble } of sessions) {
    if (!trouble || lastStep > Date.parse(trouble.since)) continue;
    const from = Math.max(Date.parse(trouble.since), Date.parse(trouble.resetsAt ?? "") || 0);
    if (nowMs - from <= ALERT_MS) out.push({ who: title ?? "Session", ...trouble });
  }
  return out.sort((a, b) => b.since.localeCompare(a.since));
}
