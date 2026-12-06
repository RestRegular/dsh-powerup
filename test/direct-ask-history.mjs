import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import fs from 'node:fs';

import {
  ASK_LIMITS,
  ASK_CONVERSATIONS_LIMIT,
  ASK_HISTORY_VERSION,
  ASK_TURNS_LIMIT,
  DIRECT_ASK_HISTORY_FILE,
  clampAskLimit,
  createDirectAskHistoryStore,
  normalizeAskConversation,
  normalizeAskConversations,
  normalizeAskHistory,
  normalizeAskTurn,
  resolveAskLimits,
} from '../lib/direct-ask-history.js';

// --- turn normalization ----------------------------------------------------
assert.equal(normalizeAskTurn(null), null);
assert.equal(normalizeAskTurn({ question: 'q' }), null, 'a question without an answer is not history');
assert.equal(normalizeAskTurn({ answer: 'a' }), null);
assert.equal(normalizeAskTurn({ question: 'q', answer: 'a', pending: true }), null, 'a streaming turn is never stored');
assert.equal(normalizeAskTurn({ question: 'q', answer: 'a', error: true }), null, 'a failed turn is never stored');
const turn = normalizeAskTurn({ question: ' 问题 ', answer: ' answer ', at: 7, context: [{ name: 'a.txt', text: 'secret' }, { name: '' }] });
assert.equal(turn.question, '问题');
assert.equal(turn.answer, 'answer');
assert.equal(turn.at, 7);
assert.deepEqual(turn.context, [{ name: 'a.txt' }], 'only file names survive; excerpts are not persisted');
assert.equal(typeof turn.id, 'string');

// --- conversation normalization --------------------------------------------
assert.equal(normalizeAskConversation(null), null);
assert.equal(normalizeAskConversation({ turns: [] }), null, 'an empty conversation is dropped');
assert.equal(normalizeAskConversation({ turns: [{ question: 'q', answer: '' }] }), null);
const conversation = normalizeAskConversation({
  id: 'c-1',
  title: '',
  at: 5,
  turns: [{ question: '第一个问题是什么？', answer: 'A' }],
});
assert.equal(conversation.id, 'c-1');
assert.equal(conversation.title, '第一个问题是什么？', 'an untitled conversation is titled by its first question');
assert.equal(conversation.turns.length, 1);

const many = { turns: Array.from({ length: ASK_TURNS_LIMIT + 5 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` })) };
const capped = normalizeAskConversation(many);
assert.equal(capped.turns.length, ASK_TURNS_LIMIT, 'a long conversation keeps its newest turns');
assert.equal(capped.turns[capped.turns.length - 1].question, `q${ASK_TURNS_LIMIT + 4}`);

// Dedupe by id and cap the archive.
const list = normalizeAskConversations([
  { id: 'c-1', turns: [{ question: 'q', answer: 'a' }] },
  { id: 'c-1', turns: [{ question: 'other', answer: 'a' }] },
  { id: 'c-2', turns: [{ question: 'q2', answer: 'a2' }] },
]);
assert.deepEqual(list.map((c) => c.id), ['c-1', 'c-2']);
assert.equal(normalizeAskConversations(Array.from({ length: ASK_CONVERSATIONS_LIMIT + 4 },
  (_, i) => ({ id: `c-${i}`, turns: [{ question: 'q', answer: 'a' }] }))).length, ASK_CONVERSATIONS_LIMIT);

// --- user-tunable caps -----------------------------------------------------
// The defaults stay what they were; a caller-supplied cap overrides both.
assert.equal(clampAskLimit('conversations', 0), ASK_LIMITS.conversations.min, 'a cap below the range is lifted to the minimum');
assert.equal(clampAskLimit('conversations', 10_000), ASK_LIMITS.conversations.max, 'a cap above the range is clamped to the maximum');
assert.equal(clampAskLimit('conversations', 42), 42);
assert.equal(clampAskLimit('conversations', 12.7), 12, 'a cap is floored to a whole number');
assert.equal(clampAskLimit('conversations', 'abc'), ASK_LIMITS.conversations.fallback, 'a non-numeric cap falls back to the default');
assert.equal(clampAskLimit('turns', undefined), ASK_TURNS_LIMIT);
assert.deepEqual(resolveAskLimits(null), { conversations: ASK_CONVERSATIONS_LIMIT, turns: ASK_TURNS_LIMIT });
assert.deepEqual(resolveAskLimits({ conversations: 3, turns: 5 }), { conversations: 3, turns: 5 });
assert.deepEqual(resolveAskLimits({ conversations: 0, turns: 99_999 }), { conversations: 1, turns: 2000 },
  'a resolved pair is clamped to the allowed ranges');

const tight = { conversations: 2, turns: 3 };
const threeTurns = normalizeAskConversation({
  turns: Array.from({ length: 6 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` })),
}, tight);
assert.equal(threeTurns.turns.length, 3, 'a custom turn cap keeps only the newest turns');
assert.equal(threeTurns.turns[2].question, 'q5');
assert.equal(normalizeAskConversation({ turns: [{ question: 'q', answer: 'a' }] }, 1).turns.length, 1,
  'a bare number is accepted as the turn cap');
assert.equal(normalizeAskConversations(Array.from({ length: 5 }, (_, i) => ({
  id: `c-${i}`, turns: [{ question: 'q', answer: 'a' }],
})), tight).length, 2, 'a custom archive cap keeps only the newest conversations');
assert.equal(normalizeAskHistory({ conversations: [{ id: 'c-1', turns: [{ question: 'q', answer: 'a' }] }] }, tight)
  .conversations.length, 1, 'the document normalizer honours the caps too');

// --- whole document --------------------------------------------------------
const empty = normalizeAskHistory(null);
assert.equal(empty.version, ASK_HISTORY_VERSION);
assert.deepEqual(empty.current, {});
assert.deepEqual(empty.conversations, []);
const doc = normalizeAskHistory({
  version: 1,
  current: { s1: { id: 'c-1', turns: [{ question: 'q', answer: 'a' }] }, s2: { turns: [] } },
  conversations: [{ id: 'c-9', turns: [{ question: 'q', answer: 'a' }] }],
});
assert.deepEqual(Object.keys(doc.current), ['s1'], 'an empty open conversation is not stored');
assert.equal(doc.conversations.length, 1);
assert.equal(doc.version, ASK_HISTORY_VERSION, 'an older document is upgraded in place');

// --- disk store ------------------------------------------------------------
const dir = mkdtempSync(join(tmpdir(), 'powerup-ask-'));
const file = join(dir, DIRECT_ASK_HISTORY_FILE);
const store = createDirectAskHistoryStore({
  file,
  readFile: fs.readFileSync,
  writeFile: fs.writeFileSync,
  mkdir: fs.mkdirSync,
  dirname,
});

assert.deepEqual(store.read().conversations, [], 'a missing file reads as empty history');

const saved = store.save('s1', {
  id: 'c-1', title: '标题', at: 3, turns: [{ question: 'q', answer: 'a', at: 3 }],
});
assert.equal(saved.current.s1.id, 'c-1');
assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).current.s1.title, '标题', 'the open conversation is written to disk');

// Saving only the archive must not drop the open conversation.
const archiveOnly = store.save('s1', undefined, [{ id: 'c-2', turns: [{ question: 'q2', answer: 'a2' }] }]);
assert.equal(archiveOnly.current.s1.id, 'c-1', 'an archive save leaves the open conversation alone');
assert.deepEqual(archiveOnly.conversations.map((c) => c.id), ['c-2']);

// A clear request removes that session's entry only.
const cleared = store.save('s1', null);
assert.equal(cleared.current.s1, undefined);
assert.deepEqual(cleared.conversations.map((c) => c.id), ['c-2'], 'clearing one session keeps the archive');

// A broken file must not throw: it reads as empty history.
fs.writeFileSync(file, '{not json', 'utf8');
assert.deepEqual(store.read().conversations, []);
assert.equal(store.save('s1', null).current.s1, undefined, 'a save over a broken file rewrites a valid document');

// A store built with a limits getter applies it on every call, so a settings
// change reaches the file without rebuilding the store.
let liveLimits = { conversations: 30, turns: 200 };
const tuned = createDirectAskHistoryStore({
  file,
  readFile: fs.readFileSync,
  writeFile: fs.writeFileSync,
  mkdir: fs.mkdirSync,
  dirname,
  limits: () => liveLimits,
});
liveLimits = { conversations: 2, turns: 2 };
const tunedState = tuned.save('s2', {
  id: 'c-t',
  turns: Array.from({ length: 5 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` })),
}, Array.from({ length: 5 }, (_, i) => ({ id: `c-${i}`, turns: [{ question: 'q', answer: 'a' }] })));
assert.equal(tunedState.current.s2.turns.length, 2, 'the live cap trims an open conversation on save');
assert.equal(tunedState.conversations.length, 2, 'the live cap trims the archive on save');
liveLimits = { conversations: 30, turns: 200 };
assert.equal(tuned.read().current.s2.turns.length, 2, 'a cap raised later does not resurrect trimmed turns');

rmSync(dir, { recursive: true, force: true });
console.log('direct-ask-history: ok');
