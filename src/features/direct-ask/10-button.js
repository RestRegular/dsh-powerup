      /** Find the composer seat DOM node for a session (stable DSH data attributes). */
      function findComposerSeat(sessionId) {
        if (typeof document === 'undefined' || document === null) return null;
        const seats = Array.from(document.querySelectorAll('[data-composer-seat]'));
        if (sessionId !== undefined && sessionId !== '') {
          const own = seats.find((seat) => {
            const body = seat.closest('[data-conversation-session]');
            return body !== null && body.getAttribute('data-conversation-session') === sessionId;
          });
          if (own !== undefined) return own;
        }
        return seats[seats.length - 1] ?? null;
      }

      /**
       * Find the last assistant turn-tail in the conversation for a session.
       * The host renders `[data-turn-tail]` around the assistant message's
       * IconActions row (copy / like / dislike / branch). Quick-reply options
       * mount at the top of that tail, directly above the action buttons.
       */
      function findLastTurnTail(sessionId) {
        if (typeof document === 'undefined' || document === null) return null;
        const tails = Array.from(document.querySelectorAll('[data-turn-tail]'));
        if (sessionId !== undefined && sessionId !== '') {
          const own = tails.filter((tail) => {
            const body = tail.closest('[data-conversation-session]');
            return body !== null && body.getAttribute('data-conversation-session') === sessionId;
          });
          if (own.length > 0) return own[own.length - 1];
        }
        return tails[tails.length - 1] ?? null;
      }

      /** The host primary button is the only composer button carrying aria-busy. */
      function findComposerSend(seat) {
        if (seat === null) return null;
        const buttons = Array.from(seat.querySelectorAll('button[aria-busy]'));
        return buttons[buttons.length - 1] ?? null;
      }

      /**
       * The host model directory owns the committed model selection per session
       * (the composer dropdown writes through `directory.select`, which calls
       * `sessions.selectModel`). Snapshot its `current` on Direct Ask open and
       * select it back on close so a model picked for light Q&A never leaks into
       * the real session.
       */
      function findModelDirectory(ctx, sessionId) {
        try {
          const service = ctx?.get?.('modelDirectories');
          if (service === undefined || typeof service.directoryFor !== 'function') return null;
          const directory = service.directoryFor(sessionId);
          if (directory === null || typeof directory !== 'object'
            || directory.store === undefined || typeof directory.store.getSnapshot !== 'function'
            || typeof directory.select !== 'function') return null;
          return directory;
        } catch { return null; }
      }
      /** Copy just the selection fields so the snapshot cannot mutate later. */
      function copyModelSelection(selection) {
        if (selection === null || typeof selection !== 'object') return null;
        const copy = { provider: selection.provider, model: selection.model };
        if (typeof selection.reasoningEffort === 'string') copy.reasoningEffort = selection.reasoningEffort;
        return copy;
      }

      /**
       * Write one composer draft through the host's own edit + persistence path.
       * `setDraft` is the revision-guarded edit; `persistDraft` makes the write
       * survive a reload, so neither the blanked box nor a stale restore can be
       * resurrected from the stored draft. Older hosts without the persistence
       * face still get the edit.
       * @param {object} actions - the slot's `inputActions`
       * @param {string} text - the draft to write
       * @returns {boolean} whether the host accepted the write
       */
      function writeComposerDraft(actions, text) {
        if (typeof text !== 'string' || typeof actions?.setDraft !== 'function') return false;
        try {
          actions.setDraft(text);
          if (typeof actions.persistDraft === 'function') actions.persistDraft();
          return true;
        } catch {
          return false;
        }
      }

      /**
       * Take the composer draft for the light Q&A panel: stash the session's own
       * text and blank the box in ONE gesture, so the panel never opens over
       * text that belongs to the session (the reused box must start empty).
       * @param {object} actions - the slot's `inputActions`
       * @param {string} currentDraft - the draft as the panel sees it right now
       * @returns {{draft: string, blanked: boolean}} the snapshot to restore later
       */
      function borrowComposerDraft(actions, currentDraft) {
        const draft = typeof currentDraft === 'string' ? currentDraft : '';
        return { draft, blanked: writeComposerDraft(actions, '') };
      }

      /**
       * Give the borrowed draft back when the panel closes. Anything typed into
       * the box for the Q&A in the meantime is dropped on purpose: it belonged
       * to the panel, not to the session.
       * @param {object} actions - the slot's `inputActions`
       * @param {{draft: string}|null} snapshot - what {@link borrowComposerDraft} returned
       * @returns {boolean} whether the host accepted the restore
       */
      function returnComposerDraft(actions, snapshot) {
        const draft = snapshot !== null && typeof snapshot?.draft === 'string' ? snapshot.draft : null;
        return draft === null ? false : writeComposerDraft(actions, draft);
      }

      /**
       * Hide every other plugin's controls in the composer while Direct Ask is
       * open, and put them back byte-for-byte on close. Host controls (add file
       * / command, permission, model, send) and our lightning button are kept.
       */
      function createComposerTakeover(seat) {
        const lightning = seat.querySelector('.dsh-powerup-directask-btn');
        // Each contribution to the `conversation.input.right` list slot is one
        // child of the slot anchor. Hide the siblings of our lightning button;
        // the host's file/command/permission/model/send controls live in OTHER
        // slots and in the InputBar itself, so they stay visible and usable.
        const rightAnchor = lightning?.parentElement ?? null;
        const hidden = [];
        const hideIn = (anchor) => {
          if (anchor === null || anchor === undefined) return;
          for (const child of Array.from(anchor.children)) {
            if (!(child instanceof HTMLElement)) continue;
            if (child === lightning || child.contains(lightning)) continue;
            hidden.push([child, child.style.display]);
            child.style.setProperty('display', 'none', 'important');
            child.setAttribute('data-powerup-da-hidden', '1');
          }
        };
        return {
          take() {
            seat.classList.add('dsh-powerup-da-takeover');
            hideIn(rightAnchor);
          },
          release() {
            seat.classList.remove('dsh-powerup-da-takeover');
            for (const [el, prev] of hidden) {
              if (prev === '' || prev === null) el.style.removeProperty('display');
              else el.style.setProperty('display', prev);
              el.removeAttribute('data-powerup-da-hidden');
            }
            hidden.length = 0;
          },
        };
      }

      function DirectAskButton({ sessionId, useInput, inputActions, ctx }) {
        const settings = useSettings();
        const [open, setOpen] = useState(false);
        const [busy, setBusy] = useState(false);
        const [error, setError] = useState('');
        const [copied, setCopied] = useState(false);
        /** Current conversation: {id, title, turns, at}. */
        const [conversation, setConversation] = useState(() => ({
          id: `c-${Date.now()}`,
          title: '',
          turns: [],
          at: Date.now(),
        }));
        /** Archived conversations, newest first: [{id, title, at, turns}]. */
        const [history, setHistory] = useState(() => {
          try {
            const parsed = JSON.parse(localStorage.getItem('dsh-powerup:directask:history:v1') || '[]');
            return (Array.isArray(parsed) ? parsed : []).map((h) => ({
              id: h.id ?? `c-${Math.random().toString(36).slice(2)}`,
              title: typeof h.title === 'string' ? h.title : String(h.turns?.[0]?.question ?? '').slice(0, 40),
              at: h.at ?? Date.now(),
              turns: Array.isArray(h.turns) ? h.turns : [],
            }));
          } catch { return []; }
        });
        const [editingTitle, setEditingTitle] = useState(false);
        const [titleDraft, setTitleDraft] = useState('');
        const turns = conversation.turns;
        const [activeTab, setActiveTab] = useState('chat');

        // The real composer is the input surface now. `useInput` comes from the
        // host slot; a no-op keeps this component renderable on older hosts.
        const inputState = typeof useInput === 'function' ? useInput((s) => s) : null;
        const draft = String(inputState?.draft ?? '');
        const attachmentIds = Array.isArray(inputState?.attachmentIds) ? inputState.attachmentIds : [];
        const [seat, setSeat] = useState(null);
        const [geo, setGeo] = useState(null);
        const takeoverRef = useRef(null);
        const snapshotRef = useRef(null);
        const filesRef = useRef([]);
        const attachmentIdsRef = useRef(attachmentIds);
        attachmentIdsRef.current = attachmentIds;
        const attachSnapshotRef = useRef([]);
        /** Drop attachments added while Direct Ask was open (keep the pre-existing set). */
        const pruneAddedAttachments = useCallback(() => {
          const before = attachSnapshotRef.current;
          if (typeof inputActions?.removeAttachment !== 'function') return;
          for (const id of attachmentIdsRef.current) {
            if (!before.includes(id)) inputActions.removeAttachment(id);
          }
        }, [inputActions]);
        const bottomRef = useRef(null);
        const sessionRef = useRef(sessionId);
        sessionRef.current = sessionId;
        // Same reason as the input face below: a changing `ctx` identity must
        // not re-run the snapshot effect, or its cleanup would restore the draft
        // and the re-run would re-stash the wrong (already blanked) text.
        const ctxRef = useRef(ctx);
        ctxRef.current = ctx;
        const draftRef = useRef(draft);
        draftRef.current = draft;
        // The host input face is read through a ref so the snapshot/restore
        // effect never re-runs mid-open: a re-run would clean up (restoring the
        // draft) and then re-stash the already-blanked box, losing the snapshot.
        const actionsRef = useRef(inputActions);
        actionsRef.current = inputActions;
        /** Blank the real composer (the caller has already snapshotted the draft). */
        const clearComposerDraft = useCallback(() => writeComposerDraft(actionsRef.current, ''), []);
        /** Put the snapshotted draft back. */
        const restoreComposerDraft = useCallback((snapshot) => returnComposerDraft(actionsRef.current, snapshot), []);
        const busyRef = useRef(false);
        busyRef.current = busy;
        const t = useCallback((key, params) => translateCurrent(key, params), []);

        const persistHistory = useCallback((next) => {
          setHistory(next);
          try { localStorage.setItem('dsh-powerup:directask:history:v1', JSON.stringify(next.slice(0, 30))); } catch { /* ignore */ }
        }, []);
        /** Update the current conversation's turns immutably. */
        const updateTurns = useCallback((fn) => {
          setConversation((cur) => ({ ...cur, turns: typeof fn === 'function' ? fn(cur.turns) : fn }));
        }, []);

        // Resolve and pin the composer seat while open.
        useEffect(() => {
          if (!open) { setSeat(null); return undefined; }
          const found = findComposerSeat(sessionRef.current);
          setSeat(found);
          if (found === null) return undefined;
          const update = () => setSeat((cur) => (cur === null ? findComposerSeat(sessionRef.current) : cur));
          const timer = window.setInterval(update, 600);
          return () => window.clearInterval(timer);
        }, [open]);

        // Geometry: cover ONLY the conversation's content area — from just under
        // the session title bar down to the top of the input card, including the
        // task/plan dock that lives above the card inside the composer seat. The
        // width matches the input card (not the full-width seat). Resizing changes
        // only the height/top; the dialog never slides sideways.
        useEffect(() => {
          if (!open || seat === null) { setGeo(null); return undefined; }
          const update = () => {
            const rect = seat.getBoundingClientRect();
            const card = seat.querySelector('[data-composer-card]');
            const cardRect = card === null ? null : card.getBoundingClientRect();
            const content = seat.closest('[data-conversation-content]');
            const contentRect = content === null ? null : content.getBoundingClientRect();
            const header = content?.querySelector('header[data-window-drag]') ?? document.querySelector('header[data-window-drag]');
            const headerRect = header == null ? null : header.getBoundingClientRect();
            const left = cardRect !== null ? cardRect.left : rect.left;
            const width = cardRect !== null ? cardRect.width : rect.width;
            // Anchor the top to the content region (or the header's bottom) so
            // the session title bar is never covered.
            const top = contentRect !== null ? contentRect.top
              : (headerRect !== null ? headerRect.bottom : 0);
            // Bottom edge: the top of the visible input card. Anything docked
            // above the card (task/plan/queue/todo) sits inside this range, so
            // it is covered too.
            const bottomEdge = cardRect !== null ? cardRect.top : rect.top;
            const bottom = Math.max(top + 160, bottomEdge - 8);
            setGeo({
              left: Math.round(left),
              width: Math.round(width),
              top: Math.round(top),
              height: Math.round(bottom - top),
            });
          };
          update();
          const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
          observer?.observe(seat);
          window.addEventListener('resize', update);
          return () => {
            observer?.disconnect();
            window.removeEventListener('resize', update);
          };
        }, [open, seat]);

        // The draft snapshot is taken (and the box blanked) by `toggle()`, in
        // the opening click. This effect only adds the model selection, and its
        // cleanup restores both on close. It deliberately keeps the snapshot
        // instead of nulling it: the restore is idempotent, so a host that
        // re-runs the effect (StrictMode-style) restores the same text again
        // rather than re-borrowing the already-blanked box.
        useEffect(() => {
          if (!open) return undefined;
          const modelDir = findModelDirectory(ctxRef.current, sessionRef.current);
          const savedModel = modelDir === null ? null : copyModelSelection(modelDir.store.getSnapshot()?.current);
          snapshotRef.current = { ...snapshotRef.current, modelDir, model: savedModel };
          return () => {
            const snap = snapshotRef.current;
            if (snap === null) return;
            // Put the session's own draft back; Q&A text typed meanwhile is
            // deliberately dropped (it belonged to the panel, not the session).
            restoreComposerDraft(snap);
            // Restore the model that was selected before Direct Ask opened. The
            // model directory writes through to the session on select, so a
            // model changed while Q&A was open must be put back explicitly.
            if (snap.model !== null && snap.modelDir !== null) {
              const current = copyModelSelection(snap.modelDir.store.getSnapshot()?.current);
              const changed = current === null || current.provider !== snap.model.provider
                || current.model !== snap.model.model
                || current.reasoningEffort !== snap.model.reasoningEffort;
              if (changed) void snap.modelDir.select(snap.model).catch(() => { /* best effort restore */ });
            }
          };
        }, [open, restoreComposerDraft]);

        // Take the composer over while the panel is open, and read the files the
        // user picks through the real composer's file input.
        useEffect(() => {
          if (!open || seat === null) return undefined;
          attachSnapshotRef.current = attachmentIdsRef.current.slice();
          filesRef.current = [];
          const takeover = createComposerTakeover(seat);
          takeoverRef.current = takeover;
          takeover.take();
          const fileInput = seat.querySelector('input[type="file"]');
          const onFiles = (event) => {
            const picked = Array.from(event?.target?.files ?? []);
            for (const file of picked) {
              if (file === null || typeof file.text !== 'function') continue;
              filesRef.current = [...filesRef.current, { name: file.name, text: '' }];
              void file.text().then((text) => {
                filesRef.current = filesRef.current.map((f) => (f.name === file.name && f.text === '' ? { ...f, text: String(text).slice(0, 40_000) } : f));
              }).catch(() => { /* skip unreadable files */ });
            }
          };
          // Read the picked file in the capture phase. The file stays attached
          // to the real composer UI so the user sees it, but it is only sent to
          // the light Q&A API — never to the session.
          fileInput?.addEventListener('change', onFiles, true);
          return () => {
            fileInput?.removeEventListener('change', onFiles, true);
            takeover.release();
            takeoverRef.current = null;
            filesRef.current = [];
            pruneAddedAttachments();
            attachSnapshotRef.current = [];
          };
        }, [open, seat, pruneAddedAttachments]);

        useEffect(() => {
          if (bottomRef.current !== null) bottomRef.current.scrollIntoView?.({ block: 'nearest' });
        }, [turns, busy]);

        // Read the host draft plus the files the user attached through the real
        // composer, then answer through the dedicated, session-free API.
        const sendToAsk = useCallback(async () => {
          if (busyRef.current) return;
          const q = draftRef.current.trim();
          if (q === '') { setError(t('directAsk.empty')); return; }
          const priorContext = filesRef.current.slice();
          const historyMsgs = [];
          for (const turn of turns) {
            if (turn.pending || !turn.answer || turn.error) continue;
            historyMsgs.push({ role: 'user', text: turn.question });
            historyMsgs.push({ role: 'assistant', text: turn.answer });
          }
          const pendingId = `p-${Date.now()}-${Math.random().toString(36).slice(2)}`;
          updateTurns((cur) => [...cur, {
            id: pendingId, question: q, answer: '', context: priorContext, at: Date.now(), pending: true,
          }]);
          setBusy(true);
          setError('');
          setCopied(false);
          setActiveTab('chat');
          clearComposerDraft();
          filesRef.current = [];
          pruneAddedAttachments();
          if (!conversation.title) {
            const fallback = q.slice(0, 40);
            setConversation((cur) => ({ ...cur, title: fallback }));
            if (settings.directAskAutoTitle) {
              void fetch(ASK_TITLE_API, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ firstMessage: q }),
              }).then((r) => r.json()).then((body) => {
                if (body?.ok && typeof body.title === 'string' && body.title.trim() !== '') {
                  setConversation((cur) => ({ ...cur, title: body.title.trim().slice(0, 60) }));
                }
              }).catch(() => { /* keep the fallback title */ });
            }
          }
          try {
            const response = await fetch(DIRECT_ASK_API, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                sessionId: sessionRef.current ?? '',
                question: q,
                context: priorContext,
                history: historyMsgs,
              }),
            });
            const body = await response.json();
            if (!body?.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
            updateTurns((cur) => cur.map((turn) => (turn.id === pendingId
              ? { ...turn, answer: typeof body.answer === 'string' ? body.answer : '', pending: false }
              : turn)));
          } catch (err) {
            updateTurns((cur) => cur.map((turn) => (turn.id === pendingId
              ? { ...turn, answer: String(err?.message ?? err), pending: false, error: true }
              : turn)));
          } finally {
            setBusy(false);
          }
        }, [turns, t, conversation.title, settings.directAskAutoTitle, clearComposerDraft, updateTurns, pruneAddedAttachments]);

        // Intercept the host Send button and plain Enter while Direct Ask is open.
        // Capture phase runs before React's bubble handler, so the message never
        // reaches the session controller.
        useEffect(() => {
          if (!open || seat === null) return undefined;
          const onPointer = (event) => {
            const send = findComposerSend(seat);
            if (send === null || send === undefined) return;
            const target = event.target;
            if (target !== send && !(target instanceof Node && send.contains(target))) return;
            event.preventDefault();
            event.stopPropagation();
            void sendToAsk();
          };
          const onKey = (event) => {
            if (event.key !== 'Enter' || event.shiftKey || event.isComposing === true || event.repeat === true) return;
            const target = event.target;
            const editor = target instanceof Element ? target.closest('[data-composer-input]') : null;
            if (editor === null || !seat.contains(editor)) return;
            if (editor.hasAttribute('data-composer-composing') || editor.hasAttribute('data-composer-chip-selected')) return;
            const openMenu = document.querySelector?.(
              '[aria-haspopup="listbox"][aria-expanded="true"], [aria-haspopup="menu"][aria-expanded="true"], [role="listbox"]:not([hidden]), [role="menu"]:not([hidden])',
            );
            if (openMenu !== null && openMenu !== undefined) return;
            event.preventDefault();
            event.stopPropagation();
            void sendToAsk();
          };
          seat.addEventListener('click', onPointer, true);
          document.addEventListener('keydown', onKey, true);
          return () => {
            seat.removeEventListener('click', onPointer, true);
            document.removeEventListener('keydown', onKey, true);
          };
        }, [open, seat, sendToAsk]);

        // Escape closes the overlay.
        useEffect(() => {
          if (!open) return undefined;
          const onKey = (event) => {
            if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); }
          };
          document.addEventListener('keydown', onKey, true);
          return () => document.removeEventListener('keydown', onKey, true);
        }, [open]);

        const archiveCurrent = useCallback(() => {
          if (conversation.turns.length === 0) return history;
          const record = {
            id: conversation.id,
            title: conversation.title || String(conversation.turns[0]?.question ?? '').slice(0, 40),
            at: conversation.at,
            turns: conversation.turns,
          };
          return [record, ...history.filter((h) => h.id !== record.id)];
        }, [conversation, history]);

        const newChat = useCallback(() => {
          persistHistory(archiveCurrent());
          setConversation({ id: `c-${Date.now()}`, title: '', turns: [], at: Date.now() });
          setEditingTitle(false);
          setError('');
          setActiveTab('chat');
        }, [archiveCurrent, persistHistory]);

        const openArchived = useCallback((entry) => {
          persistHistory(archiveCurrent().filter((h) => h.id !== entry.id));
          setConversation({
            id: entry.id,
            title: entry.title || String(entry.turns?.[0]?.question ?? '').slice(0, 40),
            turns: Array.isArray(entry.turns) ? entry.turns : [],
            at: entry.at ?? Date.now(),
          });
          setEditingTitle(false);
          setActiveTab('chat');
        }, [archiveCurrent, persistHistory]);

        const saveTitle = useCallback(() => {
          const next = titleDraft.trim().slice(0, 60);
          if (next !== '') {
            setConversation((cur) => ({ ...cur, title: next }));
            setHistory((cur) => cur.map((h) => (h.id === conversation.id ? { ...h, title: next } : h)));
            try { localStorage.setItem('dsh-powerup:directask:history:v1', JSON.stringify(history.map((h) => (h.id === conversation.id ? { ...h, title: next } : h)).slice(0, 30))); } catch { /* ignore */ }
          }
          setEditingTitle(false);
        }, [titleDraft, conversation.id, history]);

        const clearHistory = useCallback(() => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function'
            && !window.confirm(t('directAsk.clearHistoryConfirm'))) return;
          persistHistory([]);
        }, [t, persistHistory]);

        /**
         * Open or close the panel in one gesture.
         *
         * Opening takes the snapshot and blanks the composer immediately — not
         * one render later — so the click never leaves the session's own text
         * sitting in the box the panel is about to reuse. Closing just flips
         * the flag; the snapshot effect's cleanup restores the draft, the
         * model and the attachments it borrowed.
         */
        const toggle = useCallback(() => {
          if (open) { setOpen(false); return; }
          // Stash + blank in this very click, so the reused box is empty before
          // the panel paints. The effect only fills in the model selection.
          snapshotRef.current = { ...borrowComposerDraft(actionsRef.current, draftRef.current), modelDir: null, model: null };
          setOpen(true);
        }, [open]);

        // Turning the feature off while the panel is open must not leave the
        // composer blanked with no button to close it: flipping `open` runs the
        // snapshot cleanup, which gives the session its draft back.
        useEffect(() => {
          if (settings.directAsk === false && open) setOpen(false);
        }, [settings.directAsk, open]);

        if (settings.directAsk === false) return null;

        const lightning = h('svg', { viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': 'true' },
          h('path', { d: 'M9 1.5 3.5 9H7l-1 5.5L12.5 7H9l1-5.5Z', fill: 'currentColor' }),
        );

        // Icon-only composer button — deliberately kept inside the real input.
        const button = h('button', {
          type: 'button',
          className: 'dsh-powerup-directask-btn' + (open ? ' on' : ''),
          title: t('directAsk.hint'),
          'aria-label': t('directAsk.label'),
          onClick: toggle,
        }, lightning);

        const dialog = !open || geo === null ? null : h('div', {
          className: 'dsh-powerup-directask-window',
          style: {
            left: `${geo.left}px`, width: `${geo.width}px`,
            top: `${geo.top}px`, height: `${geo.height}px`,
          },
        },
          h('div', { className: 'dsh-powerup-directask-titlebar' },
            editingTitle
              ? h('input', {
                className: 'dsh-powerup-directask-title-input',
                value: titleDraft,
                autoFocus: true,
                maxLength: 60,
                onChange: (event) => setTitleDraft(event.target.value),
                onKeyDown: (event) => {
                  if (event.key === 'Enter') { event.preventDefault(); saveTitle(); }
                  else if (event.key === 'Escape') { event.preventDefault(); setEditingTitle(false); }
                },
                onBlur: saveTitle,
              })
              : h('span', { className: 'dsh-powerup-directask-title', title: conversation.title || t('directAsk.title') },
                conversation.title || t('directAsk.title')),
            h('button', {
              type: 'button', className: 'dsh-powerup-directask-titlebtn',
              title: t('directAsk.editTitle'),
              onClick: () => { setTitleDraft(conversation.title || ''); setEditingTitle(true); },
            }, '✎'),
            h('span', { className: 'dsh-powerup-directask-subtitle' }, t('directAsk.subtitle')),
            h('button', {
              type: 'button', className: 'dsh-powerup-directask-titlebtn',
              title: t('directAsk.newChat'), onClick: newChat,
            }, '+'),
            h('button', {
              type: 'button', className: 'dsh-powerup-directask-close',
              'aria-label': t('directAsk.close'), onClick: () => setOpen(false),
            }, '×'),
          ),
          h('div', { className: 'dsh-powerup-directask-tabs', role: 'tablist' },
            h('button', {
              type: 'button', role: 'tab',
              'aria-selected': activeTab === 'chat' ? 'true' : 'false',
              className: 'dsh-powerup-directask-tab' + (activeTab === 'chat' ? ' on' : ''),
              onClick: () => setActiveTab('chat'),
            }, t('directAsk.tabChat')),
            h('button', {
              type: 'button', role: 'tab',
              'aria-selected': activeTab === 'history' ? 'true' : 'false',
              className: 'dsh-powerup-directask-tab' + (activeTab === 'history' ? ' on' : ''),
              onClick: () => setActiveTab('history'),
            }, t('directAsk.history')),
          ),
          activeTab === 'history' ? h('div', { className: 'dsh-powerup-directask-history' },
            h('div', { className: 'dsh-powerup-directask-history-head' },
              h('button', { type: 'button', className: 'dsh-powerup-progress-mini', onClick: clearHistory }, t('directAsk.clearHistory')),
            ),
            history.length === 0
              ? h('p', { className: 'dsh-powerup-progress-empty' }, t('directAsk.historyEmpty'))
              : h('ul', { className: 'dsh-powerup-directask-history-list' },
                history.map((entry) => h('li', { key: entry.id },
                  h('button', { type: 'button', onClick: () => openArchived(entry) },
                    h('span', { className: 'dsh-powerup-directask-history-title' }, entry.title || t('directAsk.untitled')),
                    h('span', { className: 'dsh-powerup-directask-history-meta' },
                      new Date(entry.at ?? Date.now()).toLocaleString(),
                    ),
                  ),
                )),
              ),
          ) : h('div', { className: 'dsh-powerup-directask-thread' },
            turns.length === 0 && !busy
              ? h('p', { className: 'dsh-powerup-directask-welcome' }, t('directAsk.showHint'))
              : null,
            turns.map((turn) => h('div', { key: turn.id, className: 'dsh-powerup-directask-turn' },
              h('div', { className: 'dsh-powerup-directask-msg user' },
                h('div', { className: 'dsh-powerup-directask-msg-body' }, turn.question),
              ),
              turn.context?.length ? h('div', { className: 'dsh-powerup-directask-ctx' },
                turn.context.map((f, j) => h('span', { key: j }, f.name)),
              ) : null,
              h('div', {
                className: 'dsh-powerup-directask-msg assistant'
                  + (turn.pending ? ' is-pending' : '') + (turn.error ? ' is-error' : ''),
              },
                h('div', { className: 'dsh-powerup-directask-msg-body' },
                  turn.pending ? t('directAsk.sending')
                    : (turn.answer ? renderMarkdown(turn.answer) : t('directAsk.noAnswer')),
                ),
                !turn.pending && turn.answer ? h('button', {
                  type: 'button', className: 'dsh-powerup-progress-mini',
                  onClick: async () => {
                    const ok = await copyText(turn.answer);
                    if (ok) { setCopied(true); setTimeout(() => setCopied(false), 1500); }
                  },
                }, copied ? t('directAsk.copied') : t('directAsk.copy')) : null,
              ),
            )),
            h('div', { ref: bottomRef }),
          ),
          error ? h('p', { className: 'dsh-powerup-progress-error' }, error) : null,
        );

        return h(React.Fragment, null, button, renderInBody(dialog));
      }
