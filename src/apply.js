      // ------------------------------------------------------------------
      // Plugin body: one registry drives every slot registration.
      //
      // To add a feature: create src/features/<name>/, then add ONE entry to
      // REGISTRY below (plus its exports in prelude/90-exports.js when tests
      // need them). Registration order in REGISTRY is also install order.
      // ------------------------------------------------------------------
      /** Install steps that run before any slot registration. */
      const PREINSTALL = [
        { label: 'dsh-powerup: client context', run(ctx) {
          ctxRef.current = ctx;
          ctx.effect(() => () => {
            if (ctxRef.current === ctx) ctxRef.current = null;
          }, 'dsh-powerup: client context');
        } },
        { label: 'dsh-powerup: locale', run: bindLocale },
        { label: 'dsh-powerup: styles', run: installStyles },
        // Adopt the shared settings document first, then align the Host's
        // prompt registration with the value that document holds. The cache
        // painted already; this is the authority arriving.
        { label: 'dsh-powerup: settings', run: () => {
          watchSettingsFocus();
          void loadSettings().then(() => {
            syncQuickRepliesEnabled(settingsValue.quickReplies);
          });
        } },
        { label: 'dsh-powerup: launcher', run: installLauncher },
        { label: 'dsh-powerup: session switcher', run: installSessionSwitcher },
        { label: 'dsh-powerup: locate session', run: installLocateSession },
        { label: 'dsh-powerup: scroll to top', run: installScrollToTop },
        { label: 'dsh-powerup: theme toggle', run: installThemeToggle },
        { label: 'dsh-powerup: page refresh', run: installPageRefresh },
        { label: 'dsh-powerup: reply mask', run: installReplyMask },
      ];

      /**
       * Every slot Power-Up registers, in one table. Shape:
       *   slot      — the host slot name
       *   options   — the entry options (id/order/label/key)
       *   component — React component receiving (props) or a factory (ctx)
       *   label     — effect label used in logs and disposal
       *   inject    — optional nested-inject service(s); the entry mounts in a
       *               child scope that observes the service instead of the
       *               root scope, so a late-provided service still registers.
       *   forward   — optional list of standard slot props (useWorkspaces,
       *               useMobile, useDocumentPortal) to pass through explicitly.
       */
      const REGISTRY = [
        {
          slot: 'sidebar.panellist',
          options: { id: 'powerup', order: 30, label: () => translateCurrent('panel.title') },
          component: (props) => h(PowerUpLineIcon, { size: props?.size ?? 16 }),
          label: 'dsh-powerup: sidebar entry',
        },
        {
          slot: 'main',
          options: { key: 'powerup' },
          component: (props, ctx) => h(PowerUpPage, { ctx }),
          label: 'dsh-powerup: main page',
        },
        {
          slot: 'shell.overlay',
          options: { id: 'powerup-context-menu', order: 55 },
          component: (props, ctx) => h(PowerUpOverlay, { ctx }),
          label: 'dsh-powerup: context menu',
        },
        {
          slot: 'conversation.session.header.utilities',
          options: { id: 'powerup-bridge', order: 50 },
          component: PowerUpBridge,
          label: 'dsh-powerup: session bridge',
        },
        {
          slot: 'conversation.session.header.utilities',
          options: { id: 'powerup-progress', order: 52 },
          component: (props) => h(ProgressControl, {
            sessionId: props?.sessionId,
            // The header utilities slot provides useWorkspaces as a standard
            // scoped hook; forward it so the requirement modal can resolve the
            // owning workspace (ctx.get('workspaces').list is Host-only).
            useWorkspaces: props?.useWorkspaces,
            // DSH 0.2.3 standard hooks, forwarded to the host ModelSelect we
            // render inside the panel. Without them the slot entry crashes and
            // this very button disappears once the panel is opened.
            useMobile: props?.useMobile,
            useDocumentPortal: props?.useDocumentPortal,
          }),
          label: 'dsh-powerup: task progress',
        },
        {
          slot: 'conversation.hero.options',
          options: { id: 'powerup-prompts', order: 60 },
          component: HeroPromptsControl,
          label: 'dsh-powerup: prompt picker',
        },
        // Session-scope composer controls. These receive sessionId/useInput/
        // inputActions from the host's conversation slot wiring; the t() locale
        // seat is provided by the slot, so we wrap to use the plugin dictionary.
        {
          slot: 'conversation.input.right',
          options: { id: 'powerup-dual-send', order: 80 },
          component: (props, ctx) => h(DualSendButtons, {
            ...props,
            ctx,
            t: (key, params) => translateCurrent(key, params),
          }),
          label: 'dsh-powerup: dual send buttons',
        },
        {
          slot: 'conversation.input.right',
          options: { id: 'powerup-direct-ask', order: 82 },
          component: (props, ctx) => h(DirectAskButton, {
            ...props,
            ctx,
            t: (key, params) => translateCurrent(key, params),
          }),
          label: 'dsh-powerup: direct ask',
        },
        {
          slot: 'conversation.input.right',
          options: { id: 'powerup-quick-replies', order: 84 },
          component: (props, ctx) => h(QuickReplies, {
            ...props,
            ctx,
            t: (key, params) => translateCurrent(key, params),
          }),
          label: 'dsh-powerup: quick replies',
        },
        // The show/hide button for the raw option block, in the assistant
        // action row (copy / like / branch) of the reply that carries it.
        {
          slot: 'conversation.chat.assistant-actions',
          options: { id: 'powerup-quick-replies-source', order: 30 },
          component: (props) => h(QuickReplySourceToggle, {
            sessionId: props?.sessionId,
            messageId: props?.messageId,
            t: (key, params) => translateCurrent(key, params),
          }),
          label: 'dsh-powerup: quick reply source toggle',
        },
        // In an ongoing session, place the prompt picker in the bottom tool row
        // just after the host's permission / plan dropdowns; its popover opens
        // upward so it is not clipped by the screen bottom.
        {
          slot: 'conversation.input.left',
          options: { id: 'powerup-prompts-composer', order: 10 },
          component: ComposerPromptsControl,
          label: 'dsh-powerup: composer prompt picker',
        },
        // Per-workspace Power-Up settings as a Conversation View tab, ordered
        // after the host's Trajectory view (order 10).
        {
          slot: 'conversation.view',
          options: { id: 'powerup-settings', order: 20, label: () => translateCurrent('mask.viewTabLabel') },
          component: (props, ctx) => h(WorkspaceSettingsView, { ...props, ctx }),
          label: 'dsh-powerup: workspace settings view',
        },
        // The update control drives the built-in plugin manager through its
        // `remote.pluginManager` namespace. Register it in a nested inject scope
        // so a late-provided service is observed instead of sampled once.
        {
          slot: 'shell.overlay',
          options: { id: 'powerup-plugin-update', order: 56 },
          component: (scope) => h(PluginUpdateOverlay, { manager: scope.get('remote.pluginManager'), remote: scope.get('remote'), ctx: scope }),
          label: 'dsh-powerup: plugin update',
          inject: ['remote.pluginManager'],
        },
        // The stop-reason popover reads the Client jobs snapshot while the
        // built-in jobs panel owns the stop buttons. Wait for the jobs service
        // in a nested inject scope so a late-provided service still registers.
        {
          slot: 'shell.overlay',
          options: { id: 'powerup-job-stop', order: 57 },
          component: (scope) => h(JobStopOverlay, { jobs: scope.get('jobs'), ctx: scope }),
          label: 'dsh-powerup: job stop reason',
          inject: ['jobs'],
        },
      ];

      function apply(ctx) {
        for (const step of PREINSTALL) {
          try {
            step.run(ctx);
          } catch (error) {
            console.warn(`[dsh-powerup] ${step.label} failed:`, error?.message ?? error);
          }
        }

        const slots = ctx.get('slots');
        if (slots === undefined || typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          console.warn('[dsh-powerup] slots service missing; Power-Up UI disabled');
          return;
        }

        const register = (slot, options, component, label) => {
          try {
            ctx.effect(
              () => slots.inject(slot, () => slots.register({ name: slot, ...options }, (props) => component(props, ctx))),
              label,
            );
          } catch (error) {
            console.warn(`[dsh-powerup] could not register ${slot}:`, error?.message ?? error);
          }
        };

        for (const entry of REGISTRY) {
          if (entry.inject !== undefined) {
            // Nested inject scope: observe the listed services instead of
            // sampling them once from the root scope.
            if (typeof ctx.inject !== 'function') {
              console.warn(`[dsh-powerup] ctx.inject missing; ${entry.label} skipped`);
              continue;
            }
            try {
              ctx.inject(entry.inject, (scope) => {
                const missing = entry.inject.some((name) => scope.get(name) === undefined);
                if (missing || typeof scope.get('slots')?.register !== 'function') return;
                scope.effect(
                  () => scope.get('slots').inject(entry.slot, () => scope.get('slots').register(
                    { name: entry.slot, ...entry.options },
                    (props) => entry.component(scope),
                  )),
                  entry.label,
                );
              });
            } catch (error) {
              console.warn(`[dsh-powerup] ${entry.label} registration failed:`, error?.message ?? error);
            }
            continue;
          }
          register(entry.slot, entry.options, entry.component, entry.label);
        }
      }
