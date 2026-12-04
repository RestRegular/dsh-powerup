      // ------------------------------------------------------------------
      // Session-scoped bridge
      // ------------------------------------------------------------------
      /**
       * Latest values published by the hidden header utility. `shell.overlay`
       * is root-scoped and cannot read session hooks, so the bridge is the only
       * place where `sessionId`, `useTrajectory` and `inputActions` meet.
       */
      const bridge = {
        token: null,
        sessionId: undefined,
        trajectory: undefined,
        inputActions: undefined,
      };

      function PowerUpBridge({ sessionId, useTrajectory, inputActions }) {
        const snapshot = typeof useTrajectory === 'function' ? useTrajectory((value) => value) : undefined;
        useLayoutEffect(() => {
          const token = {};
          bridge.token = token;
          bridge.sessionId = sessionId;
          bridge.trajectory = snapshot;
          bridge.inputActions = inputActions;
          // Keep workspace masking rules loaded for the active session so the
          // DOM mask observer can use them without the settings tab being open.
          if (typeof sessionId === 'string' && sessionId !== '') {
            const workspaces = ctxRef.current?.get?.('workspaces');
            const wsId = typeof workspaces?.list?.getSnapshot === 'function'
              ? resolveWorkspaceIdFromSnapshot(workspaces.list.getSnapshot(), sessionId)
              : '';
            if (typeof wsId === 'string' && wsId !== '' && wsId !== maskRulesWorkspace) {
              maskRulesWorkspace = wsId;
              void loadWorkspaceMaskRules();
            }
          }
          return () => {
            if (bridge.token === token) {
              bridge.token = null;
              bridge.sessionId = undefined;
              bridge.trajectory = undefined;
              bridge.inputActions = undefined;
            }
          };
        }, [sessionId, snapshot, inputActions]);
        return null;
      }

