import { basename } from "node:path";
import type { NightEvent } from "../parser/index.js";
import { type Parts, partsOf, type Source } from "./desk-parts.js";
import { type Trouble, troubleFrom } from "./trouble.js";
import { KEEP_MS, QUIET_MS } from "./workers.js";

/**
 * Desks: one per live agent on this computer (main sessions and background agents), served read only at
 * `GET /agents` for Motherboard's Agents tab. `Desk` and `DesksView` are board-kit's `Agent` and `Agents` at commit
 * 0c60024 (`src/contract.ts`, copied to test/fixtures/); this file is the only place that knows the mapping.
 * The contract has no field for tokens or for why an agent waits. Tokens stay in the store (`DeskTokens`) until board-kit
 * adds one (see decisions.md); the reason goes out as the desk's newest step. `costUsd` is always null: no price table,
 * the owner is on a flat plan. `action` stays unset: desks are read only here.
 */
export type DeskState = "working" | "waits" | "done" | "idle";
export type Desk = {
  id: string;
  title: string;
  role?: string;
  ticket?: string;
  project?: string;
  model?: string;
  state?: DeskState;
  stage?: number;
  steps?: string[];
  stepCount?: number;
  costUsd?: number | null;
  minutes?: number;
  action?: "answer" | "approve";
  finishedAt?: string;
  idleMinutes?: number;
};
export type DesksView = { list?: Desk[]; doneToday?: number; stepsPerHour?: number };
export type DeskTokens = { total: number; input: number; output: number; cacheRead: number; cacheWrite: number };

type UsageEvent = Extract<NightEvent, { kind: "turn.usage" }>;
/** What the board keeps nowhere else, per main session (`main:<id>`) and per agent (`agent:<id>`). */
export type Mark = {
  model: string | null;
  tokens: DeskTokens | null;
  /** What each message id counts for: a later line of it, or a log read again from the top, replaces its count. */
  counted: Map<string, DeskTokens>;
  /** The `AskUserQuestion` call still waiting for its answer. */
  asking: string | null;
  /** A background agent's own trouble (main sessions keep theirs on the board). */
  trouble: Trouble | null;
  /** A main session's steps and its first event's time (the board keeps only its latest step per project). */
  steps: number;
  recent: string[];
  startedAt: string | null;
  /** This agent's own newest event. */
  lastAt: string;
};

const SHOWN = 50;
const RECENT = 3;
const ZERO: DeskTokens = { total: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const keyOf = (e: { sessionId: string; agentId?: string }) =>
  e.agentId ? `agent:${e.agentId}` : `main:${e.sessionId}`;

function tokensOf(e: UsageEvent): DeskTokens {
  const t = {
    input: e.inputTokens,
    output: e.outputTokens,
    cacheRead: e.cacheReadTokens,
    cacheWrite: e.cacheWriteTokens,
  };
  return { ...t, total: t.input + t.output + t.cacheRead + t.cacheWrite };
}

function addUsage(m: Mark, e: UsageEvent): void {
  const now = tokensOf(e);
  const counted = m.counted.get(e.messageId) ?? ZERO;
  const sum = m.tokens ?? ZERO;
  m.tokens = {
    total: sum.total - counted.total + now.total,
    input: sum.input - counted.input + now.input,
    output: sum.output - counted.output + now.output,
    cacheRead: sum.cacheRead - counted.cacheRead + now.cacheRead,
    cacheWrite: sum.cacheWrite - counted.cacheWrite + now.cacheWrite,
  };
  m.counted.set(e.messageId, now);
  m.model = e.model;
}

/** Tokens, model, open questions and a main session's steps, from the events (the board's other state stays in Board). */
export class DeskLog {
  private marks = new Map<string, Mark>();

  get(key: string): Mark | undefined {
    return this.marks.get(key);
  }

  /** How many marks are kept, and how many message counts they hold between them. */
  size(): { desks: number; tokenEntries: number } {
    let tokenEntries = 0;
    for (const m of this.marks.values()) tokenEntries += m.counted.size;
    return { desks: this.marks.size, tokenEntries };
  }

  /**
   * Drops the marks whose owner (`main:<id>` / `agent:<id>`) left the board, and those whose own newest event is older
   * than `cutoffMs`. A mark with no time yet goes only with its owner. Its token counts go with it.
   */
  forget(cutoffMs: number, isKept: (key: string) => boolean): void {
    for (const [key, m] of this.marks) {
      const isOld = m.lastAt !== "" && Date.parse(m.lastAt) < cutoffMs;
      if (isOld || !isKept(key)) this.marks.delete(key);
    }
  }

  note(e: NightEvent): void {
    const key = keyOf(e);
    const m = this.marks.get(key) ?? {
      model: null,
      tokens: null,
      counted: new Map(),
      asking: null,
      trouble: null,
      steps: 0,
      recent: [],
      startedAt: null,
      lastAt: "",
    };
    this.marks.set(key, m);
    if (e.at) {
      m.startedAt ??= e.at;
      if (e.at > m.lastAt) m.lastAt = e.at;
    }
    if (e.kind === "turn.usage") addUsage(m, e);
    else if (e.kind === "session.trouble") m.trouble = troubleFrom(e);
    else if (e.kind === "tool.result" && e.toolUseId === m.asking) m.asking = null;
    else if (e.kind === "reply" || e.kind === "prompt") m.trouble = null;
    else if (e.kind === "tool.use") {
      m.asking = e.tool === "AskUserQuestion" ? e.toolUseId : null;
      m.trouble = null;
      m.steps++;
      m.recent = [...m.recent, e.summary].slice(-RECENT);
    }
  }
}

type Seated = { desk: Desk; lastAt: string };

/**
 * Plain words for why an agent stopped. The page keeps the same table (`WHY` in src/web/client-end.ts); the store may
 * not import web, so a test keeps the two equal.
 */
export const STOP_WORDS: Record<Trouble["reason"], string> = {
  usage_limit: "Paused: usage limit",
  connection: "Waiting on Claude: connection trouble",
  login: "Logged out: run /login in Claude Code",
  api: "Stopped: an API error",
};

/** The contract has no field for why a desk waits, so the reason goes out as its newest step, with the reset in local time. */
function stopLine(t: Trouble): string {
  const words = STOP_WORDS[t.reason] ?? STOP_WORDS.api;
  const reset = t.resetsAt ? new Date(t.resetsAt) : null;
  if (!reset || Number.isNaN(reset.getTime())) return words;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${words}, resumes ${two(reset.getHours())}:${two(reset.getMinutes())}`;
}

/**
 * Text with the home folder shown as `~`, wherever it stands: a step keeps a command's program word and a search's raw
 * pattern. The name must end there, or a neighbouring folder whose name starts the same would pass for it.
 */
function homeHider(home: string): (text: string) => string {
  if (!home) return (text) => text;
  const homeFolder = new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "gu");
  return (text) => text.replace(homeFolder, "~");
}

/** One desk, or null when it was quiet too long to count as live. */
function deskOf(p: Parts, nowMs: number, hideHome: (text: string) => string): Seated | null {
  const at = Date.parse(p.lastAt);
  if (!p.folder || Number.isNaN(at) || nowMs - at > KEEP_MS) return null;
  const active = p.working && nowMs - at <= QUIET_MS;
  const state: DeskState = p.trouble || (p.working && p.mark?.asking) ? "waits" : active ? "working" : "idle";
  const start = p.startedAt ? Date.parse(p.startedAt) : Number.NaN;
  const desk: Desk = {
    id: p.id,
    title: hideHome(p.title),
    role: p.role,
    ...(p.ticket && { ticket: p.ticket }),
    project: basename(p.folder) || p.folder,
    ...(p.mark?.model && { model: p.mark.model }),
    state,
    steps: (p.trouble ? [...p.recent, stopLine(p.trouble)] : p.recent).slice(-RECENT).map(hideHome),
    stepCount: p.steps,
    costUsd: null,
    ...(!Number.isNaN(start) && { minutes: Math.round(Math.max(0, (active ? nowMs : at) - start) / 60_000) }),
    ...(state === "idle" && { idleMinutes: Math.floor((nowMs - at) / 60_000) }),
  };
  return { desk, lastAt: p.lastAt };
}

/** Every live desk: waiting for the owner first, then the active ones, then the newest. The whole list, uncut. */
function seatedOf(src: Source, nowMs: number): Seated[] {
  const hideHome = homeHider(src.home);
  const seated = partsOf(src, nowMs)
    .map((p) => deskOf(p, nowMs, hideHome))
    .filter((s) => s !== null);
  seated.sort(
    (a, b) =>
      Number(b.desk.state === "waits") - Number(a.desk.state === "waits") ||
      Number(b.desk.state === "working") - Number(a.desk.state === "working") ||
      b.lastAt.localeCompare(a.lastAt),
  );
  return seated;
}

/** Every live desk in `seatedOf`'s order; at most 50. */
export function desksOf(src: Source, nowMs: number): DesksView {
  return {
    list: seatedOf(src, nowMs)
      .slice(0, SHOWN)
      .map((s) => s.desk),
  };
}
