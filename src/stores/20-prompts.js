      // ------------------------------------------------------------------
      // Workspace prompts store. All workspaces' prompts live in ONE central
      // file (~/.dsh/dsh-powerup/prompts.json) through a Host route; each
      // record carries its own workspaceId ('' = global). The browser keeps an
      // in-memory cache of the whole list so the hero dropdown and the
      // management tab see every workspace together.
      // ------------------------------------------------------------------
      const PROMPTS_API = '/dsh-powerup/api/prompts';
      let promptsCache = [];
      let promptsLoaded = false;

      /** A group record is tagged with kind:'group'; everything else is a prompt. */
      function isGroupRecord(item) {
        return item !== null && typeof item === 'object' && item.kind === 'group';
      }

      /** Normalize an arbitrary value into a clean prompt or group record. */
      function normalizePrompt(item) {
        if (item === null || typeof item !== 'object') return null;
        if (isGroupRecord(item)) {
          return {
            id: typeof item.id === 'string' && item.id !== '' ? item.id : newId(),
            kind: 'group',
            name: typeof item.name === 'string' ? item.name : '',
            workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
          };
        }
        return {
          id: typeof item.id === 'string' && item.id !== '' ? item.id : newId(),
          title: typeof item.title === 'string' ? item.title : '',
          text: typeof item.text === 'string' ? item.text : '',
          workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
          groupId: typeof item.groupId === 'string' ? item.groupId : '',
        };
      }

      /** @returns {Array<{id:string,title:string,text:string,workspaceId:string,groupId:string}>} */
      function readPrompts() {
        return promptsCache.filter((item) => !isGroupRecord(item));
      }

      /** @returns {Array<{id:string,kind:'group',name:string,workspaceId:string}>} */
      function readGroups() {
        return promptsCache.filter(isGroupRecord);
      }

      /** Groups visible in a workspace: its own plus the global ones. */
      function groupsForWorkspace(list, workspaceId) {
        const id = typeof workspaceId === 'string' ? workspaceId : '';
        return (Array.isArray(list) ? list : []).filter((item) => isGroupRecord(item)
          && (item.workspaceId === '' || item.workspaceId === id));
      }

      /**
       * Load the whole central store once. The list includes every workspace's
       * prompts; callers filter by workspaceId through `promptsForWorkspace`.
       */
      async function loadPrompts() {
        if (promptsLoaded) return promptsCache;
        promptsLoaded = true;
        try {
          const response = await fetch(PROMPTS_API, { headers: { accept: 'application/json' } });
          const data = response.ok ? await response.json() : null;
          const list = data !== null && Array.isArray(data.prompts) ? data.prompts : [];
          promptsCache = list.map(normalizePrompt).filter(Boolean);
        } catch {
          /* Host unavailable: keep the last known list for this page. */
        }
        emitPrompts();
        return promptsCache;
      }

      function commitStore(next) {
        promptsCache = next;
        promptsLoaded = true;
        emitPrompts();
        fetch(PROMPTS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ prompts: next }),
        }).catch(() => {
          /* The in-memory list still works for this page. */
        });
      }

      /** Replace prompts, keeping the group records already in the cache. */
      function writePrompts(list) {
        const prompts = (Array.isArray(list) ? list : []).map(normalizePrompt).filter(Boolean);
        commitStore([...promptsCache.filter(isGroupRecord), ...prompts]);
      }

      /** Replace group records, keeping the prompts already in the cache. */
      function writeGroups(list) {
        const groups = (Array.isArray(list) ? list : []).map(normalizePrompt).filter(Boolean);
        commitStore([...groups, ...promptsCache.filter((item) => !isGroupRecord(item))]);
      }

      /** Replace the whole store (prompts and groups), e.g. after a drag move. */
      function writeAll(list) {
        commitStore((Array.isArray(list) ? list : []).map(normalizePrompt).filter(Boolean));
      }

      const promptsListeners = new Set();
      function subscribePrompts(listener) {
        promptsListeners.add(listener);
        return () => promptsListeners.delete(listener);
      }
      function emitPrompts() {
        for (const listener of [...promptsListeners]) {
          try {
            listener();
          } catch {
            /* A listener must not break the write. */
          }
        }
      }

      function newId() {
        try {
          return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `p-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        } catch {
          return `p-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        }
      }

