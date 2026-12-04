      /**
       * DOM-based masking for assistant reply prose. We observe the Chat view's
       * assistant reply rows and replace matching text fragments in place. The
       * original text of each text node is cached in a WeakMap so a re-render
       * that restores it can be masked again, and a re-render that produces a
       * new node is picked up by the MutationObserver. Only reply rows
       * (`data-chat-flow-kind="assistant-step"` with `group-part="response"`)
       * are touched; reasoning disclosures and tool calls are left alone.
       * @param {{isEnabled?: Function, rules?: Function}} deps
       */
      function createReplyMaskCore(deps) {
        const options = deps ?? {};
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
        const rulesOf = typeof options.rules === 'function' ? options.rules : () => [];
        const originals = new WeakMap();
        let observer = null;
        let timer = null;
        let started = false;
        let compiled = [];
        let sweeping = false;

        function hasDocument() {
          return typeof document !== 'undefined' && document !== null
            && typeof document.querySelectorAll === 'function' && document.body !== null;
        }

        function refreshRules() {
          compiled = compileMaskRules(rulesOf());
        }

        function maskTextNode(node) {
          if (node.nodeType !== 3) return; // Node.TEXT_NODE
          const current = node.nodeValue ?? '';
          const original = originals.get(node);
          if (original !== undefined) {
            const maskedFromOriginal = applyMaskRules(original, compiled);
            if (current === maskedFromOriginal) return; // still our masked output
          }
          // Either a fresh node, React restored the original, or streaming grew
          // the text. Treat what is on screen now as the source of truth.
          originals.set(node, current);
          const masked = applyMaskRules(current, compiled);
          if (masked !== current) node.nodeValue = masked;
        }

        function maskRow(row) {
          // Only the assistant's answer prose; skip reasoning / tool rows.
          const kind = row.getAttribute('data-chat-flow-kind');
          const part = row.getAttribute('data-chat-group-part');
          if (kind !== 'assistant-step' || (part !== null && part !== 'response')) return;
          const body = row.querySelector('[data-streaming], .dsh-powerup-mask-root') ?? row;
          const walker = document.createTreeWalker(body, 4 /* NodeFilter.SHOW_TEXT */, null);
          let node;
          while ((node = walker.nextNode()) !== null) {
            maskTextNode(node);
          }
        }

        function sweep() {
          if (!started || !isEnabled() || compiled.length === 0 || sweeping) return;
          // Changing nodeValue fires our own characterData observer; the flag
          // keeps that from cascading into another full sweep.
          sweeping = true;
          try {
            const rows = document.querySelectorAll('[data-chat-flow-kind="assistant-step"]');
            for (const row of rows) maskRow(row);
          } finally {
            setTimeout(() => { sweeping = false; }, 0);
          }
        }

        function schedule() {
          if (timer !== null) return;
          timer = setTimeout(() => {
            timer = null;
            sweep();
          }, 40);
        }

        function start() {
          if (started || !hasDocument()) return;
          started = true;
          refreshRules();
          sweep();
          if (typeof MutationObserver === 'function') {
            observer = new MutationObserver(() => schedule());
            observer.observe(document.body, { childList: true, subtree: true, characterData: true });
          }
        }

        function stop() {
          started = false;
          if (observer !== null) observer.disconnect();
          observer = null;
          if (timer !== null) clearTimeout(timer);
          timer = null;
        }

        return { start, stop, sweep, refreshRules, maskRow, applyMaskRules, compileMaskRules };
      }

      /** Install the reply-mask observer and keep its compiled rules in sync. */
      function installReplyMask(ctx) {
        const core = createReplyMaskCore({
          isEnabled: () => getSettings().contentRendering,
          rules: () => activeMaskRules(),
        });
        const enabled = () => getSettings().contentRendering;
        ctx.effect(() => {
          if (enabled()) core.start();
          const offSettings = subscribeSettings(() => {
            if (enabled()) { core.refreshRules(); core.start(); core.sweep(); }
            else core.stop();
          });
          const offRules = subscribeMaskRules(() => {
            core.refreshRules();
            if (enabled()) core.sweep();
          });
          return () => {
            offSettings();
            offRules();
            core.stop();
          };
        }, 'dsh-powerup: reply mask');
        return core;
      }

