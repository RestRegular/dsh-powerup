import assert from 'node:assert/strict';

import {
  SETTINGS_FILE,
  SETTINGS_KEYS,
  SETTINGS_VERSION,
  clampSettingNumber,
  coerceSetting,
  createSettingsStore,
  defaultSettings,
  normalizeSettings,
  normalizeSettingsPatch,
} from '../lib/settings.js';

// --- defaults --------------------------------------------------------------
assert.equal(SETTINGS_FILE, 'settings.json');
assert.equal(SETTINGS_VERSION, 1);
const defaults = defaultSettings();
assert.equal(defaults.quickReplies, true);
assert.equal(defaults.quickRepliesMode, 'tool');
// The launcher ships its own entries, so the right-click menu is on by default.
assert.equal(defaults.launcherContextMenu, true);
assert.equal(defaults.launcherMenuInstall, false);
assert.equal(defaults.dualSend, false);
assert.equal(defaults.taskProgressCooldown, 5);
assert.equal(defaults.directAskHistoryLimit, 30);
assert.equal(defaults.directAskTurnsLimit, 200);
assert.equal(Object.keys(defaults).length, SETTINGS_KEYS.length, 'the defaults cover every known key');

// --- coercion --------------------------------------------------------------
assert.equal(coerceSetting('quickReplies', undefined), true, 'an on-by-default switch only turns off on false');
assert.equal(coerceSetting('quickReplies', false), false);
assert.equal(coerceSetting('dualSend', 'yes'), false, 'an off-by-default switch only turns on on true');
assert.equal(coerceSetting('dualSend', true), true);
assert.equal(coerceSetting('quickRepliesMode', 'text'), 'text');
assert.equal(coerceSetting('quickRepliesMode', 'bogus'), 'tool', 'an unknown mode falls back');
assert.equal(coerceSetting('nope', true), undefined, 'unknown keys are dropped');
assert.equal(clampSettingNumber('directAskHistoryLimit', 0), 1);
assert.equal(clampSettingNumber('directAskHistoryLimit', 9999), 500);
assert.equal(clampSettingNumber('directAskHistoryLimit', 'abc'), 30);
assert.equal(clampSettingNumber('directAskTurnsLimit', 3.7), 3);

// --- normalization ---------------------------------------------------------
assert.deepEqual(normalizeSettings(null), defaults, 'a missing document reads as the defaults');
assert.deepEqual(normalizeSettings('nope'), defaults);
assert.deepEqual(normalizeSettingsPatch(null), {});
assert.deepEqual(normalizeSettingsPatch({ quickRepliesMode: 'text', junk: 1 }), { quickRepliesMode: 'text' });
const normalized = normalizeSettings({ quickRepliesMode: 'text', junk: 1, dualSend: true });
assert.equal(normalized.quickRepliesMode, 'text');
assert.equal(normalized.dualSend, true);
assert.equal('junk' in normalized, false, 'unknown stored keys never survive');
// The coupled pair: a menu that never opens cannot host its install entry.
assert.equal(normalizeSettings({ launcherContextMenu: false, launcherMenuInstall: true }).launcherMenuInstall, false);
assert.equal(normalizeSettings({ launcherContextMenu: true, launcherMenuInstall: true }).launcherMenuInstall, true);

// --- store -----------------------------------------------------------------
const files = new Map();
const deps = {
  file: '/state/settings.json',
  readFile: (path) => {
    if (!files.has(path)) {
      const error = new Error('ENOENT');
      error.code = 'ENOENT';
      throw error;
    }
    return files.get(path);
  },
  writeFile: (path, data) => files.set(path, data),
  mkdir: () => {},
  dirname: (path) => path.slice(0, path.lastIndexOf('/')),
};
const store = createSettingsStore(deps);
const empty = store.read();
assert.equal(empty.stored, false, 'a missing file reports nothing stored');
assert.deepEqual(empty.settings, defaults, 'and still answers with the defaults');

const merged = store.merge({ quickRepliesMode: 'text' });
assert.equal(merged.quickRepliesMode, 'text');
assert.equal(merged.quickReplies, true, 'a patch merges instead of replacing');
const reread = store.read();
assert.equal(reread.stored, true);
assert.equal(reread.settings.quickRepliesMode, 'text', 'the mode survives a fresh read');
assert.equal(JSON.parse(files.get('/state/settings.json')).version, SETTINGS_VERSION, 'the document carries its version');

// A single-key patch leaves every other key alone — this is what lets two
// browsers edit different switches without clobbering each other.
store.merge({ dualSend: true });
assert.equal(store.read().settings.quickRepliesMode, 'text');
assert.equal(store.read().settings.dualSend, true);

// Unknown keys in a patch are dropped rather than persisted.
store.merge({ junk: 'x' });
assert.equal('junk' in store.read().settings, false);

// A hand-written file that holds a bare settings object (no wrapper) still works.
files.set('/state/settings.json', JSON.stringify({ quickRepliesMode: 'text', quickReplies: false }));
const bare = store.read();
assert.equal(bare.settings.quickReplies, false);
assert.equal(bare.settings.quickRepliesMode, 'text');

// A broken file reads as the defaults instead of throwing.
files.set('/state/settings.json', '{broken');
assert.equal(store.read().stored, false);
assert.deepEqual(store.read().settings, defaults);

assert.throws(() => createSettingsStore({}), TypeError);

console.log('settings: ok');
