      // ------------------------------------------------------------------
      // Sidebar page
      // ------------------------------------------------------------------
      /**
       * A feature card's full detail modal: icon + title + full description,
       * and the "how to use" tutorial. Description and tutorial are the only
       * two sections: fold-away sub-options (the "More" settings) are never
       * duplicated here — they live under the card's More button instead.
       */
      function FeatureDetailModal({ card, t, onClose }) {
        const [closing, setClosing] = useState(false);
        const requestClose = () => {
          if (closing) return;
          setClosing(true);
          setTimeout(() => {
            try { onClose(); } catch { /* parent owns unmount */ }
          }, 140);
        };
        useEffect(() => {
          const onKey = (event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              requestClose();
            }
          };
          document.addEventListener('keydown', onKey, true);
          return () => document.removeEventListener('keydown', onKey, true);
        }, [closing]);
        const Icon = card.iconComp;
        const howParts = Array.isArray(card.howParts)
          ? card.howParts.filter((part) => typeof part === 'string' && part !== '')
          : [];
        const howText = card.howKey !== undefined ? t(card.howKey) : '';
        const steps = howParts.length > 0 ? howParts : (howText !== '' ? [howText] : []);
        return renderInBody(h('div', {
          className: 'dsh-powerup-prompt-modal-mask' + (closing ? ' is-closing' : ''),
          role: 'presentation',
          onPointerDown: (event) => {
            if (event.target === event.currentTarget) requestClose();
          },
        },
          h('div', {
            className: 'dsh-powerup-detail-modal' + (closing ? ' is-closing' : ''),
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t(card.titleKey),
          },
            h('div', { className: 'dsh-powerup-prompt-modal-head' },
              h('div', { className: 'dsh-powerup-detail-modal-title' },
                h('span', { className: 'dsh-powerup-detail-modal-icon' }, h(Icon, { size: 18 })),
                h('span', null, t(card.titleKey)),
              ),
              h('button', {
                type: 'button',
                className: 'dsh-powerup-prompt-modal-close',
                'aria-label': t('prompts.cancel'),
                onClick: requestClose,
              }, '\u00d7'),
            ),
            h('div', { className: 'dsh-powerup-prompt-modal-body' },
              card.descKey !== undefined
                ? h('section', { className: 'dsh-powerup-detail-section' },
                  h('h3', { className: 'dsh-powerup-detail-section-title' }, t('page.sectionDesc')),
                  h('p', { className: 'dsh-powerup-detail-modal-desc' }, t(card.descKey)),
                )
                : null,
              (steps.length > 0 || card.modalExtra !== undefined && card.modalExtra !== null)
                ? h('section', { className: 'dsh-powerup-detail-section' },
                  h('h3', { className: 'dsh-powerup-detail-section-title' }, t('page.sectionHow')),
                  steps.length === 1
                    ? h('p', { className: 'dsh-powerup-card-how' }, steps[0])
                    : h('ol', { className: 'dsh-powerup-steps' },
                      steps.map((step, index) => h('li', { key: index, className: 'dsh-powerup-step' },
                        h('span', { className: 'dsh-powerup-step-num' }, String(index + 1)),
                        h('span', null, step),
                      )),
                    ),
                  card.modalExtra ?? null,
                )
                : null,
            ),
          ),
        ));
      }

      function PowerUpPage({ ctx }) {
        const settings = useSettings();
        const [, forceLocale] = useState(0);
        const [tab, setTab] = useState('features');
        const [expandedCards, setExpandedCards] = useState(() => new Set());
        const [detailCard, setDetailCard] = useState(null);
        useEffect(() => {
          const locale = ctx.get('locale');
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined;
          return locale.subscribe(() => forceLocale((value) => value + 1));
        }, [ctx]);
        useEffect(() => {
          if (promptUi.pendingCreateAt !== 0) setTab('prompts');
          return subscribePromptsTab(() => setTab('prompts'));
        }, []);
        useEffect(() => {
          if (settings.workspacePrompts === false && tab === 'prompts') setTab('features');
          if (settings.contentRendering === false && tab === 'mask') setTab('features');
        }, [settings.workspacePrompts, settings.contentRendering, tab]);
        const t = (key, params) => translateCurrent(key, params);
        const actions = [
          { id: 'copy', icon: CopyIcon, name: t('action.copy'), hint: t('action.copyHint') },
          { id: 'quote', icon: QuoteIcon, name: t('action.quote'), hint: t('action.quoteHint') },
          { id: 'insert', icon: ComposerIcon, name: t('action.insert'), hint: t('action.insertHint') },
          { id: 'inspect', icon: InspectIcon, name: t('action.inspect'), hint: t('action.inspectHint') },
          { id: 'fork', icon: ForkIcon, name: t('action.fork'), hint: t('action.forkHint') },
          { id: 'stepref', icon: TagIcon, name: t('action.stepRef'), hint: t('action.stepRefHint') },
          { id: 'export', icon: ExportIcon, name: t('action.export'), hint: t('action.exportHint') },
        ];

        /** A host-styled toggle button shared by every feature card. */
        const toggle = (key, label) => {
          const checked = settings[key] !== false;
          return h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': checked ? 'true' : 'false',
            'aria-label': label,
            className: 'dsh-powerup-switch',
            onClick: () => setSettings({ [key]: !checked }),
          },
            h('span', { className: 'dsh-powerup-switch-track' },
              h('span', { className: 'dsh-powerup-switch-thumb' }),
            ),
          );
        };

        /**
         * One uniform feature card: icon + title + a one-line brief with a
         * link-styled fold/unfold "More" button (line chevron, no rotation),
         * then a Details link and the enable switch on its right (all
         * aligned with each other). Sub-options (the "More" settings) never
         * enter the detail modal.
         * opts: { descKey, howKey, howParts, detail, modalExtra }
         */
        const featureCard = (key, iconComp, titleKey, briefKey, opts = {}) => {
          const { howKey, howParts, detail, descKey, modalExtra } = opts;
          const hasSub = detail !== undefined && detail !== null;
          const expanded = expandedCards.has(key);
          const toggleExpanded = () => {
            const next = new Set(expandedCards);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            setExpandedCards(next);
          };
          const hasDetail = descKey !== undefined || howKey !== undefined || Array.isArray(howParts);
          const openDetail = () => setDetailCard({ key, iconComp, titleKey, descKey, howKey, howParts, modalExtra });
          return h('section', {
            key,
            className: 'dsh-powerup-card' + (settings[key] === false ? ' is-off' : ''),
          },
            h('div', { className: 'dsh-powerup-card-head' },
              h('div', { className: 'dsh-powerup-card-icon' }, h(iconComp, { size: 18 })),
              h('div', { className: 'dsh-powerup-card-copy' },
                h('h2', null, t(titleKey)),
                h('div', { className: 'dsh-powerup-card-brief-row' },
                  h('p', null, t(briefKey)),
                  hasSub
                    ? h('button', {
                      type: 'button',
                      className: 'dsh-powerup-more-link' + (expanded ? ' on' : ''),
                      'aria-expanded': expanded ? 'true' : 'false',
                      onClick: toggleExpanded,
                    },
                      h('span', { className: 'dsh-powerup-fold-line', 'aria-hidden': 'true' },
                        h(ChevronDownIcon, { size: 12 })),
                      t(expanded ? 'page.collapse' : 'page.more'))
                    : null,
                  hasDetail
                    ? h('button', {
                      type: 'button',
                      className: 'dsh-powerup-detail-link',
                      onClick: openDetail,
                    }, t('page.details'))
                    : null,
                  toggle(key, t(titleKey)),
                ),
              ),
            ),
            hasSub && expanded
              ? h('div', { className: 'dsh-powerup-card-body' }, detail)
              : null,
          );
        };

        /** A label/hint sub-row inside a card (for secondary options). */
        const settingRow = (key, checked, label, hint) => h('div', { key, className: 'dsh-powerup-setting' },
          h('div', { className: 'dsh-powerup-setting-copy' },
            h('span', { className: 'dsh-powerup-setting-label' }, label),
            h('span', { className: 'dsh-powerup-setting-hint' }, hint),
          ),
          toggle(key, label),
        );

        /** A numeric sub-row inside a card (clamped, persisted on change). */
        const numberRow = (key, value, label, hint, min = 0, max = 300) => h('div', { key, className: 'dsh-powerup-setting' },
          h('div', { className: 'dsh-powerup-setting-copy' },
            h('span', { className: 'dsh-powerup-setting-label' }, label),
            h('span', { className: 'dsh-powerup-setting-hint' }, hint),
          ),
          h('input', {
            type: 'number',
            className: 'dsh-powerup-number-input',
            min, max, step: 1,
            value: value,
            'aria-label': label,
            onChange: (event) => {
              const parsed = Number(event.target.value);
              const next = Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.floor(parsed))) : min;
              setSettings({ [key]: next });
            },
          }),
        );

        /**
         * A sub-row with a small segmented control instead of a switch, for
         * options with a handful of named modes.
         * opts: { key, value, label, hint, options: [{ value, label }] }
         */
        const segmentedRow = (key, value, label, hint, options) => h('div', { key, className: 'dsh-powerup-setting' },
          h('div', { className: 'dsh-powerup-setting-copy' },
            h('span', { className: 'dsh-powerup-setting-label' }, label),
            h('span', { className: 'dsh-powerup-setting-hint' }, hint),
          ),
          h('div', {
            className: 'dsh-powerup-segment',
            role: 'group',
            'aria-label': label,
          }, options.map((option) => h('button', {
            key: option.value,
            type: 'button',
            className: 'dsh-powerup-segment-option' + (option.value === value ? ' on' : ''),
            'aria-pressed': option.value === value ? 'true' : 'false',
            onClick: () => setSettings({ [key]: option.value }),
          }, option.label))),
        );

        const actionsDetail = h('div', { className: 'dsh-powerup-card-detail' },
          h('h3', { className: 'dsh-powerup-section-title' }, t('page.actions')),
          h('ul', { className: 'dsh-powerup-actions' },
            actions.map((action) => h('li', { key: action.id, className: 'dsh-powerup-action' },
              h('span', { className: 'dsh-powerup-action-icon' }, h(action.icon, { size: 15 })),
              h('span', { className: 'dsh-powerup-action-copy' },
                h('span', { className: 'dsh-powerup-action-name' }, action.name),
                h('span', { className: 'dsh-powerup-action-hint' }, action.hint),
              ),
            )),
          ),
        );

        const oneClickDetail = h('div', { className: 'dsh-powerup-card-detail' },
          settingRow('oneClickEnable', settings.oneClickEnable !== false, t('page.oneClickEnable'), t('page.oneClickEnableHint')),
          settingRow('oneClickRestart', settings.oneClickRestart !== false, t('page.oneClickRestart'), t('page.oneClickRestartHint')),
        );

        const tabs = h('div', { className: 'dsh-powerup-tabs', role: 'tablist' },
          h('button', {
            type: 'button',
            role: 'tab',
            'aria-selected': tab === 'features' ? 'true' : 'false',
            className: 'dsh-powerup-tab' + (tab === 'features' ? ' on' : ''),
            onClick: () => setTab('features'),
          }, t('prompts.tabFeatures')),
          settings.contentRendering !== false
            ? h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': tab === 'mask' ? 'true' : 'false',
              className: 'dsh-powerup-tab' + (tab === 'mask' ? ' on' : ''),
              onClick: () => setTab('mask'),
            }, t('mask.tab'))
            : null,
          settings.workspacePrompts !== false
            ? h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': tab === 'prompts' ? 'true' : 'false',
              className: 'dsh-powerup-tab' + (tab === 'prompts' ? ' on' : ''),
              onClick: () => setTab('prompts'),
            }, t('prompts.tabManage'))
            : null,
          settings.taskProgress !== false
            ? h('button', {
              type: 'button',
              role: 'tab',
              'aria-selected': tab === 'requirements' ? 'true' : 'false',
              className: 'dsh-powerup-tab' + (tab === 'requirements' ? ' on' : ''),
              onClick: () => setTab('requirements'),
            }, t('progress.tabRequirements'))
            : null,
        );

        const featuresContent = h('div', null,
          featureCard('contextMenu', PowerUpLineIcon, 'page.featureTitle', 'page.featureBrief', {
            descKey: 'page.featureDesc',
            howParts: [t('page.featureHow1'), t('page.featureHow2'), t('page.featureHow3')],
            modalExtra: actionsDetail,
          }),
          featureCard('themeToggle', QuickIcon, 'page.themeTitle', 'page.themeBrief', {
            descKey: 'page.themeDesc',
            howKey: 'page.themeHow',
            detail: settingRow('themeToggleSystem', settings.themeToggleSystem === true,
              t('page.themeSystemLabel'), t('page.themeSystemHint')),
          }),
          featureCard('launcher', LauncherIcon, 'page.launcherTitle', 'page.launcherBrief', {
            descKey: 'page.launcherDesc',
            detail: h('div', { className: 'dsh-powerup-card-detail' },
              settingRow('launcherContextMenu', settings.launcherContextMenu === true,
                t('launcher.contextMenuLabel'), t('launcher.contextMenuHint')),
              settingRow('launcherMenuInstall', settings.launcherMenuInstall === true,
                t('launcher.menuInstallLabel'), t('launcher.menuInstallEntryHint')),
            ),
          }),
          featureCard('sessionSwitch', QuickIcon, 'page.sessionSwitchTitle', 'page.sessionSwitchBrief', { howKey: 'page.sessionSwitchHow', descKey: 'page.sessionSwitchDesc' }),
          featureCard('locateSession', LocateIcon, 'page.locateTitle', 'page.locateBrief', { howKey: 'page.locateHow', descKey: 'page.locateDesc' }),
          featureCard('scrollToTop', ScrollTopIcon, 'page.scrollToTopTitle', 'page.scrollToTopBrief', { howKey: 'page.scrollToTopHow', descKey: 'page.scrollToTopDesc' }),
          featureCard('contentRendering', PowerUpLineIcon, 'page.renderingTitle', 'page.renderingBrief', { howKey: 'page.renderingHow', descKey: 'page.renderingDesc' }),
          featureCard('dualSend', LauncherIcon, 'page.dualSendTitle', 'page.dualSendBrief', { howKey: 'page.dualSendHow', descKey: 'page.dualSendDesc' }),
          featureCard('quickReplies', TagIcon, 'page.quickRepliesTitle', 'page.quickRepliesBrief', {
            howKey: 'page.quickRepliesHow',
            descKey: 'page.quickRepliesDesc',
            detail: h('div', { className: 'dsh-powerup-card-detail' },
              segmentedRow(
                'quickRepliesMode',
                settings.quickRepliesMode === 'text' ? 'text' : 'tool',
                t('page.quickRepliesMode'),
                t(settings.quickRepliesMode === 'text' ? 'page.quickRepliesModeTextHint' : 'page.quickRepliesModeToolHint'),
                [
                  { value: 'tool', label: t('page.quickRepliesModeTool') },
                  { value: 'text', label: t('page.quickRepliesModeText') },
                ],
              ),
            ),
          }),
          featureCard('taskProgress', ProgressIcon, 'page.taskProgressTitle', 'page.taskProgressBrief', {
            howKey: 'page.taskProgressHow',
            descKey: 'page.taskProgressDesc',
            detail: h('div', { className: 'dsh-powerup-card-detail' },
              numberRow('taskProgressCooldown', settings.taskProgressCooldown, t('page.taskProgressCooldown'), t('page.taskProgressCooldownHint')),
            ),
          }),
          featureCard('directAsk', TagIcon, 'page.directAskTitle', 'page.directAskBrief', {
            howKey: 'page.directAskHow',
            descKey: 'page.directAskDesc',
            detail: h('div', { className: 'dsh-powerup-card-detail' },
              settingRow('directAsk', settings.directAsk !== false, t('page.directAskToggle'), t('page.directAskToggleHint')),
              settingRow('directAskAutoTitle', settings.directAskAutoTitle === true, t('page.directAskAutoTitle'), t('page.directAskAutoTitleHint')),
              numberRow('directAskHistoryLimit', settings.directAskHistoryLimit, t('page.directAskHistoryLimit'), t('page.directAskHistoryLimitHint'), 1, 500),
              numberRow('directAskTurnsLimit', settings.directAskTurnsLimit, t('page.directAskTurnsLimit'), t('page.directAskTurnsLimitHint'), 1, 2000),
            ),
          }),
          featureCard('workspacePrompts', TagIcon, 'page.promptsTitle', 'page.promptsBrief', { howKey: 'page.promptsHow', descKey: 'page.promptsDesc' }),
          featureCard('jobStop', StopIcon, 'page.jobStopTitle', 'page.jobStopBrief', { howKey: 'page.jobStopHow', descKey: 'page.jobStopDesc' }),
          featureCard('update', UpdateIcon, 'page.updateTitle', 'page.updateBrief', { howKey: 'page.updateHow', descKey: 'page.updateDesc', detail: oneClickDetail }),
        );

        return h('div', { className: 'dsh-powerup-page' },
          h('div', { className: 'dsh-powerup-shell' },
            h('header', { className: 'dsh-powerup-hero' },
              h('div', { className: 'dsh-powerup-hero-art' }, h(BrandMark, { size: 64 })),
              h('div', { className: 'dsh-powerup-hero-copy' },
                h('h1', null, t('page.title')),
                h('p', null, t('page.subtitle')),
              ),
            ),
            tabs,
            tab === 'mask' && settings.contentRendering !== false
              ? h(MaskRuleEditor, { scope: 'global', t })
              : tab === 'prompts' && settings.workspacePrompts !== false
                ? h(PromptManager, { ctx })
                : tab === 'requirements' && settings.taskProgress !== false
                  ? h(RequirementManager, { ctx })
                  : featuresContent,
            h('footer', { className: 'dsh-powerup-foot' },
              h('span', null, format(t('page.footer'), { version: VERSION })),
              h('span', { className: 'dsh-powerup-dot' }),
              h('span', null, t('page.localOnly')),
            ),
          ),
          detailCard !== null
            ? h(FeatureDetailModal, {
              card: detailCard,
              t,
              onClose: () => setDetailCard(null),
            })
            : null,
        );
      }
