      function DualSendButtons({ sessionId, useInput, inputActions, ctx, t }) {
        const settings = useSettings();
        const draft = typeof useInput === 'function' ? useInput((s) => s.draft) : '';
        // Session-scope slots usually pass sessionId; fall back to the DOM
        // contract the rest of this plugin already relies on.
        const ownerId = () => {
          if (typeof sessionId === 'string' && sessionId !== '') return sessionId;
          try {
            const el = document.querySelector('[data-conversation-session]');
            const id = el === null ? null : el.getAttribute('data-conversation-session');
            return typeof id === 'string' && id !== '' ? id : '';
          } catch {
            return '';
          }
        };
        const trimmed = typeof draft === 'string' ? draft.trim() : '';
        // Dual send only makes sense while the session is actually working:
        // "queue" vs "interrupt" is meaningless on an idle session, where the
        // host's single Send button is the correct affordance.
        const sessionRunning = useSessionRunning(ctx, sessionId);
        // Which strategy the host's own Send button already covers while busy.
        const busyEnter = useHostBusyEnter(ctx);
        const currentDraft = { trimmed, sessionId, inputActions, ctx };
        const send = (mode, text) => {
          const value = typeof text === 'string' ? text.trim() : trimmed;
          const id = ownerId();
          if (value === '' || id === '') return;
          try {
            const sessions = ctx.get('sessions');
            const binding = sessions?.binding?.(id);
            const session = binding?.session;
            if (session === undefined || typeof session.prompt !== 'function') return;
            const handle = typeof session.beginSubmission === 'function'
              ? session.beginSubmission({ mode, text: value, attachments: [] })
              : null;
            void session.prompt([{ type: 'text', text: value }], mode, undefined, handle?.requestId);
            if (typeof inputActions?.setDraft === 'function') inputActions.setDraft('');
          } catch (error) {
            console.warn('[dsh-powerup] dual send failed:', error?.message ?? error);
          }
        };
        // Accelerated Enter (Ctrl/Cmd+Shift+Enter) delivers the strategy the
        // host's plain Enter does NOT use — the same split as the button pair.
        // Plain Enter and Shift+Enter stay entirely with the host so the
        // "busy Enter" setting keeps its meaning.
        useEffect(() => {
          if (!settings.dualSend || typeof document === 'undefined' || document === null) return undefined;
          const onKeyDown = (event) => {
            if (event.key !== 'Enter' || event.isComposing === true || event.repeat === true) return;
            const target = event.target;
            const editor = target !== null && typeof target.closest === 'function'
              ? target.closest('[data-composer-input]')
              : null;
            if (editor === null) return;
            if (editor.hasAttribute('data-composer-composing')) return;
            // An empty draft is the host's retry gesture; leave it alone.
            if (trimmed === '') return;
            // Let the host resolve Enter while a / or @ menu (or a selected
            // command chip) is open — the menu can be portaled outside the card.
            const openMenu = document.querySelector?.(
              '[aria-haspopup="listbox"][aria-expanded="true"], [aria-haspopup="menu"][aria-expanded="true"], [role="listbox"]:not([hidden]), [role="menu"]:not([hidden])',
            );
            if (openMenu !== null && openMenu !== undefined) return;
            if (editor.hasAttribute('data-composer-chip-selected')) return;
            const interrupt = event.shiftKey && (event.ctrlKey || event.metaKey);
            if (!interrupt) return; // plain Enter / Shift+Enter belong to the host
            if (!sessionRunning) return;
            event.preventDefault();
            event.stopPropagation();
            send(busyEnter === 'steer' ? 'queue' : 'steer');
          };
          document.addEventListener('keydown', onKeyDown, true);
          return () => document.removeEventListener('keydown', onKeyDown, true);
        }, [settings.dualSend, sessionId, draft, ctx, inputActions, sessionRunning, busyEnter]);
        void currentDraft;
        // Our extra button only appears while the session is actually working and
        // the draft has text: that is when queue-vs-steer is a real choice. An
        // idle session (or an empty draft) keeps just the native button.
        const active = settings.dualSend && trimmed !== '' && sessionRunning;
        const wrapRef = useRef(null);
        if (!active) return null;
        // The host's own Send button already delivers `busyEnter` (that is the
        // value plain Enter resolves to while busy). So we only contribute the
        // OTHER strategy — one button, never both, and never a duplicate of what
        // the native button does.
        const ours = busyEnter === 'steer' ? 'queue' : 'steer';
        return h('div', { className: 'dsh-powerup-dual-send', ref: wrapRef },
          ours === 'queue'
            ? h('button', {
              type: 'button',
              className: 'dsh-powerup-send',
              'data-kind': 'wait',
              'aria-label': t('send.waitHint'),
              title: t('send.waitHint'),
              disabled: trimmed === '',
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => send('queue'),
            }, h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
              h('path', { d: 'M3 8h9M8.5 4.5 12 8l-3.5 3.5', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })))
            : h('button', {
              type: 'button',
              className: 'dsh-powerup-send',
              'data-kind': 'interrupt',
              'aria-label': t('send.interruptHint'),
              title: t('send.interruptHint'),
              disabled: trimmed === '',
              onMouseDown: (event) => event.preventDefault(),
              onClick: () => send('steer'),
            }, h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
              h('path', { d: 'M8 2v12M3 6l5-4 5 4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))),
        );
      }

