import type { NightEvent } from "./events.js";

/**
 * Lens shows commands, searches and replies on a screen, maybe a shared one. Anything that looks like a secret is
 * hidden before it is shown or stored: a value behind a name that sounds secret (`NAME=x`, `password: x`,
 * `"apiKey": "x"`, `--token x`), the sign-in part of an address, bearer tokens, known key formats, long random strings,
 * and the query string of a URL. When in doubt it hides: a lost word costs less than a shown password.
 */
const HIDDEN = "•••";
/** Quoted (also escaped, also cut off before its closing quote), or up to the next space. */
const VALUE = String.raw`•••|\\?"[^"]*(?:"|$)|\\?'[^']*(?:'|$)|(?:Bearer|Basic)[ \t]+\S+|\S+`;
/** Names are at most 60 characters around the word, so a huge line stays quick. Any name with one of these in it: for forms that prose does not have (`NAME=x` and quoted names). */
const WIDE = String.raw`[\w-]{0,60}(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|PASS|PWD|AUTH|CREDENTIAL)[\w-]{0,60}`;
/** Names that END in one of these: for `name: x` and `--name x`, so that "Author: Ann" and "tokens: 1200" stay. */
const NARROW = String.raw`[\w-]{0,60}(?:PASSWORD|PASSWD|PASSPHRASE|PWD|SECRET|TOKEN|CREDENTIALS?|AUTHORIZATION|(?:API|ACCESS|PRIVATE|SECRET)KEY|[_-]KEY)`;

const ASSIGNED = new RegExp(String.raw`\b(${WIDE})=(?:${VALUE})`, "gi");
const QUOTED_NAME = new RegExp(String.raw`(["'])(${WIDE})(\\?["'][ \t]*[:=][ \t]*)(?:${VALUE})`, "gi");
const COLON = new RegExp(String.raw`\b(${NARROW})(:[ \t]*)(?:${VALUE})`, "gi");
const FLAG = new RegExp(String.raw`(^|\s)(--(?:${NARROW}|[\w-]{0,60}PASS))([ \t]+)(?!-)(?:${VALUE})`, "gi");
/** `scheme://user:pass@host` and `scheme://token@host`: all of it up to the last @ before the path. */
const SIGN_IN = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s/"'`]*@/gi;
const BEARER = /\b(Bearer|Basic|token)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KNOWN =
  /\b(sk-ant-[\w-]+|sk-[A-Za-z0-9]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|gl[a-z]{2,5}-[\w.-]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g;
/** 40 characters of base64 with a digit, a small and a capital letter: an AWS secret key, also with `/` or `+` in it. */
const AWS_SECRET =
  /(?<![A-Za-z0-9/+=])(?=[A-Za-z/+]*\d)(?=[a-z0-9/+]*[A-Z])(?=[A-Z0-9/+]*[a-z])[A-Za-z0-9/+]{40}(?![A-Za-z0-9/+=])/g;
const LONG_WORD = /\b[A-Za-z0-9_-]{32,}\b/g;
/** Letters and digits together are looked for in the word that was found: as part of the pattern, one long line of dashes took minutes. */
const hideRandom = (word: string): string => (/\d/.test(word) && /[A-Za-z]/.test(word) ? HIDDEN : word);
const URL_QUERY = /(https?:\/\/[^\s?#"']+)[?#][^\s"']*/g;

/** Raise by one whenever this filter learns a new form: the history then passes its stored rows through it once more. */
export const REDACT_VERSION = 1;

export function redact(text: string): string {
  return text
    .replace(SIGN_IN, `$1${HIDDEN}@`)
    .replace(URL_QUERY, "$1?…")
    .replace(ASSIGNED, `$1=${HIDDEN}`)
    .replace(QUOTED_NAME, `$1$2$3${HIDDEN}`)
    .replace(COLON, `$1$2${HIDDEN}`)
    .replace(FLAG, `$1$2$3${HIDDEN}`)
    .replace(BEARER, `$1 ${HIDDEN}`)
    .replace(KNOWN, HIDDEN)
    .replace(AWS_SECRET, HIDDEN)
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
