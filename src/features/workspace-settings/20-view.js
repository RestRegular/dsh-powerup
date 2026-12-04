      function WorkspaceSettingsView({ ctx, sessionId, useWorkspaces }) {
        const settings = useSettings();
        const rules = useMaskRules();
        const [, forceLocale] = useState(0);
        const t = useCallback((key, params) => translateCurrent(key, params), []);
        useEffect(() => {
          const off = ctx.locale?.subscribe?.(() => forceLocale((v) => v + 1));
          return typeof off === 'function' ? off : undefined;
        }, [ctx]);
        // Prefer the slot's sessionId; fall back to the live DOM contract.
        let ownerId = sessionId;
        if (typeof ownerId !== 'string' || ownerId === '') {
          try {
            const el = document.querySelector('[data-conversation-session]');
            const id = el === null ? null : el.getAttribute('data-conversation-session');
            if (typeof id === 'string' && id !== '') ownerId = id;
          } catch { /* keep the empty id */ }
        }
        const workspaceSelector = useMemo(() => (snapshot) => resolveWorkspaceIdFromSnapshot(snapshot, ownerId), [ownerId]);
        const workspaceId = typeof useWorkspaces === 'function' ? useWorkspaces(workspaceSelector) ?? '' : '';
        useEffect(() => {
          if (typeof workspaceId === 'string' && workspaceId !== '') maskRulesWorkspace = workspaceId;
          void loadWorkspaceMaskRules();
        }, [workspaceId]);
        void rules; void settings;
        return h('div', { className: 'dsh-powerup-page' },
          h('div', { className: 'dsh-powerup-shell' },
            h('header', { className: 'dsh-powerup-hero' },
              h('div', { className: 'dsh-powerup-hero-copy' },
                h('h1', null, t('mask.sessionTitle')),
                h('p', null, t('mask.sessionDesc')),
              ),
            ),
            h(MaskRuleEditor, { scope: 'workspace', t, workspaceId }),
            h(RequirementManager, { ctx }),
          ),
        );
      }

      function PromptManager({ ctx }) {
        const prompts = usePrompts();
        const groups = usePromptGroups();
        const [, forceLocale] = useState(0);
        const [expanded, setExpanded] = useState(null);
        const [draft, setDraft] = useState(null);
        // Groups start expanded; collapsing one only affects this view.
        const [collapsedGroups, setCollapsedGroups] = useState(() => new Set());
        // Group create/rename: { scopeId, id:'', name:'' } (id='' => create).
        const [groupDraft, setGroupDraft] = useState(null);
        // Prompt id currently being dragged. Hover highlight is applied with
        // direct DOM classes, never React state: dragover/dragleave fire
        // continuously and a setState on each one re-renders the whole page,
        // which makes the drop target flash.
        const dragRef = useRef(null);
        const t = (key, params) => translateCurrent(key, params);
        useEffect(() => {
          const locale = ctx.get('locale');
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined;
          return locale.subscribe(() => forceLocale((value) => value + 1));
        }, [ctx]);
        const workspaces = (() => {
          try {
            const service = ctx.get('workspaces');
            const snapshot = service?.list?.getSnapshot?.();
            return Array.isArray(snapshot?.items) ? snapshot.items : [];
          } catch {
            return [];
          }
        })();
        useEffect(() => {
          if (consumeCreateRequest()) {
            setDraft({ id: '', title: '', text: '', workspaceId: '' });
            setExpanded('new');
          }
          return subscribePromptsTab((view) => {
            if (view === 'create') {
              setDraft({ id: '', title: '', text: '', workspaceId: '' });
              setExpanded('new');
            }
          });
        }, []);

        const beginCreate = () => {
          setDraft({ id: '', title: '', text: '', workspaceId: '' });
          setExpanded('new');
        };
        const beginEdit = (prompt) => {
          setDraft({ ...prompt });
          setExpanded(prompt.id);
        };
        const cancelEdit = () => {
          setDraft(null);
          setExpanded(null);
        };
        const save = () => {
          if (draft === null) return;
          const text = typeof draft.text === 'string' ? draft.text.trim() : '';
          if (text === '') {
            console.warn('[dsh-powerup] empty prompt text ignored');
            return;
          }
          const record = {
            id: draft.id || newId(),
            title: typeof draft.title === 'string' ? draft.title.trim() : '',
            text,
            workspaceId: typeof draft.workspaceId === 'string' ? draft.workspaceId.trim() : '',
            groupId: typeof draft.groupId === 'string' ? draft.groupId : '',
          };
          const next = prompts.filter((p) => p.id !== record.id);
          next.push(record);
          writePrompts(next);
          cancelEdit();
        };
        const remove = (prompt) => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function'
            && !window.confirm(t('prompts.confirmDelete'))) return;
          writePrompts(prompts.filter((p) => p.id !== prompt.id));
        };

        // ---- Group management ------------------------------------------
        const saveGroup = () => {
          if (groupDraft === null) return;
          const name = typeof groupDraft.name === 'string' ? groupDraft.name.trim() : '';
          if (name === '') return;
          const id = groupDraft.id;
          if (id === '') {
            writeGroups([...groups, {
              id: newId(), kind: 'group', name, workspaceId: groupDraft.scopeId,
            }]);
          } else {
            writeGroups(groups.map((g) => (g.id === id ? { ...g, name } : g)));
          }
          setGroupDraft(null);
        };
        const deleteGroup = (group) => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function'
            && !window.confirm(t('prompts.groupConfirmDelete'))) return;
          // Detach its prompts so none disappear; store both lists in one write.
          writeAll([
            ...groups.filter((g) => g.id !== group.id),
            ...prompts.map((p) => (p.groupId === group.id ? { ...p, groupId: '' } : p)),
          ]);
        };
        /** Clear every drag highlight without touching React state. */
        const clearDragHighlight = () => {
          try {
            for (const node of document.querySelectorAll('[data-drop-highlight].drop-target')) {
              node.classList.remove('drop-target');
            }
          } catch { /* no document in tests */ }
        };
        /** Add the highlight to one node, removing it from all others. */
        const markDropTarget = (node) => {
          if (node === null || node === undefined) return;
          try {
            for (const other of document.querySelectorAll('[data-drop-highlight].drop-target')) {
              if (other !== node) other.classList.remove('drop-target');
            }
            node.classList.add('drop-target');
          } catch { /* no document in tests */ }
        };
        /** Move the dragged prompt into a group ('' = ungrouped) of a scope. */
        const movePrompt = (groupId, scopeId) => {
          const id = dragRef.current;
          dragRef.current = null;
          clearDragHighlight();
          if (typeof id !== 'string' || id === '') return;
          writeAll([
            ...groups,
            ...prompts.map((p) => (p.id === id
              ? { ...p, groupId, workspaceId: scopeId }
              : p)),
          ]);
        };
        const dragOverProps = () => ({
          onDragOver: (event) => {
            event.preventDefault();
            // Cards handle their own reorder hover; let their event bubble here
            // but keep the highlight on the innermost (card) target.
            markDropTarget(event.currentTarget);
          },
          onDragLeave: (event) => {
            // Only clear when the pointer truly leaves this node, not when it
            // moves into a child (relatedTarget is contained in currentTarget).
            const next = event.relatedTarget;
            if (next !== null && typeof event.currentTarget.contains === 'function'
              && event.currentTarget.contains(next)) return;
            event.currentTarget.classList.remove('drop-target');
          },
        });
        const dropProps = (groupId, scopeId) => ({
          ...dragOverProps(),
          onDrop: (event) => {
            event.preventDefault();
            event.stopPropagation();
            movePrompt(groupId, scopeId);
          },
        });
        /**
         * Drop one prompt onto another to reorder inside that group. The array
         * order is the display order within a group, so removing and reinserting
         * before the target card also adopts the target's group/workspace.
         */
        const reorderBefore = (targetId) => {
          const id = dragRef.current;
          dragRef.current = null;
          clearDragHighlight();
          if (typeof id !== 'string' || id === '' || id === targetId) return;
          const moving = prompts.find((p) => p.id === id);
          const target = prompts.find((p) => p.id === targetId);
          if (moving === undefined || target === undefined) return;
          const next = prompts.filter((p) => p.id !== id);
          const moved = {
            ...moving,
            groupId: typeof target.groupId === 'string' ? target.groupId : '',
            workspaceId: typeof target.workspaceId === 'string' ? target.workspaceId : '',
          };
          const idx = next.findIndex((p) => p.id === targetId);
          next.splice(idx < 0 ? next.length : idx, 0, moved);
          writeAll([...groups, ...next]);
        };
        const field = (label, key, placeholder, className) => h('label', { className: 'dsh-powerup-prompt-field' },
          h('span', { className: 'dsh-powerup-prompt-field-label' }, label),
          key === 'text'
            ? h('textarea', {
              className: 'dsh-powerup-prompt-input dsh-powerup-prompt-textarea',
              value: draft?.[key] ?? '',
              placeholder,
              onChange: (event) => setDraft((current) => ({ ...current, [key]: event.target.value })),
            })
            : h('input', {
              className: 'dsh-powerup-prompt-input',
              type: 'text',
              value: draft?.[key] ?? '',
              placeholder,
              onChange: (event) => setDraft((current) => ({ ...current, [key]: event.target.value })),
            }),
        );

        const form = h('div', { className: 'dsh-powerup-prompt-form' },
          field(t('prompts.titleLabel'), 'title', t('prompts.titlePlaceholder')),
          h('label', { className: 'dsh-powerup-prompt-field' },
            h('span', { className: 'dsh-powerup-prompt-field-label' }, t('prompts.workspaceLabel')),
            h(WorkspaceSelect, {
              value: draft?.workspaceId ?? '',
              options: [
                { value: '', label: t('prompts.anyWorkspace') },
                ...workspaces.map((ws) => ({
                  value: ws.workspaceId,
                  label: ws.title || ws.workspaceId,
                  hint: ws.title ? ws.workspaceId : undefined,
                })),
              ],
              onChange: (value) => setDraft((current) => ({ ...current, workspaceId: value })),
              t,
            }),
          ),
          field(t('prompts.textLabel'), 'text', t('prompts.textPlaceholder')),
          h('div', { className: 'dsh-powerup-prompt-form-actions' },
            h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: cancelEdit }, t('prompts.cancel')),
            h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: save }, t('prompts.save')),
          ),
        );

        const workspaceTitleOf = (id) => {
          if (id === '') return t('prompts.anyWorkspace');
          const found = workspaces.find((ws) => ws.workspaceId === id);
          return found?.title || id;
        };

        const toggleGroup = (key) => {
          setCollapsedGroups((current) => {
            const next = new Set(current);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
          });
        };

        /** One collapsed prompt card: title + edit/delete, draggable. */
        const promptCard = (prompt, scopeId) => {
          const isExpanded = expanded === prompt.id;
          return h('section', {
            key: prompt.id,
            draggable: !isExpanded,
            'data-prompt-drag': prompt.id,
            'data-drop-highlight': '',
            className: 'dsh-powerup-prompt-card' + (isExpanded ? '' : ' folded'),
            onDragStart: (event) => {
              dragRef.current = prompt.id;
              try { event.dataTransfer?.setData?.('text/plain', prompt.id); } catch { /* best effort */ }
            },
            onDragEnd: () => { dragRef.current = null; clearDragHighlight(); },
            onDragOver: (event) => {
              event.preventDefault();
              event.stopPropagation();
              markDropTarget(event.currentTarget);
            },
            onDragLeave: (event) => {
              const next = event.relatedTarget;
              if (next !== null && typeof event.currentTarget.contains === 'function'
                && event.currentTarget.contains(next)) return;
              event.currentTarget.classList.remove('drop-target');
            },
            onDrop: (event) => {
              event.preventDefault();
              event.stopPropagation();
              reorderBefore(prompt.id);
            },
          },
            h('div', { className: 'dsh-powerup-prompt-card-head' },
              h('span', { className: 'dsh-powerup-prompt-drag-handle', 'aria-hidden': 'true' }, '\u2807'),
              h('span', { className: 'dsh-powerup-prompt-name' }, promptLabel(prompt, t)),
              h('div', { className: 'dsh-powerup-prompt-card-actions' },
                h('button', {
                  type: 'button',
                  className: 'dsh-powerup-linkbtn',
                  onClick: () => (isExpanded ? cancelEdit() : beginEdit(prompt)),
                }, isExpanded ? t('prompts.cancel') : t('prompts.edit')),
                h('button', {
                  type: 'button',
                  className: 'dsh-powerup-linkbtn danger',
                  onClick: () => remove(prompt),
                }, t('prompts.delete')),
              ),
            ),
            isExpanded ? form : null,
          );
        };

        /** One group block: header (drop target) + collapsible body. */
        const groupBlock = (section, scopeId) => {
          const key = scopeId + ':' + section.id;
          const collapsed = collapsedGroups.has(key);
          const isUngrouped = section.isUngrouped;
          const drop = dropProps(section.id, scopeId);
          const editingThis = groupDraft !== null && groupDraft.scopeId === scopeId
            && groupDraft.id === (isUngrouped ? '' : section.group.id);
          return h('section', {
            key,
            'data-drop-highlight': '',
            className: 'dsh-powerup-prompt-group' + (isUngrouped ? ' dsh-powerup-prompt-ungrouped' : '')
              + (collapsed ? ' is-collapsed' : ''),
            ...drop,
          },
            h('div', { className: 'dsh-powerup-prompt-group-head' },
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-group-toggle',
                'aria-expanded': collapsed ? 'false' : 'true',
                onClick: () => toggleGroup(key),
              },
                h('span', {
                  className: 'dsh-powerup-prompt-group-chevron',
                  'aria-hidden': 'true',
                }, h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', fill: 'none' },
                  h('path', {
                    d: 'm4 6 4 4 4-4',
                    stroke: 'currentColor',
                    strokeWidth: 1.4,
                    strokeLinecap: 'round',
                    strokeLinejoin: 'round',
                  }))),
                h('span', { className: 'dsh-powerup-prompt-group-title' },
                  isUngrouped ? t('prompts.ungrouped') : (section.name || t('prompts.untitled'))),
                h('span', { className: 'dsh-powerup-prompt-group-count' },
                  t('prompts.itemsCount', { count: section.items.length })),
              ),
              !isUngrouped
                ? h('div', { className: 'dsh-powerup-prompt-group-actions' },
                  h('button', {
                    type: 'button', className: 'dsh-powerup-linkbtn',
                    onClick: () => setGroupDraft({ scopeId, id: section.group.id, name: section.name }),
                  }, t('prompts.groupRename')),
                  h('button', {
                    type: 'button', className: 'dsh-powerup-linkbtn danger',
                    onClick: () => deleteGroup(section.group),
                  }, t('prompts.groupDelete')),
                )
                : null,
            ),
            editingThis
              ? h('div', { className: 'dsh-powerup-group-form' },
                h('input', {
                  className: 'dsh-powerup-prompt-input',
                  type: 'text',
                  value: groupDraft.name,
                  placeholder: t('prompts.groupNamePlaceholder'),
                  onChange: (event) => setGroupDraft((current) => ({ ...current, name: event.target.value })),
                }),
                h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: saveGroup },
                  groupDraft.id === '' ? t('prompts.groupCreate') : t('prompts.save')),
                h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: () => setGroupDraft(null) },
                  t('prompts.cancel')),
              )
              : null,
            collapsed ? null : h('div', { className: 'dsh-powerup-prompt-group-body' },
              section.items.map((prompt) => promptCard(prompt, scopeId))),
          );
        };

        // Scopes: global first, then every registered workspace, then orphaned.
        const scopeIds = [];
        if (prompts.some((p) => p.workspaceId === '') || groups.some((g) => g.workspaceId === '')) scopeIds.push('');
        for (const ws of workspaces) {
          if (prompts.some((p) => p.workspaceId === ws.workspaceId)
            || groups.some((g) => g.workspaceId === ws.workspaceId)) scopeIds.push(ws.workspaceId);
        }
        for (const prompt of prompts) {
          if (!scopeIds.includes(prompt.workspaceId)) scopeIds.push(prompt.workspaceId);
        }
        for (const group of groups) {
          if (!scopeIds.includes(group.workspaceId)) scopeIds.push(group.workspaceId);
        }

        const groupsView = scopeIds.length === 0
          ? h('div', { className: 'dsh-powerup-prompt-empty' }, t('prompts.empty'))
          : h('div', { className: 'dsh-powerup-prompt-scopes' }, scopeIds.map((scopeId) => {
            const sub = groupPrompts(prompts, groups, scopeId);
            const creatingGroupHere = groupDraft !== null && groupDraft.scopeId === scopeId && groupDraft.id === '';
            return h('section', { key: 'scope:' + scopeId, className: 'dsh-powerup-prompt-scope' },
              h('div', { className: 'dsh-powerup-prompt-scope-head' },
                h('span', { className: 'dsh-powerup-prompt-scope-title' }, workspaceTitleOf(scopeId)),
                h('button', {
                  type: 'button', className: 'dsh-powerup-linkbtn',
                  onClick: () => setGroupDraft({ scopeId, id: '', name: '' }),
                }, t('prompts.groupNew')),
              ),
              creatingGroupHere
                ? h('div', { className: 'dsh-powerup-group-form' },
                  h('input', {
                    className: 'dsh-powerup-prompt-input', type: 'text', value: groupDraft.name,
                    placeholder: t('prompts.groupNamePlaceholder'),
                    onChange: (event) => setGroupDraft((current) => ({ ...current, name: event.target.value })),
                  }),
                  h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: saveGroup },
                    t('prompts.groupCreate')),
                  h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: () => setGroupDraft(null) },
                    t('prompts.cancel')),
                )
                : null,
              h('div', { className: 'dsh-powerup-prompt-groups' }, sub.map((section) => groupBlock(section, scopeId))),
            );
          }));

        return h('div', null,
          h('div', { className: 'dsh-powerup-prompt-head' },
            h('div', null,
              h('div', { className: 'dsh-powerup-prompt-head-title' }, t('prompts.sectionTitle')),
              h('div', { className: 'dsh-powerup-prompt-head-sub' }, t('prompts.sectionSub')),
            ),
            h('button', {
              type: 'button',
              className: 'dsh-powerup-prompt-new',
              onClick: beginCreate,
            }, t('prompts.new')),
          ),
          expanded === 'new'
            ? h('section', { className: 'dsh-powerup-prompt-card' }, form)
            : null,
          groupsView,
        );
      }

