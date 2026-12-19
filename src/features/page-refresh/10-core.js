       // ------------------------------------------------------------------
       // Page refresh: a button in the sidebar brand row that reloads the DSH
       // page. Kept separate from the theme toggle so each has its own switch
       // on the Power-Up page: turning the theme toggle off must not take the
       // refresh button with it, and vice versa.
       // ------------------------------------------------------------------
       /**
        * DOM controller for a page refresh button in the sidebar brand row.
        * @param {{t?: Function, isEnabled?: Function, reload?: Function}} deps
        */
      function createPageRefreshCore(deps) {
        const options = deps ?? {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
        const reload = typeof options.reload === 'function'
          ? options.reload
          : () => { if (typeof location !== 'undefined') location.reload(); };

        let button = null;
        let observer = null;
        let started = false;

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

        function ensureButton() {
          const host = brandRow();
          if (host === null || !isEnabled()) {
            if (button !== null) { button.remove(); button = null; }
            return;
          }
          if (button !== null && button.isConnected === true) return;
          // A host re-render may have detached our node; drop the stale one
          // before recreating so the brand row never has duplicates.
          if (button !== null) { button.remove(); button = null; }
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-page-refresh';
          button.setAttribute('data-powerup-page-refresh', '');
          const label = t('pageRefresh.label');
          button.setAttribute('aria-label', label);
          button.setAttribute('title', label);
          button.innerHTML = REFRESH_ICON;
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            reload();
          });
          host.appendChild(button);
        }

        function sync() {
          if (!started) return;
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
        }

        return { start, stop, sync };
      }

      /** Install the sidebar page-refresh button. */
      function installPageRefresh(ctx) {
        const core = createPageRefreshCore({
          t: (key, params) => translateCurrent(key, params),
          isEnabled: () => getSettings().sidebarButtons !== false && getSettings().pageRefresh !== false,
          reload: () => { if (typeof location !== 'undefined') location.reload(); },
        });
        ctx.effect(() => {
          core.start();
          const offSettings = subscribeSettings(() => core.sync());
          return () => {
            offSettings();
            core.stop();
          };
        }, 'dsh-powerup: page refresh');
        return core;
      }
