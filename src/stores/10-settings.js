      // ------------------------------------------------------------------
      // Settings store (Host document, shared by every browser)
      //
      // The switches on the 能力增强 page live in ONE document on the Host
      // (`~/.dsh/dsh-powerup/settings.json`), so the desktop app and any browser
      // opening the same Host always agree. `localStorage` is only a cache and
      // a first-run seed: it paints instantly and survives a Host that is not
      // reachable yet. The Host is authoritative — this file never pushes its
      // own copy over a stored document.
      // ------------------------------------------------------------------
      /** Host route holding the shared settings document. */
      const SETTINGS_API = '/dsh-powerup/api/settings';
      /** Per-feature enable flags and one-click defaults. All default on. */
      const DEFAULT_SETTINGS = {
        contextMenu: true,
        launcher: true,
        // On by default: the launcher ships its own two entries, so right-click
        // always does something instead of looking broken on a fresh install.
        launcherContextMenu: true,
        launcherMenuInstall: false,
        sessionSwitch: true,
        jobStop: true,
        update: true,
        locateSession: true,
        scrollToTop: true,
        themeToggle: true,
        themeToggleSystem: false,
        contentRendering: true,
        dualSend: false,
        workspacePrompts: true,
        taskProgress: true,
        taskProgressCooldown: 5,
        quickReplies: true,
        quickRepliesMode: 'tool',
        directAsk: true,
        directAskAutoTitle: false,
        directAskHistoryLimit: 30,
        directAskTurnsLimit: 200,
        oneClickEnable: true,
        oneClickRestart: true,
      };

      /** Allowed ranges for the two light-Q&A history caps (mirrors the Host). */
      const ASK_LIMIT_RANGES = {
        directAskHistoryLimit: { min: 1, max: 500, fallback: 30 },
        directAskTurnsLimit: { min: 1, max: 2000, fallback: 200 },
      };

      /** Clamp one cap to its range, falling back on a non-numeric value. */
      function clampAskSetting(key, value) {
        const range = ASK_LIMIT_RANGES[key];
        if (range === undefined) return 0;
        const number = Number(value);
        if (!Number.isFinite(number)) return range.fallback;
        return Math.min(range.max, Math.max(range.min, Math.floor(number)));
      }

      /**
       * Coerce one raw object (the Host document or the browser cache) into the
       * full settings shape. Both sources share this, so a value read from
       * either side is clamped and defaulted identically.
       * @param {unknown} raw
       */
      function normalizeSettings(raw) {
        if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return { ...DEFAULT_SETTINGS };
        const contextMenu = raw.contextMenu !== undefined
          ? raw.contextMenu !== false
          : raw.enabled !== false;
        return {
          contextMenu,
          launcher: raw.launcher !== false,
          // Off only when the document explicitly says so; a fresh profile and
          // an older document without the key both get the menu.
          launcherContextMenu: raw.launcherContextMenu !== false,
          // A stored install entry with the menu off cannot open; normalize it off.
          launcherMenuInstall: raw.launcherContextMenu !== false && raw.launcherMenuInstall === true,
          sessionSwitch: raw.sessionSwitch !== false,
          jobStop: raw.jobStop !== false,
          update: raw.update !== false,
          locateSession: raw.locateSession !== false,
          scrollToTop: raw.scrollToTop !== false,
          themeToggle: raw.themeToggle !== false,
          themeToggleSystem: raw.themeToggleSystem === true,
          contentRendering: raw.contentRendering !== false,
          dualSend: raw.dualSend === true,
          workspacePrompts: raw.workspacePrompts !== false,
          taskProgress: raw.taskProgress !== false,
          taskProgressCooldown: (() => {
            const value = Number(raw.taskProgressCooldown);
            return Number.isFinite(value) && value >= 0 ? Math.min(300, Math.max(0, Math.floor(value))) : DEFAULT_SETTINGS.taskProgressCooldown;
          })(),
          quickReplies: raw.quickReplies !== false,
          // 'tool' = the Agent calls the tool; 'text' = it appends a fenced block.
          quickRepliesMode: raw.quickRepliesMode === 'text' ? 'text' : 'tool',
          directAsk: raw.directAsk !== false,
          directAskAutoTitle: raw.directAskAutoTitle === true,
          directAskHistoryLimit: clampAskSetting('directAskHistoryLimit', raw.directAskHistoryLimit),
          directAskTurnsLimit: clampAskSetting('directAskTurnsLimit', raw.directAskTurnsLimit),
          oneClickEnable: raw.oneClickEnable !== false,
          oneClickRestart: raw.oneClickRestart !== false,
        };
      }

      /**
       * The browser copy: a cache that paints instantly and a first-run seed.
       * @returns {object|null} the cached settings, or null when nothing is cached
       */
      function readCachedSettings() {
        try {
          const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
          if (parsed !== null && typeof parsed === 'object') return normalizeSettings(parsed);
        } catch {
          /* Private mode or a corrupted value: no cache. */
        }
        return null;
      }

      /**
       * Normalize a raw settings object. Called with no argument it reads the
       * browser cache (the pre-Host value); the Host payload is passed in.
       * @param {unknown} [raw]
       */
      function readSettings(raw) {
        if (raw !== undefined) return normalizeSettings(raw);
        const cached = readCachedSettings();
        return cached === null ? { ...DEFAULT_SETTINGS } : cached;
      }

      let settingsValue = readSettings();
      /** True once the Host document has answered (or was unreachable). */
      let settingsLoaded = false;
      /** One in-flight load, shared by every caller. */
      let settingsLoad = null;
      const settingsListeners = new Set();

      function getSettings() {
        return settingsValue;
      }

      /** Adopt one settings object into the store, the cache and the listeners. */
      function applySettings(next) {
        settingsValue = next;
        settingsLoaded = true;
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(settingsValue));
        } catch {
          /* The in-memory value still works for this page. */
        }
        for (const listener of [...settingsListeners]) {
          try {
            listener();
          } catch {
            /* A listener must not break the toggle. */
          }
        }
      }

      /**
       * Write a patch into the shared Host document. Fire-and-forget: the store
       * already holds the new value, so a failed write only means the next
       * browser sees the older one.
       * @param {object} patch
       * @returns {Promise<object|null>} the stored document, or null
       */
      function saveSettings(patch) {
        if (typeof fetch !== 'function') return Promise.resolve(null);
        return fetch(SETTINGS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ settings: patch }),
        })
          .then((response) => response.json())
          .then((body) => (body?.ok === true && body.settings !== null && typeof body.settings === 'object'
            ? body.settings
            : null))
          .catch(() => null);
      }

      /**
       * Read the shared document and adopt it. The Host is authoritative, so a
       * stored document always wins over this browser's cache — that is what
       * makes a switch flipped in the desktop app visible in a browser.
       *
       * A Host that has never stored anything (a fresh profile) is seeded from
       * this browser's cache instead, so upgrading users keep their switches.
       * @param {boolean} [force] reload even when a copy was already adopted
       */
      function loadSettings(force) {
        if (settingsLoaded && force !== true) return Promise.resolve(settingsValue);
        if (settingsLoad !== null) return settingsLoad;
        if (typeof fetch !== 'function') {
          settingsLoaded = true;
          return Promise.resolve(settingsValue);
        }
        settingsLoad = (async () => {
          try {
            const response = await fetch(SETTINGS_API, { headers: { accept: 'application/json' } });
            const body = await response.json();
            if (body?.ok !== true) return settingsValue;
            if (body.stored === true) {
              applySettings(normalizeSettings(body.settings));
            } else {
              // Fresh profile: hand this browser's switches to the Host once.
              const seed = settingsValue;
              applySettings(seed);
              void saveSettings(seed);
            }
          } catch {
            /* Host unreachable: keep the cache and carry on. */
            settingsLoaded = true;
          } finally {
            settingsLoad = null;
          }
          return settingsValue;
        })();
        return settingsLoad;
      }

      function setSettings(patch) {
        const merged = { ...settingsValue, ...patch };
        // Both caps are user-entered numbers: clamp them at the write, so a
        // hand-edited value cannot leave the store inconsistent.
        for (const key of Object.keys(ASK_LIMIT_RANGES)) {
          if (Object.prototype.hasOwnProperty.call(patch, key)) {
            merged[key] = clampAskSetting(key, patch[key]);
          }
        }
        // Coupled sub-features: disabling the launcher right-click menu also
        // disables every entry contributed to it (the install entry), since a
        // menu that never opens cannot host them.
        if (merged.launcherContextMenu === false && merged.launcherMenuInstall === true) {
          merged.launcherMenuInstall = false;
        }
        applySettings(merged);
        // Persist to the shared document; the Host applies the quick-reply
        // switches from the same patch, so every browser follows.
        void saveSettings(patch);
        if (Object.prototype.hasOwnProperty.call(patch, 'quickReplies')) {
          syncQuickRepliesEnabled(settingsValue.quickReplies);
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'quickRepliesMode')) {
          syncQuickRepliesMode(settingsValue.quickRepliesMode);
        }
      }

      function subscribeSettings(listener) {
        settingsListeners.add(listener);
        return () => settingsListeners.delete(listener);
      }

      /**
       * Re-read the shared document whenever this window becomes active again,
       * so a switch flipped in another browser (or in the desktop app) shows up
       * without a reload. Cheap: one GET on focus, and only when the tab really
       * was in the background.
       */
      let settingsHiddenAt = 0;
      function watchSettingsFocus() {
        if (typeof document === 'undefined' || document === null) return;
        if (typeof document.addEventListener !== 'function') return;
        const onVisibility = () => {
          if (document.visibilityState === 'hidden') {
            settingsHiddenAt = Date.now();
            return;
          }
          // A quick tab switch is not worth a request; a real absence is.
          if (settingsHiddenAt === 0 || Date.now() - settingsHiddenAt < 1000) return;
          settingsHiddenAt = 0;
          void loadSettings(true).then(() => {
            syncQuickRepliesEnabled(settingsValue.quickReplies);
            syncQuickRepliesMode(settingsValue.quickRepliesMode);
          });
        };
        document.addEventListener('visibilitychange', onVisibility);
      }

      function useSettings() {
        const [value, setValue] = useState(getSettings);
        useEffect(() => subscribeSettings(() => setValue(getSettings())), []);
        return value;
      }
