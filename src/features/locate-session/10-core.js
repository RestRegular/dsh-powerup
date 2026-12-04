
      /** 16-grid locate glyph: a target reticle with a center dot. */
      const LOCATE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><circle cx="8" cy="8" r="4.6" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><path d="M8 1.2v2.2M8 12.6v2.2M1.2 8h2.2M12.6 8h2.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

      /**
       * DOM controller for the "locate current session" button in the workspace
       * section header. It expands collapsed workspace groups until the current
       * session row is present, then centers that row in its scroll container.
       * @param {{t?: Function, currentSessionId?: Function, isEnabled?: Function}} deps
       */
      function createLocateSessionCore(deps) {
        const options = deps ?? {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const currentSessionId = typeof options.currentSessionId === 'function' ? options.currentSessionId : () => undefined;
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;

        let button = null;
        let observer = null;
        let started = false;
        let expandAttempts = 0;

        function hasDocument() {
          return typeof document !== 'undefined' && document !== null
            && typeof document.querySelector === 'function' && document.body !== null;
        }

        function header() {
          if (!hasDocument()) return null;
          return document.querySelector('[data-sidebar-workspace-header]');
        }

        function sessionRow(id) {
          if (!hasDocument() || typeof id !== 'string' || id === '') return null;
          const rows = document.querySelectorAll('[data-row-key^="session:"]');
          for (const el of rows) {
            if (el.getAttribute('data-row-key') === 'session:' + id) return el;
          }
          return null;
        }

        function collapsedWorkspaces() {
          if (!hasDocument()) return [];
          const rows = document.querySelectorAll('[data-row-key^="workspace:"]');
          const out = [];
          for (const el of rows) {
            if (el.getAttribute('aria-expanded') === 'false') out.push(el);
          }
          return out;
        }

        function locate() {
          if (!hasDocument()) return;
          const id = currentSessionId();
          if (typeof id !== 'string' || id === '') return;
          expandAttempts = 0;
          const reveal = () => {
            const row = sessionRow(id);
            if (row === null) {
              // Expand one collapsed workspace at a time, then retry after the
              // host re-renders. Bound the loop so a missing row cannot spin.
              if (expandAttempts >= 24) return;
              const collapsed = collapsedWorkspaces();
              if (collapsed.length === 0) return;
              expandAttempts += 1;
              const target = collapsed[collapsed.length - 1];
              target.click();
              if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
              else setTimeout(reveal, 16);
              return;
            }
            try {
              row.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
            } catch {
              row.scrollIntoView();
            }
          };
          reveal();
        }

        /** The action row the button lives in, marked so CSS can widen it. */
        let actions = null;

        function clearActions() {
          if (actions !== null) {
            try {
              actions.removeAttribute('data-powerup-locate-actions');
            } catch {
              /* A detached node is already clean. */
            }
          }
          actions = null;
        }

        function ensureButton() {
          const host = header();
          if (host === null || !isEnabled()) {
            if (button !== null) {
              button.remove();
              button = null;
            }
            clearActions();
            return;
          }
          if (button !== null && button.isConnected === true) {
            // React can replace the row without dropping our button; re-mark it.
            const parent = button.parentElement;
            if (parent !== null && parent !== undefined
              && typeof parent.setAttribute === 'function'
              && typeof parent.hasAttribute === 'function'
              && !parent.hasAttribute('data-powerup-locate-actions')) {
              parent.setAttribute('data-powerup-locate-actions', '');
              actions = parent;
            }
            return;
          }
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-locate';
          button.setAttribute('data-powerup-locate', '');
          button.setAttribute('aria-label', t('locate.label'));
          button.setAttribute('title', t('locate.hint'));
          button.innerHTML = LOCATE_ICON;
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            locate();
          });
          const row = host.querySelector('[class*="headerActions"]') ?? host;
          // The host clips this row at 60px; the marker lets LOCATE_CSS widen it
          // so the third button is actually reachable.
          if (typeof row.setAttribute === 'function') {
            row.setAttribute('data-powerup-locate-actions', '');
            actions = row;
          }
          row.appendChild(button);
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
          clearActions();
        }

        return { start, stop, sync, locate, sessionRow, collapsedWorkspaces };
      }

      /**
       * Install the workspace "locate current session" button.
       * @param {object} ctx client plugin context
       */
      function installLocateSession(ctx) {
        const currentSessionId = () => {
          try {
            const el = document.querySelector('[data-conversation-session]');
            const id = el === null ? null : el.getAttribute('data-conversation-session');
            return typeof id === 'string' && id !== '' ? id : undefined;
          } catch {
            return undefined;
          }
        };
        const core = createLocateSessionCore({
          t: (key, params) => translateCurrent(key, params),
          currentSessionId,
          isEnabled: () => getSettings().locateSession,
        });
        ctx.effect(() => {
          if (getSettings().locateSession) core.start();
          const off = subscribeSettings(() => {
            if (getSettings().locateSession) core.start();
            else core.stop();
          });
          return () => {
            off();
            core.stop();
          };
        }, 'dsh-powerup: locate session');
        return core;
      }

