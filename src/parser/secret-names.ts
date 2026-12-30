/**
 * Hides a value behind a name that sounds secret, in every way logs write one: `NAME=x`, `password: x`, `"apiKey": "x"`,
 * `**Password:** x`, a table cell, `--token x`. Names are judged word by word, so "monkey", "compass", "author" and
 * "tokens" are not secret names.
 */
export const HIDDEN = "•••";

/** A word that ends like this makes the name secret wherever it stands in it (`SECRET_KEY_BASE`, `client_secret_value`). */
const STRONG =
  /(?:passwords?|passwd|passphrase|secrets?|credentials?|token|authorization|(?:api|access|private|secret)key)$/;
/** ... unless the name ends in one of these: then it tells something about the secret, not the secret itself. */
const ABOUT = new Set(
  "count limit expiry length type name url path file id ttl field form policy reset stdin".split(" "),
);
/** `sort_key` and its like are names of data, not keys to a door. */
const DATA_KEYS = new Set(
  "sort primary foreign cache partition row public unique composite group object index map storage hot".split(" "),
);
/** Values that only say what kind of thing belongs there (`token: string`). */
const KIND = /^(?:string|number|boolean|null|undefined|true|false|none)[,;)}]*$/i;

/** `strict` is for `name: x` and `--name x`, which prose has too: there a lone "key", "pass" or "auth" does not count. */
function isSecretName(name: string, strict: boolean): boolean {
  if (/^(?:OLD)?PWD$/.test(name)) return false; // the shell's folder
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((w) => w.replace(/\d+$/, ""))
    .filter(Boolean);
  const last = words.at(-1) ?? "";
  if (words.some((w) => STRONG.test(w))) return !ABOUT.has(last);
  if (last === "pwd") return true;
  if (last === "pass" || last === "auth") return !strict || (last === "pass" && words.length > 1);
  return last === "key" && (words.length > 1 ? !DATA_KEYS.has(words.at(-2) ?? "") : !strict);
}

/**
 * Quoted, up to its closing quote. Without one: `"` hides the rest of the line, and `'` or "`" does so only in a line that
 * an older Lens cut off ("…"), since there it is an apostrophe otherwise ('twas).
 */
const QUOTED = [
  String.raw`"(?:\\[^]|[^"\\])*"|"[^\n]*`,
  String.raw`'(?:\\[^]|[^'\\])*'|'[^\n]*…$`,
  String.raw`“[^”\n]*(?:”|$)`,
  "`[^`\\n]*`|`[^\\n]*…$",
].join("|");
const TAIL = String.raw`(?:${QUOTED}|[^\s,;:)\]}"'${"`"}])*`;
/**
 * One value, from where it starts: hidden already, quoted (also cut off), a YAML block, after a shell line break, the
 * next table cell, a list, an object, a scheme and its key.
 */
const VALUE = new RegExp(
  [
    HIDDEN,
    String.raw`\\"(?:(?!\\")[^])*(?:\\"|$)`,
    String.raw`(?!${"```"})\$?(?:${QUOTED})${TAIL}`,
    String.raw`[|>][+-]?[ \t]*\r?\n[ \t]+[^\n]*(?:\n[ \t]+[^\n]*)*`,
    String.raw`\\\r?\n[ \t]*\S+`,
    String.raw`\|[ \t]+[^|\n]+`,
    String.raw`\[[^\]]{0,300}\]${TAIL}`,
    String.raw`\{[^}]{0,300}\}${TAIL}`,
    String.raw`(?:Bearer|Basic|Token|ApiKey|Digest)[ \t]+\S+`,
    // The rest of a word, but never the fence of a code block.
    String.raw`(?!${"```"})\S+`,
  ].join("|"),
  "iy",
);
/** A name, what may close it (a quote, `**`, a bracket), and the sign that a value follows. */
const NAMED =
  /(?<![\w./-])((?:api|access|private|secret|auth) key|[\w.-]{1,80})([*_`"'\]\\]{0,4})[ \t]*(?:(?::=|=>|=(?![=>]))[ \t]*|:(?![:=])[*_`]{0,3}[ \t]*(?:\r?\n[ \t]*)?)/gi;
const FLAG = /(?<![\w-])--([\w-]{1,80})(?:[ \t]+|["'],[ \t]*)(?!--)/g;
/** A table row, `| name | value |`: judged cell by cell, since one pattern for a row of spaces took minutes. */
const ROW = /^[ \t]*\|[^\n]*$/gm;

/** Hides the value after every `sign` whose name is secret. The name is judged first: a value can be a whole line. */
function hideAfter(text: string, sign: RegExp, secret: (found: RegExpExecArray) => boolean): string {
  let out = "";
  let from = 0;
  sign.lastIndex = 0;
  for (let found = sign.exec(text); found; found = sign.exec(text)) {
    if (!secret(found)) continue;
    const start = sign.lastIndex;
    VALUE.lastIndex = start;
    const value = VALUE.exec(text)?.[0] ?? "";
    if (!value || KIND.test(value)) continue;
    out += text.slice(from, start) + HIDDEN;
    from = start + value.length;
    sign.lastIndex = from;
  }
  return out + text.slice(from);
}

const afterName = (found: RegExpExecArray): boolean => {
  const plainColon = /:\s*$/.test(found[0]) && !/["']/.test(found[2] ?? "");
  // `"key": "ArrowDown"` is data; `KEY=x` is not.
  if (/^key$/i.test(found[1] ?? "") && !/=\s*$/.test(found[0])) return false;
  return isSecretName(found[1] ?? "", plainColon);
};
const afterFlag = ([, name = ""]: RegExpExecArray): boolean => isSecretName(name, true) || /^pass$/i.test(name);

/** Hides the cell after one that holds only a secret name; a cell of several words describes, it is no value. */
function hideCells(row: string): string {
  const cells = row.split("|");
  for (let i = 1; i + 1 < cells.length; i++) {
    const name = (cells[i] ?? "").trim().replace(/^[*_`]+|[*_`:]+$/g, "");
    const value = (cells[i + 1] ?? "").trim();
    if (name.length <= 80 && value && !/\s/.test(value) && !/^:?-+:?$/.test(value) && isSecretName(name, true))
      cells[i + 1] = ` ${HIDDEN} `;
  }
  return cells.join("|");
}

export function hideNamed(text: string): string {
  return hideAfter(hideAfter(text, NAMED, afterName), FLAG, afterFlag).replace(ROW, hideCells);
}
