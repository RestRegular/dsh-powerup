/**
 * Power-Up settings: the on-disk document every browser shares.
 *
 * The switches and options on the 能力增强 page used to live in the browser's
 * `localStorage` only, which made them per-browser: setting the quick-reply
 * trigger to text in the desktop app and then opening the same Host in a
 * browser showed `tool` again — and worse, that browser's load pushed its own
 * default back to the Host, overwriting what the app had stored.
 *
 * This module owns the shared document instead: one JSON file in the central
 * Power-Up store (`~/.dsh/dsh-powerup/settings.json`), holding
 *
 *   { "version": 1, "settings": { …every known key… } }
 *
 * The Host is the authority. A client reads this document at load, keeps
 * `localStorage` only as an offline seed/cache, and writes single-key patches
 * back on every change, so two browsers can never disagree about the switches.
 *
 * Pure JS with injected fs functions, so the offline suites can exercise it.
 */

/** File name inside the central store directory. */
export const SETTINGS_FILE = 'settings.json';

/** Document version; bumped only when the stored shape changes incompatibly. */
export const SETTINGS_VERSION = 1;

/** Switches that are on unless the stored document says otherwise. */
export const SETTINGS_ON_BY_DEFAULT = [
  'contextMenu',
  'launcher',
  'sessionSwitch',
  'jobStop',
  'update',
  'locateSession',
  'scrollToTop',
  'themeToggle',
  'contentRendering',
  'workspacePrompts',
  'taskProgress',
  'quickReplies',
  'directAsk',
  'oneClickEnable',
  'oneClickRestart',
  // On by default: the launcher contributes its own entries, so the menu is
  // never empty and right-click is never a dead gesture.
  'launcherContextMenu',
];

/** Switches that are off unless the stored document says otherwise. */
export const SETTINGS_OFF_BY_DEFAULT = [
  'launcherMenuInstall',
  'themeToggleSystem',
  'dualSend',
  'directAskAutoTitle',
];

/** Numeric options and the range each one is clamped to. */
export const SETTINGS_NUMBER_RANGES = {
  taskProgressCooldown: { min: 0, max: 300, fallback: 5 },
  directAskHistoryLimit: { min: 1, max: 500, fallback: 30 },
  directAskTurnsLimit: { min: 1, max: 2000, fallback: 200 },
};

/** Named-mode options: only these values are stored. */
export const SETTINGS_MODES = {
  quickRepliesMode: { values: ['tool', 'text'], fallback: 'tool' },
};

/** Every key the document may hold, in a stable order. */
export const SETTINGS_KEYS = [
  ...SETTINGS_ON_BY_DEFAULT,
  ...SETTINGS_OFF_BY_DEFAULT,
  ...Object.keys(SETTINGS_NUMBER_RANGES),
  ...Object.keys(SETTINGS_MODES),
];

/** Clamp one numeric option to its range, falling back on a non-numeric value. */
export function clampSettingNumber(key, value) {
  const range = SETTINGS_NUMBER_RANGES[key];
  if (range === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number)) return range.fallback;
  return Math.min(range.max, Math.max(range.min, Math.floor(number)));
}

/** The document a brand-new installation starts from. */
export function defaultSettings() {
  const out = {};
  for (const key of SETTINGS_ON_BY_DEFAULT) out[key] = true;
  for (const key of SETTINGS_OFF_BY_DEFAULT) out[key] = false;
  for (const [key, range] of Object.entries(SETTINGS_NUMBER_RANGES)) out[key] = range.fallback;
  for (const [key, spec] of Object.entries(SETTINGS_MODES)) out[key] = spec.fallback;
  return out;
}

/**
 * Coerce one value into its key's shape. Returns `undefined` for an unknown
 * key or an unusable value, so a caller can skip it.
 * @param {string} key
 * @param {unknown} value
 * @returns {unknown}
 */
export function coerceSetting(key, value) {
  if (SETTINGS_ON_BY_DEFAULT.includes(key)) return value !== false;
  if (SETTINGS_OFF_BY_DEFAULT.includes(key)) return value === true;
  if (Object.prototype.hasOwnProperty.call(SETTINGS_NUMBER_RANGES, key)) {
    return clampSettingNumber(key, value);
  }
  const mode = SETTINGS_MODES[key];
  if (mode !== undefined) return mode.values.includes(value) ? value : mode.fallback;
  return undefined;
}

/**
 * Normalize a stored document into a complete settings object: unknown keys are
 * dropped, every known key is coerced, and missing keys take their default.
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function normalizeSettings(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = defaultSettings();
  for (const key of SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    out[key] = coerceSetting(key, source[key]);
  }
  // A menu that never opens cannot host the install entry, so a stored pair
  // that says otherwise is normalized off — the same coupling the client
  // applies on every write.
  if (out.launcherContextMenu === false) out.launcherMenuInstall = false;
  return out;
}

/**
 * Keep only the known keys present in a patch, coerced. An empty object means
 * "nothing to change"; unknown keys never reach the document.
 * @param {unknown} raw
 * @returns {Record<string, unknown>}
 */
export function normalizeSettingsPatch(raw) {
  const source = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const out = {};
  for (const key of SETTINGS_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    out[key] = coerceSetting(key, source[key]);
  }
  return out;
}

/**
 * Create the disk-backed settings store used by the HTTP route.
 * @param {{ file: string, readFile: (path: string, enc: string) => string,
 *          writeFile: (path: string, data: string, enc: string) => void,
 *          mkdir: (path: string, opts: object) => void,
 *          dirname: (path: string) => string }} deps
 */
export function createSettingsStore(deps) {
  const file = deps?.file;
  if (typeof file !== 'string' || file === '') {
    throw new TypeError('createSettingsStore requires a file');
  }

  /** Read the document. `stored` says whether the file exists and parsed. */
  const readDoc = () => {
    try {
      const parsed = JSON.parse(deps.readFile(file, 'utf8'));
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { stored: false, settings: normalizeSettings(null) };
      }
      // Accept both the wrapped document and a bare settings object, so a
      // hand-written file still works.
      const source = parsed.settings !== null && typeof parsed.settings === 'object'
        ? parsed.settings
        : parsed;
      return { stored: true, settings: normalizeSettings(source) };
    } catch {
      return { stored: false, settings: normalizeSettings(null) };
    }
  };

  const writeDoc = (settings) => {
    deps.mkdir(deps.dirname(file), { recursive: true });
    deps.writeFile(file, JSON.stringify({ version: SETTINGS_VERSION, settings }, null, 2) + '\n', 'utf8');
  };

  return {
    /**
     * @returns {{version: number, stored: boolean, settings: Record<string, unknown>}}
     */
    read() {
      const state = readDoc();
      return { version: SETTINGS_VERSION, stored: state.stored, settings: state.settings };
    },
    /**
     * Merge one patch into the stored document and write it back. A patch may
     * be a single key or a whole document (the first-run migration).
     * @param {unknown} patch
     * @returns {Record<string, unknown>} the stored document after the merge
     */
    merge(patch) {
      const current = readDoc().settings;
      const next = normalizeSettings({ ...current, ...normalizeSettingsPatch(patch) });
      writeDoc(next);
      return next;
    },
    /** The file's path, for diagnostics. */
    file,
  };
}
