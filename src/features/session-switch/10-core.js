      /** Max display length of a session option, in Unicode code points. */
      const SESSION_SWITCH_LABEL_MAX = 40;
      /** Separator between the workspace name and the session title. */
      const SESSION_SWITCH_LABEL_SEP = ' · ';

      /**
       * Truncate a string to a maximum number of Unicode code points, appending
       * an ellipsis when anything was cut. Code-point based so an astral emoji
       * is never split into a lone surrogate.
       * @param {string} value
       * @param {number} max
       * @returns {string}
       */
      function truncateLabel(value, max) {
        const text = typeof value === 'string' ? value : '';
        const points = [...text];
        if (points.length <= max) return text;
        const keep = Math.max(0, max - 1);
        return points.slice(0, keep).join('') + '\u2026';
      }

      /**
       * Compose the option label: `<workspace> · <session title>`, truncated as
       * a whole so the workspace prefix stays visible even for long titles.
       * @param {string} workspace workspace display name (may be empty)
       * @param {string} title session title
       * @returns {string}
       */
      function sessionOptionLabel(workspace, title) {
        const ws = typeof workspace === 'string' ? workspace : '';
        const base = typeof title === 'string' ? title : '';
        if (ws === '') return truncateLabel(base, SESSION_SWITCH_LABEL_MAX);
        return truncateLabel(ws + SESSION_SWITCH_LABEL_SEP + base, SESSION_SWITCH_LABEL_MAX);
      }

      /**
       * Project the live session list into the rows shown by the switcher.
       * Only sessions the host currently reports as running are listed; the
       * host's own list order (most recent first) is preserved. Each label is
       * prefixed with its workspace name when known.
       * @param {unknown} snapshot value of `sessions.list.getSnapshot()`
       * @param {string | undefined} currentId id of the open session
       * @param {(sessionId: string, cwd?: string) => string} [workspaceOf] resolve a workspace name
       * @param {{extraIds?: Iterable<string>, statusOf?: (id:string)=>string}} [options]
       * @returns {Array<{id:string,title:string,current:boolean,status:string}>}
       */
      function runningSessionRows(snapshot, currentId, workspaceOf, options) {
        const opts = options !== null && typeof options === 'object' ? options : {};
        const state = snapshot !== null && typeof snapshot === 'object' ? snapshot : {};
        const byId = state.byId !== null && typeof state.byId === 'object' ? state.byId : {};
        const ids = Array.isArray(state.ids) ? state.ids : Object.keys(byId);
        const resolveWorkspace = typeof workspaceOf === 'function' ? workspaceOf : () => '';
        const statusOf = typeof opts.statusOf === 'function' ? opts.statusOf : () => 'running';
        const extra = opts.extraIds instanceof Set || Array.isArray(opts.extraIds) ? opts.extraIds : [];
        const rows = [];
        const seen = new Set();
        for (const id of ids) {
          if (typeof id !== 'string' || seen.has(id)) continue;
          const item = byId[id];
          if (item === null || typeof item !== 'object') continue;
          const running = item.running === true;
          const extraKeep = extra instanceof Set ? extra.has(id) : extra.indexOf(id) !== -1;
          if (!running && !extraKeep) continue;
          seen.add(id);
          const title = typeof item.displayTitle === 'string' && item.displayTitle !== ''
            ? item.displayTitle
            : typeof item.title === 'string' && item.title !== '' ? item.title : id;
          const cwd = typeof item.cwd === 'string' ? item.cwd : undefined;
          let workspace = '';
          try {
            workspace = resolveWorkspace(id, cwd);
          } catch {
            workspace = '';
          }
          const label = sessionOptionLabel(workspace, title);
          rows.push({ id, title: label, current: id === currentId, status: statusOf(id) });
        }
        return rows;
      }

      /**
       * DOM controller for the clickable session title. React owns the crumb,
       * so this controller never replaces it: it only marks the current title
       * with a data attribute (re-applied after host re-renders) and delegates
       * clicks from the document. The dropdown itself is a body-level fixed
       * node, so the header's clipping and drag row cannot contain it.
       * @param {{t?: Function, listRows?: Function, openSession?: Function}} deps
       */
      function createSessionSwitcherCore(deps) {
        const options = deps ?? {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const listRows = typeof options.listRows === 'function' ? options.listRows : () => [];
        const openSession = typeof options.openSession === 'function' ? options.openSession : () => false;
        const currentSessionId = typeof options.currentSessionId === 'function' ? options.currentSessionId : () => undefined;

        const MIN_WIDTH = 220;
        const PREFERRED_HEIGHT = 320;
        const GAP = 6;
        const DRAG_THRESHOLD = 6;
        /** Re-anchor retries before a missing title counts as a view switch. */
        const REANCHOR_RETRY = 3;
        const REANCHOR_DELAY = 120;
        /** How often an open popup re-reads the session list while the host mutates. */
        const ROWS_REFRESH_MS = 400;

        let observer = null;
        let marked = [];
        let popup = null;
        let press = null;
        let started = false;
        let positionQueued = false;

        function warn(message, error) {
          try {
            console.warn('[dsh-powerup] ' + message, error?.message ?? error);
          } catch {
            /* Console output must never break the switcher. */
          }
        }

        function hasDocument() {
          return typeof document !== 'undefined' && document !== null
            && typeof document.querySelectorAll === 'function'
            && document.body !== null && document.body !== undefined;
        }

        /** The current-title crumbs inside real conversation headers. */
        function findTitles() {
          if (!hasDocument()) return [];
          const out = [];
          let headers;
          try {
            headers = document.querySelectorAll('header[data-window-drag]');
          } catch {
            headers = [];
          }
          for (const header of headers) {
            let crumbs;
            try {
              crumbs = header.querySelectorAll('[class*="crumbCurrent"]');
            } catch {
              crumbs = [];
            }
            for (const crumb of crumbs) {
              if (typeof crumb.closest !== 'function' || crumb.closest('nav[class*="crumbs"]') === null) continue;
              out.push(crumb);
            }
          }
          return out;
        }

        /**
         * Re-apply the marker after React re-renders the crumb. An open popup
         * must survive unrelated re-renders: React may replace the crumb node
         * the popup was anchored to (streaming tokens, a new background job, a
         * status line), which used to look like a view switch. Instead of
         * closing, re-anchor to the live title and re-place the panel.
         */
        function sync() {
          if (!started || !hasDocument()) return;
          const found = findTitles();
          marked = found;
          const hint = t('sessionSwitch.hint');
          for (const el of found) {
            if (!el.hasAttribute('data-powerup-session-title')) el.setAttribute('data-powerup-session-title', '');
            if (el.getAttribute('title') !== hint) el.setAttribute('title', hint);
          }
          if (popup === null) return;
          // A mounted title belonging to another session means the view really
          // switched. An empty list is only a re-render in progress, so it is
          // left to the retry path below.
          const owners = found
            .map((el) => ownerSessionId(el))
            .filter((id) => typeof id === 'string' && id !== '');
          if (typeof popup.sessionId === 'string' && popup.sessionId !== ''
            && owners.length > 0 && !owners.includes(popup.sessionId)) {
            closePopup();
            return;
          }
          if (isUsableAnchor(popup.anchor)) {
            popup.retries = 0;
            refreshPopupRows();
            schedulePosition();
            return;
          }
          reanchor(found);
        }

        /** A title crumb the panel can actually be placed against. */
        function isUsableAnchor(el) {
          return el !== null && el !== undefined
            && el.isConnected === true
            && typeof el.getBoundingClientRect === 'function';
        }

        /** The conversation header that owns a title crumb. */
        function ownerHeader(el) {
          try {
            return typeof el.closest === 'function' ? el.closest('header[data-window-drag]') : null;
          } catch {
            return null;
          }
        }

        /** The session id of the conversation subtree that owns a node. */
        function ownerSessionId(el) {
          try {
            const host = typeof el.closest === 'function' ? el.closest('[data-conversation-session]') : null;
            const id = host === null ? null : host.getAttribute('data-conversation-session');
            return typeof id === 'string' && id !== '' ? id : undefined;
          } catch {
            return undefined;
          }
        }

        /**
         * Move the open popup onto a live title after its anchor was replaced.
         * A view switch removes every title, so a missing anchor only counts
         * as a switch once the retries are exhausted; until then the popup
         * stays open at its last position.
         */
        function reanchor(found) {
          if (popup === null) return;
          const target = pickAnchor(found);
          if (target !== null && target !== popup.anchor) {
            popup.anchor = target;
            popup.retries = 0;
            schedulePosition();
            return;
          }
          if (popup.retries >= REANCHOR_RETRY) {
            closePopup();
            return;
          }
          popup.retries += 1;
          scheduleRetry();
        }

        /** The title to anchor on: the same header's crumb, else the session's. */
        function pickAnchor(found) {
          if (!Array.isArray(found) || found.length === 0) return null;
          const usable = found.filter((el) => isUsableAnchor(el));
          if (usable.length === 0) return null;
          if (usable.length === 1) return usable[0];
          if (popup !== null && popup.header !== null) {
            const same = usable.filter((el) => ownerHeader(el) === popup.header);
            if (same.length > 0) return same[0];
          }
          if (popup !== null && typeof popup.sessionId === 'string' && popup.sessionId !== '') {
            for (const el of usable) {
              if (ownerSessionId(el) === popup.sessionId) return el;
            }
          }
          return usable[0];
        }

        function scheduleRetry() {
          if (!started) return;
          if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') {
            window.setTimeout(() => { if (started && popup !== null) sync(); }, REANCHOR_DELAY);
          }
        }

        function scheduleSync() {
          if (!started) return;
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => { if (started) sync(); });
          } else {
            sync();
          }
        }

        /** Coalesce position updates coming from host re-renders. */
        function schedulePosition() {
          if (popup === null || positionQueued) return;
          positionQueued = true;
          const run = () => {
            positionQueued = false;
            if (popup !== null) positionPopup();
          };
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
          else run();
        }

        /** Rows as a stable signature, so unchanged lists cost no DOM work. */
        function rowsSignature(rows) {
          return rows.map((row) => `${row.id}\u0000${row.current ? '1' : '0'}\u0000${row.status ?? 'running'}\u0000${row.title}`).join('\u0001');
        }

        /**
         * Keep the open list current while the host keeps mutating the page:
         * a session that starts or stops changes the rows, and the popup must
         * reflect that without being torn down and reopened. Reading the
         * session snapshot is cheap but not free, so it is throttled.
         */
        function refreshPopupRows() {
          if (popup === null) return;
          const now = Date.now();
          if (popup.rowsAt !== undefined && now - popup.rowsAt < ROWS_REFRESH_MS) return;
          popup.rowsAt = now;
          let rows;
          try {
            rows = listRows();
          } catch {
            return;
          }
          if (!Array.isArray(rows)) return;
          if (popup.signature === rowsSignature(rows)) return;
          renderPopup();
        }

        function onMouseDown(event) {
          if (event.button !== 0 || typeof event.target?.closest !== 'function') return;
          const anchor = event.target.closest('[data-powerup-session-title]');
          press = anchor === null ? null : { anchor, x: event.clientX, y: event.clientY };
        }

        function onOutside(event) {
          if (popup === null || event.target === null || event.target === undefined) return;
          if (typeof popup.element.contains === 'function' && popup.element.contains(event.target)) return;
          // A re-rendered title is still our anchor: let the click handler
          // decide between closing and switching, never treat it as outside.
          if (typeof event.target.closest === 'function') {
            const title = event.target.closest('[data-powerup-session-title]');
            if (title !== null) return;
          }
          if (popup.anchor !== null && typeof popup.anchor.contains === 'function' && popup.anchor.contains(event.target)) return;
          closePopup();
        }

        function onKey(event) {
          if (popup === null || event.key !== 'Escape') return;
          event.preventDefault();
          event.stopPropagation();
          closePopup();
        }

        /**
         * Scrolling is not a dismissal: the host scrolls its own content while
         * a response streams. Keep the panel open and follow the anchor.
         */
        function onScroll(event) {
          if (popup === null || event.target === null || event.target === undefined) return;
          if (typeof popup.element.contains === 'function' && popup.element.contains(event.target)) return;
          schedulePosition();
        }

        function onResize() {
          if (popup === null) return;
          schedulePosition();
        }

        function onClick(event) {
          if (event.button !== 0 || typeof event.target?.closest !== 'function') return;
          if (popup !== null && typeof popup.element.contains === 'function' && popup.element.contains(event.target)) return;
          const anchor = event.target.closest('[data-powerup-session-title]');
          if (anchor === null) {
            if (popup !== null) closePopup();
            return;
          }
          // A press that moved is a window drag, not a title click.
          if (press !== null && press.anchor === anchor
            && Math.abs(event.clientX - press.x) + Math.abs(event.clientY - press.y) > DRAG_THRESHOLD) return;
          event.preventDefault();
          event.stopPropagation();
          // The title is the toggle: a second click closes, never reopens.
          if (popup !== null) {
            closePopup();
            return;
          }
          openPopup(anchor);
        }

        function positionPopup() {
          if (popup === null || typeof window === 'undefined' || window === null) return;
          const anchor = popup.anchor;
          if (anchor === null || anchor.isConnected !== true || typeof anchor.getBoundingClientRect !== 'function') {
            // Leave the panel where it is and let sync() re-anchor it; that
            // path also owns the "the view really switched" close decision.
            scheduleSync();
            return;
          }
          const rect = anchor.getBoundingClientRect();
          const element = popup.element;
          const width = Math.max(1, Math.min(Math.max(rect.width, MIN_WIDTH), window.innerWidth - 24));
          const below = window.innerHeight - rect.bottom - GAP - 12;
          const above = rect.top - GAP - 12;
          const openUp = below < Math.min(PREFERRED_HEIGHT, 180) && above > below;
          const maxHeight = Math.max(120, Math.min(PREFERRED_HEIGHT, openUp ? above : below));
          element.style.width = width + 'px';
          element.style.maxHeight = maxHeight + 'px';
          element.style.left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + 'px';
          if (openUp) {
            element.style.bottom = (window.innerHeight - rect.top + GAP) + 'px';
            element.style.top = 'auto';
          } else {
            element.style.top = (rect.bottom + GAP) + 'px';
            element.style.bottom = 'auto';
          }
        }

        function renderPopup() {
          if (popup === null) return;
          const rows = listRows();
          popup.rows = rows;
          popup.signature = rowsSignature(rows);
          const element = popup.element;
          element.textContent = '';
          const head = document.createElement('div');
          head.className = 'dsh-powerup-session-pop-head';
          head.textContent = t('sessionSwitch.title');
          element.appendChild(head);
          if (rows.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'dsh-powerup-session-pop-empty';
            empty.textContent = t('sessionSwitch.empty');
            element.appendChild(empty);
            positionPopup();
            return;
          }
          const list = document.createElement('div');
          list.className = 'dsh-powerup-session-pop-list';
          for (const row of rows) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'dsh-powerup-session-pop-item';
            button.setAttribute('data-session-id', row.id);
            if (row.current) button.setAttribute('data-current', '');
            const dot = document.createElement('span');
            dot.className = 'dsh-powerup-session-pop-dot';
            dot.setAttribute('data-status', row.status === 'blocked' ? 'blocked' : 'running');
            dot.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.className = 'dsh-powerup-session-pop-label';
            label.textContent = row.title;
            button.append(dot, label);
            button.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              const id = button.getAttribute('data-session-id');
              closePopup();
              if (typeof id === 'string' && id !== '') {
                try {
                  openSession(id);
                } catch (error) {
                  warn('session switch failed:', error);
                }
              }
            });
            list.appendChild(button);
          }
          element.appendChild(list);
          positionPopup();
        }

        function openPopup(anchor) {
          closePopup();
          const element = document.createElement('div');
          element.className = 'dsh-powerup-session-pop';
          element.setAttribute('role', 'dialog');
          element.setAttribute('data-powerup-session-pop', '');
          document.body.appendChild(element);
          let openedSessionId;
          try {
            openedSessionId = currentSessionId();
          } catch {
            openedSessionId = undefined;
          }
          popup = { element, anchor, rows: [], retries: 0, sessionId: openedSessionId, header: ownerHeader(anchor) };
          renderPopup();
          const reveal = () => {
            if (popup !== null && popup.element === element) element.classList.add('is-open');
          };
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
          else reveal();
          document.addEventListener('pointerdown', onOutside, true);
          document.addEventListener('keydown', onKey, true);
          if (typeof window !== 'undefined' && window !== null) {
            window.addEventListener('resize', onResize, true);
            window.addEventListener('scroll', onScroll, true);
          }
        }

        function closePopup() {
          if (popup === null) return;
          const element = popup.element;
          popup = null;
          positionQueued = false;
          document.removeEventListener('pointerdown', onOutside, true);
          document.removeEventListener('keydown', onKey, true);
          if (typeof window !== 'undefined' && window !== null) {
            window.removeEventListener('resize', onResize, true);
            window.removeEventListener('scroll', onScroll, true);
          }
          element.classList.remove('is-open');
          element.remove();
        }

        function start() {
          if (started || !hasDocument()) return;
          started = true;
          document.addEventListener('mousedown', onMouseDown, true);
          document.addEventListener('click', onClick, true);
          if (typeof MutationObserver === 'function') {
            observer = new MutationObserver(() => {
              // Host re-renders are not view switches: keep an open popup and
              // let sync() re-anchor it onto the live title.
              scheduleSync();
            });
            observer.observe(document.body, { childList: true, subtree: true });
          }
          sync();
        }

        function stop() {
          started = false;
          if (observer !== null) observer.disconnect();
          observer = null;
          document.removeEventListener('mousedown', onMouseDown, true);
          document.removeEventListener('click', onClick, true);
          closePopup();
          marked = [];
          press = null;
        }

        return {
          start,
          stop,
          sync,
          getMarked: () => marked,
          getPopup: () => popup,
          refresh: () => { if (popup !== null) renderPopup(); },
          _runningSessionRows: runningSessionRows,
        };
      }

      /**
       * Index workspace titles by session id and by normalized path leaf. Used
       * to prefix session options with their workspace name.
       * @param {unknown} snapshot value of `workspaces.list.getSnapshot()`
       * @param {(title: string) => string} [displayTitle] optional default-name mapping
       * @returns {{bySession: Record<string,string>, byPath: Record<string,string>}}
       */
      function buildWorkspaceIndex(snapshot, displayTitle) {
        const state = snapshot !== null && typeof snapshot === 'object' ? snapshot : {};
        const items = Array.isArray(state.items) ? state.items : [];
        const mapTitle = typeof displayTitle === 'function' ? displayTitle : (value) => value;
        const bySession = {};
        const byPath = {};
        const normalizePath = (value) => {
          const text = typeof value === 'string' ? value.replace(/[\\/]+$/u, '') : '';
          const parts = text.split(/[\\/]/u).filter(Boolean);
          const leaf = parts.length > 0 ? parts[parts.length - 1] : '';
          return leaf.toLowerCase();
        };
        for (const item of items) {
          if (item === null || typeof item !== 'object') continue;
          const title = mapTitle(typeof item.title === 'string' ? item.title : '');
          const sessionIds = Array.isArray(item.sessionIds) ? item.sessionIds : [];
          for (const id of sessionIds) {
            if (typeof id === 'string' && id !== '') bySession[id] = title;
          }
          const leaf = normalizePath(item.path);
          if (leaf !== '') byPath[leaf] = title;
        }
        return { bySession, byPath };
      }

      /**
       * Wire the session title switcher to the live Client services. Services
       * are read lazily at click time so late-provided ones still work.
       * @param {object} ctx client plugin context
       */
      function installSessionSwitcher(ctx) {
        const currentSessionId = () => {
          try {
            if (typeof document !== 'undefined' && document !== null) {
              const el = document.querySelector('[data-conversation-session]');
              const id = el === null ? null : el.getAttribute('data-conversation-session');
              if (typeof id === 'string' && id !== '') return id;
            }
          } catch {
            /* Fall through to the session adapter. */
          }
          try {
            const uiSession = ctx.get('uiSession');
            const binding = uiSession?.adapter?.current?.getSnapshot?.();
            if (typeof binding?.sessionId === 'string' && binding.sessionId !== '') return binding.sessionId;
          } catch {
            /* No adapter in this host. */
          }
          return undefined;
        };
        // Sessions that finished while another one was open stay in the list
        // until the user actually switches to them. A switch removes the id.
        const finishedUnseen = new Set();
        const seenRunning = new Set();
        let lastOpenedId = currentSessionId();

        /** 'blocked' while a question/plan-review interaction is pending. */
        const statusOf = (id) => {
          try {
            const ui = ctx.get('uiSession');
            const statuses = ui?.sessionStatus?.getSnapshot?.();
            const state = statuses instanceof Map ? statuses.get(id) : undefined;
            const kind = state?.pendingInteraction?.kind;
            if (kind === 'question' || kind === 'plan-review') return 'blocked';
          } catch {
            /* No status service: fall back to running. */
          }
          return 'running';
        };

        const core = createSessionSwitcherCore({
          t: (key, params) => translateCurrent(key, params),
          currentSessionId,
          listRows: () => {
            try {
              const sessions = ctx.get('sessions');
              const list = sessions?.list;
              if (list === undefined || typeof list.getSnapshot !== 'function') return [];
              const snapshot = list.getSnapshot();
              const state = snapshot !== null && typeof snapshot === 'object' ? snapshot : {};
              const byId = state.byId !== null && typeof state.byId === 'object' ? state.byId : {};
              const activeId = currentSessionId();
              if (typeof activeId === 'string' && activeId !== '') {
                if (activeId !== lastOpenedId) finishedUnseen.delete(activeId);
                lastOpenedId = activeId;
              }
              // Remember sessions that transitioned from running to idle.
              for (const id of Object.keys(byId)) {
                const item = byId[id];
                if (item !== null && typeof item === 'object' && item.running === true) finishedUnseen.delete(id);
                else if (item !== null && typeof item === 'object' && item.running === false && id !== lastOpenedId) {
                  // Only track a session we have actually seen running before.
                  if (finishedUnseen.has(id) || seenRunning.has(id)) finishedUnseen.add(id);
                }
              }
              const workspaces = ctx.get('workspaces');
              let index = { bySession: {}, byPath: {} };
              if (workspaces?.list !== undefined && typeof workspaces.list.getSnapshot === 'function') {
                index = buildWorkspaceIndex(workspaces.list.getSnapshot(), (title) =>
                  title === 'default-workspace' ? translateCurrent('sessionSwitch.defaultWorkspace') : title);
              }
              const workspaceOf = (id, cwd) => {
                if (Object.prototype.hasOwnProperty.call(index.bySession, id)) return index.bySession[id];
                if (typeof cwd === 'string') {
                  const parts = cwd.replace(/[\\/]+$/u, '').split(/[\\/]/u).filter(Boolean);
                  const leaf = parts.length > 0 ? parts[parts.length - 1].toLowerCase() : '';
                  if (leaf !== '' && Object.prototype.hasOwnProperty.call(index.byPath, leaf)) return index.byPath[leaf];
                }
                return '';
              };
              return runningSessionRows(snapshot, currentSessionId(), workspaceOf, {
                extraIds: finishedUnseen,
                statusOf,
              });
            } catch {
              return [];
            }
          },
          openSession: (id) => {
            try {
              finishedUnseen.delete(id);
              lastOpenedId = id;
              const uiWorkspace = ctx.get('uiWorkspace');
              if (uiWorkspace === undefined || typeof uiWorkspace.openSession !== 'function') return false;
              uiWorkspace.openSession(id);
              return true;
            } catch (error) {
              warnSwitch(error);
              return false;
            }
          },
        });
        // Seed "seen running" from the first snapshot so a session finishing
        // later can be retained in the list.
        try {
          const sessions = ctx.get('sessions');
          const snapshot = sessions?.list?.getSnapshot?.();
          const byId = snapshot?.byId ?? {};
          for (const id of Object.keys(byId)) {
            if (byId[id]?.running === true) seenRunning.add(id);
          }
        } catch {
          /* No session service yet. */
        }
        ctx.effect(() => {
          const sessions = ctx.get('sessions');
          const off = typeof sessions?.list?.subscribe === 'function'
            ? sessions.list.subscribe(() => {
              const byId = sessions.list.getSnapshot()?.byId ?? {};
              for (const id of Object.keys(byId)) {
                if (byId[id]?.running === true) {
                  seenRunning.add(id);
                  finishedUnseen.delete(id);
                }
              }
            })
            : undefined;
          return () => {
            if (typeof off === 'function') off();
          };
        }, 'dsh-powerup: session status watch');
        function warnSwitch(error) {
          try {
            console.warn('[dsh-powerup] session switch failed:', error?.message ?? error);
          } catch {
            /* ignore */
          }
        }
        ctx.effect(() => {
          if (getSettings().sessionSwitch) core.start();
          const off = subscribeSettings(() => {
            if (getSettings().sessionSwitch) core.start();
            else core.stop();
          });
          return () => {
            off();
            core.stop();
          };
        }, 'dsh-powerup: session title switcher');
        return core;
      }
