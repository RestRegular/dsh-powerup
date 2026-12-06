/**
 * Quick replies: the model-facing half.
 *
 * The Agent calls `powerup_quick_replies` to publish a small set of tappable
 * message options for the current session. The options are stored in the
 * central Power-Up state file; the Client polls a matching Host route and
 * renders them under the last assistant message. The options disappear once the user sends
 * any message (clicking an option is itself a message send).
 *
 * This module holds the pure normalization/storage logic so offline tests can
 * exercise it without loading DSH packages.
 */

/** Maximum number of buttons offered at once. */
export const QUICK_REPLIES_LIMIT = 8;

/** Maximum characters of a button label. */
export const QUICK_LABEL_LIMIT = 80;

/** Maximum characters of the message a button sends. */
export const QUICK_MESSAGE_LIMIT = 4000;

/** Stable tool name registered with the Host tool registry. */
export const QUICK_REPLIES_TOOL_NAME = 'powerup_quick_replies';

/**
 * Sentinel fence language for the text-mode format. The model appends a fenced
 * block tagged with this language; the Client parses it out of the rendered
 * reply, hides the block and renders the options as tappable buttons instead.
 */
export const QUICK_REPLIES_TEXT_FENCE = 'powerup-replies';

/** Optional first line inside the block; also used to detect it in the DOM. */
export const QUICK_REPLIES_TEXT_MARKER = '@quick-replies';

export const QUICK_REPLIES_DESCRIPTION = [
  'Offer the user a short list of tappable reply options in the current conversation.',
  'At the end of your turn, whenever you need to ask the user anything — a confirmation, a choice, a missing detail, or how to proceed — call this tool to offer tappable reply options instead of leaving a plain open-ended question.',
  'Use this after answering when the next step has a few obvious choices (for example confirm, reject, or a follow-up question).',
  'Each option has a short button label and the full message that is sent when it is tapped.',
  'The options are shown under the last assistant message and are removed automatically once the user sends any message.',
  'Pass an empty options list to clear the current options without waiting for a message.',
].join(' ');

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
// Text mode: the same options written as a fenced block inside the reply.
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
 * when the model forgot the fence). Bounded and deduplicated like the tool path.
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

/**
 * Create the central-state writer used by both the tool and the HTTP route.
 * @param {{ storePath: (file: string) => string, readFile: (path: string, enc: string) => string,
 *          writeFile: (path: string, data: string, enc: string) => void,
 *          mkdir: (path: string, opts: object) => void,
 *          dirname: (path: string) => string,
 *          file: string,
 *          now?: () => number,
 *          uuid?: () => string }} deps
 */
export function createQuickRepliesStore(deps) {
  const file = deps?.file;
  const now = typeof deps?.now === 'function' ? deps.now : () => Date.now();
  const uuid = typeof deps?.uuid === 'function' ? deps.uuid : () => `q-${Math.random().toString(36).slice(2)}`;
  if (typeof file !== 'string' || file === '') throw new TypeError('createQuickRepliesStore requires a file');

  const readAll = () => {
    try {
      const parsed = JSON.parse(deps.readFile(file, 'utf8'));
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (error) {
      if (error?.code === 'ENOENT') return {};
      return {};
    }
  };

  const writeAll = (all) => {
    deps.mkdir(deps.dirname(file), { recursive: true });
    deps.writeFile(file, JSON.stringify(all, null, 2) + '\n', 'utf8');
  };

  return {
    /** @param {string} sessionId */
    read(sessionId) {
      if (typeof sessionId !== 'string' || sessionId === '') return { options: [], version: '' };
      const record = readAll()[sessionId];
      const options = record !== null && typeof record === 'object' ? normalizeQuickReplies(record.options) : [];
      const version = record !== null && typeof record === 'object' && typeof record.version === 'string' ? record.version : '';
      return { options, version };
    },
    /**
     * Replace a session's options. An empty list removes the session record.
     * @param {string} sessionId
     * @param {unknown} rawOptions
     */
    set(sessionId, rawOptions) {
      if (typeof sessionId !== 'string' || sessionId === '') throw new TypeError('sessionId is required');
      const options = normalizeQuickReplies(rawOptions);
      const all = readAll();
      if (options.length === 0) delete all[sessionId];
      else all[sessionId] = { options, version: `${now()}-${uuid()}`, updatedAt: now() };
      writeAll(all);
      return { options, version: all[sessionId]?.version ?? '' };
    },
    /**
     * Clear a session's options only when a version matches (used when the
     * user sends a message, so a stale clear cannot erase newer options).
     * @param {string} sessionId
     * @param {string} version
     */
    clearIfVersion(sessionId, version) {
      if (typeof sessionId !== 'string' || sessionId === '') return false;
      const all = readAll();
      const record = all[sessionId];
      if (record === null || typeof record !== 'object') return false;
      if (typeof version === 'string' && version !== '' && record.version !== version) return false;
      delete all[sessionId];
      writeAll(all);
      return true;
    },
  };
}

/**
 * Build the tool definition. `defineTool` is passed in from the Host so this
 * module stays importable by offline tests.
 * @param {(definition: unknown) => any} defineTool
 * @param {{ getSessionId: () => string, getStore: () => any }} options
 */
export function createQuickRepliesTool(defineTool, options) {
  if (typeof defineTool !== 'function') throw new TypeError('createQuickRepliesTool requires defineTool');
  const getSessionId = options?.getSessionId;
  const getStore = options?.getStore;
  if (typeof getSessionId !== 'function' || typeof getStore !== 'function') {
    throw new TypeError('createQuickRepliesTool requires getSessionId and getStore');
  }

  return defineTool({
    name: QUICK_REPLIES_TOOL_NAME,
    description: QUICK_REPLIES_DESCRIPTION,
    parameters: {
      options: {
        type: 'array',
        required: true,
        description: `The reply options to show, 1-${QUICK_REPLIES_LIMIT} items. Pass [] to clear.`,
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            label: {
              type: 'string',
              description: `Required. Short text shown on the button (max ${QUICK_LABEL_LIMIT} characters).`,
            },
            message: {
              type: 'string',
              description: `Required. Full message sent when the button is tapped (max ${QUICK_MESSAGE_LIMIT} characters).`,
            },
          },
        },
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = typeof exec?.agent?.id === 'string' ? exec.agent.id : getSessionId();
      if (typeof sessionId !== 'string' || sessionId === '') {
        return 'Quick replies were not published: no current session is available.';
      }
      if (exec?.signal?.aborted) return 'Quick replies were not published: the call was cancelled.';
      const store = getStore();
      const result = store.set(sessionId, args?.options);
      if (result.options.length === 0) return 'Quick reply options were cleared.';
      const lines = result.options.map((o, i) => `${i + 1}. ${o.label} → ${o.message}`);
      return `Published ${result.options.length} quick reply option(s):\n${lines.join('\n')}`;
    },
  });
}
