      // ------------------------------------------------------------------
      // Quick replies: tappable message options published by the Agent.
      // ------------------------------------------------------------------
      const QUICK_REPLIES_API = '/dsh-powerup/api/quick-replies';
      /** Last state per session, so options survive a component remount. */
      const quickRepliesCache = new Map();
      /** Last flag pushed to the Host, so we only POST on a real change. */
      let hostQuickRepliesEnabled = null;
      /** Last mode pushed to the Host, same reason. */
      let hostQuickRepliesMode = null;

      /** Mirror the settings toggle to the Host so it can add/remove the tool and prompt section. */
      function syncQuickRepliesEnabled(enabled) {
        const value = enabled !== false;
        if (hostQuickRepliesEnabled === value) return;
        hostQuickRepliesEnabled = value;
        void fetch(QUICK_REPLIES_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'set-enabled', enabled: value }),
        }).catch(() => {
          hostQuickRepliesEnabled = null; // allow a retry after a transient failure
        });
      }

      /**
       * Mirror the mode selector to the Host. In `tool` mode the Host registers
       * the `powerup_quick_replies` tool; in `text` mode it registers the prompt
       * section that documents the fenced block instead.
       */
      function syncQuickRepliesMode(mode) {
        const value = mode === 'text' ? 'text' : 'tool';
        if (hostQuickRepliesMode === value) return;
        hostQuickRepliesMode = value;
        void fetch(QUICK_REPLIES_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'set-mode', mode: value }),
        }).catch(() => {
          hostQuickRepliesMode = null; // allow a retry after a transient failure
        });
      }

      async function quickRepliesRequest(sessionId, action, extra = {}) {
        const url = action === 'get'
          ? `${QUICK_REPLIES_API}?sessionId=${encodeURIComponent(sessionId)}`
          : QUICK_REPLIES_API;
        const init = action === 'get'
          ? {}
          : {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, ...extra }),
          };
        const response = await fetch(url, init);
        const body = await response.json();
        if (!body?.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
        return body;
      }

      /**
       * Resolve the session id from the slot prop or the live DOM contract.
       * @param {string} sessionId
       */
      function quickOwnerId(sessionId) {
        if (typeof sessionId === 'string' && sessionId !== '') return sessionId;
        try {
          const el = document.querySelector('[data-conversation-session]');
          const id = el === null ? null : el.getAttribute('data-conversation-session');
          return typeof id === 'string' && id !== '' ? id : '';
        } catch {
          return '';
        }
      }

      /**
       * Render the Agent-published reply options as pill buttons directly above
       * the composer card. Any user message (host send button, Enter, or one of
       * these buttons) clears them through the Host route.
       */
      function QuickReplies({ sessionId, inputActions, useInput, ctx, t: translate }) {
        const settings = useSettings();
        // 'tool' = the Agent calls the Host tool; 'text' = it appends a fenced
        // `powerup-replies` block that we parse out of the rendered reply.
        const mode = settings.quickRepliesMode === 'text' ? 'text' : 'tool';
        const ownerId = quickOwnerId(sessionId);
        const ownerRef = useRef(ownerId);
        ownerRef.current = ownerId;
        const [container, setContainer] = useState(null);
        // The live composer draft, used only by the insert fallback when the
        // host exposes no insertion face.
        const draft = typeof useInput === 'function' ? useInput((value) => value?.draft) : '';
        const draftRef = useRef('');
        draftRef.current = typeof draft === 'string' ? draft : '';
        const cached = ownerId !== '' ? quickRepliesCache.get(ownerId) : undefined;
        const [state, setState] = useState(() => ({
          options: cached?.options ?? [],
          version: cached?.version ?? '',
        }));
        const stateRef = useRef(state);
        stateRef.current = state;
        // Read by callbacks that must not be re-created when the mode changes.
        const modeRef = useRef(mode);
        modeRef.current = mode;

        const applyState = useCallback((next) => {
          const value = {
            options: Array.isArray(next?.options) ? next.options : [],
            version: typeof next?.version === 'string' ? next.version : '',
          };
          stateRef.current = value;
          if (ownerRef.current !== '') quickRepliesCache.set(ownerRef.current, value);
          setState(value);
        }, []);

        // Poll the Host store while a session is active (tool mode only; text
        // mode reads the options straight out of the rendered reply).
        useEffect(() => {
          if (!settings.quickReplies || ownerId === '' || mode !== 'tool') {
            applyState({ options: [], version: '' });
            return undefined;
          }
          let alive = true;
          const refresh = async () => {
            try {
              const body = await quickRepliesRequest(ownerId, 'get');
              if (!alive) return;
              const current = stateRef.current;
              const same = body.options?.length === current.options?.length
                && body.version === current.version
                && (body.options ?? []).every((o, i) => o.label === current.options[i]?.label
                  && o.message === current.options[i]?.message);
              if (!same) applyState(body);
            } catch {
              /* A transient fetch failure keeps the last known options. */
            }
          };
          void refresh();
          const timer = window.setInterval(refresh, 700);
          return () => { alive = false; window.clearInterval(timer); };
        }, [settings.quickReplies, mode, ownerId, applyState]);

        // Text mode: watch the rendered reply for the sentinel block, hide the
        // raw block, and publish its options. The block belongs to the last
        // assistant reply, so a user message retires it (checked in the finder).
        // A block the user already answered (or dismissed) is remembered by its
        // flow key, so a slow re-render cannot resurrect the options.
        const dismissedRef = useRef('');
        useEffect(() => {
          if (!settings.quickReplies || mode !== 'text' || ownerId === '') {
            if (mode === 'text') applyState({ options: [], version: '' });
            return undefined;
          }
          let alive = true;
          const scan = () => {
            if (!alive) return;
            const found = findQuickReplyTextBlock(ownerRef.current);
            if (found === null) {
              if (stateRef.current.options.length > 0) applyState({ options: [], version: '' });
              return;
            }
            hideQuickReplyTextBlock(found.block);
            if (found.flowKey !== '' && found.flowKey === dismissedRef.current) {
              if (stateRef.current.options.length > 0) applyState({ options: [], version: '' });
              return;
            }
            const current = stateRef.current.options;
            const same = current.length === found.options.length
              && found.options.every((option, index) => option.label === current[index]?.label
                && option.message === current[index]?.message);
            if (same) return;
            applyState({ options: found.options, version: found.flowKey });
          };
          scan();
          const timer = window.setInterval(scan, 400);
          return () => { alive = false; window.clearInterval(timer); };
        }, [settings.quickReplies, mode, ownerId, applyState]);

        // Mount a small container inside the last assistant turn-tail, just
        // above its IconActions row (copy / like / branch). The tail is
        // re-elected periodically because new turns replace the last one.
        useEffect(() => {
          if (!settings.quickReplies || ownerId === '') { setContainer(null); return undefined; }
          let node = null;
          let host = null;
          const locate = () => {
            const tail = findLastTurnTail(ownerRef.current);
            if (tail === null) return;
            if (tail === host && node !== null && node.isConnected) return;
            if (node !== null) node.remove();
            node = document.createElement('div');
            node.setAttribute('data-powerup-quick-replies', '');
            node.className = 'dsh-powerup-quick-replies-mount';
            tail.insertBefore(node, tail.firstChild);
            host = tail;
            setContainer(node);
          };
          locate();
          const timer = window.setInterval(locate, 600);
          return () => {
            window.clearInterval(timer);
            if (node !== null) node.remove();
            setContainer(null);
          };
        }, [settings.quickReplies, ownerId]);

        /** Clear the current options through the Host, guarded by version. */
        const clear = useCallback(() => {
          const id = ownerRef.current;
          const version = stateRef.current.version;
          if (id === '') return;
          applyState({ options: [], version: '' });
          // Text mode keeps no Host record: the options live in the reply DOM,
          // and the block stays hidden because a user message retires them.
          // Remember the dismissed block so the scan cannot re-add it before
          // the user's own row has rendered.
          if (modeRef.current === 'text') {
            dismissedRef.current = version;
            return;
          }
          void quickRepliesRequest(id, 'clear', { action: 'clear', version }).catch(() => {});
        }, [applyState]);

        // Detect a normal user send: host Send button click, or Enter in the
        // composer editor. We only clear; the host performs the actual send.
        useEffect(() => {
          if (!settings.quickReplies || ownerId === '') return undefined;
          const onClick = (event) => {
            const target = event.target;
            if (target === null || typeof target.closest !== 'function') return;
            const button = target.closest('button[aria-busy]');
            if (button === null) return;
            const seat = findComposerSeat(ownerRef.current);
            if (seat === null || !seat.contains(button)) return;
            clear();
          };
          const onKeyDown = (event) => {
            if (event.key !== 'Enter' || event.isComposing === true || event.repeat === true) return;
            const target = event.target;
            const editor = target !== null && typeof target.closest === 'function'
              ? target.closest('[data-composer-input]') : null;
            if (editor === null || editor.hasAttribute('data-composer-composing')
              || editor.hasAttribute('data-composer-chip-selected')) return;
            const openMenu = document.querySelector?.(
              '[aria-haspopup="listbox"][aria-expanded="true"], [aria-haspopup="menu"][aria-expanded="true"], [role="listbox"]:not([hidden]), [role="menu"]:not([hidden])',
            );
            if (openMenu !== null && openMenu !== undefined) return;
            clear();
          };
          document.addEventListener('click', onClick, true);
          document.addEventListener('keydown', onKeyDown, true);
          return () => {
            document.removeEventListener('click', onClick, true);
            document.removeEventListener('keydown', onKeyDown, true);
          };
        }, [settings.quickReplies, ownerId, clear]);

        /** Send one option as a normal user message, then clear the options. */
        const pick = useCallback((option) => {
          const id = ownerRef.current;
          const value = typeof option?.message === 'string' ? option.message.trim() : '';
          if (id === '' || value === '') return;
          try {
            const sessions = ctx.get('sessions');
            const binding = sessions?.binding?.(id);
            const session = binding?.session;
            if (session !== undefined && typeof session.prompt === 'function') {
              const handle = typeof session.beginSubmission === 'function'
                ? session.beginSubmission({ mode: 'queue', text: value, attachments: [] })
                : null;
              void session.prompt([{ type: 'text', text: value }], 'queue', undefined, handle?.requestId);
            }
          } catch (error) {
            console.warn('[dsh-powerup] quick reply send failed:', error?.message ?? error);
          }
          clear();
        }, [ctx, clear]);

        /**
         * Drop one option into the composer as text instead of sending it.
         * Insertion is not a message, so the options stay in place; they are
         * still retired by the send paths above.
         */
        const insert = useCallback((option) => {
          const value = typeof option?.message === 'string' ? option.message.trim() : '';
          if (value === '') return;
          const actions = inputActions ?? bridge.inputActions;
          const done = () => {
            try { actions?.persistDraft?.(); } catch { /* best effort */ }
            try { actions?.focus?.(); } catch { /* best effort */ }
            toastMessage(translate('toast.inserted'));
          };
          if (actions !== null && actions !== undefined
            && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
            try {
              const span = actions.captureInsertion();
              if (actions.insertText(value, span) === true) {
                done();
                return;
              }
            } catch {
              /* Fall through to the draft fallback. */
            }
          }
          if (actions !== null && actions !== undefined && typeof actions.setDraft === 'function') {
            try {
              const current = draftRef.current;
              const next = current.trim() === '' ? value : `${current.replace(/\s+$/u, '')}\n${value}`;
              actions.setDraft(next);
              done();
              return;
            } catch {
              /* Fall through to the clipboard. */
            }
          }
          void copyText(value).catch(() => { /* clipboard may be blocked */ });
          toastMessage(translate('toast.insertFallback'));
        }, [inputActions, translate]);

        const options = state.options;
        if (container === null || options.length === 0) return null;
        const content = h('div', { className: 'dsh-powerup-quick-replies' },
          h('span', { className: 'dsh-powerup-quick-replies-label' }, translate('quickReplies.title')),
          options.map((option, index) => h('div', {
            key: `${option.label}-${index}`,
            className: 'dsh-powerup-quick-reply-row',
          },
            h('button', {
              type: 'button',
              className: 'dsh-powerup-quick-reply',
              title: option.message,
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => pick(option),
            }, option.label),
            h('button', {
              type: 'button',
              className: 'dsh-powerup-quick-reply-insert',
              title: translate('quickReplies.insert'),
              'aria-label': translate('quickReplies.insert'),
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => insert(option),
            }, h(ComposerIcon, { size: 14 })),
          )),
        );
        return createPortal !== null ? createPortal(content, container) : content;
      }

      /**
       * Conversation View tab for per-workspace Power-Up settings. Registered
       * after Trajectory so it appears last in the header tab row.
       */
