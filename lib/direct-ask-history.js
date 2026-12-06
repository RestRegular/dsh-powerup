/**
 * Direct ask: the persisted conversation history.
 *
 * The light Q&A panel used to keep its conversations in the browser's
 * localStorage only, so a reload in another browser, a profile move or a cache
 * clear lost everything. This module owns the on-disk shape instead: one JSON
 * document in the central Power-Up store (`~/.dsh/dsh-powerup`), holding
 *
 *   {
 *     "version": 2,
 *     "current": { "<sessionId>": conversation },   // the panel still open
 *     "conversations": [ conversation, … ]          // archived, newest first
 *   }
 *
 * A conversation is `{id, title, at, turns}`, and a turn is
 * `{id, question, answer, at, context?: [{name}]}`. Only *finished* exchanges
 * are stored: a turn that is still streaming or that failed would reload as a
 * stuck "answering…" bubble. File excerpts are context for a single answer, so
 * only their names are kept — that is all the transcript shows.
 *
 * Pure JS with injected fs functions, so the offline suites can exercise it.
 */

/** File name inside the central store directory. */
export const DIRECT_ASK_HISTORY_FILE = 'direct-ask-history.json';

/** Document version; bumped only when the stored shape changes incompatibly. */
export const ASK_HISTORY_VERSION = 2;

/** Default cap on archived conversations (overridable from the settings page). */
export const ASK_CONVERSATIONS_LIMIT = 30;

/** Default cap on turns per conversation, newest kept (also overridable). */
export const ASK_TURNS_LIMIT = 200;

/**
 * Allowed ranges for the two user-facing caps. The client stores the numbers in
 * its own settings; the Host clamps whatever arrives so a hand-crafted request
 * cannot ask for an unbounded document.
 */
export const ASK_LIMITS = {
  conversations: { min: 1, max: 500, fallback: ASK_CONVERSATIONS_LIMIT },
  turns: { min: 1, max: 2000, fallback: ASK_TURNS_LIMIT },
};

/**
 * Clamp one limit to its allowed range.
 * @param {'conversations'|'turns'} name
 * @param {unknown} value
 * @returns {number}
 */
export function clampAskLimit(name, value) {
  const range = ASK_LIMITS[name];
  if (range === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return range.fallback;
  return Math.min(range.max, Math.max(range.min, Math.floor(number)));
}

/**
 * Resolve a raw `{conversations, turns}` pair into clamped numbers.
 * @param {unknown} raw
 * @returns {{conversations: number, turns: number}}
 */
export function resolveAskLimits(raw) {
  const source = raw !== null && typeof raw === 'object' ? raw : {};
  return {
    conversations: clampAskLimit('conversations', source.conversations),
    turns: clampAskLimit('turns', source.turns),
  };
}

/** Turns cap from a resolved limits object (or a bare number). */
function turnsCap(limits) {
  return typeof limits === 'number' ? clampAskLimit('turns', limits) : resolveAskLimits(limits).turns;
}

/** Archive cap from a resolved limits object (or a bare number). */
function conversationsCap(limits) {
  return typeof limits === 'number' ? clampAskLimit('conversations', limits) : resolveAskLimits(limits).conversations;
}

const ASK_QUESTION_LIMIT = 8_000;
const ASK_ANSWER_LIMIT = 40_000;
const ASK_TITLE_LIMIT = 60;
const ASK_CONTEXT_LIMIT = 12;
const ASK_NAME_LIMIT = 200;

/** Bound one string field. */
function cleanText(value, limit) {
  if (typeof value !== 'string') return '';
  return value.replace(/\u0000/gu, '').trim().slice(0, limit);
}

/** A fresh id for a record that arrived without one. */
function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Normalize one stored turn. Returns null for anything that is not a finished
 * question/answer pair, so a half-written or failed turn never survives a save.
 * @param {unknown} raw
 * @returns {{id: string, question: string, answer: string, at: number, context?: Array<{name: string}>} | null}
 */
export function normalizeAskTurn(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  if (raw.pending === true || raw.error === true) return null;
  const question = cleanText(raw.question, ASK_QUESTION_LIMIT);
  const answer = cleanText(raw.answer, ASK_ANSWER_LIMIT);
  if (question === '' || answer === '') return null;
  const turn = {
    id: cleanText(raw.id, 80) || makeId('t'),
    question,
    answer,
    at: Number.isFinite(raw.at) ? raw.at : Date.now(),
  };
  if (Array.isArray(raw.context)) {
    const names = [];
    for (const file of raw.context) {
      const name = file !== null && typeof file === 'object' ? cleanText(file.name, ASK_NAME_LIMIT) : '';
      if (name !== '') names.push({ name });
      if (names.length >= ASK_CONTEXT_LIMIT) break;
    }
    if (names.length > 0) turn.context = names;
  }
  return turn;
}

/**
 * Normalize one conversation. Returns null when it holds no finished turn,
 * which is exactly when the panel has nothing to restore.
 * @param {unknown} raw
 * @param {{conversations: number, turns: number}|number} [limits] turn cap
 * @returns {{id: string, title: string, at: number, turns: object[]} | null}
 */
export function normalizeAskConversation(raw, limits) {
  if (raw === null || typeof raw !== 'object') return null;
  const turns = [];
  for (const item of Array.isArray(raw.turns) ? raw.turns : []) {
    const turn = normalizeAskTurn(item);
    if (turn !== null) turns.push(turn);
  }
  if (turns.length === 0) return null;
  const cap = turnsCap(limits);
  const kept = turns.length > cap ? turns.slice(-cap) : turns;
  const title = cleanText(raw.title, ASK_TITLE_LIMIT);
  return {
    id: cleanText(raw.id, 80) || makeId('c'),
    title: title === '' ? kept[0].question.slice(0, 40) : title,
    at: Number.isFinite(raw.at) ? raw.at : kept[0].at,
    turns: kept,
  };
}

/**
 * Normalize a conversation list: drop unusable records, deduplicate by id and
 * keep the newest ones.
 * @param {unknown} raw
 * @param {{conversations: number, turns: number}|number} [limits]
 * @returns {object[]}
 */
export function normalizeAskConversations(raw, limits) {
  const cap = conversationsCap(limits);
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const record = normalizeAskConversation(item, limits);
    if (record === null || seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(record);
    if (out.length >= cap) break;
  }
  return out;
}

/**
 * Normalize a whole stored document.
 * @param {unknown} raw
 * @param {{conversations: number, turns: number}} [limits] caps from settings
 * @returns {{version: number, current: Record<string, object>, conversations: object[]}}
 */
export function normalizeAskHistory(raw, limits) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const current = {};
  const rawCurrent = source.current !== null && typeof source.current === 'object' && !Array.isArray(source.current)
    ? source.current
    : {};
  for (const [sessionId, record] of Object.entries(rawCurrent)) {
    const conversation = normalizeAskConversation(record, limits);
    if (conversation !== null) current[sessionId] = conversation;
  }
  return {
    version: ASK_HISTORY_VERSION,
    current,
    conversations: normalizeAskConversations(source.conversations, limits),
  };
}

/**
 * Create the disk-backed store used by the HTTP route.
 * @param {{ file: string, readFile: (path: string, enc: string) => string,
 *          writeFile: (path: string, data: string, enc: string) => void,
 *          mkdir: (path: string, opts: object) => void,
 *          dirname: (path: string) => string,
 *          limits?: () => {conversations: number, turns: number}}} deps
 *   `limits` is read on every call, so a settings change applies without
 *   rebuilding the store.
 */
export function createDirectAskHistoryStore(deps) {
  const file = deps?.file;
  if (typeof file !== 'string' || file === '') {
    throw new TypeError('createDirectAskHistoryStore requires a file');
  }
  const limitsOf = () => resolveAskLimits(typeof deps?.limits === 'function' ? deps.limits() : deps?.limits);

  /** Read the document; a missing or broken file reads as empty history. */
  const readAll = () => {
    const limits = limitsOf();
    try {
      return normalizeAskHistory(JSON.parse(deps.readFile(file, 'utf8')), limits);
    } catch {
      return normalizeAskHistory(null, limits);
    }
  };

  const writeAll = (state) => {
    deps.mkdir(deps.dirname(file), { recursive: true });
    deps.writeFile(file, JSON.stringify(state, null, 2) + '\n', 'utf8');
  };

  return {
    /** @returns {{version: number, current: Record<string, object>, conversations: object[]}} */
    read() {
      return readAll();
    },
    /**
     * Store one session's open conversation and the shared archive.
     * `current` replaces that session's entry: a conversation stores it, `null`
     * removes it, and `undefined` leaves it untouched (so saving the archive
     * alone cannot drop the open conversation). `conversations` replaces the
     * archive when it is an array and is left untouched otherwise.
     * @param {string} sessionId
     * @param {unknown} current
     * @param {unknown} conversations
     */
    save(sessionId, current, conversations) {
      const state = readAll();
      const limits = limitsOf();
      const key = typeof sessionId === 'string' ? sessionId : '';
      if (current !== undefined && key !== '') {
        const conversation = normalizeAskConversation(current, limits);
        if (conversation === null) delete state.current[key];
        else state.current[key] = conversation;
      }
      if (Array.isArray(conversations)) state.conversations = normalizeAskConversations(conversations, limits);
      writeAll(state);
      return state;
    },
  };
}
