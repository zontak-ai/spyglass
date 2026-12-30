// The parser layer: a Claude Code log line -> Lens events. Pure; no file system, no network.

export type { NightEvent, ParseResult } from "./events.js";
export { HANDBACK_TOOL } from "./events.js";
export { parseAgentMeta, parseLine, parseLog } from "./line.js";
export { REDACT_VERSION, redactEvent } from "./redact.js";
export { toolSummary } from "./summary.js";
