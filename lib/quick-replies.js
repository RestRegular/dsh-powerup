/**
 * Quick replies: the reply-format half.
 *
 * The Agent appends a fenced `powerup-replies` block to its reply; the Client
 * parses that block out of the rendered message, hides the raw text and renders
 * the options as tappable buttons. There is no Host tool and no stored state —
 * the options live in the reply itself, so they cannot go stale.
 *
 * This module holds the pure parsing logic so offline tests can exercise it
 * without loading DSH packages.
 */

/** Maximum number of buttons offered at once. */
export const QUICK_REPLIES_LIMIT = 8;

/** Maximum characters of a button label. */
export const QUICK_LABEL_LIMIT = 80;

/** Maximum characters of the message a button sends. */
export const QUICK_MESSAGE_LIMIT = 4000;

/**
 * Sentinel fence language. The model appends a fenced block tagged with this
 * language; the Client parses it out of the rendered reply, hides the block and
 * renders the options as tappable buttons instead.
 */
export const QUICK_REPLIES_TEXT_FENCE = 'powerup-replies';

/** Optional first line inside the block; also used to detect it in the DOM. */
export const QUICK_REPLIES_TEXT_MARKER = '@quick-replies';

/** Bound and clean arbitrary text. */
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/gu, '').trim().slice(0, limit);
}

/**
 * Normalize a raw options array into a bounded, UI-safe list.
 * @param {unknown} raw
 * @returns {Array<{label: string, message: string}>}
 */
export function normalizeQuickReplies(raw) {
  if (!Array.isArray(raw)) return [];
  const options = [];
  const seen = new Set();
  for (const item of raw) {
    if (options.length >= QUICK_REPLIES_LIMIT) break;
    if (item === null || typeof item !== 'object') continue;
    // Accept both {label, message} and the convenient {label, text} alias.
    const label = cleanText(item.label ?? item.title, QUICK_LABEL_LIMIT);
    const message = cleanText(item.message ?? item.text, QUICK_MESSAGE_LIMIT);
    if (label === '' || message === '') continue;
    const key = `${label}\u0000${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    options.push({ label, message });
  }
  return options;
}

// ---------------------------------------------------------------------------
// The options written as a fenced block inside the reply.
//
//   ```powerup-replies
//   @quick-replies
//   继续 :: 好的，请继续
//   重新生成 :: 请重新生成这一段
//   ```
//
// One option per line, `label :: message`. The marker line is optional but
// recommended: it is the cheapest unambiguous way to recognise the block once
// the fence language is no longer visible in the rendered DOM.
// ---------------------------------------------------------------------------

/** Fence line: up to three spaces, three or more backticks/tildes, then the info string. */
const TEXT_FENCE_RE = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*$/u;

/** `label :: message`, also accepting full-width `：：` and `=>`. */
const TEXT_OPTION_SEPARATOR_RE = /[ \t]*(?:::|：：|=>)[ \t]*/u;

function splitTextLines(value) {
  return String(value ?? '').replace(/\r\n?/gu, '\n').split('\n');
}

/**
 * Locate the first sentinel fence in a markdown string.
 * @param {string} source
 * @returns {{lines: string[], start: number, end: number, content: string[]} | null}
 */
export function findQuickReplyTextBlock(source) {
  const lines = splitTextLines(source);
  for (let index = 0; index < lines.length; index += 1) {
    const match = TEXT_FENCE_RE.exec(lines[index]);
    if (match === null) continue;
    const fence = match[1];
    if (match[2].toLowerCase() !== QUICK_REPLIES_TEXT_FENCE) continue;
    const closer = new RegExp(`^[ \\t]{0,3}${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`, 'u');
    for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
      if (closer.test(lines[cursor])) {
        return { lines, start: index, end: cursor, content: lines.slice(index + 1, cursor) };
      }
    }
    // Unterminated fence (still streaming): treat the rest as the body.
    return { lines, start: index, end: lines.length - 1, content: lines.slice(index + 1) };
  }
  return null;
}

/** Whether a markdown string carries a sentinel fence at all. */
export function hasQuickReplyTextBlock(source) {
  return findQuickReplyTextBlock(source) !== null;
}

/** Parse one option line into `{label, message}`, or null when it is not one. */
function parseOptionLine(line) {
  const text = line.trim();
  if (text === '' || text === QUICK_REPLIES_TEXT_MARKER) return null;
  const match = TEXT_OPTION_SEPARATOR_RE.exec(text);
  if (match === null) return null;
  const label = text.slice(0, match.index).trim();
  const message = text.slice(match.index + match[0].length).trim();
  if (label === '' || message === '') return null;
  return { label, message };
}

/**
 * Parse the reply options out of a sentinel block (or out of bare option lines
 * when the model forgot the fence). Bounded and deduplicated.
 * @param {string} source
 * @returns {Array<{label: string, message: string}>}
 */
export function parseQuickReplyTextBlock(source) {
  const block = findQuickReplyTextBlock(source);
  const lines = splitTextLines(source);
  // A reply that carries some other fenced block is a code answer, not a
  // quick-reply one: never fall back to scanning its body for option lines.
  if (block === null && lines.some((line) => TEXT_FENCE_RE.test(line))) return [];
  const body = block !== null ? block.content : lines;
  const options = [];
  for (const line of body) {
    const option = parseOptionLine(line);
    if (option !== null) options.push(option);
  }
  return normalizeQuickReplies(options);
}

/**
 * Remove the sentinel block from a markdown string, keeping the surrounding
 * prose tidy. Used by tests and by any consumer that needs plain text.
 * @param {string} source
 */
export function stripQuickReplyTextBlock(source) {
  const block = findQuickReplyTextBlock(source);
  if (block === null) return String(source ?? '');
  const kept = [...block.lines.slice(0, block.start), ...block.lines.slice(block.end + 1)];
  return kept.join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}

/**
 * Recognise a rendered code block as the sentinel block. The rendered DOM no
 * longer carries the fence language, so this works from the block body: either
 * the marker line is there, or every non-empty line is an option line.
 * @param {string} content
 */
export function isQuickReplyTextBlockContent(content) {
  const lines = splitTextLines(content).map((line) => line.trim()).filter((line) => line !== '');
  if (lines.length === 0) return false;
  if (lines[0] === QUICK_REPLIES_TEXT_MARKER) return true;
  // Without the marker, require a list: one stray `a :: b` line inside an
  // ordinary code sample must not turn into buttons.
  if (lines.length < 2) return false;
  return lines.every((line) => parseOptionLine(line) !== null);
}
