      const STATUS_LABEL = {
        pending: '待办', 'in-progress': '进行中', done: '完成', blocked: '受阻',
      };
      const MODE_LABEL = {
        checklist: '任务清单', phases: '阶段', milestones: '里程碑', tree: '任务树',
      };

      /** One status badge. */
      function ProgressBadge(status) {
        return h('span', {
          className: 'dsh-powerup-progress-badge',
          'data-status': status,
        }, STATUS_LABEL[status] ?? status);
      }

      /**
       * One collapsible node (checklist step / phase / milestone / tree node).
       * Rendered via h(ProgressItem, …) so each card owns its own collapse state.
       */
      function ProgressItem({ title, status, detail, children, nodeKey, t: translate }) {
        const [collapsed, setCollapsed] = useState(false);
        const hasBody = Boolean(detail) || (Array.isArray(children) && children.length > 0);
        const toggle = () => { if (hasBody) setCollapsed((v) => !v); };
        return h('li', { key: nodeKey, className: 'dsh-powerup-progress-item' + (collapsed ? ' is-collapsed' : '') },
          h('div', {
            className: 'dsh-powerup-progress-item-head' + (hasBody ? ' is-clickable' : ''),
            ...(hasBody ? {
              role: 'button',
              tabIndex: 0,
              'aria-expanded': collapsed ? 'false' : 'true',
              'aria-label': collapsed ? (translate?.('progress.expand') ?? 'Expand') : (translate?.('progress.collapse') ?? 'Collapse'),
              onClick: toggle,
              onKeyDown: (event) => {
                if (event?.key === 'Enter' || event?.key === ' ') { event.preventDefault?.(); toggle(); }
              },
            } : {}),
          },
            hasBody
              ? h('span', { className: 'dsh-powerup-progress-item-toggle', 'aria-hidden': 'true' },
                h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
                  h('path', { d: 'm4 6 4 4 4-4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' })))
              : h('span', { className: 'dsh-powerup-progress-item-toggle-spacer' }),
            ProgressBadge(status),
            h('span', { className: 'dsh-powerup-progress-item-title' }, title),
          ),
          !collapsed && detail ? h('span', { className: 'dsh-powerup-progress-item-detail' }, detail) : null,
          !collapsed && Array.isArray(children) && children.length > 0
            ? h('ul', { className: 'dsh-powerup-progress-children' }, children)
            : null,
        );
      }

      /** Render the model-chosen structured body. */
      function ProgressStructure(report, t) {
        if (report === null || typeof report !== 'object') return null;
        const sections = [];
        const item = (title, status, detail, children, nodeKey) => h(ProgressItem, {
          key: nodeKey, title, status, detail, children, nodeKey, t,
        });
        const mode = report.mode ?? 'checklist';
        if (mode === 'phases' && Array.isArray(report.phases) && report.phases.length > 0) {
          sections.push(h('div', { key: 'phases' },
            h('div', { className: 'dsh-powerup-progress-section' }, MODE_LABEL.phases),
            h('ul', { className: 'dsh-powerup-progress-items' }, report.phases.map((phase, i) => item(
              phase.name, phase.status, phase.detail,
              Array.isArray(phase.steps) && phase.steps.length > 0
                ? phase.steps.map((s, j) => item(s.title, s.status, '', null, `p${i}-s${j}`))
                : null,
              `phase-${i}`,
            ))),
          ));
        } else if (mode === 'milestones' && Array.isArray(report.milestones) && report.milestones.length > 0) {
          sections.push(h('div', { key: 'milestones' },
            h('div', { className: 'dsh-powerup-progress-section' }, MODE_LABEL.milestones),
            h('ul', { className: 'dsh-powerup-progress-items' }, report.milestones.map((m, i) => item(
              m.name, m.status, m.criteria ? `${m.detail ?? ''} · ${m.criteria}`.trim() : m.detail,
              null, `m-${i}`,
            ))),
          ));
        } else if (mode === 'tree' && report.tree !== null && report.tree !== undefined) {
          const node = (n, key) => item(
            n.title, n.status, n.detail,
            Array.isArray(n.children) && n.children.length > 0 ? n.children.map((c, i) => node(c, `${key}-${i}`)) : null,
            key,
          );
          sections.push(h('div', { key: 'tree' },
            h('div', { className: 'dsh-powerup-progress-section' }, MODE_LABEL.tree),
            h('ul', { className: 'dsh-powerup-progress-items' }, [node(report.tree, 'root')]),
          ));
        } else if (Array.isArray(report.steps) && report.steps.length > 0) {
          sections.push(h('div', { key: 'steps' },
            h('div', { className: 'dsh-powerup-progress-section' }, MODE_LABEL.checklist),
            h('ul', { className: 'dsh-powerup-progress-items' }, report.steps.map((s, i) => item(
              s.title, s.status, s.detail, null, `step-${i}`,
            ))),
          ));
        }
        if (Array.isArray(report.blockers) && report.blockers.length > 0) {
          sections.push(h('div', { key: 'blockers', className: 'dsh-powerup-progress-blockers' },
            h('strong', null, '阻碍'),
            h('ul', null, report.blockers.map((b, i) => h('li', { key: i }, b))),
          ));
        }
        return sections.length > 0 ? h('div', null, sections) : null;
      }

      /** Render the model-authored free-form display blocks verbatim. */
      function ProgressDisplay(report) {
        const blocks = Array.isArray(report?.display) ? report.display : [];
        if (blocks.length === 0) return null;
        const rendered = blocks.map((block, i) => {
          if (block.kind === 'text') {
            return h('div', { key: i, className: 'dsh-powerup-progress-display-text' }, block.text);
          }
          if (block.kind === 'kv') {
            return h('dl', { key: i, className: 'dsh-powerup-progress-kv' },
              block.items.map((item, j) => h('div', { key: j, className: 'dsh-powerup-progress-kv-row' },
                h('dt', null, item.label),
                h('dd', null, item.value),
              )),
            );
          }
          if (block.kind === 'callout') {
            return h('div', { key: i, className: 'dsh-powerup-progress-callout', 'data-tone': block.tone }, block.text);
          }
          if (block.kind === 'bars') {
            return h('div', { key: i },
              block.items.map((item, j) => h('div', { key: j, className: 'dsh-powerup-progress-bar' },
                h('div', { className: 'dsh-powerup-progress-bar-head' },
                  h('span', null, item.label),
                  h('span', null, `${item.value}%`),
                ),
                h('div', { className: 'dsh-powerup-progress-track' },
                  h('div', { className: 'dsh-powerup-progress-fill', style: { width: `${item.value}%` } }),
                ),
              )),
            );
          }
          if (block.kind === 'code') {
            return h('pre', { key: i, className: 'dsh-powerup-progress-code' }, block.text);
          }
          return null;
        }).filter(Boolean);
        if (rendered.length === 0) return null;
        return h('div', { className: 'dsh-powerup-progress-display' },
          h('div', { className: 'dsh-powerup-progress-display-head' }, '模型补充'),
          rendered,
        );
      }

      /**
       * Header utility: a resizable, body-portal progress panel.
       *
       * Enhancements over the original:
       *  - wider default panel, user-resizable via a bottom-right drag handle
       *    (size persisted in localStorage);
       *  - header background shifts from blue to warning red as the report ages;
       *  - a per-session history is kept on the Host and can be browsed/cleared;
       *  - the raw AI text is viewable and copyable;
       *  - one-off requirements can be added in the panel for the next refresh.
       */
      /**
       * Find the host's composer model-seat entry. `conversation.input.model`
       * is a `single` session slot whose occupant is the built-in ModelSelect
       * component; the entry carries both the component and the injected face
       * (directory / load / select / resolveText) that the composer uses.
       * Reading it (never registering a competitor) lets the progress header
       * render the very same dropdown, and both seats stay in lockstep because
       * they share the per-session ModelDirectory.
       */
      function findModelSelectEntry(slots) {
        try {
          if (slots === undefined || typeof slots.entriesOfSlot !== 'function') return null;
          const entries = slots.entriesOfSlot('conversation.input.model');
          if (!Array.isArray(entries)) return null;
          for (const entry of entries) {
            if (entry !== null && typeof entry === 'object'
              && typeof entry.component === 'function' && typeof entry.inject === 'function') return entry;
          }
        } catch { /* older host without this slot */ }
        return null;
      }

      /** Render the host's exact composer model dropdown inside the progress header. */
      function ProgressModelSelect({ sessionId, ctx, t: translate, useMobile, useDocumentPortal }) {
        const slots = ctx?.get?.('slots');
        const seatRef = useRef(null);
        const [entry, setEntry] = useState(() => findModelSelectEntry(slots));
        // Keep hook identity stable across renders; the host component calls
        // these itself, so choose once from the forwarded props or fallback.
        const mobileHook = useMemo(
          () => (typeof useMobile === 'function' ? useMobile : fallbackUseMobile),
          [useMobile],
        );
        const portalHook = useMemo(
          () => (typeof useDocumentPortal === 'function' ? useDocumentPortal : fallbackUseDocumentPortal),
          [useDocumentPortal],
        );
        useEffect(() => {
          if (entry !== null || slots === undefined) return undefined;
          const update = () => {
            const found = findModelSelectEntry(slots);
            if (found !== null) setEntry(() => found);
          };
          update();
          const off = typeof ctx?.on === 'function'
            ? ctx.on('slots/changed', (key) => { if (key === 'conversation.input.model') update(); })
            : null;
          const timer = window.setInterval(update, 800);
          return () => { if (typeof off === 'function') off(); window.clearInterval(timer); };
        }, [entry, slots, ctx]);

        // The injected face is cached per [entry, session] so the directory
        // store identity stays stable across re-renders (ModelSelect subscribes
        // to it with useSyncExternalStore).
        const face = useMemo(() => {
          if (entry === null || typeof sessionId !== 'string' || sessionId === '') return null;
          try { return entry.inject(sessionId, {}) ?? null; } catch { return null; }
        }, [entry, sessionId]);
        const seatT = useMemo(() => {
          try {
            const bound = ctx?.locale?.bind?.('model');
            return typeof bound === 'function' ? (key, params) => bound(key, params) : null;
          } catch { return null; }
        }, [ctx]);
        // ModelSelect renders two child slots (label + options) with fallbacks;
        // the label fallback is everything we need here, and options are empty
        // because no other plugin contributes extra model actions.
        const seatRenderSlot = useCallback((key, owner, opts) => opts?.fallback ?? null, []);

        // The host ModelSelect renders its menu at z-index 1100, below our
        // progress panel (1500). Both the trigger inside this seat and the menu
        // carry the same inline --dsh-model-anchor variable, so match on it,
        // lift the menu above the panel, and tag it. The tag lets the panel's
        // outside-click handler ignore clicks inside that menu.
        //
        // Do NOT assume the menu is a direct child of <body>: newer hosts portal
        // it through useDocumentPortal(), which nests it inside a
        // `<div data-document-portal style="display:contents">` layer. A
        // `body > …` selector silently matches nothing there, which is exactly
        // how the menu ended up painted underneath the panel. Match at any
        // depth instead and skip the seat subtree so the trigger is never lifted.
        useEffect(() => {
          if (entry === null || face === null) return undefined;
          const syncMenu = () => {
            const seat = seatRef.current;
            if (!(seat instanceof Element)) return;
            const trigger = seat.querySelector('[style*="--dsh-model-anchor"]');
            if (!(trigger instanceof HTMLElement)) return;
            // Only the open menu needs lifting; a closed one has no menu at all.
            // Hosts that omit aria-expanded fall through and are handled by the
            // anchor match alone.
            if (trigger.getAttribute('aria-expanded') === 'false') return;
            const anchor = trigger.style.getPropertyValue('--dsh-model-anchor').trim();
            if (anchor === '') return;
            const candidates = document.querySelectorAll('[style*="--dsh-model-anchor"]');
            for (const menu of candidates) {
              if (!(menu instanceof HTMLElement)) continue;
              if (seat.contains(menu)) continue;
              if (menu.style.getPropertyValue('--dsh-model-anchor').trim() !== anchor) continue;
              menu.classList.add('dsh-powerup-model-menu-raise');
              menu.setAttribute('data-powerup-model-menu', '');
            }
          };
          syncMenu();
          // The portal layer is appended to body and then filled, so watch the
          // subtree, not just body's direct children.
          const observer = typeof MutationObserver === 'function'
            ? new MutationObserver(syncMenu)
            : null;
          if (observer !== null) observer.observe(document.body, { childList: true, subtree: true });
          const timer = window.setInterval(syncMenu, 250);
          return () => {
            if (observer !== null) observer.disconnect();
            window.clearInterval(timer);
          };
        }, [entry, face]);

        if (entry === null || face === null || seatT === null) {
          return h('span', {
            className: 'dsh-powerup-progress-model-loading',
            title: translate?.('progress.modelChanging') ?? '',
          }, '…');
        }
        return h('span', { className: 'dsh-powerup-progress-model-seat', ref: seatRef },
          h(entry.component, {
            ...face,
            t: seatT,
            renderSlot: seatRenderSlot,
            locked: false,
            // DSH 0.2.3 ModelSelect requires these standard props. Omitting
            // them crashes the component and hides the progress entry button.
            useMobile: mobileHook,
            useDocumentPortal: portalHook,
          }),
        );
      }

      function ProgressControl({ sessionId, useWorkspaces, useMobile, useDocumentPortal }) {
        const settings = useSettings();
        const [open, setOpen] = useState(false);
        const [view, setView] = useState(null);
        const [busy, setBusy] = useState(false);
        const [historyIndex, setHistoryIndex] = useState(0);
        const [activeTab, setActiveTab] = useState('progress');
        // Cooldown state: last refresh timestamp + a ticking clock for the label.
        const lastRefreshRef = useRef(0);
        const [cooldownLeft, setCooldownLeft] = useState(0);
        // Selected requirement ids + the free-editable combined text.
        const [selectedReqIds, setSelectedReqIds] = useState([]);
        const [reqText, setReqText] = useState('');
        const [creatingReq, setCreatingReq] = useState(false);
        const reqs = useRequirements();
        // Resolve the owning workspace for requirement filtering + create modal.
        // Prefer the slot-provided scoped `useWorkspaces` hook (the client-side
        // `workspaces` service has no `.list`; that is Host-only). Use sessionId
        // directly here — sessionRef is declared further down, and referencing it
        // here throws a TDZ ReferenceError when the hook evaluates the selector
        // during render, crashing the control so its entry button never renders.
        const workspaceSelector = useMemo(
          () => (snapshot) => resolveWorkspaceIdFromSnapshot(snapshot, sessionId),
          [sessionId],
        );
        const workspaceId = typeof useWorkspaces === 'function'
          ? useWorkspaces(workspaceSelector) ?? ''
          : '';
        const workspaceTitle = typeof useWorkspaces === 'function'
          ? (useWorkspaces((snapshot) => {
            const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items) ? snapshot.items : [];
            const found = items.find((ws) => ws?.workspaceId === workspaceId);
            return found?.title ?? '';
          }) ?? '')
          : '';
        const visibleReqs = requirementsForWorkspace(reqs, workspaceId);
        /** Concatenate the enabled+selected requirements into editable text. */
        const composeReqText = useCallback((ids) => {
          return visibleReqs
            .filter((r) => ids.includes(r.id) && r.enabled !== false && typeof r.text === 'string' && r.text.trim() !== '')
            .map((r) => r.text.trim())
            .join('\n\n');
        }, [visibleReqs]);
        /** Toggle one requirement: rebuild the box from the current selection. */
        const toggleReq = useCallback((id) => {
          setSelectedReqIds((cur) => {
            const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
            setReqText(composeReqText(next));
            return next;
          });
        }, [composeReqText]);
        const [size, setSize] = useState(() => {
          try {
            const saved = JSON.parse(localStorage.getItem('dsh-powerup:progress:size:v1') || 'null');
            if (saved !== null && Number.isFinite(saved.w) && Number.isFinite(saved.h)) {
              return { w: Math.max(320, Math.min(900, saved.w)), h: Math.max(240, Math.min(900, saved.h)) };
            }
          } catch { /* fall through */ }
          return { w: 520, h: 560 };
        });
        const [ageTick, setAgeTick] = useState(0);
        const panelRef = useRef(null);
        const buttonRef = useRef(null);
        const dragRef = useRef(null);
        const sessionRef = useRef(sessionId);
        sessionRef.current = sessionId;
        const t = useCallback((key, params) => translateCurrent(key, params), []);

        const refresh = useCallback(async () => {
          const id = sessionRef.current;
          if (typeof id !== 'string' || id === '') return null;
          try {
            const body = await progressRequest(id, 'poll');
            setView(body);
            return body;
          } catch {
            return null;
          }
        }, []);

        // Cooldown clock: decrement the remaining seconds once a second while open.
        useEffect(() => {
          if (!open || cooldownLeft <= 0) return undefined;
          const timer = window.setTimeout(() => setCooldownLeft((n) => Math.max(0, n - 1)), 1000);
          return () => window.clearTimeout(timer);
        }, [open, cooldownLeft]);

        /** Cancel the in-flight side call, then refresh the settled view. */
        const cancel = useCallback(async () => {
          const id = sessionRef.current;
          if (typeof id !== 'string' || id === '') return;
          setBusy(true);
          try {
            const body = await progressRequest(id, 'cancel');
            setView(body);
            setHistoryIndex(0);
          } catch { /* keep the current view */ } finally {
            setBusy(false);
            setActiveTab('progress');
          }
        }, []);

        // While the panel is open, keep polling until the side call settles.
        useEffect(() => {
          if (!open) return undefined;
          let disposed = false;
          const tick = async () => {
            if (disposed) return;
            const body = await refresh();
            if (disposed) return;
            if (body?.status === 'running') window.setTimeout(tick, 900);
          };
          void tick();
          return () => { disposed = true; };
        }, [open, refresh]);

        // Repaint the time-based header colour once a minute.
        useEffect(() => {
          if (!open) return undefined;
          const timer = window.setInterval(() => setAgeTick((n) => n + 1), 60_000);
          return () => window.clearInterval(timer);
        }, [open]);

        const run = useCallback(async () => {
          const id = sessionRef.current;
          if (typeof id !== 'string' || id === '') return;
          // Cooldown guard: refuse a refresh started too soon after the last one.
          const cooldown = Math.max(0, Math.floor(Number(settings.taskProgressCooldown) || 0));
          const elapsed = Date.now() - lastRefreshRef.current;
          if (lastRefreshRef.current > 0 && elapsed < cooldown * 1000) {
            setCooldownLeft(Math.ceil((cooldown * 1000 - elapsed) / 1000));
            return;
          }
          lastRefreshRef.current = Date.now();
          if (cooldown > 0) setCooldownLeft(cooldown);
          setBusy(true);
          try {
            // Send the full, possibly user-edited text verbatim.
            const body = await progressRequest(id, 'start', { requirements: reqText });
            setView(body);
            setHistoryIndex(0);
          } catch (error) {
            setView({ status: 'error', error: error?.message ?? String(error) });
          } finally {
            setBusy(false);
            // Once the refresh settles, show the result on the progress tab.
            setActiveTab('progress');
            if (!open) setOpen(true);
          }
        }, [open, reqText, settings.taskProgressCooldown]);

        const clearHistory = useCallback(async () => {
          const id = sessionRef.current;
          if (typeof id !== 'string' || id === '') return;
          if (window.confirm(t('progress.clearHistoryConfirm')) !== true) return;
          try {
            const body = await progressRequest(id, 'clear');
            setView(body);
            setHistoryIndex(0);
          } catch { /* keep the current view */ }
        }, [t]);

        const close = useCallback(() => setOpen(false), []);

        // Esc and outside click close the panel. The create-requirement modal is
        // a body portal, so treat its nodes as "inside" while it is open —
        // otherwise every click in the modal closes the progress panel.
        useEffect(() => {
          if (!open) return undefined;
          const onKey = (event) => {
            if (event.key === 'Escape') { event.stopPropagation(); close(); }
          };
          const onPointer = (event) => {
            const panel = panelRef.current;
            const button = buttonRef.current;
            if (panel !== null && event.target instanceof Node && panel.contains(event.target)) return;
            if (button !== null && event.target instanceof Node && button.contains(event.target)) return;
            if (creatingReq && event.target instanceof Element && event.target.closest('[data-powerup-req-modal]')) return;
            // Both the host model dropdown and our own WorkspaceSelect portal
            // their menus to document.body. Clicks there are outside the panel
            // node but must not dismiss it.
            if (event.target instanceof Element && event.target.closest('[data-powerup-model-menu], [data-powerup-ws-menu]')) return;
            close();
          };
          document.addEventListener('keydown', onKey, true);
          document.addEventListener('pointerdown', onPointer, true);
          return () => {
            document.removeEventListener('keydown', onKey, true);
            document.removeEventListener('pointerdown', onPointer, true);
          };
        }, [open, close, creatingReq]);

        // Bottom-right resize handle: ordinary pointer events on the panel node.
        useEffect(() => {
          if (!open) return undefined;
          const onMove = (event) => {
            const drag = dragRef.current;
            if (drag === null) return;
            const w = Math.max(320, Math.min(900, drag.w + drag.x - event.clientX));
            const h = Math.max(240, Math.min(900, drag.h + event.clientY - drag.y));
            setSize({ w, h });
          };
          const onUp = () => {
            if (dragRef.current === null) return;
            dragRef.current = null;
            try { localStorage.setItem('dsh-powerup:progress:size:v1', JSON.stringify(size)); } catch { /* ignore */ }
          };
          document.addEventListener('pointermove', onMove);
          document.addEventListener('pointerup', onUp);
          return () => {
            document.removeEventListener('pointermove', onMove);
            document.removeEventListener('pointerup', onUp);
          };
        }, [open, size]);

        if (settings.taskProgress === false) return null;
        const running = view?.status === 'running' || busy;
        const history = Array.isArray(view?.history) ? view.history : [];
        // The selected history entry is the displayed report; index 0 = latest.
        const selected = history.length > 0
          ? history[Math.min(historyIndex, history.length - 1)]
          : null;
        const report = selected?.report ?? selected ?? view?.report;

        // Age of the displayed report, used for the blue → red header gradient.
        // `ageTick` forces this recomputation once a minute while open.
        void ageTick;
        const reportAt = selected?.updatedAt ?? view?.updatedAt ?? 0;
        const ageMinutes = reportAt > 0 ? (Date.now() - reportAt) / 60_000 : 0;
        // 0 min → blue (210), 60+ min → red (0). Keep a hint of blue until 15 min.
        const hue = Math.max(0, 210 - Math.min(60, ageMinutes) * 3.5);
        const headerStyle = reportAt > 0
          ? { background: `linear-gradient(90deg, hsl(${hue} 70% 42% / 0.22), hsl(${hue} 70% 42% / 0.06))` }
          : undefined;

        const button = h('button', {
          ref: buttonRef,
          type: 'button',
          className: 'dsh-powerup-progress-btn' + (running ? ' is-running' : ''),
          title: t('progress.title'),
          'aria-label': t('progress.title'),
          onClick: () => {
            if (open) { close(); return; }
            setOpen(true);
            void refresh();
          },
        },
          h(ProgressIcon, { size: 15 }),
          h('span', null, t('progress.label')),
          running ? h('span', { className: 'dsh-powerup-progress-btn-dot' }) : null,
        );

        const reportBody = (() => {
          if (report === null || report === undefined) return null;
          return h('div', null,
            h('p', { className: 'dsh-powerup-progress-summary' }, report.summary),
            h('div', { className: 'dsh-powerup-progress-meter' },
              h('div', { className: 'dsh-powerup-progress-meter-head' },
                h('span', null, MODE_LABEL[report.mode] ?? report.mode),
                h('strong', null, `${report.percent}%`),
              ),
              h('div', { className: 'dsh-powerup-progress-track' },
                h('div', { className: 'dsh-powerup-progress-fill', style: { width: `${report.percent}%` } }),
              ),
            ),
            ProgressStructure(report, t),
            ProgressDisplay(report),
          );
        })();

        // Three tabs below the header: progress / requirements / raw output.
        // The requirements tab is labelled "刷新进度": it holds the generation
        // requirements and the refresh action that consumes them. The refresh
        // button lives here only (not in the footer), to the right of "新建要求".
        const tabs = [
          { id: 'progress', label: t('progress.tabProgress') },
          { id: 'requirements', label: t('progress.tabRefresh') },
          { id: 'raw', label: t('progress.viewRaw') },
        ];
        const tabBar = h('div', { className: 'dsh-powerup-progress-tabs', role: 'tablist' },
          tabs.map((tab) => h('button', {
            key: tab.id,
            type: 'button',
            role: 'tab',
            'aria-selected': activeTab === tab.id ? 'true' : 'false',
            className: 'dsh-powerup-progress-tab' + (activeTab === tab.id ? ' on' : ''),
            onClick: () => setActiveTab(tab.id),
          }, tab.label)),
        );

        const progressBody = (() => {
          if (view === null) return h('div', { className: 'dsh-powerup-progress-empty' }, t('progress.hint'));
          if (view.status === 'error') return h('p', { className: 'dsh-powerup-progress-error' }, view.error ?? t('progress.failed'));
          if (running) {
            return h('div', null,
              h('div', { className: 'dsh-powerup-progress-loading' }, t('progress.loading')),
              reportBody,
            );
          }
          if (report === null || report === undefined) {
            return h('div', null,
              h('p', { className: 'dsh-powerup-progress-empty' }, t('progress.empty')),
            );
          }
          return h('div', null,
            // History switcher — browsing an older report never discards it.
            history.length > 1 ? h('div', { className: 'dsh-powerup-progress-history' },
              h('span', { className: 'dsh-powerup-progress-section' }, t('progress.history')),
              h('div', { className: 'dsh-powerup-progress-history-list' },
                history.map((entry, index) => h('button', {
                  key: entry.updatedAt ?? index,
                  type: 'button',
                  className: 'dsh-powerup-progress-history-item' + (index === historyIndex ? ' on' : ''),
                  onClick: () => setHistoryIndex(index),
                }, new Date(entry.updatedAt ?? Date.now()).toLocaleTimeString())),
              ),
            ) : null,
            ageMinutes > 15 ? h('p', { className: 'dsh-powerup-progress-age' },
              t('progress.ageWarning', { minutes: Math.round(ageMinutes) }),
            ) : null,
            reportBody,
          );
        })();

        const cooldownActive = cooldownLeft > 0 && !running;
        const refreshLabel = cooldownActive
          ? t('progress.refreshCooldown', { seconds: cooldownLeft })
          : t('progress.refresh');
        const requirementsBody = h('div', { className: 'dsh-powerup-progress-req-tab' },
          h(RequirementPicker, {
            reqs: visibleReqs,
            selectedIds: selectedReqIds,
            text: reqText,
            t,
            onToggle: toggleReq,
            onTextChange: setReqText,
          }),
          h('div', { className: 'dsh-powerup-progress-req-actions' },
            h('button', {
              type: 'button', className: 'dsh-powerup-prompt-new dsh-powerup-req-create',
              onClick: () => setCreatingReq(true),
            }, t('progress.reqNew')),
            running
              ? h('button', {
                type: 'button', className: 'dsh-powerup-progress-refresh',
                onClick: () => void cancel(),
              }, t('progress.cancel'))
              : h('button', {
                type: 'button', className: 'dsh-powerup-progress-refresh',
                disabled: busy || cooldownActive, title: cooldownActive ? refreshLabel : undefined,
                onClick: () => void run(),
              }, refreshLabel),
          ),
        );

        const rawBody = h('div', null,
          h('p', { className: 'dsh-powerup-progress-empty' }, t('progress.rawHint')),
          h('pre', { className: 'dsh-powerup-progress-code' },
            (typeof report?.raw === 'string' ? report.raw : '') || t('progress.rawEmpty')),
          h('button', {
            type: 'button', className: 'dsh-powerup-progress-refresh',
            disabled: typeof report?.raw !== 'string' || report.raw === '',
            onClick: () => void copyText(typeof report?.raw === 'string' ? report.raw : ''),
          }, t('progress.copyRaw')),
        );

        const activeBody = activeTab === 'requirements'
          ? requirementsBody
          : activeTab === 'raw'
            ? rawBody
            : progressBody;

        const panel = !open ? null : h('div', {
          ref: panelRef,
          className: 'dsh-powerup-progress-panel',
          style: {
            width: `${size.w}px`,
            maxHeight: `${size.h}px`,
            top: (() => {
              const rect = buttonRef.current?.getBoundingClientRect?.();
              return `${Math.round((rect?.bottom ?? 44) + 6)}px`;
            })(),
            right: (() => {
              const rect = buttonRef.current?.getBoundingClientRect?.();
              return `${Math.round(Math.max(12, window.innerWidth - (rect?.right ?? window.innerWidth - 12)))}px`;
            })(),
          },
        },
          h('div', { className: 'dsh-powerup-progress-head', style: headerStyle },
            h('div', { className: 'dsh-powerup-progress-heading' },
              h('span', { className: 'dsh-powerup-progress-title' }, report?.title ?? t('progress.title')),
              h('span', { className: 'dsh-powerup-progress-sub' },
                view?.stale ? `${t('progress.stale')} · ` : '',
                t('progress.subtitle'),
              ),
            ),
            h(ProgressModelSelect, { sessionId, ctx: ctxRef.current, t, useMobile, useDocumentPortal }),
            h('button', {
              type: 'button', className: 'dsh-powerup-progress-close',
              'aria-label': t('progress.close'), onClick: close,
            }, '×'),
          ),
          tabBar,
          h('div', { className: 'dsh-powerup-progress-body' }, activeBody),
          h('div', { className: 'dsh-powerup-progress-foot' },
            h('span', { className: 'dsh-powerup-progress-time' },
              view?.updatedAt ? format(t('progress.updated'), { time: new Date(view.updatedAt).toLocaleTimeString() }) : '',
            ),
            history.length > 0 ? h('button', {
              type: 'button', className: 'dsh-powerup-progress-mini',
              onClick: () => void clearHistory(),
            }, t('progress.clearHistory')) : null,
          ),
          h('div', {
            className: 'dsh-powerup-progress-resizer',
            title: t('progress.resizeHint'),
            onPointerDown: (event) => {
              event.preventDefault();
              dragRef.current = { x: event.clientX, y: event.clientY, w: size.w, h: size.h };
            },
          }),
        );

        return h('span', { style: { display: 'inline-flex', alignItems: 'center' } },
          button,
          renderInBody(panel),
          creatingReq ? h(RequirementCreateModal, {
            workspaceId,
            workspaceTitle,
            onClose: () => setCreatingReq(false),
            onCreated: (record) => {
              setCreatingReq(false);
              // Auto-select the freshly created requirement and append its text
              // to the editable box (the cache may not have re-rendered yet).
              setSelectedReqIds((cur) => cur.includes(record.id) ? cur : [...cur, record.id]);
              setReqText((cur) => record.text ? (cur ? `${cur}\n\n${record.text.trim()}` : record.text.trim()) : cur);
            },
          }) : null,
        );
      }
