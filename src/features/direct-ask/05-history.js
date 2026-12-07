      // ------------------------------------------------------------------
      // Direct ask: persisted conversation history
      //
      // The light Q&A conversations live on the Host: a session's open chat is
      // stored in the workspace that owns it (`<workspace>/.dsh/dsh-powerup/
      // direct-ask-history.json`), while the shared archive stays in the central
      // store (`~/.dsh/dsh-powerup/direct-ask-history.json`) because an archived
      // conversation carries no session or workspace id. The browser cache below
      // is only a mirror: it makes the panel paint instantly and keeps the
      // feature usable for this session when the Host is unreachable.
      // ------------------------------------------------------------------
      /** Host route holding the open conversation per session + the archive. */
      const ASK_HISTORY_API = '/dsh-powerup/api/direct-ask-history';
      /** Legacy browser-only key: read once, then migrated into the Host store. */
      const ASK_HISTORY_LEGACY_KEY = 'dsh-powerup:directask:history:v1';

      /**
       * The two user-facing caps, read from the settings store on every call so
       * a change on the Power-Up page applies without reloading the module.
       * The Host clamps them again; this only keeps both sides saying the same
       * thing.
       * @returns {{conversations: number, turns: number}}
       */
      function askHistoryLimits() {
        const settings = getSettings();
        return {
          conversations: settings.directAskHistoryLimit,
          turns: settings.directAskTurnsLimit,
        };
      }

      /**
       * The mirror. `rev` is bumped on every write so a component effect can
       * depend on it (the object identity itself never changes).
       */
      const askHistoryState = {
        loaded: false,
        rev: 0,
        /** Session whose workspace the mirror currently reflects. */
        sessionId: '',
        current: {},
        conversations: [],
      };
      const askHistoryListeners = new Set();

      /**
       * Trim a document to the current caps. The Host does the same on every
       * read and write; doing it here too keeps the optimistic mirror and the
       * file from disagreeing while a save is in flight.
       * @param {{current?: object, conversations?: object[]}} payload
       * @returns {{current: object, conversations: object[]}}
       */
      function capAskHistory(payload) {
        const limits = askHistoryLimits();
        const trim = (conversation) => {
          if (conversation === null || typeof conversation !== 'object') return conversation;
          const turns = Array.isArray(conversation.turns) ? conversation.turns : [];
          return turns.length > limits.turns
            ? { ...conversation, turns: turns.slice(-limits.turns) }
            : conversation;
        };
        const current = {};
        for (const [sessionId, conversation] of Object.entries(payload?.current ?? {})) {
          current[sessionId] = trim(conversation);
        }
        const list = Array.isArray(payload?.conversations) ? payload.conversations : [];
        return {
          current,
          conversations: list.slice(0, limits.conversations).map(trim),
        };
      }

      function emitAskHistory() {
        for (const fn of [...askHistoryListeners]) {
          try { fn(); } catch { /* one listener must not break the rest */ }
        }
      }

      /** Adopt a Host payload (or a locally computed one) into the mirror. */
      function applyAskHistory(payload) {
        const capped = capAskHistory({
          current: payload !== null && typeof payload?.current === 'object' && payload.current !== null
            ? payload.current : {},
          conversations: Array.isArray(payload?.conversations) ? payload.conversations : [],
        });
        askHistoryState.current = capped.current;
        askHistoryState.conversations = capped.conversations;
        askHistoryState.loaded = true;
        askHistoryState.rev += 1;
        emitAskHistory();
      }

      /**
       * Read the browser-only history written by older releases. Used once, to
       * seed the Host store so upgrading users keep their conversations.
       * @returns {Array<object>}
       */
      function readLegacyAskHistory() {
        try {
          const parsed = JSON.parse(localStorage.getItem(ASK_HISTORY_LEGACY_KEY) || '[]');
          return (Array.isArray(parsed) ? parsed : []).filter((h) => h !== null && typeof h === 'object');
        } catch {
          return [];
        }
      }

      /** Forget the legacy copy once its records are safely on disk. */
      function dropLegacyAskHistory() {
        try { localStorage.removeItem(ASK_HISTORY_LEGACY_KEY); } catch { /* ignore */ }
      }

      /** One in-flight GET, shared by every mounted panel. */
      let askHistoryLoad = null;
      /** The session id the in-flight GET was issued for. */
      let askHistoryLoadKey = null;

      /**
       * Load the persisted conversations from the Host.
       * @param {string} [sessionId] the session whose workspace is being read;
       *   the Host resolves it to that workspace's document. Omitted only when
       *   the caller has no session yet, which reads the central fallback.
       * @param {boolean} [force] reload even when a cached copy exists
       * @returns {Promise<object>} the mirror
       */
      function loadAskHistory(sessionId, force) {
        const key = typeof sessionId === 'string' ? sessionId : '';
        // The mirror reflects one session's workspace at a time, so switching
        // sessions reloads even when a copy is already cached.
        const current = askHistoryState.loaded && askHistoryState.sessionId === key;
        if (current && force !== true) return Promise.resolve(askHistoryState);
        if (askHistoryLoad !== null && askHistoryLoadKey === key) return askHistoryLoad;
        if (typeof fetch !== 'function') {
          applyAskHistory(null);
          return Promise.resolve(askHistoryState);
        }
        askHistoryLoadKey = key;
        askHistoryLoad = (async () => {
          try {
            // The caps travel with the read, so the Host trims the document to
            // exactly what this browser is configured to keep.
            const limits = askHistoryLimits();
            const query = `?conversations=${encodeURIComponent(limits.conversations)}&turns=${encodeURIComponent(limits.turns)}`
              + (key === '' ? '' : `&sessionId=${encodeURIComponent(key)}`);
            const response = await fetch(ASK_HISTORY_API + query, { headers: { accept: 'application/json' } });
            const body = await response.json();
            if (body?.ok === true) {
              askHistoryState.sessionId = key;
              applyAskHistory(body);
              // Nothing stored yet but a legacy browser copy exists: hand it to
              // the Host, then drop it so the migration runs exactly once.
              const legacy = readLegacyAskHistory();
              if (legacy.length > 0
                && askHistoryState.conversations.length === 0
                && Object.keys(askHistoryState.current).length === 0) {
                const migrated = await saveAskHistory('', undefined, legacy);
                if (migrated !== null) dropLegacyAskHistory();
              }
            }
          } catch {
            /* Host unavailable: keep whatever this session already has. */
          } finally {
            askHistoryLoad = null;
            askHistoryLoadKey = null;
            // A failed load still counts as "asked": the panel then keeps
            // whatever this session already has instead of retrying forever.
            if (!askHistoryState.loaded) {
              askHistoryState.loaded = true;
              askHistoryState.sessionId = key;
              emitAskHistory();
            }
          }
          return askHistoryState;
        })();
        return askHistoryLoad;
      }

      /**
       * Store one session's open conversation plus the archive.
       * @param {string} sessionId
       * @param {object|null|undefined} current the open conversation, null to
       *   drop it, undefined to leave the stored one alone
       * @param {Array<object>} [conversations] the archive, when it changed
       * @returns {Promise<object|null>} the stored document, or null on failure
       */
      async function saveAskHistory(sessionId, current, conversations) {
        const key = typeof sessionId === 'string' ? sessionId : '';
        const limits = askHistoryLimits();
        const nextCurrent = { ...askHistoryState.current };
        if (current === null) delete nextCurrent[key];
        else if (current !== undefined) nextCurrent[key] = current;
        const nextConversations = Array.isArray(conversations)
          ? conversations.slice()
          : askHistoryState.conversations;
        applyAskHistory({ current: nextCurrent, conversations: nextConversations });
        if (typeof fetch !== 'function') return null;
        try {
          const response = await fetch(ASK_HISTORY_API, {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json' },
            body: JSON.stringify({
              sessionId: key,
              conversations: Array.isArray(conversations) ? conversations : undefined,
              conversationsLimit: limits.conversations,
              turnsLimit: limits.turns,
              ...(current === undefined ? {} : { current }),
            }),
          });
          const body = await response.json();
          if (body?.ok !== true) return null;
          // The Host is authoritative: it drops unfinished turns and re-titles
          // an untitled conversation, so adopt its normalized copy — but only
          // when the answer describes the document this mirror is showing. A
          // write for another session (or the archive-only legacy migration,
          // which carries no session at all) must never replace the open chat
          // on screen; the shared archive is taken either way.
          const sameDocument = key !== '' && askHistoryState.sessionId === key;
          applyAskHistory({
            current: sameDocument ? body.current : askHistoryState.current,
            conversations: Array.isArray(body.conversations) ? body.conversations : askHistoryState.conversations,
          });
          return body;
        } catch {
          /* Keep the optimistic mirror: this session still shows its history. */
          return null;
        }
      }

      /** Subscribe one component to the history mirror, loading it once. */
      /**
       * Subscribe one component to the history mirror and keep it pointed at the
       * given session's workspace. A session switch reloads, because two
       * sessions in different workspaces read two different documents.
       * @param {string} [sessionId]
       */
      function useAskHistory(sessionId) {
        const key = typeof sessionId === 'string' ? sessionId : '';
        const [, tick] = useState(0);
        useEffect(() => {
          const listener = () => tick((n) => n + 1);
          askHistoryListeners.add(listener);
          void loadAskHistory(key);
          return () => askHistoryListeners.delete(listener);
        }, [key]);
        return askHistoryState;
      }

      // A cap change on the Power-Up page trims what this browser already holds
      // and writes the trimmed document back, so the file matches the setting
      // right away instead of waiting for the next exchange.
      let lastAskLimits = askHistoryLimits();
      subscribeSettings(() => {
        const limits = askHistoryLimits();
        if (limits.conversations === lastAskLimits.conversations && limits.turns === lastAskLimits.turns) return;
        lastAskLimits = limits;
        if (!askHistoryState.loaded) return;
        applyAskHistory({ current: askHistoryState.current, conversations: askHistoryState.conversations });
        void saveAskHistory('', undefined, askHistoryState.conversations);
      });
