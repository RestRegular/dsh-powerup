      // ------------------------------------------------------------------
      // Prompt management tab (dsh-memory-style cards)
      // ------------------------------------------------------------------
      /**
       * Custom workspace picker: a host-styled trigger with a portaled option
       * list, so the settings page does not use the browser's native select.
       */
      function WorkspaceSelect({ value, options, onChange, t }) {
        const [open, setOpen] = useState(false);
        const anchorRef = useRef(null);
        const menuRef = useRef(null);
        const [, forceTick] = useState(0);
        const current = options.find((option) => option.value === value) ?? options[0];
        const label = current?.label ?? t('prompts.anyWorkspace');

        const place = () => {
          const menu = menuRef.current;
          const anchor = anchorRef.current;
          if (menu === null || menu === undefined || anchor === null || anchor === undefined) return;
          try {
            const pos = popoverPlacement(anchor, Math.max(anchor.getBoundingClientRect().width, 180), 320);
            menu.style.width = pos.width + 'px';
            menu.style.maxHeight = pos.maxHeight + 'px';
            menu.style.left = pos.left + 'px';
            if (typeof pos.bottom === 'number') {
              menu.style.bottom = pos.bottom + 'px';
              menu.style.top = 'auto';
            } else {
              menu.style.top = typeof pos.top === 'number' ? pos.top + 'px' : '0px';
              menu.style.bottom = 'auto';
            }
          } catch {
            /* The menu still renders at its default position. */
          }
        };
        useEffect(() => {
          if (!open) return undefined;
          place();
          const onOutside = (event) => {
            if (menuRef.current?.contains?.(event.target)) return;
            if (anchorRef.current?.contains?.(event.target)) return;
            setOpen(false);
          };
          const onKey = (event) => {
            if (event.key === 'Escape') setOpen(false);
          };
          const onScroll = () => place();
          document.addEventListener('pointerdown', onOutside, true);
          document.addEventListener('keydown', onKey, true);
          window.addEventListener?.('resize', onScroll, true);
          window.addEventListener?.('scroll', onScroll, true);
          return () => {
            document.removeEventListener('pointerdown', onOutside, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener?.('resize', onScroll, true);
            window.removeEventListener?.('scroll', onScroll, true);
          };
        }, [open]);
        useEffect(() => () => forceTick(0), []);

        return h('div', { className: 'dsh-powerup-ws-select' },
          h('button', {
            type: 'button',
            ref: anchorRef,
            className: 'dsh-powerup-ws-trigger',
            'aria-haspopup': 'listbox',
            'aria-expanded': open ? 'true' : 'false',
            onClick: (event) => {
              event.preventDefault();
              event.stopPropagation();
              setOpen((v) => !v);
            },
          },
            h('span', { className: 'dsh-powerup-ws-value' }, label),
            h('span', { className: 'dsh-powerup-ws-chevron', 'aria-hidden': 'true' },
              h('svg', { width: 10, height: 10, viewBox: '0 0 16 16', fill: 'none' },
                h('path', { d: 'm4 6 4 4 4-4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }),
              ),
            ),
          ),
          open
            ? renderInBody(h('div', {
              ref: menuRef,
              className: 'dsh-powerup-ws-menu',
              role: 'listbox',
              'data-powerup-ws-menu': '',
            }, options.map((option) => h('button', {
              type: 'button',
              key: option.value,
              className: 'dsh-powerup-ws-option',
              role: 'option',
              'aria-selected': option.value === value ? 'true' : 'false',
              onClick: (event) => {
                event.preventDefault();
                event.stopPropagation();
                onChange(option.value);
                setOpen(false);
              },
            },
              h('span', { className: 'dsh-powerup-ws-option-check', 'aria-hidden': 'true' },
                option.value === value ? h(CheckIcon, { size: 12 }) : null),
              h('span', { className: 'dsh-powerup-ws-option-label' }, option.label),
              option.hint ? h('span', { className: 'dsh-powerup-ws-option-hint' }, option.hint) : null,
            ))))
            : null,
        );
      }

      /**
       * Shared editor for a list of mask rules. `scope` is 'global' or
       * 'workspace'; writes go through the matching store functions.
       */
      function MaskRuleEditor({ scope, t, workspaceId }) {
        const rules = useMaskRules();
        const ws = typeof workspaceId === 'string' ? workspaceId : maskRulesWorkspace;
        const visible = rules.filter((rule) => {
          const ruleScope = rule.scope || 'global';
          if (ruleScope !== scope) return false;
          return scope === 'workspace' ? (rule.workspaceId ?? '') === ws : true;
        });
        const commit = (next) => {
          if (scope === 'workspace') writeWorkspaceMaskRules(next, ws);
          else writeGlobalMaskRules(next);
        };
        const update = (id, patch) => {
          commit(visible.map((rule) => (rule.id === id ? { ...rule, ...patch } : rule)));
        };
        const remove = (id) => {
          commit(visible.filter((rule) => rule.id !== id));
        };
        const add = () => {
          commit([...visible, { id: newId(), pattern: '', replacement: '', enabled: true, scope, workspaceId: scope === 'workspace' ? ws : '' }]);
        };
        const title = scope === 'workspace' ? t('mask.workspaceTitle') : t('mask.globalTitle');
        return h('div', { className: 'dsh-powerup-mask-editor' },
          h('h3', { className: 'dsh-powerup-section-title' }, title),
          h('p', { className: 'dsh-powerup-card-desc' }, t('mask.hint')),
          ...visible.map((rule) => {
            let invalid = false;
            if (rule.pattern !== '' && rule.regex !== false) {
              try { new RegExp(rule.pattern, 'gums'); } catch { invalid = true; }
            }
            return h('div', { key: rule.id, className: 'dsh-powerup-mask-row' },
              h('div', { className: 'dsh-powerup-mask-replacement' },
                h('input', {
                  type: 'text',
                  className: 'dsh-powerup-mask-input' + (invalid ? ' invalid' : ''),
                  value: rule.pattern,
                  placeholder: t('mask.patternPlaceholder'),
                  'aria-label': t('mask.pattern'),
                  title: invalid ? t('mask.invalid') : t('mask.pattern'),
                  onChange: (event) => update(rule.id, { pattern: event.target.value }),
                }),
                h('button', {
                  type: 'button',
                  role: 'switch',
                  'aria-checked': rule.regex !== false ? 'true' : 'false',
                  className: 'dsh-powerup-mask-default' + (rule.regex !== false ? ' on' : ''),
                  title: t('mask.regexHint'),
                  'aria-label': t('mask.regexHint'),
                  onClick: () => update(rule.id, { regex: rule.regex === false }),
                }, t('mask.regex')),
              ),
              h('div', { className: 'dsh-powerup-mask-replacement' },
                h('input', {
                  type: 'text',
                  className: 'dsh-powerup-mask-input',
                  value: rule.replacement,
                  placeholder: t('mask.replacementPlaceholder'),
                  'aria-label': t('mask.replacement'),
                  onChange: (event) => update(rule.id, { replacement: event.target.value }),
                }),
                h('button', {
                  type: 'button',
                  className: 'dsh-powerup-mask-default',
                  title: t('mask.useDefaultHint'),
                  'aria-label': t('mask.useDefaultHint'),
                  onClick: () => update(rule.id, { replacement: MASK_PLACEHOLDER }),
                }, t('mask.useDefault')),
              ),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': rule.enabled ? 'true' : 'false',
                className: 'dsh-powerup-switch',
                onClick: () => update(rule.id, { enabled: !rule.enabled }),
              }, invalid ? t('mask.invalid') : (rule.enabled ? t('page.enabled') : t('page.disabled'))),
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-new',
                onClick: () => remove(rule.id),
              }, t('mask.delete')),
            );
          }),
          visible.length === 0 ? h('p', { className: 'dsh-powerup-mask-empty' }, t('mask.empty')) : null,
          h('button', {
            type: 'button',
            className: 'dsh-powerup-prompt-new',
            onClick: add,
          }, t('mask.add')),
        );
      }

      function useMaskRules() {
        const [revision, setRevision] = useState(0);
        useEffect(() => subscribeMaskRules(() => setRevision((v) => v + 1)), []);
        useEffect(() => { void loadWorkspaceMaskRules(); }, []);
        void revision;
        return [...globalMaskRules, ...allWorkspaceMaskRules];
      }

