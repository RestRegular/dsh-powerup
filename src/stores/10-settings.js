      // ------------------------------------------------------------------
      // Settings store (localStorage, per browser)
      // ------------------------------------------------------------------
      /** Per-feature enable flags and one-click defaults. All default on. */
      const DEFAULT_SETTINGS = {
        contextMenu: true,
        launcher: true,
        launcherContextMenu: false,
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

      function readSettings() {
        try {
          const parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
          if (parsed !== null && typeof parsed === 'object') {
            const contextMenu = parsed.contextMenu !== undefined
              ? parsed.contextMenu !== false
              : parsed.enabled !== false;
            return {
              contextMenu,
              launcher: parsed.launcher !== false,
              launcherContextMenu: parsed.launcherContextMenu === true,
              // A stored install entry with the menu off cannot open; normalize it off.
              launcherMenuInstall: parsed.launcherContextMenu === true && parsed.launcherMenuInstall === true,
              sessionSwitch: parsed.sessionSwitch !== false,
              jobStop: parsed.jobStop !== false,
              update: parsed.update !== false,
              locateSession: parsed.locateSession !== false,
              scrollToTop: parsed.scrollToTop !== false,
              themeToggle: parsed.themeToggle !== false,
              themeToggleSystem: parsed.themeToggleSystem === true,
              contentRendering: parsed.contentRendering !== false,
              dualSend: parsed.dualSend === true,
              workspacePrompts: parsed.workspacePrompts !== false,
              taskProgress: parsed.taskProgress !== false,
              taskProgressCooldown: (() => {
                const value = Number(parsed.taskProgressCooldown);
                return Number.isFinite(value) && value >= 0 ? Math.min(300, Math.max(0, Math.floor(value))) : DEFAULT_SETTINGS.taskProgressCooldown;
              })(),
              quickReplies: parsed.quickReplies !== false,
              // 'tool' = the Agent calls the tool; 'text' = it appends a fenced block.
              quickRepliesMode: parsed.quickRepliesMode === 'text' ? 'text' : 'tool',
              directAsk: parsed.directAsk !== false,
              directAskAutoTitle: parsed.directAskAutoTitle === true,
              directAskHistoryLimit: clampAskSetting('directAskHistoryLimit', parsed.directAskHistoryLimit),
              directAskTurnsLimit: clampAskSetting('directAskTurnsLimit', parsed.directAskTurnsLimit),
              oneClickEnable: parsed.oneClickEnable !== false,
              oneClickRestart: parsed.oneClickRestart !== false,
            };
          }
        } catch {
          /* Private mode or a corrupted value: use the default. */
        }
        return { ...DEFAULT_SETTINGS };
      }

      let settingsValue = readSettings();
      const settingsListeners = new Set();

      function getSettings() {
        return settingsValue;
      }

      function setSettings(patch) {
        settingsValue = { ...settingsValue, ...patch };
        // Both caps are user-entered numbers: clamp them at the write, so a
        // hand-edited localStorage value cannot leave the store inconsistent.
        for (const key of Object.keys(ASK_LIMIT_RANGES)) {
          if (Object.prototype.hasOwnProperty.call(patch, key)) {
            settingsValue[key] = clampAskSetting(key, patch[key]);
          }
        }
        // Coupled sub-features: disabling the launcher right-click menu also
        // disables every entry contributed to it (the install entry), since a
        // menu that never opens cannot host them.
        if (settingsValue.launcherContextMenu === false && settingsValue.launcherMenuInstall === true) {
          settingsValue.launcherMenuInstall = false;
        }
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(settingsValue));
        } catch {
          /* The in-memory value still works for this page. */
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'quickReplies')) {
          syncQuickRepliesEnabled(settingsValue.quickReplies);
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'quickRepliesMode')) {
          syncQuickRepliesMode(settingsValue.quickRepliesMode);
        }
        for (const listener of [...settingsListeners]) {
          try {
            listener();
          } catch {
            /* A listener must not break the toggle. */
          }
        }
      }

      function subscribeSettings(listener) {
        settingsListeners.add(listener);
        return () => settingsListeners.delete(listener);
      }

      function useSettings() {
        const [value, setValue] = useState(getSettings);
        useEffect(() => subscribeSettings(() => setValue(getSettings())), []);
        return value;
      }
