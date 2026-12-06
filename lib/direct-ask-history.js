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

/** Keep at most this many archived conversations. */
export const ASK_CONVERSATIONS_LIMIT = 30;

/** Keep at most this many turns per conversation (the newest ones). */
export const ASK_TURNS_LIMIT = 200;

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
 * @returns {{id: string, title: string, at: number, turns: object[]} | null}
 */
export function normalizeAskConversation(raw) {
  if (raw === null || typeof raw !== 'object') return null;
  const turns = [];
  for (const item of Array.isArray(raw.turns) ? raw.turns : []) {
    const turn = normalizeAskTurn(item);
    if (turn !== null) turns.push(turn);
  }
  if (turns.length === 0) return null;
  const kept = turns.length > ASK_TURNS_LIMIT ? turns.slice(-ASK_TURNS_LIMIT) : turns;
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
 * @returns {object[]}
 */
export function normalizeAskConversations(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const record = normalizeAskConversation(item);
    if (record === null || seen.has(record.id)) continue;
    seen.add(record.id);
    out.push(record);
    if (out.length >= ASK_CONVERSATIONS_LIMIT) break;
  }
  return out;
}

/**
 * Normalize a whole stored document.
 * @param {unknown} raw
 * @returns {{version: number, current: Record<string, object>, conversations: object[]}}
 */
export function normalizeAskHistory(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const current = {};
  const rawCurrent = source.current !== null && typeof source.current === 'object' && !Array.isArray(source.current)
    ? source.current
    : {};
  for (const [sessionId, record] of Object.entries(rawCurrent)) {
    const conversation = normalizeAskConversation(record);
    if (conversation !== null) current[sessionId] = conversation;
  }
  return {
    version: ASK_HISTORY_VERSION,
    current,
    conversations: normalizeAskConversations(source.conversations),
  };
}

/**
 * Create the disk-backed store used by the HTTP route.
 * @param {{ file: string, readFile: (path: string, enc: string) => string,
 *          writeFile: (path: string, data: string, enc: string) => void,
 *          mkdir: (path: string, opts: object) => void,
 *          dirname: (path: string) => string }} deps
 */
export function createDirectAskHistoryStore(deps) {
  const file = deps?.file;
  if (typeof file !== 'string' || file === '') {
    throw new TypeError('createDirectAskHistoryStore requires a file');
  }

  /** Read the document; a missing or broken file reads as empty history. */
  const readAll = () => {
    try {
      return normalizeAskHistory(JSON.parse(deps.readFile(file, 'utf8')));
    } catch {
      return normalizeAskHistory(null);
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
      const key = typeof sessionId === 'string' ? sessionId : '';
      if (current !== undefined && key !== '') {
        const conversation = normalizeAskConversation(current);
        if (conversation === null) delete state.current[key];
        else state.current[key] = conversation;
      }
      if (Array.isArray(conversations)) state.conversations = normalizeAskConversations(conversations);
      writeAll(state);
      return state;
    },
  };
}
