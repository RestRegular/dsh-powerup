      /**
       * Two send buttons injected into the composer's right slot. Enter / the
       * host primary button keep their own behavior; we add explicit queued and
       * interrupt controls that bypass the system busy-time setting.
       */
      /**
       * Whether the given session is currently working. Reads the host's
       * sessions list snapshot (`byId[id].running`) and re-renders when that
       * store changes. Falls back to false when the host exposes no list, so an
       * unknown state keeps the native single button.
       */
      function useSessionRunning(ctx, sessionId) {
        const read = useCallback(() => {
          if (typeof sessionId !== 'string' || sessionId === '') return false;
          try {
            const list = ctx.get('sessions')?.list;
            if (list === undefined || typeof list.getSnapshot !== 'function') return false;
            const snapshot = list.getSnapshot();
            const byId = snapshot !== null && typeof snapshot === 'object' ? snapshot.byId : undefined;
            const item = byId !== null && typeof byId === 'object' ? byId[sessionId] : undefined;
            return item !== null && typeof item === 'object' && item.running === true;
          } catch {
            return false;
          }
        }, [ctx, sessionId]);
        const [running, setRunning] = useState(read);
        useEffect(() => {
          setRunning(read());
          const list = ctx.get('sessions')?.list;
          if (list === undefined || typeof list.subscribe !== 'function') return undefined;
          return list.subscribe(() => setRunning(read()));
        }, [read, ctx]);
        return running;
      }

      /**
       * The host's live "busy Enter" preference: 'queue' or 'steer'. The host
       * composer resolves plain Enter (and its single Send button) with this
       * value, so knowing it tells us which delivery mode the native button
       * already covers. Reads the Host config form for the ui-conversation
       * namespace and subscribes, so a Settings change applies immediately.
       */
      function useHostBusyEnter(ctx) {
        const formOf = useCallback(() => {
          try {
            return ctx.get('configForms')?.get?.('ui-conversation');
          } catch {
            return undefined;
          }
        }, [ctx]);
        const read = useCallback(() => {
          try {
            const value = formOf()?.getSnapshot?.()?.value;
            const behavior = value !== null && typeof value === 'object' ? value.busyEnter : undefined;
            return behavior === 'steer' ? 'steer' : 'queue';
          } catch {
            return 'queue';
          }
        }, [formOf]);
        const [behavior, setBehavior] = useState(read);
        useEffect(() => {
          setBehavior(read());
          let off;
          let timer;
          // The settings service may be provided after this plugin applies;
          // keep looking briefly instead of latching onto a missing service.
          const attach = (attempt) => {
            const form = formOf();
            if (form !== undefined && typeof form.subscribe === 'function') {
              off = form.subscribe(() => setBehavior(read()));
              return;
            }
            if (attempt >= 20) return;
            timer = setTimeout(() => attach(attempt + 1), 500);
          };
          attach(0);
          return () => {
            if (timer !== undefined) clearTimeout(timer);
            if (typeof off === 'function') off();
          };
        }, [read, formOf]);
        return behavior;
      }

