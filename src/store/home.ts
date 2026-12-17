import { join } from "node:path";

/**
 * Text with the home folder shown as `~`, wherever it stands: a step keeps a command's program word and a search's raw
 * pattern. The name must end there, or a neighbouring folder whose name starts the same would pass for it.
 */
export function homeHider(home: string): (text: string) => string {
  if (!home) return (text) => text;
  const homeFolder = new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_-])`, "gu");
  return (text) => text.replace(homeFolder, "~");
}

/**
 * A path with a leading `~` turned into the home folder: `~` alone becomes `home`, `~/x` becomes `<home>/x`.
 * Anything else (an absolute path, `~other/x`) is returned as is.
 */
export const expand = (path: string, home: string): string =>
  path === "~" ? home : path.startsWith("~/") ? join(home, path.slice(2)) : path;
