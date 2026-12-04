      // ------------------------------------------------------------------
      // Mask rules for the content-rendering enhancement.
      // Global rules live in localStorage (already shared by every workspace
      // in this browser). Workspace rules live in ONE central file
      // (~/.dsh/dsh-powerup/mask-rules.json) via a Host route, together with
      // every other workspace's rules; the client filters by workspaceId.
      // Both lists share one normalize/compile helper.
      // ------------------------------------------------------------------
      const MASK_RULES_KEY = 'dsh-powerup:mask-rules:v1';
      const MASK_RULES_API = '/dsh-powerup/api/mask-rules';
      const MASK_PLACEHOLDER = '[已屏蔽]';
      let globalMaskRules = readGlobalMaskRules();
      let allWorkspaceMaskRules = [];
      let maskRulesLoaded = false;
      let maskRulesWorkspace = '';
      const maskRulesListeners = new Set();

      /** Normalize one stored rule; invalid regex is kept but never compiled. */
      function normalizeMaskRule(item) {
        if (item === null || typeof item !== 'object') return null;
        return {
          id: typeof item.id === 'string' && item.id !== '' ? item.id : newId(),
          pattern: typeof item.pattern === 'string' ? item.pattern : '',
          replacement: typeof item.replacement === 'string' ? item.replacement : '',
          enabled: item.enabled !== false,
          // Existing rules predate this flag and were regexes, so default true.
          regex: item.regex !== false,
          workspaceId: typeof item.workspaceId === 'string' ? item.workspaceId : '',
          scope: item.scope === 'workspace' ? 'workspace' : 'global',
        };
      }

      function readGlobalMaskRules() {
        try {
          const parsed = JSON.parse(localStorage.getItem(MASK_RULES_KEY) || '[]');
          return Array.isArray(parsed) ? parsed.map(normalizeMaskRule).filter(Boolean) : [];
        } catch {
          return [];
        }
      }

      function writeGlobalMaskRules(list) {
        globalMaskRules = (Array.isArray(list) ? list : []).map(normalizeMaskRule).filter(Boolean);
        try {
          localStorage.setItem(MASK_RULES_KEY, JSON.stringify(globalMaskRules));
        } catch {
          /* Private mode: the in-memory list still works this page. */
        }
        emitMaskRules();
      }

      /** Workspace rules belonging to one workspace id. */
      function workspaceRulesFor(id) {
        const ws = typeof id === 'string' ? id : '';
        return allWorkspaceMaskRules.filter((rule) => rule.workspaceId === ws);
      }

      /** Load the whole central rules file once (all workspaces). */
      async function loadWorkspaceMaskRules() {
        if (maskRulesLoaded) return allWorkspaceMaskRules;
        maskRulesLoaded = true;
        try {
          const response = await fetch(MASK_RULES_API, { headers: { accept: 'application/json' } });
          const data = response.ok ? await response.json() : null;
          const rules = data !== null && Array.isArray(data.rules) ? data.rules : [];
          allWorkspaceMaskRules = rules.map(normalizeMaskRule).filter(Boolean)
            .map((rule) => ({ ...rule, scope: 'workspace', workspaceId: rule.workspaceId ?? '' }));
        } catch {
          /* Host unavailable: keep the last known list. */
        }
        emitMaskRules();
        return allWorkspaceMaskRules;
      }

      /** Replace the rules of one workspace, leaving other workspaces intact. */
      function writeWorkspaceMaskRules(list, workspaceId) {
        const ws = typeof workspaceId === 'string' ? workspaceId : maskRulesWorkspace;
        const next = (Array.isArray(list) ? list : []).map(normalizeMaskRule).filter(Boolean)
          .map((rule) => ({ ...rule, scope: 'workspace', workspaceId: ws }));
        allWorkspaceMaskRules = [
          ...allWorkspaceMaskRules.filter((rule) => rule.workspaceId !== ws),
          ...next,
        ];
        maskRulesLoaded = true;
        emitMaskRules();
        fetch(MASK_RULES_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ rules: allWorkspaceMaskRules }),
        }).catch(() => {
          /* The in-memory list still works this page. */
        });
      }

      function subscribeMaskRules(listener) {
        maskRulesListeners.add(listener);
        return () => maskRulesListeners.delete(listener);
      }
      function emitMaskRules() {
        for (const listener of [...maskRulesListeners]) {
          try { listener(); } catch { /* one listener must not break the rest */ }
        }
      }

      /** Rules that apply to the current workspace: global plus its own. */
      function activeMaskRules() {
        const ws = typeof maskRulesWorkspace === 'string' ? maskRulesWorkspace : '';
        return [...globalMaskRules, ...workspaceRulesFor(ws)]
          .filter((rule) => rule.enabled && rule.pattern !== '');
      }

      /** Escape a literal string so it can be used as an exact regex source. */
      function escapeRegExp(text) {
        return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      }

      /**
       * Compile rules once per change into reusable RegExp objects. Regex mode
       * uses 'g' (all), 'u' (unicode), 'm' (^/$ per line) and 's' (dot crosses
       * newlines); plain-text mode escapes the pattern for a literal match.
       */
      function compileMaskRules(list) {
        const compiled = [];
        for (const rule of Array.isArray(list) ? list : []) {
          if (rule === null || rule.enabled === false || typeof rule.pattern !== 'string' || rule.pattern === '') continue;
          const isRegex = rule.regex !== false;
          try {
            compiled.push({
              re: isRegex ? new RegExp(rule.pattern, 'gums') : new RegExp(escapeRegExp(rule.pattern), 'gu'),
              // A blank replacement is intentional: remove the matched text.
              replacement: typeof rule.replacement === 'string' ? rule.replacement : '',
            });
          } catch {
            /* Invalid regex is skipped, never throws into rendering. */
          }
        }
        return compiled;
      }

      /** Apply compiled rules to one text fragment; safe for any string. */
      function applyMaskRules(text, compiled) {
        if (typeof text !== 'string' || text === '' || compiled.length === 0) return text;
        let out = text;
        for (const rule of compiled) {
          out = out.replace(rule.re, rule.replacement);
        }
        return out;
      }

      /**
       * A prompt is visible in a workspace when it is global ('') or scoped to
       * that exact workspace. The dropdown never shows prompts of other workspaces.
       */
      function promptsForWorkspace(list, workspaceId) {
        const id = typeof workspaceId === 'string' ? workspaceId : '';
        return (Array.isArray(list) ? list : []).filter((item) => !isGroupRecord(item)
          && (item.workspaceId === '' || item.workspaceId === id));
      }

      /**
       * Build the grouped view for one scope: custom groups first (in store
       * order), then ungrouped prompts as a peer group with id ''. Only prompts
       * whose groupId resolves to a group of the same scope are placed; an
       * orphaned groupId falls back to ungrouped so no prompt disappears.
       */
      function groupPrompts(prompts, groups, scopeId) {
        const scopeGroups = (Array.isArray(groups) ? groups : [])
          .filter((group) => group.workspaceId === scopeId);
        const scopePrompts = (Array.isArray(prompts) ? prompts : [])
          .filter((prompt) => prompt.workspaceId === scopeId);
        const known = new Set(scopeGroups.map((group) => group.id));
        const buckets = new Map(scopeGroups.map((group) => [group.id, []]));
        const loose = [];
        for (const prompt of scopePrompts) {
          const gid = typeof prompt.groupId === 'string' ? prompt.groupId : '';
          if (gid !== '' && buckets.has(gid)) buckets.get(gid).push(prompt);
          else loose.push(prompt);
        }
        const sections = scopeGroups.map((group) => ({
          id: group.id, name: group.name, group, items: buckets.get(group.id), isUngrouped: false,
        }));
        sections.push({ id: '', name: '', items: loose, isUngrouped: true });
        return sections;
      }

      /** Title, else the first characters of the body, else a localized fallback. */
      function promptLabel(prompt, t) {
        if (prompt === null || typeof prompt !== 'object') return '';
        const title = typeof prompt.title === 'string' ? prompt.title.trim() : '';
        if (title !== '') return title;
        const text = typeof prompt.text === 'string' ? prompt.text.trim() : '';
        if (text !== '') return [...text].slice(0, 18).join('') + (text.length > 18 ? '…' : '');
        return t('prompts.summaryFallback');
      }

      function usePrompts() {
        const [value, setValue] = useState(readPrompts);
        useEffect(() => subscribePrompts(() => setValue(readPrompts())), []);
        useEffect(() => { void loadPrompts(); }, []);
        return value;
      }

      function usePromptGroups() {
        const [value, setValue] = useState(readGroups);
        useEffect(() => subscribePrompts(() => setValue(readGroups())), []);
        useEffect(() => { void loadPrompts(); }, []);
        return value;
      }

