
      /**
       * The stop-reason popover. The host jobs panel owns an irreversible
       * two-press stop and always records `cancelled by the user`; this overlay
       * intercepts the first press, asks for an optional reason, and posts it to
       * the Host route that kills through the registry with that reason, so the
       * injected completion notice and the model's tool result carry it. If the
       * button cannot be resolved to a job, the event is left alone and the
       * host's original stop flow runs unchanged.
       */
      function JobStopOverlay({ jobs, ctx }) {
        const settings = useSettings();
        const [target, setTarget] = useState(null);
        /** Live viewport rect of the stop button the panel is placed against. */
        const [anchorRect, setAnchorRect] = useState(null);
        const [reason, setReason] = useState('');
        const [pending, setPending] = useState(false);
        const [error, setError] = useState(null);
        const panelRef = useRef(null);
        const inputRef = useRef(null);
        const sequenceRef = useRef(0);
        const t = useCallback((key, params) => translateCurrent(key, params), []);

        const close = useCallback(() => {
          sequenceRef.current += 1;
          setTarget(null);
          setAnchorRect(null);
          setPending(false);
          setError(null);
        }, []);

        useEffect(() => {
          if (!settings.jobStop) {
            setTarget(null);
            return undefined;
          }
          const onClick = (event) => {
            if (event.defaultPrevented) return;
            const node = event.target;
            if (!(node instanceof Element)) return;
            const button = node.closest('button[data-kill-state]');
            if (button === null) return;
            const resolved = resolveStopTarget(jobs, button, bridge.sessionId);
            if (resolved === undefined) return;
            event.preventDefault();
            event.stopPropagation();
            sequenceRef.current += 1;
            setReason('');
            setError(null);
            setPending(false);
            setAnchorRect(button.getBoundingClientRect());
            setTarget({ ...resolved, anchorEl: button, rect: button.getBoundingClientRect() });
          };
          document.addEventListener('click', onClick, true);
          return () => document.removeEventListener('click', onClick, true);
        }, [jobs, settings.jobStop]);

        /* The panel is placed against the stop button, so a scroll of the jobs
           list or the transcript moves it instead of dismissing it: the host
           keeps appending rows while a job streams, and closing the dialog on
           every appended row made it unusable. Only an outside press closes. */
        useEffect(() => {
          if (target === null) return undefined;
          const onPointerDown = (event) => {
            const panel = panelRef.current;
            if (panel !== null && event.target instanceof Node && panel.contains(event.target)) return;
            close();
          };
          const reposition = (event) => {
            const panel = panelRef.current;
            if (panel !== null && event !== undefined && event.target instanceof Node && panel.contains(event.target)) return;
            const anchor = target.anchorEl;
            if (anchor === null || anchor === undefined || anchor.isConnected === false) return;
            if (typeof anchor.getBoundingClientRect !== 'function') return;
            const rect = anchor.getBoundingClientRect();
            setAnchorRect((current) => (sameRect(current, rect) ? current : rect));
          };
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('scroll', reposition, true);
          window.addEventListener('resize', reposition);
          return () => {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('scroll', reposition, true);
            window.removeEventListener('resize', reposition);
          };
        }, [target === null, target?.anchorEl, close]);

        // A settled job needs no stop dialog; close it when the roster says it
        // finished (another stop path, a producer exit, or our own request).
        useEffect(() => {
          if (target === null || jobs?.state === undefined) return undefined;
          const state = jobs.state;
          if (typeof state.getSnapshot !== 'function' || typeof state.subscribe !== 'function') return undefined;
          const check = () => {
            const rows = state.getSnapshot()?.rows?.[String(target.sessionId)] ?? [];
            const row = rows.find((job) => String(job.id) === String(target.job.id));
            if (row === undefined || row.status !== 'running') close();
          };
          return state.subscribe(check);
        }, [target, jobs, close]);

        useEffect(() => {
          if (target === null) return undefined;
          const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
          return () => window.clearTimeout(timer);
        }, [target]);

        const submit = async () => {
          if (target === null || pending) return;
          const token = sequenceRef.current;
          setPending(true);
          setError(null);
          try {
            const response = await fetch(JOB_KILL_API, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                sessionId: target.sessionId,
                jobId: String(target.job.id),
                reason: reason.trim(),
              }),
            });
            let payload = null;
            try {
              payload = await response.json();
            } catch {
              payload = null;
            }
            if (!response.ok || payload?.ok !== true) throw new Error(payload?.error ?? `HTTP ${response.status}`);
            if (sequenceRef.current !== token) return;
            setTarget(null);
            setPending(false);
            setReason('');
            setError(null);
          } catch (failure) {
            if (sequenceRef.current !== token) return;
            setPending(false);
            setError(format(t('jobStop.failed'), { message: failure?.message ?? String(failure) }));
          }
        };

        if (target === null) return null;
        const placement = popoverPlacement({ getBoundingClientRect: () => anchorRect ?? target.rect }, 340, 300);
        // The body portal escapes every slot's stacking context, so the same
        // panel is above the host jobs menu (z-index 100) in both themes.
        return renderInBody(h('div', {
          ref: panelRef,
          className: 'dsh-powerup-jobstop',
          role: 'dialog',
          'aria-label': t('jobStop.title'),
          style: {
            left: `${placement.left}px`,
            width: `${placement.width}px`,
            ...(placement.top !== undefined ? { top: `${placement.top}px` } : { bottom: `${placement.bottom}px` }),
            maxHeight: `${placement.maxHeight}px`,
          },
          // Keep the host jobs menu open while the user interacts: its
          // outside-pointer handler listens on document and would close it.
          onPointerDown: (event) => event.stopPropagation(),
          onKeyDown: (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              close();
              return;
            }
            if (event.key !== 'Enter' || event.isComposing === true) return;
            const tag = event.target?.tagName;
            if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
            event.preventDefault();
            void submit();
          },
        },
        h('div', { className: 'dsh-powerup-jobstop-head' },
          h('div', { className: 'dsh-powerup-jobstop-heading' },
            h('span', { className: 'dsh-powerup-jobstop-title' }, t('jobStop.title')),
            h('span', { className: 'dsh-powerup-jobstop-subtitle' }, t('jobStop.subtitle')),
          ),
          h('button', {
            type: 'button',
            className: 'dsh-powerup-jobstop-close',
            'aria-label': t('jobStop.close'),
            title: t('jobStop.close'),
            disabled: pending,
            onClick: close,
          }, '×'),
        ),
        h('div', { className: 'dsh-powerup-jobstop-label', title: target.job.label },
          h('span', { className: 'dsh-powerup-jobstop-dot', 'aria-hidden': 'true' }),
          typeof target.job.kind === 'string' && target.job.kind !== ''
            ? h('span', { className: 'dsh-powerup-jobstop-kind' }, target.job.kind)
            : null,
          h('span', { className: 'dsh-powerup-jobstop-label-text' }, target.job.label),
        ),
        h('div', { className: 'dsh-powerup-jobstop-body' },
          h('label', { className: 'dsh-powerup-jobstop-field' },
            h('span', { className: 'dsh-powerup-jobstop-field-label' }, t('jobStop.reasonLabel')),
            h('input', {
              ref: inputRef,
              className: 'dsh-powerup-jobstop-input',
              type: 'text',
              value: reason,
              maxLength: JOB_STOP_REASON_MAX,
              placeholder: t('jobStop.reasonPlaceholder'),
              disabled: pending,
              onChange: (event) => setReason(event.target.value),
            }),
          ),
          h('p', { className: 'dsh-powerup-jobstop-note' }, t('jobStop.reasonNote')),
          error === null ? null : h('p', { className: 'dsh-powerup-jobstop-error', role: 'alert' }, error),
        ),
        h('div', { className: 'dsh-powerup-jobstop-actions' },
          h('button', {
            type: 'button',
            className: 'dsh-powerup-jobstop-cancel',
            disabled: pending,
            onClick: close,
          }, t('jobStop.cancel')),
          h('button', {
            type: 'button',
            className: 'dsh-powerup-jobstop-confirm',
            disabled: pending,
            onClick: () => { void submit(); },
          }, pending ? t('jobStop.stopping') : t('jobStop.confirm')),
        )));
      }

      /**
       * The Plugins-page update control. It injects one icon button into each
       * third-party card of the built-in "Installed plugins" group, then owns
