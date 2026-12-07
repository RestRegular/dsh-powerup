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
        /**
         * Archived conversations, newest first: [{id, title, at, turns}].
         * The open chat of this session lives in its workspace's
         * `.dsh/dsh-powerup`, the shared archive in `~/.dsh/dsh-powerup`, so
         * both survive reloads, other browsers and profile moves.
         */
        const askHistory = useAskHistory(sessionId);
        const history = askHistory.conversations;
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
        // Latest conversation, readable from async callbacks without making
        // every one of them depend on the state value.
        const conversationRef = useRef(conversation);
        conversationRef.current = conversation;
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

        /**
         * Replace the archive and write it through to the Host store. The
         * mirror updates first so the list repaints immediately.
         * @param {Array<object>} next archived conversations, newest first
         */
        const persistHistory = useCallback((next) => {
          void saveAskHistory(sessionRef.current, undefined, next);
        }, []);
        /**
         * Update the current conversation's turns immutably. The ref is the
         * source of truth for the next value, so two updates in one tick (add
         * the pending turn, then fill the answer) never race each other and an
         * async callback can persist the freshest copy.
         */
        const updateTurns = useCallback((fn) => {
          const cur = conversationRef.current;
          const next = { ...cur, turns: typeof fn === 'function' ? fn(cur.turns) : fn };
          conversationRef.current = next;
          setConversation(next);
          return next;
        }, []);
        /** Patch other conversation fields (title) without touching the turns. */
        const patchConversation = useCallback((fields) => {
          const next = { ...conversationRef.current, ...fields };
          conversationRef.current = next;
          setConversation(next);
          return next;
        }, []);

        // Adopt this session's stored conversation once the Host store has
        // answered, and re-adopt on a session switch (each session keeps its own
        // open chat). Runs once per session id afterwards, so saving — which
        // bumps the mirror revision — never overwrites what the user is reading.
        const adoptedRef = useRef({ sessionId: '', done: false });
        useEffect(() => {
          const id = sessionRef.current;
          if (typeof id !== 'string' || id === '') return;
          const adopted = adoptedRef.current;
          if (adopted.done && adopted.sessionId === id) return;
          // Leaving a session: flush its open chat under its own id first, so a
          // switch can never strand the turns of the session we are leaving.
          // Each workspace holds its own document now, so the panel then waits
          // for the mirror to be reloaded for the new session before adopting.
          if (adopted.sessionId !== '' && adopted.sessionId !== id) {
            if (conversationRef.current.turns.length > 0) {
              void saveAskHistory(adopted.sessionId, conversationRef.current);
            }
            adoptedRef.current = { sessionId: id, done: false };
            const fresh = { id: `c-${Date.now()}`, title: '', turns: [], at: Date.now() };
            conversationRef.current = fresh;
            setConversation(fresh);
            return;
          }
          // The mirror still reflects another workspace: adopting it would show
          // that workspace's conversation under this session.
          if (!askHistory.loaded || askHistory.sessionId !== id) return;
          // The user already exchanged something before the store answered:
          // that is this session's live chat, so never replace it with disk.
          if (conversationRef.current.turns.length > 0) {
            adoptedRef.current = { sessionId: id, done: true };
            return;
          }
          adoptedRef.current = { sessionId: id, done: true };
          const saved = askHistory.current[id];
          const next = saved === null || saved === undefined
            ? { id: `c-${Date.now()}`, title: '', turns: [], at: Date.now() }
            : {
              id: saved.id ?? `c-${Date.now()}`,
              title: typeof saved.title === 'string' ? saved.title : '',
              at: saved.at ?? Date.now(),
              turns: Array.isArray(saved.turns) ? saved.turns : [],
            };
          conversationRef.current = next;
          setConversation(next);
        }, [askHistory.loaded, askHistory.rev, sessionId]);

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
          // Read the ref, not the render snapshot: a follow-up sent in the same
          // tick as the previous answer must still see that answer.
          for (const turn of conversationRef.current.turns) {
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
          if (!conversationRef.current.title) {
            const fallback = q.slice(0, 40);
            patchConversation({ title: fallback });
            if (settings.directAskAutoTitle) {
              void fetch(ASK_TITLE_API, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ firstMessage: q }),
              }).then((r) => r.json()).then((body) => {
                if (body?.ok && typeof body.title === 'string' && body.title.trim() !== '') {
                  const titled = patchConversation({ title: body.title.trim().slice(0, 60) });
                  void saveAskHistory(sessionRef.current, titled);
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
            // Persist the finished exchange. The Host drops pending/error turns
            // itself, so a failure never reloads as a stuck bubble.
            void saveAskHistory(sessionRef.current, conversationRef.current);
          }
        }, [t, settings.directAskAutoTitle, clearComposerDraft, updateTurns, patchConversation, pruneAddedAttachments]);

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

        /**
         * Fold the open conversation into the archive (newest first), replacing
         * any earlier copy of the same id.
         * @returns {Array<object>} the archive the caller should store
         */
        const archiveCurrent = useCallback(() => {
          const cur = conversationRef.current;
          if (cur.turns.length === 0) return history;
          const record = {
            id: cur.id,
            title: cur.title || String(cur.turns[0]?.question ?? '').slice(0, 40),
            at: cur.at,
            turns: cur.turns,
          };
          return [record, ...history.filter((h) => h.id !== record.id)];
        }, [history]);

        const newChat = useCallback(() => {
          const archived = archiveCurrent();
          const next = { id: `c-${Date.now()}`, title: '', turns: [], at: Date.now() };
          conversationRef.current = next;
          setConversation(next);
          // One write carries both halves: the emptied panel and the archive.
          void saveAskHistory(sessionRef.current, next, archived);
          setEditingTitle(false);
          setError('');
          setActiveTab('chat');
        }, [archiveCurrent]);

        const openArchived = useCallback((entry) => {
          const archived = archiveCurrent().filter((h) => h.id !== entry.id);
          const next = {
            id: entry.id,
            title: entry.title || String(entry.turns?.[0]?.question ?? '').slice(0, 40),
            turns: Array.isArray(entry.turns) ? entry.turns : [],
            at: entry.at ?? Date.now(),
          };
          conversationRef.current = next;
          setConversation(next);
          // The reopened chat leaves the archive in the same write.
          void saveAskHistory(sessionRef.current, next, archived);
          setEditingTitle(false);
          setActiveTab('chat');
        }, [archiveCurrent]);

        const saveTitle = useCallback(() => {
          const next = titleDraft.trim().slice(0, 60);
          if (next !== '') {
            const titled = patchConversation({ title: next });
            // The archive copy carries the same id, so keep its title in sync.
            const archived = history.map((h) => (h.id === titled.id ? { ...h, title: next } : h));
            void saveAskHistory(sessionRef.current, titled, archived);
          }
          setEditingTitle(false);
        }, [titleDraft, history, patchConversation]);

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
            // The bar keeps only the title, the new-chat "+" and the close
            // button: a "no system prompt" one-liner is noise once the feature
            // is known, and it pushed the title away from the controls.
            h('span', { className: 'dsh-powerup-directask-spacer' }),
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
