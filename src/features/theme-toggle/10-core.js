      /**
       * DOM controller for a theme toggle button in the sidebar brand row (the
       * logoRow that also holds the collapsed-rail toggle). It reads the theme
       * service through ctx and flips the preference between `light` and `dark`,
       * showing a sun glyph in dark mode (click to go light) and a moon glyph in
       * light mode (click to go dark). Falls back to `prefers-color-scheme` via
       * the active theme's colorScheme when the preference is `system`.
       * When `applySystem` is enabled, the click also asks the Host to flip the
       * operating system's light/dark mode and lets DSH follow the system.
       * A refresh button sits beside the theme toggle and reloads the DSH page,
       * useful when a plugin update leaves the desktop client showing stale UI.
       * @param {{getTheme?: Function, setTheme?: Function, t?: Function, isEnabled?: Function, applySystem?: Function, notify?: Function, reload?: Function}} deps
       */
      function createThemeToggleCore(deps) {
        const options = deps ?? {};
        const getTheme = typeof options.getTheme === 'function' ? options.getTheme : () => undefined;
        const setTheme = typeof options.setTheme === 'function' ? options.setTheme : () => {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
        const applySystem = typeof options.applySystem === 'function' ? options.applySystem : () => Promise.resolve({ ok: false });
        const notify = typeof options.notify === 'function' ? options.notify : () => {};
        const reload = typeof options.reload === 'function'
          ? options.reload
          : () => { if (typeof location !== 'undefined') location.reload(); };

        let button = null;
        let refreshButton = null;
        let observer = null;
        let started = false;
        let renderedMode = null;

        const SUN_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="3" stroke="currentColor" stroke-width="1.3"/><path d="M8 1.2v1.6M8 13.2v1.6M1.2 8h1.6M13.2 8h1.6M3.2 3.2l1.1 1.1M11.7 11.7l1.1 1.1M12.8 3.2l-1.1 1.1M4.3 11.7l-1.1 1.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';
        const MOON_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M13.5 9.5A6 6 0 0 1 6.5 2.5a6 6 0 1 0 7 7Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
        const REFRESH_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M13 8a5 5 0 1 1-1.46-3.54M13 2.6v2.6h-2.6" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

        function hasDocument() {
          return typeof document !== 'undefined' && document !== null
            && typeof document.querySelector === 'function' && document.body !== null;
        }

        /** The sidebar brand row that holds the logo and the rail toggle. */
        function brandRow() {
          if (!hasDocument()) return null;
          return document.querySelector('[class*="logoRow"]');
        }

        function isDark() {
          const snap = getTheme();
          const active = snap && typeof snap === 'object' ? snap.active : null;
          const scheme = active && typeof active === 'object' ? active.colorScheme : null;
          if (scheme === 'dark') return true;
          if (scheme === 'light') return false;
          try {
            if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
              return window.matchMedia('(prefers-color-scheme: dark)').matches;
            }
          } catch { /* ignore */ }
          return false;
        }

        function refresh() {
          if (button === null) return;
          const dark = isDark();
          const mode = dark ? 'dark' : 'light';
          const label = dark ? t('theme.toLight') : t('theme.toDark');
          // The button lives inside the subtree watched by our MutationObserver.
          // Rewriting innerHTML on every callback would trigger another mutation
          // and spin the renderer forever, so only write when state actually changed.
          if (renderedMode === mode && button.getAttribute('aria-label') === label) return;
          renderedMode = mode;
          button.innerHTML = dark ? SUN_ICON : MOON_ICON;
          button.setAttribute('aria-label', label);
          button.setAttribute('title', label);
        }

        function ensureButton() {
          const host = brandRow();
          if (host === null || !isEnabled()) {
            if (button !== null) { button.remove(); button = null; renderedMode = null; }
            if (refreshButton !== null) { refreshButton.remove(); refreshButton = null; }
            return;
          }
          if (button !== null && button.isConnected === true
            && refreshButton !== null && refreshButton.isConnected === true) { refresh(); return; }
          // One of the two was detached by a host re-render: drop both before
          // recreating so the brand row never ends up with duplicate buttons.
          if (button !== null) { button.remove(); button = null; }
          if (refreshButton !== null) { refreshButton.remove(); refreshButton = null; }
          renderedMode = null;
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-theme-toggle';
          button.setAttribute('data-powerup-theme-toggle', '');
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            const next = isDark() ? 'light' : 'dark';
            if (getSettings().themeToggleSystem === true) {
              void applySystem(next).then((result) => {
                if (result?.ok === true) {
                  // Host switched the OS theme; let DSH follow the system so both
                  // palettes stay in sync.
                  setTheme('system');
                } else {
                  setTheme(next);
                  notify(t('theme.osFailed'));
                }
              }).catch(() => {
                setTheme(next);
                notify(t('theme.osFailed'));
              });
            } else {
              setTheme(next);
            }
            refresh();
          });
          refresh();
          host.appendChild(button);

          refreshButton = document.createElement('button');
          refreshButton.type = 'button';
          refreshButton.className = 'dsh-powerup-page-refresh';
          refreshButton.setAttribute('data-powerup-page-refresh', '');
          refreshButton.setAttribute('aria-label', t('pageRefresh.label'));
          refreshButton.setAttribute('title', t('pageRefresh.label'));
          refreshButton.innerHTML = REFRESH_ICON;
          refreshButton.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            reload();
          });
          host.appendChild(refreshButton);
        }

        function sync() {
          if (!started) return;
          if (!isEnabled()) {
            if (button !== null) { button.remove(); button = null; renderedMode = null; }
            if (refreshButton !== null) { refreshButton.remove(); refreshButton = null; }
            return;
          }
          ensureButton();
        }

        function start() {
          if (started || !hasDocument()) return;
          started = true;
          ensureButton();
          if (typeof MutationObserver === 'function') {
            observer = new MutationObserver(() => sync());
            observer.observe(document.body, { childList: true, subtree: true });
          }
        }

        function stop() {
          started = false;
          if (observer !== null) observer.disconnect();
          observer = null;
          if (button !== null) button.remove();
          button = null;
          if (refreshButton !== null) refreshButton.remove();
          refreshButton = null;
          renderedMode = null;
        }

        return { start, stop, sync, isDark };
      }

      /**
       * Install the sidebar theme toggle button.
       * @param {object} ctx client plugin context
       */
      function installThemeToggle(ctx) {
        const install = (scope) => {
          const theme = (() => {
            try { return scope.get('theme'); } catch { return undefined; }
          })();
          if (theme === undefined || typeof theme.getTheme !== 'function') return null;
          const core = createThemeToggleCore({
            t: (key, params) => translateCurrent(key, params),
            isEnabled: () => getSettings().themeToggle !== false,
            getTheme: () => {
              try { return theme.getTheme(); } catch { return undefined; }
            },
            setTheme: (id) => {
              try { if (typeof theme.setTheme === 'function') theme.setTheme(id); } catch { /* ignore */ }
            },
            notify: toastMessage,
            reload: () => { if (typeof location !== 'undefined') location.reload(); },
            applySystem: (id) => {
              const scheme = id === 'dark' ? 'dark' : 'light';
              return fetch('/dsh-powerup/api/system-theme', {
                method: 'POST',
                headers: { 'content-type': 'application/json', accept: 'application/json' },
                body: JSON.stringify({ scheme }),
              }).then((response) => response.json().catch(() => ({ ok: false })))
                .then((data) => ({ ok: data?.ok === true, supported: data?.supported === true }));
            },
          });
          scope.effect(() => {
            core.start();
            const off = typeof scope.on === 'function' ? scope.on('theme/change', () => core.sync()) : null;
            const offSettings = subscribeSettings(() => core.sync());
            return () => {
              if (typeof off === 'function') off();
              offSettings();
              core.stop();
            };
          }, 'dsh-powerup: theme toggle');
          return core;
        };
        // The theme service is provided by another UI plugin and may arrive
        // after ours on a cold start, so wait for it instead of sampling once.
        if (typeof ctx?.inject === 'function') {
          try {
            ctx.inject(['theme'], (scope) => { install(scope); });
          } catch (error) {
            console.warn('[dsh-powerup] theme toggle registration failed:', error?.message ?? error);
          }
          return null;
        }
        return install(ctx);
      }

