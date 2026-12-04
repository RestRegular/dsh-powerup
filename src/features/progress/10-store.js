      // ------------------------------------------------------------------
      // Task progress: header button + body-portal panel
      // ------------------------------------------------------------------
      const PROGRESS_API = '/dsh-powerup/api/progress';
      const REQUIREMENTS_API = '/dsh-powerup/api/progress-requirements';
      const HISTORY_API = '/dsh-powerup/api/progress-history';
      const DIRECT_ASK_API = '/dsh-powerup/api/direct-ask';
      const ASK_TITLE_API = '/dsh-powerup/api/ask-title';

      /** Module-level requirements cache: flat records [{id,title,text,workspaceId,enabled}]. */
      let requirementsCache = [];
      let requirementsLoaded = false;
      const requirementsListeners = new Set();
      function emitRequirements() {
        for (const fn of [...requirementsListeners]) {
          try { fn(); } catch { /* one listener must not break the rest */ }
        }
      }
      function normalizeRequirement(item) {
        if (item === null || typeof item !== 'object') return null;
        return {
          id: typeof item.id === 'string' && item.id !== '' ? item.id : newId(),
          title: typeof item.title === 'string' ? item.title : '',
          text: typeof item.text === 'string' ? item.text : '',
          workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
          enabled: item.enabled !== false,
        };
      }
      async function loadRequirements() {
        if (requirementsLoaded) return requirementsCache;
        requirementsLoaded = true;
        try {
          const response = await fetch(REQUIREMENTS_API, { headers: { accept: 'application/json' } });
          const data = await response.json();
          if (data?.ok && Array.isArray(data.requirements)) {
            requirementsCache = data.requirements.map(normalizeRequirement).filter(Boolean);
          }
        } catch {
          /* Host unavailable: keep the last known value. */
        }
        emitRequirements();
        return requirementsCache;
      }
      function saveRequirements(next) {
        requirementsCache = (Array.isArray(next) ? next : []).map(normalizeRequirement).filter(Boolean);
        emitRequirements();
        fetch(REQUIREMENTS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ requirements: requirementsCache }),
        }).catch(() => { /* in-memory copy still works this session */ });
      }
      function useRequirements() {
        const [, tick] = useState(0);
        useEffect(() => {
          void loadRequirements();
          const listener = () => tick((n) => n + 1);
          requirementsListeners.add(listener);
          return () => requirementsListeners.delete(listener);
        }, []);
        return requirementsCache;
      }
      /** Requirements visible to one workspace: global (''), plus that workspace. */
      function requirementsForWorkspace(list, workspaceId) {
        const id = typeof workspaceId === 'string' ? workspaceId : '';
        return (Array.isArray(list) ? list : [])
          .filter((r) => r.workspaceId === '' || r.workspaceId === id);
      }

