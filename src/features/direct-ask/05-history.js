      // ------------------------------------------------------------------
      // Direct ask: persisted conversation history
      //
      // The light Q&A conversations live on the Host, in the central store
      // directory (`~/.dsh/dsh-powerup/direct-ask-history.json`), so they
      // survive a reload, another browser and a profile move. The browser cache
      // below is only a mirror: it makes the panel paint instantly and keeps
      // the feature usable for this session when the Host is unreachable.
      // ------------------------------------------------------------------
      /** Host route holding the open conversation per session + the archive. */
      const ASK_HISTORY_API = '/dsh-powerup/api/direct-ask-history';
      /** Legacy browser-only key: read once, then migrated into the Host store. */
      const ASK_HISTORY_LEGACY_KEY = 'dsh-powerup:directask:history:v1';

      /**
       * The mirror. `rev` is bumped on every write so a component effect can
       * depend on it (the object identity itself never changes).
       */
      const askHistoryState = { loaded: false, rev: 0, current: {}, conversations: [] };
      const askHistoryListeners = new Set();

      function emitAskHistory() {
        for (const fn of [...askHistoryListeners]) {
          try { fn(); } catch { /* one listener must not break the rest */ }
        }
      }

      /** Adopt a Host payload (or a locally computed one) into the mirror. */
      function applyAskHistory(payload) {
        askHistoryState.current = payload !== null && typeof payload?.current === 'object' && payload.current !== null
          ? payload.current : {};
        askHistoryState.conversations = Array.isArray(payload?.conversations) ? payload.conversations : [];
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

      /**
       * Load the persisted conversations from the Host.
       * @param {boolean} [force] reload even when a cached copy exists
       * @returns {Promise<object>} the mirror
       */
      function loadAskHistory(force) {
        if (askHistoryState.loaded && force !== true) return Promise.resolve(askHistoryState);
        if (askHistoryLoad !== null) return askHistoryLoad;
        if (typeof fetch !== 'function') {
          applyAskHistory(null);
          return Promise.resolve(askHistoryState);
        }
        askHistoryLoad = (async () => {
          try {
            const response = await fetch(ASK_HISTORY_API, { headers: { accept: 'application/json' } });
            const body = await response.json();
            if (body?.ok === true) {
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
            // A failed load still counts as "asked": the panel then keeps
            // whatever this session already has instead of retrying forever.
            if (!askHistoryState.loaded) {
              askHistoryState.loaded = true;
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
              ...(current === undefined ? {} : { current }),
              conversations: Array.isArray(conversations) ? conversations : undefined,
            }),
          });
          const body = await response.json();
          if (body?.ok !== true) return null;
          // The Host is authoritative: it drops unfinished turns and re-titles
          // an untitled conversation, so adopt its normalized copy.
          applyAskHistory(body);
          return body;
        } catch {
          /* Keep the optimistic mirror: this session still shows its history. */
          return null;
        }
      }

      /** Subscribe one component to the history mirror, loading it once. */
      function useAskHistory() {
        const [, tick] = useState(0);
        useEffect(() => {
          const listener = () => tick((n) => n + 1);
          askHistoryListeners.add(listener);
          void loadAskHistory();
          return () => askHistoryListeners.delete(listener);
        }, []);
        return askHistoryState;
      }
