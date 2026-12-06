import assert from 'node:assert/strict';

import {
  QUICK_REPLIES_LIMIT,
  QUICK_REPLIES_TEXT_FENCE,
  QUICK_REPLIES_TEXT_MARKER,
  QUICK_REPLIES_TOOL_NAME,
  createQuickRepliesStore,
  createQuickRepliesTool,
  findQuickReplyTextBlock,
  hasQuickReplyTextBlock,
  isQuickReplyTextBlockContent,
  normalizeQuickReplies,
  parseQuickReplyTextBlock,
  stripQuickReplyTextBlock,
} from '../lib/quick-replies.js';

// --- normalization ---------------------------------------------------------
assert.deepEqual(normalizeQuickReplies(null), []);
assert.deepEqual(normalizeQuickReplies('not a list'), []);
const normalized = normalizeQuickReplies([
  { label: '  A  ', message: '  first  ' },
  { title: 'B', text: 'second' },
  { label: '', message: 'no label' },
  { label: 'C', message: '' },
  { label: 'D', message: 'dup' },
  { label: 'E', message: 'dup' },
  null,
  'x',
]);
assert.deepEqual(normalized, [
  { label: 'A', message: 'first' },
  { label: 'B', message: 'second' },
  { label: 'D', message: 'dup' },
  { label: 'E', message: 'dup' },
]);
assert.equal(normalizeQuickReplies(
  Array.from({ length: QUICK_REPLIES_LIMIT + 5 }, (_, i) => ({ label: `L${i}`, message: `M${i}` })),
).length, QUICK_REPLIES_LIMIT);

// --- store -----------------------------------------------------------------
const files = new Map();
let versionSeq = 0;
const deps = {
  file: '/state/quick-replies.json',
  readFile: (path) => files.get(path) ?? (() => { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; })(),
  writeFile: (path, data) => files.set(path, data),
  mkdir: () => {},
  dirname: (path) => path.slice(0, path.lastIndexOf('/')),
  now: () => 1234,
  uuid: () => `v${++versionSeq}`,
};
const store = createQuickRepliesStore(deps);
assert.deepEqual(store.read('s1'), { options: [], version: '' });
const set = store.set('s1', [{ label: 'Yes', message: 'go' }]);
assert.equal(set.options.length, 1);
assert.equal(store.read('s1').version, set.version);
assert.equal(store.read('s1').options[0].label, 'Yes');

// Stale clears do not erase newer options.
assert.equal(store.clearIfVersion('s1', 'old-version'), false);
assert.equal(store.read('s1').options.length, 1);
const newer = store.set('s1', [{ label: 'No', message: 'stop' }]);
assert.equal(store.clearIfVersion('s1', set.version), false, 'old version cannot clear newer options');
assert.equal(store.read('s1').options[0].label, 'No');
assert.equal(store.clearIfVersion('s1', newer.version), true);
assert.deepEqual(store.read('s1'), { options: [], version: '' });

// An empty set removes the record entirely.
store.set('s2', [{ label: 'X', message: 'x' }]);
store.set('s2', []);
assert.deepEqual(store.read('s2'), { options: [], version: '' });

// --- tool definition -------------------------------------------------------
let definition;
const defineTool = (value) => { definition = value; return value; };
const toolStore = createQuickRepliesStore(deps);
createQuickRepliesTool(defineTool, {
  getSessionId: () => 'fallback-session',
  getStore: () => toolStore,
});
assert.equal(definition.name, QUICK_REPLIES_TOOL_NAME);
assert.match(definition.description, /tappable reply options/i);
assert.match(definition.description, /at the end of your turn/i, 'tool tells the agent to call it when asking the user at turn end');

const exec = { agent: { id: 'agent-session' }, signal: { aborted: false } };
const text = await definition.execute({ options: [{ label: 'Go', message: 'please continue' }] }, exec);
assert.match(text, /Published 1 quick reply option/);
assert.equal(toolStore.read('agent-session').options[0].message, 'please continue');
assert.equal(toolStore.read('fallback-session').options.length, 0, 'agent id takes precedence');

const cleared = await definition.execute({ options: [] }, exec);
assert.match(cleared, /cleared/);
assert.equal(toolStore.read('agent-session').options.length, 0);

console.log('quick-replies: ok');


// --- text mode: fenced block parsing --------------------------------------
assert.equal(QUICK_REPLIES_TEXT_FENCE, 'powerup-replies');
assert.equal(QUICK_REPLIES_TEXT_MARKER, '@quick-replies');

const blockSource = [
  'Done — I updated the config.',
  '',
  '```powerup-replies',
  QUICK_REPLIES_TEXT_MARKER,
  '继续 :: 好的，请继续',
  '换个方案 :: 请给我另一个方案',
  '```',
  '',
].join('\n');
assert.equal(hasQuickReplyTextBlock(blockSource), true);
assert.equal(hasQuickReplyTextBlock('no block here'), false);
const located = findQuickReplyTextBlock(blockSource);
assert.equal(located.start, 2);
assert.equal(located.end, 6);
assert.deepEqual(parseQuickReplyTextBlock(blockSource), [
  { label: '继续', message: '好的，请继续' },
  { label: '换个方案', message: '请给我另一个方案' },
]);
// The block is removed from the prose, which keeps the answer itself.
assert.equal(stripQuickReplyTextBlock(blockSource), 'Done — I updated the config.');

// Without the marker line the option lines alone are enough (still a list).
const bareBlock = ['```powerup-replies', 'Yes :: go', 'No :: stop', '```'].join('\n');
assert.deepEqual(parseQuickReplyTextBlock(bareBlock), [
  { label: 'Yes', message: 'go' },
  { label: 'No', message: 'stop' },
]);

// Aliases: full-width separators and `=>`.
const aliased = ['```powerup-replies', '@quick-replies', '确认：：可以', '取消 => 算了', '```'].join('\n');
assert.deepEqual(parseQuickReplyTextBlock(aliased), [
  { label: '确认', message: '可以' },
  { label: '取消', message: '算了' },
]);

// Bounds and dedupe reuse the tool-path normalization.
const many = ['```powerup-replies', '@quick-replies',
  ...Array.from({ length: QUICK_REPLIES_LIMIT + 3 }, (_, i) => `L${i} :: M${i}`), '```'].join('\n');
assert.equal(parseQuickReplyTextBlock(many).length, QUICK_REPLIES_LIMIT);
const duplicated = ['```powerup-replies', '@quick-replies', 'A :: x', 'A :: x', '```'].join('\n');
assert.equal(parseQuickReplyTextBlock(duplicated).length, 1);

// A streaming, unterminated fence still parses what is there.
const streaming = ['```powerup-replies', '@quick-replies', '继续 :: 好的'].join('\n');
assert.deepEqual(parseQuickReplyTextBlock(streaming), [{ label: '继续', message: '好的' }]);

// Other fence languages are ignored entirely.
assert.equal(hasQuickReplyTextBlock(['```js', 'a :: b', '```'].join('\n')), false);
assert.deepEqual(parseQuickReplyTextBlock(['```js', 'a :: b', '```'].join('\n')), []);

// --- text mode: rendered-DOM detection ------------------------------------
// The fence language is gone in the rendered DOM, so detection reads the body.
assert.equal(isQuickReplyTextBlockContent(`${QUICK_REPLIES_TEXT_MARKER}\n继续 :: 好的`), true);
assert.equal(isQuickReplyTextBlockContent('Yes :: go\nNo :: stop'), true);
assert.equal(isQuickReplyTextBlockContent('Yes :: go'), false, 'a lone line is not a list');
assert.equal(isQuickReplyTextBlockContent('const a = 1;\nconst b = 2;'), false);
assert.equal(isQuickReplyTextBlockContent(''), false);
