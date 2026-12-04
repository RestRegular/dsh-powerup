      /**
       * Create/edit form for one requirement record. On creation the workspace
       * is chosen here (any workspace, or global) — exactly like the prompt form.
       */
      function RequirementForm({ draft, setDraft, workspaces, t, save, cancel }) {
        const field = (key, placeholder, className) => h('label', { className: 'dsh-powerup-prompt-field' },
          h('input', {
            className: 'dsh-powerup-prompt-input' + (className ? ' ' + className : ''),
            type: 'text', value: draft?.[key] ?? '', placeholder,
            onChange: (event) => setDraft({ ...draft, [key]: event.target.value }),
          }),
        );
        return h('div', { className: 'dsh-powerup-req-form' },
          field('title', t('prompts.titlePlaceholder')),
          h('label', { className: 'dsh-powerup-prompt-field' },
            h('span', { className: 'dsh-powerup-prompt-field-label' }, t('prompts.workspaceLabel')),
            h(WorkspaceSelect, {
              value: draft?.workspaceId ?? '',
              options: [
                { value: '', label: t('prompts.anyWorkspace') },
                ...workspaces.map((ws) => ({ value: ws.workspaceId, label: ws.title || ws.workspaceId, hint: ws.title ? ws.workspaceId : undefined })),
              ],
              onChange: (value) => setDraft({ ...draft, workspaceId: value }),
              t,
            }),
          ),
          h('label', { className: 'dsh-powerup-prompt-field' },
            h('span', { className: 'dsh-powerup-prompt-field-label' }, t('progress.reqTextLabel')),
            h('textarea', {
              className: 'dsh-powerup-prompt-input dsh-powerup-prompt-textarea',
              value: draft?.text ?? '', placeholder: t('progress.reqPlaceholder'),
              onChange: (event) => setDraft({ ...draft, text: event.target.value }),
            }),
          ),
          h('div', { className: 'dsh-powerup-prompt-form-actions' },
            h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: cancel }, t('prompts.cancel')),
            h('button', { type: 'button', className: 'dsh-powerup-prompt-new', onClick: save }, t('prompts.save')),
          ),
        );
      }

      /**
       * Settings-page manager, modelled on PromptManager: "New requirement"
       * opens the form where the workspace is picked; only scopes that actually
       * contain requirements are listed (global first, then each such workspace).
       */
      function RequirementManager({ ctx }) {
        const reqs = useRequirements();
        const [, forceLocale] = useState(0);
        const [draft, setDraft] = useState(null);
        const t = (key, params) => translateCurrent(key, params);
        useEffect(() => {
          const locale = ctx?.get?.('locale');
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined;
          return locale.subscribe(() => forceLocale((v) => v + 1));
        }, [ctx]);
        const workspaces = (() => {
          try {
            const snapshot = ctx?.get?.('workspaces')?.list?.getSnapshot?.();
            return Array.isArray(snapshot?.items) ? snapshot.items : [];
          } catch { return []; }
        })();
        const titleOf = (id) => id === '' ? t('prompts.anyWorkspace') : (workspaces.find((ws) => ws.workspaceId === id)?.title || id);

        const cancel = () => setDraft(null);
        const save = () => {
          if (draft === null) return;
          const text = typeof draft.text === 'string' ? draft.text.trim() : '';
          if (text === '') return;
          const record = {
            id: draft.id || newId(),
            title: typeof draft.title === 'string' ? draft.title.trim() : '',
            text,
            workspaceId: typeof draft.workspaceId === 'string' ? draft.workspaceId : '',
            enabled: draft.enabled !== false,
          };
          const next = reqs.filter((r) => r.id !== record.id);
          next.push(record);
          saveRequirements(next);
          cancel();
        };
        const remove = (record) => {
          if (typeof window !== 'undefined' && typeof window.confirm === 'function'
            && !window.confirm(t('prompts.confirmDelete'))) return;
          saveRequirements(reqs.filter((r) => r.id !== record.id));
        };
        const toggleEnabled = (record) => {
          saveRequirements(reqs.map((r) => (r.id === record.id ? { ...r, enabled: r.enabled === false } : r)));
        };

        // Only show scopes that have requirements (plus orphaned ids).
        const scopeIds = [];
        if (reqs.some((r) => r.workspaceId === '')) scopeIds.push('');
        for (const ws of workspaces) {
          if (reqs.some((r) => r.workspaceId === ws.workspaceId)) scopeIds.push(ws.workspaceId);
        }
        for (const r of reqs) {
          if (!scopeIds.includes(r.workspaceId)) scopeIds.push(r.workspaceId);
        }

        return h('div', null,
          h('div', { className: 'dsh-powerup-prompt-head' },
            h('div', null,
              h('div', { className: 'dsh-powerup-prompt-head-title' }, t('progress.sectionTitle')),
              h('div', { className: 'dsh-powerup-prompt-head-sub' }, t('progress.reqHint')),
            ),
            h('button', {
              type: 'button', className: 'dsh-powerup-prompt-new',
              onClick: () => setDraft({ id: '', title: '', text: '', workspaceId: '', enabled: true }),
            }, t('progress.reqNew')),
          ),
          draft !== null ? h('section', { className: 'dsh-powerup-prompt-card' },
            h(RequirementForm, { draft, setDraft, workspaces, t, save, cancel }),
          ) : null,
          scopeIds.length === 0
            ? h('div', { className: 'dsh-powerup-prompt-empty' }, t('progress.reqEmpty'))
            : h('div', { className: 'dsh-powerup-prompt-scopes' }, scopeIds.map((scopeId) => h('section', {
              key: 'scope:' + scopeId, className: 'dsh-powerup-prompt-scope',
            },
              h('div', { className: 'dsh-powerup-prompt-scope-head' },
                h('span', { className: 'dsh-powerup-prompt-scope-title' }, titleOf(scopeId)),
              ),
              h('div', { className: 'dsh-powerup-req-list' }, reqs.filter((r) => r.workspaceId === scopeId).map((r) => h('div', {
                key: r.id, className: 'dsh-powerup-req-item' + (r.enabled === false ? ' off' : ''),
              },
                h('button', {
                  type: 'button', role: 'switch', 'aria-checked': r.enabled !== false ? 'true' : 'false',
                  className: 'dsh-powerup-switch', title: t('page.enabled'),
                  onClick: () => toggleEnabled(r),
                }, r.enabled !== false ? t('page.enabled') : t('page.disabled')),
                h('div', { className: 'dsh-powerup-req-copy' },
                  h('span', { className: 'dsh-powerup-req-title' }, r.title || (r.text.slice(0, 40) + (r.text.length > 40 ? '…' : ''))),
                  h('span', { className: 'dsh-powerup-req-text' }, r.text),
                ),
                h('button', {
                  type: 'button', className: 'dsh-powerup-linkbtn',
                  onClick: () => setDraft({ ...r }),
                }, t('prompts.edit')),
                h('button', {
                  type: 'button', className: 'dsh-powerup-linkbtn danger',
                  onClick: () => remove(r),
                }, t('prompts.delete')),
              ))),
            ))),
        );
      }

      /**
       * Create-requirement modal for the session progress panel, mirroring
       * PromptCreateModal: pinned to the session's workspace, choose keep or
       * "all workspaces", with an in-memory draft that survives reopening.
       */
      function RequirementCreateModal({ workspaceId, workspaceTitle, onClose, onCreated }) {
        const t = (key, params) => translateCurrent(key, params);
        const fixedScope = typeof workspaceId !== 'string' || workspaceId === '';
        const key = fixedScope ? '' : workspaceId;
        // Reset the draft to this session's workspace whenever the modal opens.
        requirementCreateDraft.workspaceId = key;
        requirementCreateDraft.title = '';
        requirementCreateDraft.text = '';
        const [title, setTitle] = useState(requirementCreateDraft.title);
        const [text, setText] = useState(requirementCreateDraft.text);
        const [targetWorkspace, setTargetWorkspace] = useState(requirementCreateDraft.workspaceId ?? key);
        const [closing, setClosing] = useState(false);
        const closingRef = useRef(false);
        // Like PromptCreateModal, the requirement can only belong to the
        // session's own workspace or to all workspaces — never an arbitrary one.
        const scopeOptions = fixedScope
          ? [{ value: '', label: t('prompts.anyWorkspace') }]
          : [
            { value: key, label: t('prompts.workspaceCurrent'), hint: workspaceTitle || key },
            { value: '', label: t('prompts.anyWorkspace') },
          ];
        const requestClose = () => {
          if (closingRef.current) return;
          closingRef.current = true;
          setClosing(true);
          setTimeout(() => { try { onClose(); } catch { /* parent owns unmount */ } }, 140);
        };
        useEffect(() => {
          requirementCreateDraft.title = title;
          requirementCreateDraft.text = text;
          requirementCreateDraft.workspaceId = targetWorkspace;
        }, [title, text, targetWorkspace]);
        useEffect(() => {
          const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); requestClose(); } };
          document.addEventListener('keydown', onKey, true);
          return () => document.removeEventListener('keydown', onKey, true);
        }, []);
        const save = () => {
          const body = typeof text === 'string' ? text.trim() : '';
          if (body === '') return;
          const record = {
            id: newId(),
            title: typeof title === 'string' ? title.trim() : '',
            text: body,
            workspaceId: typeof targetWorkspace === 'string' ? targetWorkspace : '',
            enabled: true,
          };
          saveRequirements([...requirementsCache, record]);
          requirementCreateDraft.title = '';
          requirementCreateDraft.text = '';
          requirementCreateDraft.workspaceId = key;
          if (!closingRef.current) { closingRef.current = true; setClosing(true); }
          setTimeout(() => { try { onCreated(record); } catch { /* ignore */ } }, 140);
        };
        return renderInBody(h('div', {
          className: 'dsh-powerup-prompt-modal-mask' + (closing ? ' is-closing' : ''),
          'data-powerup-req-modal': '',
          onPointerDown: (event) => { if (event.target === event.currentTarget) requestClose(); },
        },
          h('div', { className: 'dsh-powerup-prompt-modal' + (closing ? ' is-closing' : ''), role: 'dialog', 'aria-modal': 'true' },
            h('div', { className: 'dsh-powerup-prompt-modal-head' },
              h('div', null,
                h('div', { className: 'dsh-powerup-prompt-modal-heading' }, t('progress.reqNew')),
                h('p', { className: 'dsh-powerup-prompt-modal-sub' }, fixedScope ? t('prompts.workspaceNone') : t('prompts.createScopeHint')),
              ),
              h('button', { type: 'button', className: 'dsh-powerup-prompt-modal-close', 'aria-label': t('prompts.cancel'), onClick: requestClose }, '×'),
            ),
            h('div', { className: 'dsh-powerup-prompt-modal-body' },
              h('label', { className: 'dsh-powerup-prompt-field' },
                h('span', { className: 'dsh-powerup-prompt-field-label' }, t('prompts.titleLabel')),
                h('input', { className: 'dsh-powerup-prompt-input', type: 'text', value: title, placeholder: t('prompts.titlePlaceholder'), onChange: (e) => setTitle(e.target.value) }),
              ),
              h('label', { className: 'dsh-powerup-prompt-field' },
                h('span', { className: 'dsh-powerup-prompt-field-label' }, t('prompts.workspaceLabel')),
                h(WorkspaceSelect, {
                  value: targetWorkspace,
                  options: scopeOptions,
                  onChange: setTargetWorkspace,
                  t,
                }),
              ),
              h('label', { className: 'dsh-powerup-prompt-field' },
                h('span', { className: 'dsh-powerup-prompt-field-label' }, t('progress.reqTextLabel')),
                h('textarea', { className: 'dsh-powerup-prompt-input dsh-powerup-prompt-textarea', value: text, placeholder: t('progress.reqPlaceholder'), onChange: (e) => setText(e.target.value) }),
              ),
            ),
            h('div', { className: 'dsh-powerup-prompt-modal-foot' },
              h('button', { type: 'button', className: 'dsh-powerup-update-ghost', onClick: requestClose }, t('prompts.cancel')),
              h('button', { type: 'button', className: 'dsh-powerup-update-primary', disabled: text.trim() === '', onClick: save }, t('prompts.create')),
            ),
          ),
        ));
      }

      /**
       * Panel editor: check requirements to fill the text box, then freely edit
       * the combined text. On generate/refresh the full text is sent verbatim.
       */
      function RequirementPicker({ reqs, selectedIds, text, onToggle, onTextChange, t }) {
        return h('div', { className: 'dsh-powerup-req-picker' },
          reqs.length === 0
            ? h('p', { className: 'dsh-powerup-progress-empty' }, t('progress.reqEmpty'))
            : reqs.map((r) => h('label', { key: r.id, className: 'dsh-powerup-req-option' },
              h('input', { type: 'checkbox', checked: selectedIds.includes(r.id), onChange: () => onToggle(r.id) }),
              h('span', null, r.title || (r.text.slice(0, 50) + (r.text.length > 50 ? '…' : ''))),
            )),
          h('textarea', {
            className: 'dsh-powerup-prompt-input dsh-powerup-prompt-textarea dsh-powerup-req-textarea',
            value: text ?? '', placeholder: t('progress.reqEditPlaceholder'),
            onChange: (event) => onTextChange(event.target.value),
          }),
        );
      }

      /** POST to the progress route; returns the parsed body. */
      async function progressRequest(sessionId, action, extra = {}) {
        const response = await fetch(PROGRESS_API, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessionId, action, ...extra }),
        });
        const body = await response.json();
        if (!body?.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
        return body;
      }

