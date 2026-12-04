      /**
       * Back-to-top button for the left sidebar. It is injected into the host's
       * New Session row (`[class*="newSessionRow"]`) and only becomes visible
       * once the workspace list has been scrolled away from the top. Clicking
       * it scrolls both the outer sidebar viewport and the workspace list back
       * to the very top. No host modules are imported — we observe the same
       * `data-*` contracts the other sidebar features already use.
       * @param {{t?: Function, isEnabled?: Function, threshold?: number}} deps
       */
      function createScrollToTopCore(deps) {
        const options = deps ?? {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
        const threshold = Number.isFinite(options.threshold) ? options.threshold : 24;

        let button = null;
        let observer = null;
        let started = false;
        let boundContainers = [];
        let detachListeners = [];

        function hasDocument() {
          return typeof document !== 'undefined' && document !== null
            && typeof document.querySelector === 'function' && document.body !== null;
        }

        /** Both scrollers can carry the offset; the outer viewport wins. */
        function scrollContainers() {
          if (!hasDocument()) return [];
          const out = [];
          const outer = document.querySelector('[data-sidebar-scrollport]');
          if (outer !== null) out.push(outer);
          const inner = document.querySelector('[data-sidebar-list-area]');
          if (inner !== null && !out.includes(inner)) out.push(inner);
          return out;
        }

        function scrolledDown() {
          return scrollContainers().some((el) => (el.scrollTop || 0) > threshold);
        }

        function syncVisibility() {
          if (button === null) return;
          button.setAttribute('data-visible', scrolledDown() ? 'true' : 'false');
        }

        function toTop() {
          for (const el of scrollContainers()) {
            try {
              el.scrollTo({ top: 0, behavior: 'smooth' });
            } catch {
              el.scrollTop = 0;
            }
          }
          syncVisibility();
        }

        function row() {
          if (!hasDocument()) return null;
          return document.querySelector('[class*="newSessionRow"]');
        }

        function bindScrollers() {
          for (const off of detachListeners) {
            try { off(); } catch { /* already detached */ }
          }
          detachListeners = [];
          boundContainers = scrollContainers();
          for (const el of boundContainers) {
            const handler = () => syncVisibility();
            el.addEventListener('scroll', handler, { passive: true });
            detachListeners.push(() => el.removeEventListener('scroll', handler));
          }
          syncVisibility();
        }

        function ensureButton() {
          const host = row();
          if (host === null || !isEnabled()) {
            if (button !== null) {
              button.remove();
              button = null;
            }
            return;
          }
          if (button !== null && button.isConnected === true) return;
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-scrolltop';
          button.setAttribute('data-powerup-scrolltop', '');
          button.setAttribute('data-visible', 'false');
          button.setAttribute('aria-label', t('scrollToTop.label'));
          button.setAttribute('title', t('scrollToTop.hint'));
          button.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M8 12.5V3.5M4.2 7.3 8 3.5l3.8 3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            toTop();
          });
          host.appendChild(button);
          bindScrollers();
        }

        function sync() {
          if (!started) return;
          const containers = scrollContainers();
          if (containers.length !== boundContainers.length || containers.some((el, i) => el !== boundContainers[i])) {
            bindScrollers();
          }
          ensureButton();
          syncVisibility();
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
          for (const off of detachListeners) {
            try { off(); } catch { /* already detached */ }
          }
          detachListeners = [];
          boundContainers = [];
          if (button !== null) button.remove();
          button = null;
        }

        return { start, stop, sync, toTop, scrollContainers, scrolledDown };
      }

      /**
       * Install the sidebar back-to-top button.
       * @param {object} ctx client plugin context
       */
      function installScrollToTop(ctx) {
        const core = createScrollToTopCore({
          t: (key, params) => translateCurrent(key, params),
          isEnabled: () => getSettings().scrollToTop,
        });
        ctx.effect(() => {
          if (getSettings().scrollToTop) core.start();
          const off = subscribeSettings(() => {
            if (getSettings().scrollToTop) core.start();
            else core.stop();
          });
          return () => {
            off();
            core.stop();
          };
        }, 'dsh-powerup: sidebar scroll to top');
        return core;
      }
