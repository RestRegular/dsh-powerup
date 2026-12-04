      /**
       * The row label as the host renders it. Live job rows carry one element
       * whose text and `title` are both the job label; the stop button's own
       * `title` is the localized action name, so it is skipped. Reading the DOM
       * instead of stripping the localized `aria-label` keeps this working in
       * every host language.
       * @param {Element | null | undefined} button
       * @returns {string | undefined}
       */
      function stopButtonLabel(button) {
        if (button === null || button === undefined || typeof button.closest !== 'function') return undefined;
        const item = button.closest('li');
        if (item === null || typeof item.querySelectorAll !== 'function') return undefined;
        for (const node of item.querySelectorAll('[title]')) {
          if (node === button) continue;
          const title = node.getAttribute('title');
          if (typeof title !== 'string' || title === '') continue;
          if (node.textContent === title) return title;
        }
        return undefined;
      }

      /**
       * The session the open jobs panel belongs to. The bridge publishes the
       * active session; when it is unavailable yet, a single watched session
       * with live jobs is unambiguous.
       * @param {{ rows?: Record<string, Array<{ status: string }>> }} snapshot
       * @param {string | undefined} sessionId
       * @returns {string | undefined}
       */
      function stopTargetSession(snapshot, sessionId) {
        const rows = snapshot?.rows ?? {};
        if (typeof sessionId === 'string' && sessionId !== '') return sessionId;
        const candidates = Object.keys(rows).filter((key) => (rows[key] ?? []).some((job) => job.status === 'running'));
        return candidates.length === 1 ? candidates[0] : undefined;
      }

      /**
       * Resolve the job behind a host stop button without importing the jobs
       * plugin: the open panel renders its live rows in start order, so the
       * n-th stop button in the document belongs to the n-th running job. The
       * row label cross-checks that pairing. Returning undefined leaves the
       * host's own stop flow untouched.
       * @param {{ state?: { getSnapshot?: () => { rows?: Record<string, Array<object>> } } } | undefined} jobsService
       * @param {Element | null | undefined} button
       * @param {string | undefined} sessionId
       * @returns {{ sessionId: string, job: { id: string, label: string } } | undefined}
       */
      function resolveStopTarget(jobsService, button, sessionId) {
        if (jobsService === null || jobsService === undefined || button === null || button === undefined) return undefined;
        const state = jobsService.state;
        if (state === undefined || typeof state.getSnapshot !== 'function') return undefined;
        const snapshot = state.getSnapshot();
        const owner = stopTargetSession(snapshot, sessionId);
        if (owner === undefined) return undefined;
        const live = (snapshot?.rows?.[String(owner)] ?? [])
          .filter((job) => job.status === 'running')
          .sort((left, right) => left.startedAt - right.startedAt);
        if (live.length === 0) return undefined;
        const buttons = [...document.querySelectorAll('button[data-kill-state]')];
        const index = buttons.indexOf(button);
        if (index < 0) return undefined;
        const label = stopButtonLabel(button);
        let job = index < live.length ? live[index] : undefined;
        if (job !== undefined && label !== undefined && job.label !== label) job = undefined;
        if (job === undefined && label !== undefined) job = live.find((candidate) => candidate.label === label);
        if (job === undefined) return undefined;
        return { sessionId: owner, job };
      }
