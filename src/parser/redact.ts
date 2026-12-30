import type { NightEvent } from "./events.js";
import { HIDDEN, hideNamed } from "./secret-names.js";

/**
 * Lens shows commands, searches and replies on a screen, maybe a shared one. Anything that looks like a secret is
 * hidden before it is shown or stored: a value behind a name that sounds secret (`secret-names.ts`), the sign-in part of
 * an address, bearer tokens, known key formats, long random strings, and the query string of a URL. When in doubt it
 * hides: a lost word costs less than a shown password.
 */
/** `scheme://user:pass@host`, up to the last @ within 300 characters: a password may hold `/`, `#` and `@`. A port is no password. */
const SIGN_IN =
  /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/?#:@"'`[]*:(?!(?:\d{1,5}|\$\{\w+\})(?:[/?#\s]|$))[^\s"'`<>]{0,300}@/gi;
const TOKEN_AT = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)(?!git@)[^\s/?#:"'`]{1,300}@/gi;
/** `user:pass@host` with no scheme; `cc:ann@example.com`, `npm:react@18.2` and an image's `@sha256:` are none. */
const BARE_SIGN_IN =
  /(?<![\w:/.@•-])(?!(?:mailto|cc|bcc|to|from|by|npm|git|workspace):)[\w.+-]{1,64}:[^\s@/:"'`]{1,128}@(?!sha256:)(?=[a-z][\w-]*(?:\.[a-z]|:\d))/gi;
/** The same, cut off before its @ by an older Lens, which cut first lines short. */
const CUT_SIGN_IN = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/?#:@"'`]+:(?!\d{0,5}(?:[/?#…]|$))[^\s@"'`]{0,150}…$/i;
const BEARER = /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN =
  /(?<![A-Za-z0-9])(?:sk-ant-[\w-]+|sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|gl[a-z]{2,5}-[\w.-]{20,}|GR1348941[\w-]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+|(?:sk-|gh[pousr]_|glpat-|AKIA)[\w-]*…$)/g;
/** 40 characters of base64, with `/` or `+` too: an AWS secret key. A file's path has an ending or hardly any digits. */
const BASE64_40 = /(?<![A-Za-z0-9/+])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+]|\.\w)/g;
const LONG_WORD = /\b[A-Za-z0-9_-]{32,}\b/g;
const URL = /https?:\/\/[^\s"']+/g;

// Checks on what a pattern found, not part of the pattern: there, one long line of dashes took minutes.
const hideKey = (word: string): string =>
  /\d.*\d/.test(word) && /[a-z]/.test(word) && /[A-Z]/.test(word) ? HIDDEN : word;
const hideRandom = (word: string): string => (/\d/.test(word) && /[A-Za-z]/.test(word) ? HIDDEN : word);
const cutQuery = (url: string): string => {
  const end = url.search(/[?#]/);
  return end < 0 ? url : `${url.slice(0, end)}?…`;
};

/** Raise by one whenever this filter learns a new form: the history then passes its stored rows through it once more. */
export const REDACT_VERSION = 1;

export function redact(text: string): string {
  return hideNamed(
    text
      .replace(SIGN_IN, `$1${HIDDEN}@`)
      .replace(TOKEN_AT, `$1${HIDDEN}@`)
      .replace(CUT_SIGN_IN, `$1${HIDDEN}`)
      .replace(BARE_SIGN_IN, `${HIDDEN}@`)
      .replace(URL, cutQuery),
  )
    .replace(BEARER, `$1 ${HIDDEN}`)
    .replace(KNOWN, HIDDEN)
    .replace(BASE64_40, hideKey)
    .replace(LONG_WORD, hideRandom);
}

/** The same event with its free text through the filter again; the very same object when nothing changed. */
export function redactEvent(event: NightEvent): NightEvent {
  if ("text" in event) {
    const text = redact(event.text);
    return text === event.text ? event : { ...event, text };
  }
  if ("title" in event) {
    const title = redact(event.title);
    return title === event.title ? event : { ...event, title };
  }
  if ("summary" in event) {
    const summary = redact(event.summary);
    return summary === event.summary ? event : { ...event, summary };
  }
  return event;
}
