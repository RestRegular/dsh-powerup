      // ------------------------------------------------------------------
      // Workspace prompts: hero dropdown
      // ------------------------------------------------------------------
      /**
       * Module-level channel used by the hero's "create a new prompt" action to
       * open the Power-Up page on the prompt-management tab.
       */
      const promptUi = { listeners: new Set(), pendingCreateAt: 0 };
      const CREATE_REQUEST_TTL_MS = 8000;
      function requestPromptsTab(view) {
        if (view === 'create') promptUi.pendingCreateAt = Date.now();
        try {
          const layout = ctxRef.current?.get?.('layout');
          if (layout !== undefined && typeof layout.selectPanel === 'function') layout.selectPanel('powerup');
        } catch {
          /* Navigation is a convenience; the page is reachable from the sidebar. */
        }
        for (const listener of [...promptUi.listeners]) {
          try {
            listener(view);
          } catch {
            /* A listener must not break the others. */
          }
        }
      }
      /** Consume a fresh "create prompt" intent from the hero dropdown. */
      function consumeCreateRequest() {
        const at = promptUi.pendingCreateAt;
        if (at === 0 || Date.now() - at > CREATE_REQUEST_TTL_MS) return false;
        promptUi.pendingCreateAt = 0;
        return true;
      }
      const ctxRef = { current: null };
      function subscribePromptsTab(listener) {
        if (typeof listener !== 'function') return () => {};
        promptUi.listeners.add(listener);
        return () => {
          promptUi.listeners.delete(listener);
        };
      }

      /** Last-picked prompt id per workspace, for the trigger label. */
      function readLastPrompt(workspaceId) {
        try {
          const parsed = JSON.parse(localStorage.getItem(PROMPTS_LAST_KEY) || '{}');
          if (parsed !== null && typeof parsed === 'object' && typeof workspaceId === 'string') {
            return typeof parsed[workspaceId] === 'string' ? parsed[workspaceId] : '';
          }
        } catch {
          /* Fall through. */
        }
        return '';
      }
      function writeLastPrompt(workspaceId, id) {
        try {
          const parsed = JSON.parse(localStorage.getItem(PROMPTS_LAST_KEY) || '{}');
          const map = parsed !== null && typeof parsed === 'object' ? parsed : {};
          if (typeof workspaceId === 'string') map[workspaceId] = id;
          localStorage.setItem(PROMPTS_LAST_KEY, JSON.stringify(map));
        } catch {
          /* Non-critical: the label just falls back to the generic hint. */
        }
      }

      /**
       * Resolve the workspace a New Session belongs to from the live workspace
       * snapshot. The hero renders only with a sessionId; workspaces own it by
       * `sessionIds`, so that is the authoritative lookup.
       */
      function resolveWorkspaceIdFromSnapshot(snapshot, sessionId) {
        const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items)
          ? snapshot.items
          : [];
        for (const item of items) {
          if (item === null || typeof item !== 'object') continue;
          const ids = Array.isArray(item.sessionIds) ? item.sessionIds : [];
          if (typeof sessionId === 'string' && ids.indexOf(sessionId) !== -1) {
            return typeof item.workspaceId === 'string' ? item.workspaceId : '';
          }
        }
        return '';
      }

      /**
       * Open the prompt picker next to the hero control. Returns a disposer.
       * DOM-based like the session switcher so it survives host re-renders.
       */
      function openPromptPopover({ anchor, t, sections, collapsed, onToggleGroup, onPick, onSend, onEdit, onCreate, onDispose, placement }) {
        if (anchor === null || anchor === undefined || typeof document === 'undefined') return () => {};
        const element = document.createElement('div');
        element.className = 'dsh-powerup-prompt-pop';
        element.setAttribute('role', 'dialog');
        element.setAttribute('data-powerup-prompt-pop', '');
        document.body.appendChild(element);
        const place = () => {
          try {
            const pos = (typeof placement === 'function' ? placement : popoverPlacement)(anchor, 260, 340);
            element.style.width = pos.width + 'px';
            element.style.maxHeight = pos.maxHeight + 'px';
            element.style.left = pos.left + 'px';
            if (typeof pos.bottom === 'number') {
              element.style.bottom = pos.bottom + 'px';
              element.style.top = 'auto';
            } else {
              element.style.top = typeof pos.top === 'number' ? pos.top + 'px' : '0px';
              element.style.bottom = 'auto';
            }
          } catch {
            /* The popover still renders at its CSS default position. */
          }
        };
        const head = document.createElement('div');
        head.className = 'dsh-powerup-prompt-pop-head';
        head.textContent = t('prompts.pick');
        element.appendChild(head);
        const list = document.createElement('div');
        list.className = 'dsh-powerup-prompt-pop-list';
        const renderRow = (prompt) => {
          const row = document.createElement('div');
          row.className = 'dsh-powerup-prompt-pop-item';
          const main = document.createElement('button');
          main.type = 'button';
          main.className = 'dsh-powerup-prompt-pop-main';
          main.setAttribute('data-prompt-id', prompt.id);
          const name = document.createElement('span');
          name.className = 'dsh-powerup-prompt-pop-name';
          name.textContent = promptLabel(prompt, t);
          const preview = document.createElement('span');
          preview.className = 'dsh-powerup-prompt-pop-preview';
          preview.textContent = [...(prompt.text || '').trim()].slice(0, 40).join('');
          main.append(name, preview);
          main.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            dispose();
            onPick(prompt);
          });
          const send = document.createElement('button');
          send.type = 'button';
          send.className = 'dsh-powerup-prompt-pop-send';
          send.setAttribute('data-prompt-send', prompt.id);
          send.setAttribute('aria-label', t('prompts.sendDirect'));
          send.setAttribute('title', t('prompts.sendDirect'));
          // Icon-only send action; label moved to title/aria-label above.
          send.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M2 7.5 13.5 3 9 14.5 7.4 9.2 2 7.5Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';
          send.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            dispose();
            onSend(prompt);
          });
          row.append(main);
          if (typeof onEdit === 'function') {
            const edit = document.createElement('button');
            edit.type = 'button';
            edit.className = 'dsh-powerup-prompt-pop-edit';
            edit.setAttribute('data-prompt-edit', prompt.id);
            edit.setAttribute('aria-label', t('prompts.edit'));
            edit.setAttribute('title', t('prompts.edit'));
            // Icon-only edit action; label moved to title/aria-label above.
            edit.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M11.2 2.6a1.3 1.3 0 0 1 1.8 1.8L6 11.4l-2.4.6.6-2.4 7-7Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M3 14h10" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
            edit.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              dispose();
              onEdit(prompt);
            });
            row.append(edit);
          }
          row.append(send);
          return row;
        };
        const sectionsList = Array.isArray(sections) ? sections : [];
        const emptyNode = document.createElement('div');
        emptyNode.className = 'dsh-powerup-prompt-pop-empty';
        emptyNode.textContent = t('prompts.noPrompts');
        const sep = document.createElement('div');
        sep.className = 'dsh-powerup-prompt-pop-sep';
        const localCollapsed = new Set(collapsed instanceof Set ? collapsed : []);
        const renderList = () => {
          while (list.firstChild) list.removeChild(list.firstChild);
          let total = 0;
          for (const section of sectionsList) {
            for (const group of section.groups) total += group.items.length;
          }
          if (total === 0) {
            if (emptyNode.parentNode !== element) element.appendChild(emptyNode);
            if (list.parentNode === element) element.removeChild(list);
            if (sep.parentNode === element) element.removeChild(sep);
            return;
          }
          if (emptyNode.parentNode === element) element.removeChild(emptyNode);
          if (list.parentNode !== element) element.insertBefore(list, sep.parentNode === element ? sep : null);
          if (sep.parentNode !== element) element.appendChild(sep);
          for (const section of sectionsList) {
            const scopeHead = document.createElement('div');
            scopeHead.className = 'dsh-powerup-prompt-pop-scope';
            const scopeLabel = document.createElement('span');
            scopeLabel.textContent = section.label;
            scopeHead.appendChild(scopeLabel);
            list.appendChild(scopeHead);
            for (const group of section.groups) {
              if (group.items.length === 0 && !group.group) continue;
              const isUngrouped = group.isUngrouped === true;
              const key = section.key + ':' + group.id;
              const isCollapsed = localCollapsed.has(key);
              const block = document.createElement('div');
              block.className = 'dsh-powerup-prompt-pop-block';
              if (isCollapsed) block.classList.add('is-collapsed');
              if (isUngrouped) block.classList.add('is-ungrouped');
              if (isUngrouped) {
                // Ungrouped prompts sit at the same level as group headers,
                // without a label, to keep the list compact.
                for (const prompt of group.items) block.appendChild(renderRow(prompt));
                list.appendChild(block);
                continue;
              }
              const head = document.createElement('button');
              head.type = 'button';
              head.className = 'dsh-powerup-prompt-pop-group';
              head.setAttribute('data-prompt-group', key);
              head.setAttribute('aria-expanded', isCollapsed ? 'false' : 'true');
              head.innerHTML = '<svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="m4 6 4 4 4-4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
              const label = document.createElement('span');
              label.className = 'dsh-powerup-prompt-pop-group-name';
              label.textContent = group.name || t('prompts.untitled');
              const count = document.createElement('span');
              count.className = 'dsh-powerup-prompt-pop-group-count';
              count.textContent = String(group.items.length);
              head.append(label, count);
              head.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                if (localCollapsed.has(key)) localCollapsed.delete(key);
                else localCollapsed.add(key);
                if (typeof onToggleGroup === 'function') onToggleGroup(key, !localCollapsed.has(key));
                renderList();
              });
              block.appendChild(head);
              if (!isCollapsed) {
                const body = document.createElement('div');
                body.className = 'dsh-powerup-prompt-pop-group-body';
                for (const prompt of group.items) body.appendChild(renderRow(prompt));
                block.appendChild(body);
              }
              list.appendChild(block);
            }
          }
        };
        renderList();
        const create = document.createElement('button');
        create.type = 'button';
        create.className = 'dsh-powerup-prompt-pop-create';
        create.textContent = t('prompts.createNew');
        create.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          dispose();
          onCreate();
        });
        element.appendChild(create);
        place();
        const reveal = () => element.classList.add('is-open');
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
        else reveal();

        const onOutside = (event) => {
          if (element.contains(event.target)) return;
          if (anchor !== null && typeof anchor.contains === 'function' && anchor.contains(event.target)) return;
          dispose();
        };
        const onKey = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            dispose();
          }
        };
        const onResize = () => place();
        const onScroll = (event) => {
          if (element.contains(event.target)) return;
          place();
        };
        let disposed = false;
        function dispose() {
          if (disposed) return;
          disposed = true;
          document.removeEventListener('pointerdown', onOutside, true);
          document.removeEventListener('keydown', onKey, true);
          window.removeEventListener?.('resize', onResize, true);
          window.removeEventListener?.('scroll', onScroll, true);
          element.classList.remove('is-open');
          element.remove();
          if (typeof onDispose === 'function') onDispose();
        }
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onKey, true);
        window.addEventListener?.('resize', onResize, true);
        window.addEventListener?.('scroll', onScroll, true);
        return dispose;
      }

      /**
       * In-conversation prompt dialog: creates a new prompt, or edits an
       * existing one when `prompt` is passed. For creation the workspace is
       * pinned to the session's own workspace: the user may only keep it or
       * switch to "all workspaces", never pick another workspace.
       */
      function PromptCreateModal({ workspaceId, workspaceTitle, onClose, onCreated, prompt, onUpdated }) {
        const t = (key, params) => translateCurrent(key, params);
        const editing = prompt !== null && prompt !== undefined && typeof prompt === 'object';
        const fixedScope = !editing && (typeof workspaceId !== 'string' || workspaceId === '');
        if (!editing) {
          // Reopening the dialog for the same workspace restores the previous
          // draft; switching to another workspace starts from a clean slate.
          const sameWorkspace = promptCreateDraft.workspaceId === (fixedScope ? '' : workspaceId);
          if (!sameWorkspace) {
            promptCreateDraft.workspaceId = fixedScope ? '' : workspaceId;
            promptCreateDraft.title = '';
            promptCreateDraft.text = '';
            promptCreateDraft.scope = fixedScope ? 'all' : 'current';
          }
        }
        const [title, setTitle] = useState(editing ? (prompt.title || '') : promptCreateDraft.title);
        const [text, setText] = useState(editing ? (prompt.text || '') : promptCreateDraft.text);
        const [scope, setScope] = useState(editing
          ? (prompt.workspaceId && prompt.workspaceId === workspaceId ? 'current' : 'all')
          : promptCreateDraft.scope);
        const titleRef = useRef(null);
        // Close plays an exit animation first, so the dialog does not vanish
        // abruptly; the create draft is already persisted by the effect below.
        const [closing, setClosing] = useState(false);
        const closingRef = useRef(false);
        const requestClose = () => {
          if (closingRef.current) return;
          closingRef.current = true;
          setClosing(true);
          setTimeout(() => {
            try {
              onClose();
            } catch {
              /* The parent owns unmounting. */
            }
          }, 140);
        };
        useEffect(() => {
          if (editing) return;
          promptCreateDraft.title = title;
          promptCreateDraft.text = text;
          promptCreateDraft.scope = scope;
        }, [title, text, scope, editing]);
        useEffect(() => {
          try {
            // preventScroll keeps the focus from scrolling the page mid-animation.
            titleRef.current?.focus?.({ preventScroll: true });
          } catch {
            /* Focus is a nicety. */
          }
        }, []);
        useEffect(() => {
          const onKey = (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              requestClose();
            }
          };
          document.addEventListener('keydown', onKey, true);
          return () => document.removeEventListener('keydown', onKey, true);
        }, []);
        const save = () => {
          const body = typeof text === 'string' ? text.trim() : '';
          if (body === '') return;
          const list = readPrompts();
          let record;
          if (editing) {
            record = {
              id: prompt.id,
              title: typeof title === 'string' ? title.trim() : '',
              text: body,
              workspaceId: scope === 'current' && typeof workspaceId === 'string' ? workspaceId : '',
            };
            const index = list.findIndex((p) => p.id === record.id);
            if (index === -1) list.push(record);
            else list[index] = record;
          } else {
            record = {
              id: newId(),
              title: typeof title === 'string' ? title.trim() : '',
              text: body,
              workspaceId: scope === 'current' && typeof workspaceId === 'string' ? workspaceId : '',
            };
            list.push(record);
          }
          writePrompts(list);
          if (!editing) {
            // The draft became a real prompt: the next dialog starts empty.
            promptCreateDraft.title = '';
            promptCreateDraft.text = '';
            promptCreateDraft.scope = fixedScope ? 'all' : 'current';
          }
          // Play the exit animation before telling the parent to unmount.
          if (!closingRef.current) {
            closingRef.current = true;
            setClosing(true);
          }
          setTimeout(() => {
            try {
              if (editing) {
                if (typeof onUpdated === 'function') onUpdated(record);
              } else if (typeof onCreated === 'function') {
                onCreated(record);
              }
            } catch {
              /* The parent owns unmounting. */
            }
          }, 140);
        };
        const fieldClass = 'dsh-powerup-prompt-input';
        const labelClass = 'dsh-powerup-prompt-field-label';
        return renderInBody(h('div', {
          className: 'dsh-powerup-prompt-modal-mask' + (closing ? ' is-closing' : ''),
          role: 'presentation',
          'data-powerup-prompt-modal-mask': '',
          onPointerDown: (event) => {
            if (event.target === event.currentTarget) requestClose();
          },
        },
          h('div', {
            className: 'dsh-powerup-prompt-modal' + (closing ? ' is-closing' : ''),
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t(editing ? 'prompts.editTitle' : 'prompts.createTitle'),
          },
            h('div', { className: 'dsh-powerup-prompt-modal-head' },
              h('div', null,
                h('div', { className: 'dsh-powerup-prompt-modal-heading' }, t(editing ? 'prompts.editTitle' : 'prompts.createTitle')),
                h('p', { className: 'dsh-powerup-prompt-modal-sub' },
                  editing ? t('prompts.editHint') : (fixedScope ? t('prompts.workspaceNone') : t('prompts.createScopeHint'))),
              ),
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-modal-close',
                'aria-label': t('prompts.cancel'),
                onClick: requestClose,
              }, '\u00d7'),
            ),
            h('div', { className: 'dsh-powerup-prompt-modal-body' },
              h('label', { className: 'dsh-powerup-prompt-field' },
                h('span', { className: labelClass }, t('prompts.titleLabel')),
                h('input', {
                  ref: titleRef,
                  className: fieldClass,
                  type: 'text',
                  value: title,
                  placeholder: t('prompts.titlePlaceholder'),
                  onChange: (event) => setTitle(event.target.value),
                }),
              ),
              !fixedScope
                ? h('label', { className: 'dsh-powerup-prompt-field' },
                  h('span', { className: labelClass }, t('prompts.workspaceLabel')),
                  h(WorkspaceSelect, {
                    value: scope,
                    options: [
                      { value: 'current', label: t('prompts.workspaceCurrent'), hint: workspaceTitle },
                      { value: 'all', label: t('prompts.anyWorkspace') },
                    ],
                    onChange: setScope,
                    t,
                  }),
                )
                : null,
              h('label', { className: 'dsh-powerup-prompt-field' },
                h('span', { className: labelClass }, t('prompts.textLabel')),
                h('textarea', {
                  className: fieldClass + ' dsh-powerup-prompt-textarea',
                  value: text,
                  placeholder: t('prompts.textPlaceholder'),
                  onChange: (event) => setText(event.target.value),
                }),
              ),
            ),
            h('div', { className: 'dsh-powerup-prompt-modal-foot' },
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-modal-cancel',
                onClick: requestClose,
              }, t('prompts.cancel')),
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-modal-save',
                disabled: text.trim() === '',
                onClick: save,
              }, t(editing ? 'prompts.save' : 'prompts.create')),
            ),
          ),
        ));
      }

      /**
       * Prompt picker shared by two slots: `conversation.hero.options` (new
       * session) and `conversation.input.left` (ongoing session, beside the
       * host's permission dropdown). In the composer the popover expands
       * upward and the trigger uses a compact icon-only style.
       * Choosing a prompt fills the composer; the per-row send button submits
       * immediately.
       */
      function PromptsControl({ sessionId, inputActions, useWorkspaces, useInput, variant }) {
        const settings = useSettings();
        const compact = variant === 'composer';
        const workspaceSelector = useMemo(() => (snapshot) => resolveWorkspaceIdFromSnapshot(snapshot, sessionId), [sessionId]);
        const workspaceId = typeof useWorkspaces === 'function'
          ? useWorkspaces(workspaceSelector) ?? ''
          : '';
        const prompts = usePrompts(workspaceId);
        const groups = usePromptGroups();
        const [, forceLocale] = useState(0);
        const [creating, setCreating] = useState(false);
        const [editing, setEditing] = useState(null);
        const [collapsed, setCollapsed] = useState(() => new Set());
        const anchorRef = useRef(null);
        const disposeRef = useRef(null);
        const t = (key, params) => translateCurrent(key, params);
        useEffect(() => {
          const locale = ctxRef.current?.get?.('locale');
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined;
          return locale.subscribe(() => forceLocale((value) => value + 1));
        }, []);
        useEffect(() => () => {
          if (typeof disposeRef.current === 'function') disposeRef.current();
        }, []);

        const workspaceTitle = typeof useWorkspaces === 'function'
          ? (useWorkspaces((snapshot) => {
            const items = snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.items)
              ? snapshot.items : [];
            const found = items.find((item) => item !== null && typeof item === 'object'
              && typeof item.workspaceId === 'string' && item.workspaceId === workspaceId);
            return found?.title ?? '';
          }) ?? '')
          : '';
        if (!settings.workspacePrompts) return null;

        const visible = promptsForWorkspace(prompts, workspaceId);
        const sections = [];
        if (workspaceId !== '') {
          sections.push({
            key: 'global',
            label: t('prompts.scopeGlobal'),
            groups: groupPrompts(visible, groups, ''),
          });
        }
        sections.push({
          key: 'workspace',
          label: workspaceId === '' ? t('prompts.scopeGlobal') : t('prompts.scopeWorkspace'),
          groups: groupPrompts(visible, groups, workspaceId),
        });
        const toggleGroup = (key) => setCollapsed((current) => {
          const next = new Set(current);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
        const lastId = readLastPrompt(workspaceId);
        const last = visible.find((p) => p.id === lastId);
        const label = last !== undefined ? promptLabel(last, t) : t('prompts.pick');

        const apply = (prompt, send) => {
          const actions = inputActions;
          if (actions === null || actions === undefined || typeof actions.setDraft !== 'function') {
            console.warn('[dsh-powerup] no input actions on this session');
            return;
          }
          try {
            const text = prompt.text || '';
            // Filling should not throw away a draft the user is already typing.
            // Use a revision-guarded insertion to append as one undo step; fall
            // back to setDraft when there is no insertion face or the draft
            // changed between capture and insert.
            let inserted = false;
            if (!send && typeof actions.captureInsertion === 'function' && typeof actions.insertText === 'function') {
              try {
                const span = actions.captureInsertion();
                inserted = actions.insertText(text, span) === true;
              } catch {
                inserted = false;
              }
            }
            if (!inserted) actions.setDraft(text);
            writeLastPrompt(workspaceId, prompt.id);
            if (send) {
              if (typeof actions.submit === 'function') actions.submit();
            } else {
              if (typeof actions.persistDraft === 'function') actions.persistDraft();
              if (typeof actions.focus === 'function') actions.focus();
            }
          } catch (error) {
            console.warn('[dsh-powerup] prompt apply failed:', error?.message ?? error);
          }
        };

        return h(React.Fragment, null,
          h('button', {
            type: 'button',
            ref: anchorRef,
            className: 'dsh-powerup-prompt-trigger' + (compact ? ' dsh-powerup-prompt-trigger-compact' : ''),
            'data-powerup-prompts': '',
            'data-powerup-prompts-variant': compact ? 'composer' : 'hero',
            'aria-haspopup': 'menu',
            'aria-expanded': 'false',
            title: t('prompts.pickHint'),
          onClick: (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (typeof disposeRef.current === 'function') {
              disposeRef.current();
              return;
            }
            const anchor = anchorRef.current;
            if (anchor === null || anchor === undefined) return;
            anchor.setAttribute('aria-expanded', 'true');
            const dispose = openPromptPopover({
              anchor,
              t,
              sections,
              collapsed,
              onToggleGroup: toggleGroup,
              placement: (node) => popoverPlacement(node, 360, 480, { preferUp: compact }),
              onPick: (prompt) => apply(prompt, false),
              onSend: (prompt) => apply(prompt, true),
              onEdit: (prompt) => setEditing(prompt),
              onCreate: () => setCreating(true),
              onDispose: () => {
                disposeRef.current = null;
                try {
                  anchor.setAttribute('aria-expanded', 'false');
                } catch {
                  /* The host may have replaced the anchor. */
                }
              },
            });
            disposeRef.current = dispose;
          },
        },
            h('span', { className: 'dsh-powerup-prompt-trigger-icon', 'aria-hidden': 'true' },
              h('svg', { width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'M3 4.5h10M3 8h10M3 11.5h6', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }),
              ),
            ),
            h('span', { className: 'dsh-powerup-prompt-trigger-label' }, label),
            h('span', { className: 'dsh-powerup-prompt-trigger-chevron', 'aria-hidden': 'true' },
              h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'm4 6 4 4 4-4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
              ),
            ),
          ),
          creating
            ? h(PromptCreateModal, {
              workspaceId,
              workspaceTitle,
              onClose: () => setCreating(false),
              onCreated: (record) => {
                setCreating(false);
                writeLastPrompt(workspaceId, record.id);
              },
            })
            : null,
          editing
            ? h(PromptCreateModal, {
              workspaceId,
              workspaceTitle,
              prompt: editing,
              onClose: () => setEditing(null),
              onUpdated: () => setEditing(null),
            })
            : null,
        );
      }

      /** Thin wrappers so both slots share one implementation. */
      function HeroPromptsControl(props) {
        return PromptsControl({ ...props, variant: 'hero' });
      }
      function ComposerPromptsControl(props) {
        return PromptsControl({ ...props, variant: 'composer' });
      }

