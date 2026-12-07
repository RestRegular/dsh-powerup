       * the dialog that removes the old version, installs the selected one
       * through the same `pluginManager` Remote the Add plugin dialog uses,
       * asks about enabling, and offers to restart DSH.
       */
      function PluginUpdateOverlay({ manager, remote, ctx }) {
        const settings = useSettings();
        const [view, setView] = useState(null);
        const [localeTick, forceLocale] = useState(0);
        const [pending, setPending] = useState(() => readPendingRestarts());
        /** Open app-level confirmation: null, 'restart' or 'close'. */
        const [appAsk, setAppAsk] = useState(null);
        const [appCapability, setAppCapability] = useState(null);
        const [appBusy, setAppBusy] = useState(false);
        const [appError, setAppError] = useState(null);
        /** Running tasks reported by the Host for the app action dialog. */
        const [appTasks, setAppTasks] = useState([]);
        /** Checkbox: force-stopped tasks are resumed on next launch. */
        const [appResume, setAppResume] = useState(true);
        /** Optional custom continuation prompt. */
        const [appResumePrompt, setAppResumePrompt] = useState('');
        const tokenRef = useRef(null);
        const abortRef = useRef(null);
        const buttonsRef = useRef(new Set());
        const inputRef = useRef(null);
        const versionRef = useRef(null);
        const versionPanelRef = useRef(null);
        const registryRef = useRef(null);
        const registryPanelRef = useRef(null);
        const versionSeq = useRef(0);
        const specSeq = useRef(0);
        /** The newest view, readable from callbacks that must not re-bind. */
        const viewRef = useRef(null);
        viewRef.current = view;
        /** Read a spec's versions from the newest closure (used by openInstallNew). */
        const loadSpecVersionsRef = useRef(async () => {});
        const openRestartRef = useRef(() => {});
        const recordRef = useRef(() => {});
        const tRef = useRef((key, params) => translateCurrent(key, params));
        tRef.current = (key, params) => translateCurrent(key, params);

        useEffect(() => {
          const locale = ctx?.get?.('locale');
          if (locale === undefined || typeof locale.subscribe !== 'function') return undefined;
          return locale.subscribe(() => forceLocale((value) => value + 1));
        }, []);

        /** Merge a patch into the open dialog only while its token is current. */
        const patch = useCallback((token, next) => {
          setView((current) => {
            if (current === null || tokenRef.current !== token) return current;
            return { ...current, ...(typeof next === 'function' ? next(current) : next) };
          });
        }, []);

        const close = useCallback(() => {
          const current = view;
          if (current !== null && (current.phase === 'working' || current.phase === 'self-updating' || current.phase === 'restarting' || current.enabling === true)) return;
          tokenRef.current = null;
          try {
            abortRef.current?.abort?.();
          } catch {
            /* ignore */
          }
          abortRef.current = null;
          setView(null);
        }, [view]);

        /** Dismiss both floating panels without touching the dialog. */
        const closePopovers = useCallback(() => {
          setView((current) => current === null ? current : {
            ...current,
            listOpen: false,
            listPopover: null,
            registryOpen: false,
            registryPopover: null,
          });
        }, []);

        /**
         * Open the dialog in "install a new plugin" mode: a spec input first
         * (name, name@version, or any install spec), then the shared
         * inspect→install→enable flow. Opened from the launcher action menu.
         */
        const openInstallNew = useCallback(() => {
          const token = {};
          tokenRef.current = token;
          try {
            abortRef.current?.abort?.();
          } catch {
            /* ignore */
          }
          abortRef.current = null;
          specSeq.current = 0;
          const remembered = readRememberedRegistry();
          const powerupDefault = readDefaultRegistry();
          setView({
            name: '',
            title: '',
            self: false,
            currentVersion: null,
            phase: 'install-new',
            step: null,
            spec: '',
            choices: [],
            registryKey: '',
            defaultRegistryKey: null,
            versions: [],
            versionsState: 'idle',
            versionsError: null,
            versionsRegistry: null,
            version: '',
            latest: null,
            listOpen: false,
            listPopover: null,
            registryOpen: false,
            registryPopover: null,
            error: null,
            formError: null,
            log: '',
            enabling: false,
            restarting: false,
            installMode: resolveInstallMode(getSettings()),
          });
          // Registry choices load in the background; the spec input works
          // without them (install falls back to the remembered registry).
          void (async () => {
            try {
              const registries = await manager.registries();
              if (tokenRef.current !== token) return;
              const choices = buildRegistryChoices(registries.ok ? registries.value : null, remembered, powerupDefault, tRef.current);
              const choice = pickRegistryChoice(choices, remembered, powerupDefault);
              setView((current) => current === null || tokenRef.current !== token ? current : {
                ...current,
                choices,
                registryKey: choice.key,
                defaultRegistryKey: matchStoredChoice(choices, powerupDefault)?.key ?? null,
              });
              // A list read before the choices arrived used the default
              // registry; re-read it from the one the user actually starts on.
              const spec = viewRef.current?.spec ?? '';
              if (viewRef.current?.versionsState === 'ready' && packageNameFromSpec(spec) !== null) {
                void loadSpecVersionsRef.current(token, spec);
              }
            } catch {
              /* The spec input still works; install uses the remembered registry. */
            }
          })();
        }, [manager]);

        /** Remember that one updated plugin waits for a whole-app restart. */
        const recordPending = useCallback((entry) => {
          setPending((current) => {
            const next = current.filter((item) => item.name !== entry.name);
            next.push({ ...entry, at: Date.now() });
            writePendingRestarts(next);
            return next;
          });
        }, []);

        /** Drop a pending marker when its update never started. */
        const removePending = useCallback((name) => {
          setPending((current) => {
            const next = current.filter((item) => item.name !== name);
            writePendingRestarts(next);
            return next;
          });
        }, []);
        recordRef.current = recordPending;

        /** Merge the Host's "profile files newer than the Host" audit into the session list. */
        const mergeAuditEntries = useCallback(async () => {
          const entries = await fetchAuditEntries();
          if (entries.length === 0) return;
          setPending((current) => {
            const byName = new Map(current.map((entry) => [entry.name, entry]));
            for (const entry of entries) {
              if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string' || entry.name === '') continue;
              byName.set(entry.name, {
                name: entry.name,
                version: typeof entry.version === 'string' ? entry.version : '',
                reason: typeof entry.reason === 'string' ? entry.reason : 'audit',
                at: Date.now(),
              });
            }
            const next = [...byName.values()];
            writePendingRestarts(next);
            return next;
          });
        }, []);

        useEffect(() => {
          let cancelled = false;
          void fetchAuditEntries().then((entries) => {
            if (cancelled || entries.length === 0) return;
            setPending((current) => {
              const byName = new Map(current.map((entry) => [entry.name, entry]));
              for (const entry of entries) {
                if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string' || entry.name === '') continue;
                byName.set(entry.name, {
                  name: entry.name,
                  version: typeof entry.version === 'string' ? entry.version : '',
                  reason: typeof entry.reason === 'string' ? entry.reason : 'audit',
                  at: Date.now(),
                });
              }
              const next = [...byName.values()];
              writePendingRestarts(next);
              return next;
            });
          });
          return () => { cancelled = true; };
        }, []);

        useEffect(() => {
          if (remote === undefined || remote === null || typeof remote.$on !== 'function') return undefined;
          const off = remote.$on('plugin-manager/changed', () => {
            void mergeAuditEntries();
          });
          return () => {
            try {
              off?.();
            } catch {
              /* ignore */
            }
          };
        }, [remote, mergeAuditEntries]);

        // Observe every management call made by the built-in Plugins page (and
        // by this dialog) so an update performed through Add plugin/Update also
        // leaves a restart marker. The audit route covers updates that were
        // applied without a restart-required result.
        useEffect(() => {
          if (manager === undefined || manager === null || typeof manager.installBundle !== 'function') return undefined;
          const disposers = [];
          const wrap = (key, nameFrom) => {
            const original = manager[key];
            if (typeof original !== 'function') return;
            const wrapped = async function (...args) {
              const result = await original.apply(this, args);
              try {
                if (result?.ok === true && result.value?.application === 'restart-required') {
                  const name = nameFrom(args, result.value);
                  if (typeof name === 'string' && name !== '') {
                    recordRef.current({
                      name,
                      version: typeof result.value.version === 'string' ? result.value.version : '',
                      reason: typeof result.value.restartReason === 'string' ? result.value.restartReason : '',
                    });
                  }
                }
              } catch {
                /* A marker must never change the management result. */
              }
              return result;
            };
            try {
              manager[key] = wrapped;
              disposers.push(() => {
                if (manager[key] === wrapped) manager[key] = original;
              });
            } catch {
              /* A frozen Remote namespace keeps the explicit records in this dialog. */
            }
          };
          wrap('installBundle', (args, value) => value.bundle ?? packageNameFromSpec(args[0]));
          wrap('setBundleEnabled', (args, value) => value.target ?? args[0]);
          wrap('removeBundle', (args, value) => value.target ?? args[0]);
          return () => {
            for (const dispose of disposers) dispose();
          };
        }, [manager]);

        const loadVersions = useCallback(async (token, name, choice, choices, resetVersion) => {
          const t = tRef.current;
          const seq = versionSeq.current + 1;
          versionSeq.current = seq;
          const current = () => versionSeq.current === seq && tokenRef.current === token;
          patch(token, { versionsState: 'loading', versionsError: null, versionsRegistry: null, ...(resetVersion === true ? { versions: [], version: '', latest: null } : {}) });
          let lastError = null;
          for (const candidate of lookupRegistries(choices, choice)) {
            if (!current()) return;
            const lifetime = abortRef.current?.signal;
            const timeout = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(15000)
              : null;
            const fetchSignal = lifetime !== undefined && lifetime !== null && timeout !== null && typeof AbortSignal.any === 'function'
              ? AbortSignal.any([lifetime, timeout])
              : (lifetime ?? timeout ?? undefined);
            try {
              const result = await fetchRegistryVersions(registryFetchUrl(candidate), name, fetchSignal);
              if (!current()) return;
              if (result.versions.length === 0) {
                lastError = new Error(t('update.versionsEmpty'));
                continue;
              }
              patch(token, { versions: result.versions, versionsState: 'ready', versionsError: null, versionsRegistry: candidate, latest: result.latest });
              return;
            } catch (error) {
              if (!current()) return;
              lastError = error;
              if (abortRef.current?.signal?.aborted === true) return;
            }
          }
          patch(token, { versionsState: 'error', versionsError: errorText(lastError) || t('update.unknown') });
        }, [patch]);

        /**
         * Put the newest version in the input once a list has loaded, but only
         * while the field is still empty: a version the user typed always wins.
         * @param {object} token
         */
        const fillLatestVersion = useCallback((token) => {
          setView((current) => {
            if (current === null || tokenRef.current !== token) return current;
            if (current.versionsState !== 'ready') return current;
            if (normalizeVersionInput(current.version) !== '') return current;
            const newest = typeof current.latest === 'string' && current.latest !== ''
              ? current.latest
              : (current.versions?.[0] ?? null);
            if (newest === null) return current;
            return { ...current, version: newest };
          });
        }, []);

        /**
         * Read the versions of the package a typed install spec names, so the
         * version field can offer them before the first install attempt. Git,
         * tarball and path specs name no package and simply clear the list.
         * @param {object} token
         * @param {string} spec
         */
        const loadSpecVersions = useCallback(async (token, spec) => {
          const name = packageNameFromSpec(spec);
          const current = viewRef.current;
          if (name === null || name === '') {
            patch(token, { versions: [], versionsState: 'idle', versionsError: null, versionsRegistry: null, latest: null });
            return;
          }
          const loaded = current?.choices ?? [];
          // Typing can outrun the registry list; the default registry answers
          // until the real choices arrive.
          const choices = loaded.length === 0
            ? [{ key: 'default', label: '', hint: registryHost(OFFICIAL_REGISTRY), value: null, url: OFFICIAL_REGISTRY }]
            : loaded;
          const choice = choices.find((item) => item.key === current?.registryKey) ?? choices[0];
          await loadVersions(token, name, choice, choices, false);
        }, [loadVersions, patch]);
        loadSpecVersionsRef.current = loadSpecVersions;

        const openFor = useCallback(async (name) => {
          const t = tRef.current;
          const token = {};
          tokenRef.current = token;
          try {
            abortRef.current?.abort?.();
          } catch {
            /* ignore */
          }
          const controller = typeof AbortController === 'function' ? new AbortController() : null;
          abortRef.current = controller;
          const remembered = readRememberedRegistry();
          const powerupDefault = readDefaultRegistry();
          // Render the chooser immediately: everything below fills it in as the
          // Host and the registry answer, so opening never waits on the network.
          setView({
            name,
            title: name,
            self: name === MODULE_ID,
            currentVersion: null,
            phase: 'choose',
            step: null,
            choices: [],
            registryKey: '',
            defaultRegistryKey: null,
            versions: [],
            versionsState: 'loading',
            versionsError: null,
            versionsRegistry: null,
            version: '',
            latest: null,
            listOpen: false,
            listPopover: null,
            registryOpen: false,
            registryPopover: null,
            error: null,
            formError: null,
            log: '',
            enabling: false,
            restarting: false,
            installMode: resolveInstallMode(getSettings()),
          });
          try {
            const [bundles, registries] = await Promise.all([manager.listBundles(), manager.registries()]);
            if (tokenRef.current !== token) return;
            if (!bundles.ok) throw new Error(bundles.error?.message ?? t('update.unknown'));
            const pkg = (bundles.value ?? []).find((item) => item.name === name);
            if (pkg === undefined) throw new Error(t('update.unknown'));
            if (pkg.readOnlyReason !== undefined || pkg.removable === false) {
              patch(token, {
                title: packageDisplayTitle(pkg),
                currentVersion: pkg.version ?? null,
                phase: 'blocked',
                error: pkg.readOnlyReason === 'management-required' ? t('update.notRemovable') : null,
              });
              return;
            }
            const choices = buildRegistryChoices(registries.ok ? registries.value : null, remembered, powerupDefault, t);
            const choice = pickRegistryChoice(choices, remembered, powerupDefault);
            const starred = matchStoredChoice(choices, powerupDefault);
            patch(token, {
              title: packageDisplayTitle(pkg),
              currentVersion: pkg.version ?? null,
              installed: pkg.installed === true,
              enabled: pkg.enabled !== false,
              choices,
              registryKey: choice.key,
              defaultRegistryKey: starred === undefined ? null : starred.key,
              versionsState: 'loading',
            });
            await loadVersions(token, name, choice, choices, false);
            if (tokenRef.current !== token) return;
            fillLatestVersion(token);
          } catch (error) {
            patch(token, { phase: 'error', error: errorText(error) || t('update.unknown') });
          }
        }, [fillLatestVersion, loadVersions, manager, patch]);

        /**
         * Open the install card for the launcher tile the menu was opened on.
         * A tile carries the panel's label and slot id, not its npm package
         * name, so the bundle list is matched in order: package name, panel id
         * against the package's last segment, then the display title in every
         * language. With no tile — or no match — fall back to the spec-entry
         * dialog, which still lets the user type the name.
         * @param {{ label?: string, key?: string } | null} target
         */
        const openInstallForTile = useCallback(async (target) => {
          const label = typeof target?.label === 'string' ? target.label.trim() : '';
          const key = typeof target?.key === 'string' ? target.key.trim() : '';
          if (label === '' && key === '') {
            openInstallNew();
            return;
          }
          try {
            const bundles = await manager.listBundles();
            const list = bundles.ok ? (bundles.value ?? []) : [];
            const match = list.find((pkg) => pkg?.name === label)
              ?? (key === '' ? undefined : list.find((pkg) => String(pkg?.name ?? '').split('/').pop() === key))
              ?? list.find((pkg) => packageDisplayTitle(pkg) === label)
              ?? list.find((pkg) => {
                const title = pkg?.meta?.title;
                if (title === null || typeof title !== 'object') return false;
                return Object.values(title).some((value) => value === label);
              });
            if (match !== undefined) {
              await openFor(match.name);
              return;
            }
          } catch {
            /* Fall through to the spec-entry dialog. */
          }
          openInstallNew();
        }, [manager, openFor, openInstallNew]);

        // Inject an update button into every third-party installed card. The
        // built-in page owns these nodes, so re-assert after React renders and
        // remove our own buttons on unload. Open through a ref to keep the
        // observer alive across state changes.
        const openRef = useRef(openFor);
        openRef.current = openFor;
        useEffect(() => {
          if (!settings.update) return undefined;
          const buttons = buttonsRef.current;
          let scheduled = false;
          let stopped = false;
          const ensure = () => {
            scheduled = false;
            if (stopped) return;
            const names = pending.map((entry) => entry.name);
            ensureUpdateButtons(document, (name) => openRef.current(name), names, tRef.current, buttons);
            ensureRestartBar(document, pending.length, () => openRestartRef.current(), tRef.current);
          };
          const schedule = () => {
            if (scheduled || stopped) return;
            scheduled = true;
            if (typeof window.requestAnimationFrame === 'function') window.requestAnimationFrame(ensure);
            else window.setTimeout(ensure, 16);
          };
          ensure();
          const observer = new MutationObserver(schedule);
          observer.observe(document.body, { childList: true, subtree: true });
          return () => {
            stopped = true;
            observer.disconnect();
            for (const button of buttons) {
              try {
                button.remove();
              } catch {
                /* ignore */
              }
            }
            buttons.clear();
          };
        }, [localeTick, pending, settings.update]);

        // Keep the selected version input focused when the chooser opens, and
        // the spec input focused when the install-new dialog opens.
        useEffect(() => {
          if (view !== null && (view.phase === 'choose' || view.phase === 'install-new') && inputRef.current !== null) {
            try {
              inputRef.current.focus();
            } catch {
              /* focus is best-effort */
            }
          }
        }, [view === null ? null : view.phase]);

        // Escape closes the innermost floating panel first, then the dialog.
        useEffect(() => {
          if (view === null) return undefined;
          const onKeyDown = (event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (view.registryOpen === true) {
              setView((current) => current === null ? current : { ...current, registryOpen: false, registryPopover: null });
              return;
            }
            if (view.phase === 'choose' && view.listOpen === true) {
              setView((current) => current === null ? current : { ...current, listOpen: false, listPopover: null });
              return;
            }
            close();
          };
          document.addEventListener('keydown', onKeyDown, true);
          return () => document.removeEventListener('keydown', onKeyDown, true);
        }, [view, close]);

        // Clicking outside the open floating panel and its trigger dismisses it.
        useEffect(() => {
          if (view === null || (view.registryOpen !== true && view.listOpen !== true)) return undefined;
          const onPointerDown = (event) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            const inside = [versionRef.current, versionPanelRef.current, registryRef.current, registryPanelRef.current]
              .some((root) => root !== null && root.contains(target));
            if (inside) return;
            closePopovers();
          };
          document.addEventListener('pointerdown', onPointerDown, true);
          return () => document.removeEventListener('pointerdown', onPointerDown, true);
        }, [view === null ? null : `${String(view.registryOpen)}:${String(view.listOpen)}`, closePopovers]);

        // A floating panel follows its trigger instead of being dismissed:
        // the host scrolls and re-renders around it constantly, and closing on
        // every scroll made the version/registry lists unusable. Scrolling
        // inside the panel itself is ignored; only an outside press, Escape,
        // or the trigger toggles it shut.
        useEffect(() => {
          if (view === null || (view.registryOpen !== true && view.listOpen !== true)) return undefined;
          const reposition = (event) => {
            const target = event === undefined || event === null ? null : event.target;
            if (target instanceof Node) {
              const insidePanel = [versionPanelRef.current, registryPanelRef.current]
                .some((panel) => panel !== null && panel.contains(target));
              if (insidePanel) return;
            }
            const anchor = view.registryOpen === true ? registryRef.current : versionRef.current;
            if (anchor === null || anchor === undefined || anchor.isConnected === false) return;
            if (typeof anchor.getBoundingClientRect !== 'function') return;
            const next = popoverPlacement(anchor, 280, view.registryOpen === true ? 220 : 260);
            setView((current) => {
              if (current === null) return current;
              if (current.registryOpen === true) {
                return sameRect(current.registryPopover, next) ? current : { ...current, registryPopover: next };
              }
              if (current.listOpen === true) {
                return sameRect(current.listPopover, next) ? current : { ...current, listPopover: next };
              }
              return current;
            });
          };
          document.addEventListener('scroll', reposition, true);
          window.addEventListener('resize', reposition);
          return () => {
            document.removeEventListener('scroll', reposition, true);
            window.removeEventListener('resize', reposition);
          };
        }, [view === null ? null : `${String(view.registryOpen)}:${String(view.listOpen)}`, closePopovers]);

        // Show pnpm output while an installation runs.
        useEffect(() => {
          if (remote === undefined || remote === null || typeof remote.$on !== 'function') return undefined;
          const offLog = remote.$on('plugin-manager/install-log', (chunk) => {
            if (chunk === null || typeof chunk !== 'object') return;
            const token = tokenRef.current;
            const text = typeof chunk.text === 'string' ? chunk.text : '';
            if (token === null || text === '') return;
            setView((current) => current === null || current.phase !== 'working'
              ? current
              : { ...current, log: (current.log + text).slice(-2400) });
          });
          return () => {
            try {
              offLog?.();
            } catch {
              /* ignore */
            }
          };
        }, [remote]);

        // Escape dismisses the app-level confirmation unless its request is
        // already in flight.
        useEffect(() => {
          if (appAsk === null) return undefined;
          const onKeyDown = (event) => {
            if (event.key !== 'Escape' || appBusy) return;
            event.stopPropagation();
            setAppAsk(null);
          };
          document.addEventListener('keydown', onKeyDown, true);
          return () => document.removeEventListener('keydown', onKeyDown, true);
        }, [appAsk, appBusy]);

        // A one-click update that does not restart leaves a completion panel;
        // close it on its own so it never lingers over the Plugins page.
        useEffect(() => {
          if (view === null || view.phase !== 'done' || view.autoClose !== true) return undefined;
          const timer = window.setTimeout(() => {
            setView((current) => {
              if (current === null || current.phase !== 'done' || current.autoClose !== true) return current;
              tokenRef.current = null;
              try {
                abortRef.current?.abort?.();
              } catch {
                /* ignore */
              }
              abortRef.current = null;
              return null;
            });
          }, ONE_CLICK_AUTO_CLOSE_MS);
          return () => window.clearTimeout(timer);
        }, [view === null ? null : view.phase, view === null ? null : view.autoClose]);

        const chooseVersion = (version) => {
          if (tokenRef.current === null) return;
          setView((current) => current === null ? current : { ...current, version, listOpen: false, listPopover: null, formError: null });
        };

        const chooseRegistry = (key) => {
          const token = tokenRef.current;
          if (token === null) return;
          const current = view;
          if (current === null) return;
          const choice = current.choices.find((item) => item.key === key);
          if (choice === undefined) return;
          setView((state) => state === null ? state : { ...state, registryKey: key, registryOpen: false, registryPopover: null, formError: null });
          loadVersions(token, current.name, choice, current.choices, true);
        };

        /** Star one registry as Power-Up's default and select it for this update. */
        const setDefaultRegistry = (choice) => {
          if (choice === null || choice === undefined) return;
          const current = view;
          writeDefaultRegistry(choice);
          setView((state) => state === null ? state : {
            ...state,
            defaultRegistryKey: choice.key,
            registryKey: choice.key,
          });
          if (current !== null) loadVersions(tokenRef.current, current.name, choice, current.choices, true);
        };

        /** Open or close the floating version list under the input row. */
        const toggleVersionList = () => {
          const current = view;
          if (current === null || current.phase !== 'choose') return;
          if (current.listOpen === true) {
            setView((state) => state === null ? state : { ...state, listOpen: false, listPopover: null });
            return;
          }
          const anchor = versionRef.current;
          const popover = anchor === null ? null : popoverPlacement(anchor, 280, 260);
          setView((state) => state === null ? state : {
            ...state,
            listOpen: true,
            listPopover: popover,
            registryOpen: false,
            registryPopover: null,
          });
        };

        /** Open or close the floating registry menu under its trigger. */
        const toggleRegistry = () => {
          const current = view;
          if (current === null || current.phase !== 'choose') return;
          if (current.registryOpen === true) {
            setView((state) => state === null ? state : { ...state, registryOpen: false, registryPopover: null });
            return;
          }
          const anchor = registryRef.current;
          const popover = anchor === null ? null : popoverPlacement(anchor, 280, 220);
          setView((state) => state === null ? state : {
            ...state,
            registryOpen: true,
            registryPopover: popover,
            listOpen: false,
            listPopover: null,
          });
        };

        /**
         * Ask the Host to replace Power-Up itself. The client cannot do it:
         * `removeBundle` unloads this plugin, dialog included. The Host route
         * answers first, then hands remove+inspect+install to the built-in
         * manager service, which outlives the unload and rolls back on failure.
         * Both the self-update card and a typed install spec land here.
         * @param {{ token: object, version: string, registry: string | null, apply: (delta: object) => void, t: (key: string) => string }} options
         */
        const handOverSelfUpdate = async ({ token, version, registry, apply, t }) => {
          recordPending({ name: MODULE_ID, version, reason: 'self-update' });
          try {
            const response = await fetch(SELF_UPDATE_API, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ version, registry }),
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? `HTTP ${response.status}`);
            apply({ phase: 'self-updating', step: null });
          } catch (error) {
            removePending(MODULE_ID);
            apply({ phase: 'error', step: null, error: errorText(error) || t('update.unknown') });
          }
        };

        const startUpdate = async (options = {}) => {
          const token = tokenRef.current;
          const current = view;
          if (token === null || current === null || current.phase !== 'choose') return;
          const t = tRef.current;
          // An automatic mode skips the enable/restart questions; a manual
          // install keeps them. Both install the version in the input, so
          // reinstalling or downgrading works either way.
          const mode = options?.mode ?? null;
          const version = installVersion(current);
          if (version === '') {
            setView((state) => state === null ? state : {
              ...state,
              formError: t('update.invalidVersion'),
            });
            return;
          }
          const choice = current.choices.find((item) => item.key === current.registryKey) ?? current.choices[0];
          const registry = registryValue(choice);
          const spec = `${current.name}@${version}`;
          const requestId = newRequestId();
          const previousVersion = typeof current.currentVersion === 'string' && current.currentVersion !== '' ? current.currentVersion : null;
          const previousEnabled = current.enabled !== false;
          let removedOld = false;
          patch(token, {
            phase: 'working',
            step: current.self === true ? 'installing' : 'removing',
            error: null,
            formError: null,
            log: '',
            logLabel: spec,
            listOpen: false,
            listPopover: null,
            registryOpen: false,
            registryPopover: null,
          });
          if (current.self === true) {
            // Power-Up cannot reinstall itself from its own client: removing
            // the bundle unloads this dialog. The Host route receives the
            // request, answers, then hands remove+inspect+install to the
            // built-in manager service, which keeps running in the Host
            // process after this plugin unloads.
            await handOverSelfUpdate({ token, version, registry, apply: (delta) => patch(token, delta), t });
            return;
          }
          try {
            // The update flow removes the old version first: the Host's
            // inspection refuses a package that is still installed, so the
            // version is checked after removal, exactly where Add plugin
            // performs its own check.
            const removed = await manager.removeBundle(current.name);
            if (tokenRef.current !== token) return;
            if (!removed.ok) throw new Error(removed.error?.message ?? t('update.unknown'));
            if (removed.value.error !== undefined || removed.value.application === 'failed') throw new Error(operationReason(removed.value, t));
            if (removed.value.application === 'cancelled') throw new Error(t('update.cancelled'));
            removedOld = true;
            patch(token, { step: 'checking' });
            const checked = await manager.inspect(spec, { registry });
            if (tokenRef.current !== token) return;
            if (!checked.ok) throw new Error(checked.error?.message ?? t('update.unknown'));
            if (checked.value.status !== 'accepted') throw new Error(inspectReason(checked.value, t));
            if (checked.value.bundle === false) throw new Error(t('update.notBundle'));
            patch(token, { step: 'installing' });
            const installed = await manager.installBundle(spec, { enabled: false, requestId, registry });
            if (tokenRef.current !== token) return;
            if (!installed.ok) throw new Error(installed.error?.message ?? t('update.unknown'));
            const value = installed.value;
            if (value.error !== undefined || value.application === 'failed') throw new Error(operationReason(value, t));
            if (value.application === 'cancelled') throw new Error(t('update.cancelled'));
            const restartRequired = value.application === 'restart-required';
            if (restartRequired) {
              recordPending({
                name: current.name,
                version: value.version ?? version,
                reason: value.restartReason ?? '',
              });
            }
            if (mode !== null) {
              // No enable/restart questions: apply the chosen mode.
              await runInstallMode({
                manager,
                name: current.name,
                installedVersion: value.version ?? version,
                restartRequired,
                mode,
                apply: (delta) => patch(token, delta),
                isCurrent: () => tokenRef.current === token,
                recordPending,
                readRestartCapability,
                requestRestart: requestAppRestart,
                t,
              });
              return;
            }
            patch(token, {
              phase: 'enable',
              step: null,
              installedVersion: value.version ?? version,
              restartRequired,
              enabling: false,
            });
          } catch (error) {
            const original = errorText(error) || t('update.unknown');
            // Before the first successful step the old copy is still installed;
            // after it, a failed inspect/install must put the old version back.
            if (!removedOld) {
              patch(token, { phase: 'error', step: null, error: original });
              return;
            }
            if (previousVersion === null) {
              patch(token, { phase: 'error', step: null, error: original, rollbackUnavailable: true });
              return;
            }
            patch(token, { phase: 'working', step: 'rollback', rollbackVersion: previousVersion, error: null, formError: null });
            try {
              const restored = await restorePreviousBundle(manager, {
                name: current.name,
                version: previousVersion,
                enabled: previousEnabled,
                registry,
              }, t);
              if (tokenRef.current !== token) return;
              if (restored.restartRequired === true) {
                recordPending({ name: current.name, version: restored.version, reason: restored.restartReason });
              }
              patch(token, { phase: 'error', step: null, error: original, rolledBack: true, rollbackVersion: restored.version });
            } catch (rollbackFailure) {
              if (tokenRef.current !== token) return;
              patch(token, {
                phase: 'error',
                step: null,
                error: original,
                rollbackVersion: previousVersion,
                rollbackError: errorText(rollbackFailure) || t('update.unknown'),
              });
            }
          }
        };

        /**
         * Install a brand-new plugin from the spec the install-new input
         * holds: inspect first (the Host refuses unresolvable specs and
         * non-bundles), then install disabled. With a `mode` the enable and
         * restart halves are applied automatically; without one the shared
         * enable question takes over. No removal and no rollback: nothing was
         * installed before this dialog ran.
         * @param {{ mode?: { enable?: boolean, restart?: boolean } | null }} [options]
         */
        const startInstallNew = async (options = {}) => {
          const token = tokenRef.current;
          const current = view;
          if (token === null || current === null || current.phase !== 'install-new') return;
          const t = tRef.current;
          const mode = options?.mode ?? null;
          const spec = String(current.spec ?? '').trim();
          if (spec === '') {
            setView((state) => state === null ? state : { ...state, formError: t('update.installNewNoSpec') });
            return;
          }
          const choice = current.choices.find((item) => item.key === current.registryKey) ?? current.choices[0];
          const registry = registryValue(choice);
          const typedName = packageNameFromSpec(spec);
          if (typedName === MODULE_ID) {
            // Typing Power-Up's own name here must not run the client-side
            // remove+install: that unloads this plugin halfway. Hand it to the
            // Host instead, exactly like the self-update card does.
            // A bare name carries no version: fall back to the newest one the
            // registry list already offered for it.
            const typed = normalizeVersionInput(spec.slice(spec.lastIndexOf('@') + 1));
            const version = typed === ''
              ? normalizeVersionInput(current.latest ?? (current.versions ?? [])[0] ?? '')
              : typed;
            if (version === '') {
              setView((state) => state === null ? state : { ...state, formError: t('update.selfVersionRequired') });
              return;
            }
            patch(token, { phase: 'working', step: 'installing', error: null, formError: null, log: '', logLabel: spec });
            await handOverSelfUpdate({ token, version, registry, apply: (delta) => patch(token, delta), t });
            return;
          }
          const requestId = newRequestId();
          patch(token, {
            phase: 'working',
            step: 'checking',
            error: null,
            formError: null,
            log: '',
            logLabel: spec,
            listOpen: false,
            listPopover: null,
            registryOpen: false,
            registryPopover: null,
          });
          try {
            const checked = await manager.inspect(spec, { registry });
            if (tokenRef.current !== token) return;
            if (!checked.ok) throw new Error(checked.error?.message ?? t('update.unknown'));
            if (checked.value.status !== 'accepted') throw new Error(inspectReason(checked.value, t));
            if (checked.value.bundle === false) throw new Error(t('update.notBundle'));
            const installedName = packageNameFromSpec(spec)
              ?? (checked.value.bundle === true && typeof checked.value.name === 'string' ? checked.value.name : packageNameFromSpec(spec));
            patch(token, { step: 'installing', name: installedName ?? spec, title: installedName ?? spec });
            const installed = await manager.installBundle(spec, { enabled: false, requestId, registry });
            if (tokenRef.current !== token) return;
            if (!installed.ok) throw new Error(installed.error?.message ?? t('update.unknown'));
            const value = installed.value;
            if (value.error !== undefined || value.application === 'failed') throw new Error(operationReason(value, t));
            if (value.application === 'cancelled') throw new Error(t('update.cancelled'));
            const restartRequired = value.application === 'restart-required';
            const finalName = typeof value.bundle === 'string' && value.bundle !== '' ? value.bundle : (installedName ?? spec);
            if (restartRequired) {
              recordPending({ name: finalName, version: value.version ?? '', reason: value.restartReason ?? '' });
            }
            if (mode !== null) {
              patch(token, { name: finalName, title: finalName });
              await runInstallMode({
                manager,
                name: finalName,
                installedVersion: value.version ?? '',
                restartRequired,
                mode,
                apply: (delta) => patch(token, delta),
                isCurrent: () => tokenRef.current === token,
                recordPending,
                readRestartCapability,
                requestRestart: requestAppRestart,
                t,
              });
              return;
            }
            patch(token, {
              phase: 'enable',
              step: null,
              name: finalName,
              title: finalName,
              installedVersion: value.version ?? '',
              restartRequired,
              enabling: false,
            });
          } catch (error) {
            patch(token, { phase: 'error', step: null, error: errorText(error) || t('update.unknown') });
          }
        };

        /** Ask one Host app-control route whether this runtime supports it. */
        const readAppCapability = async (api) => {
          try {
            const response = await fetch(api, { headers: { accept: 'application/json' } });
            const data = await response.json();
            return {
              supported: response.ok && data?.ok === true && data.supported === true,
              reason: typeof data?.reason === 'string' ? data.reason : '',
            };
          } catch (error) {
            return { supported: false, reason: errorText(error) };
          }
        };

        /** The restart capability, used by the install flow as well. */
        const readRestartCapability = () => readAppCapability(UPDATE_API);

        /** POST one app-control command; throws when the Host refuses. */
        const requestAppAction = async (action, options = {}) => {
          const api = action === 'close' ? CLOSE_API : UPDATE_API;
          // Sending a body opts into the task-aware path. The plugin self-update
          // flow calls requestAppRestart() with no options and keeps its old
          // behaviour (no task gate) by not sending a body.
          const aware = options.aware === true;
          const body = aware ? JSON.stringify({
            action,
            force: options.force === true,
            resume: options.resume === true,
            resumePrompt: typeof options.resumePrompt === 'string' ? options.resumePrompt : '',
          }) : undefined;
          const response = await fetch(api, {
            method: 'POST',
            headers: body === undefined ? undefined : { 'content-type': 'application/json' },
            ...(body === undefined ? {} : { body }),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || data?.ok !== true) {
            if (data?.code === 'tasks-running' && Array.isArray(data.runningTasks)) {
              setAppTasks(data.runningTasks);
            }
            throw new Error(data?.error ?? `HTTP ${response.status}`);
          }
          return data;
        };

        /** The restart command, as the install flow spells it. */
        const requestAppRestart = () => requestAppAction('restart');

        /** Open the app-level confirmation for one action and read its capability. */
        const openAppAction = (action) => {
          setAppAsk(action);
          setAppCapability(null);
          setAppError(null);
          setAppBusy(false);
          setAppTasks([]);
          setAppResume(true);
          setAppResumePrompt('');
          const api = action === 'close' ? CLOSE_API : UPDATE_API;
          void fetch(api, { headers: { accept: 'application/json' } })
            .then((response) => response.json())
            .then((data) => {
              setAppCapability({
                supported: data?.ok === true && data.supported === true,
                reason: typeof data?.reason === 'string' ? data.reason : '',
              });
              if (Array.isArray(data?.runningTasks)) setAppTasks(data.runningTasks);
            })
            .catch((error) => setAppCapability({ supported: false, reason: errorText(error) }));
        };
        const openAppActionRef = useRef(() => {});
        openAppActionRef.current = openAppAction;
        openRestartRef.current = () => openAppActionRef.current('restart');

        // The sidebar launcher is plain DOM and cannot render React, so it
        // calls these openers for its synthetic restart/close tiles. Keeping
        // them here means the sidebar and the pending-restart bar share one
        // confirmation dialog, one capability read and one set of copy.
        const openInstallNewRef = useRef(openInstallNew);
        openInstallNewRef.current = openInstallNew;
        const openInstallForTileRef = useRef(openInstallForTile);
        openInstallForTileRef.current = openInstallForTile;
        useEffect(() => {
          restartPromptBridge.open = () => openAppActionRef.current('restart');
          closePromptBridge.open = () => openAppActionRef.current('close');
          launcherInstallBridge.open = (target) => { void openInstallForTileRef.current(target ?? null); };
          return () => {
            if (restartPromptBridge.open !== null) restartPromptBridge.open = null;
            if (closePromptBridge.open !== null) closePromptBridge.open = null;
            if (launcherInstallBridge.open !== null) launcherInstallBridge.open = null;
          };
        }, []);

        /** Confirm the app-level action (restart or close). */
        const confirmAppAction = async (forced = false) => {
          if (appBusy) return;
          if (!forced && appTasks.length > 0) return;
          setAppBusy(true);
          setAppError(null);
          try {
            const data = await requestAppAction(appAsk === 'close' ? 'close' : 'restart', {
              aware: true,
              force: forced,
              resume: forced && appResume,
              resumePrompt: appResumePrompt,
            });
            // The app is about to exit; nothing more to render.
            void data;
          } catch (error) {
            setAppBusy(false);
            setAppError(errorText(error) || tRef.current('update.unknown'));
          }
        };

        /**
         * Flip one half of the dialog's install mode and remember the pair for
         * the next open. The two halves are independent, so all four
         * combinations are reachable.
         * @param {{ enable?: boolean, restart?: boolean }} delta
         */
        const setInstallMode = useCallback((delta) => {
          setView((current) => {
            if (current === null) return current;
            const next = { ...(current.installMode ?? resolveInstallMode(getSettings())), ...delta };
            writeInstallMode(next);
            return { ...current, installMode: next };
          });
        }, []);

        const enableNow = async () => {
          const token = tokenRef.current;
          const current = view;
          if (token === null || current === null) return;
          const t = tRef.current;
          patch(token, { enabling: true, enableError: null });
          try {
            const result = await manager.setBundleEnabled(current.name, true);
            if (tokenRef.current !== token) return;
            if (!result.ok) throw new Error(result.error?.message ?? t('update.unknown'));
            if (result.value.error !== undefined) throw new Error(operationReason(result.value, t));
            if (result.value.application === 'restart-required' || current.restartRequired === true) {
              recordPending({
                name: current.name,
                version: current.installedVersion ?? '',
                reason: result.value.restartReason ?? '',
              });
            }
            const restart = await readRestartCapability();
            patch(token, { phase: 'restart', enabling: false, restart });
          } catch (error) {
            patch(token, { enabling: false, enableError: errorText(error) || t('update.unknown') });
          }
        };

        const enableLater = () => {
          const token = tokenRef.current;
          if (token === null) return;
          patch(token, { phase: 'done', enabled: false });
        };

        const skipRestart = () => {
          const token = tokenRef.current;
          if (token === null) return;
          patch(token, { phase: 'done', restartSkipped: true });
        };

        const restartNow = async () => {
          const token = tokenRef.current;
          if (token === null) return;
          const t = tRef.current;
          patch(token, { restarting: true, restartError: null });
          try {
            await requestAppRestart();
            patch(token, { phase: 'restarting', restarting: true });
          } catch (error) {
            patch(token, { restarting: false, restartError: errorText(error) || t('update.unknown') });
          }
        };

        const t = (key, params) => translateCurrent(key, params);

        /** One tinted notice: the success/warn/error states share this chrome. */
        const notice = (tone, icon, title, message) => h('div', { className: `dsh-powerup-update-notice ${tone}` },
          icon,
          h('div', { className: 'dsh-powerup-update-notice-copy' },
            title === null || title === undefined ? null : h('span', { className: 'dsh-powerup-update-notice-title' }, title),
            message === null || message === undefined ? null : h('span', null, message),
          ),
        );

        const appAction = appAsk === 'close' ? 'close' : 'restart';
        const appPrompt = appAsk === null ? null : h('div', {
          className: 'dsh-powerup-update-mask',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !appBusy) setAppAsk(null);
          },
        },
        h('div', {
          className: 'dsh-powerup-update-dialog',
          style: { width: 'min(420px,100%)' },
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': 'dsh-powerup-app-action-title',
        },
        h('div', { className: 'dsh-powerup-update-head' },
          h('div', { className: 'dsh-powerup-update-heading' },
            h('h2', { id: 'dsh-powerup-app-action-title' }, t(appAction === 'close' ? 'close.title' : 'restart.title')),
            /* A sidebar-initiated restart usually has no pending plugins, so the
               subtitle only appears when there is something to report. */
            appAction === 'restart' && pending.length > 0 ? h('p', null, t('restart.pending', { count: pending.length })) : null,
          ),
          appBusy ? null : h('button', { type: 'button', className: 'dsh-powerup-update-close', 'aria-label': t('update.close'), onClick: () => setAppAsk(null) }, '×'),
        ),
        h('div', { className: 'dsh-powerup-update-body' },
          h('p', { className: 'dsh-powerup-update-note' }, t(appAction === 'close' ? 'close.desc' : 'restart.desc')),
          appTasks.length > 0
            ? h('div', { className: 'dsh-powerup-update-tasks' },
              h('strong', null, t('restart.tasksTitle', { count: appTasks.length })),
              h('p', { className: 'dsh-powerup-update-note' }, t('restart.tasksHint')),
              h('ul', { className: 'dsh-powerup-update-task-list' },
                appTasks.slice(0, 8).map((task, index) => h('li', { key: `${task.kind}-${task.id}-${index}` },
                  h('span', { className: 'dsh-powerup-update-task-dot' }),
                  h('span', { className: 'dsh-powerup-update-task-title' },
                    task.title && task.title !== 'session' ? task.title : t('restart.taskFallback'),
                  ),
                  h('code', { title: task.id }, task.id),
                )),
              ),
              h('label', { className: 'dsh-powerup-app-check' },
                h('input', {
                  type: 'checkbox',
                  checked: appResume,
                  onChange: (event) => setAppResume(event.target.checked === true),
                  disabled: appBusy,
                }),
                h('span', null,
                  h('strong', null, t(appAction === 'close' ? 'restart.resumeLabelClose' : 'restart.resumeLabel')),
                  h('small', null, t('restart.resumeHint')),
                ),
              ),
              appResume
                ? h('input', {
                  className: 'dsh-powerup-prompt-input',
                  type: 'text',
                  value: appResumePrompt,
                  placeholder: t('restart.resumePromptPlaceholder'),
                  disabled: appBusy,
                  onChange: (event) => setAppResumePrompt(event.target.value),
                })
                : null,
            )
            : null,
          appCapability !== null && appCapability.supported !== true
            ? notice('warn', h(WarnIcon, { size: 14 }), null, t(appAction === 'close' ? 'close.unsupported' : 'update.restartUnsupported', { reason: appCapability.reason ?? '' }))
            : null,
          appError === null ? null : notice('error', h(WarnIcon, { size: 14 }), null, appError),
          appBusy
            ? h('div', { className: 'dsh-powerup-update-status' },
              h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
              t(appAction === 'close' ? 'close.closing' : 'update.restarting'),
            )
            : null,
        ),
        h('div', { className: 'dsh-powerup-update-foot' },
          h('button', { type: 'button', className: 'dsh-powerup-update-ghost', disabled: appBusy, onClick: () => setAppAsk(null) }, t(appAction === 'close' ? 'close.cancel' : 'restart.cancel')),
          appTasks.length > 0
            ? h('button', {
              type: 'button',
              className: 'dsh-powerup-update-primary',
              disabled: appBusy || appCapability?.supported !== true,
              onClick: () => void confirmAppAction(true),
            }, appBusy ? t(appAction === 'close' ? 'close.closing' : 'update.restarting') : t(appAction === 'close' ? 'restart.forceCloseLabel' : 'restart.forceLabel'))
            : h('button', {
              type: 'button',
              className: 'dsh-powerup-update-primary',
              disabled: appBusy || appCapability?.supported !== true,
              onClick: () => void confirmAppAction(false),
            }, appBusy ? t(appAction === 'close' ? 'close.closing' : 'update.restarting') : t(appAction === 'close' ? 'close.confirm' : 'restart.confirm')),
        ),
        ),
        );

        if (view === null) return appPrompt;
        const busy = view.phase === 'working' || view.phase === 'self-updating' || view.phase === 'restarting' || view.enabling === true;
        const canClose = !busy;
        const title = view.title === undefined || view.title === '' ? view.name : view.title;
        const showVersions = view.phase === 'choose' && view.listOpen === true;
        // Both install buttons use exactly what the version input holds.
        const quickVersion = installVersion(view);
        // Installing Power-Up itself is not a blocker: the primary button hands
        // the work to the Host route, which outlives this plugin's own unload.
        // Only the *manual* confirmation is hidden for it (that path removes the
        // bundle from the client and would unload this dialog mid-step), and the
        // install-mode switches make no sense there either.
        const installReady = quickVersion !== '';
        const installMode = view.installMode ?? resolveInstallMode(getSettings());
        const modeSummaryKey = installMode.enable === false
          ? (installMode.restart === false ? 'update.modeNone' : 'update.modeRestart')
          : (installMode.restart === false ? 'update.modeEnable' : 'update.modeBoth');

        /**
         * The install-mode pair: two independent switches, so all four
         * combinations are reachable, remembered for the next open.
         */
        const installModeBlock = h('div', { key: 'mode', className: 'dsh-powerup-update-quick-note' },
          h('div', { className: 'dsh-powerup-update-quick-note-title' },
            h(QuickIcon, { size: 13 }),
            t('update.modeTitle'),
          ),
          h('div', { className: 'dsh-powerup-update-mode' },
            h('label', { className: 'dsh-powerup-update-mode-item' },
              h('input', {
                type: 'checkbox',
                checked: installMode.enable !== false,
                onChange: (event) => setInstallMode({ enable: event.target.checked === true }),
              }),
              h('span', null, t('update.modeEnableLabel')),
            ),
            h('label', { className: 'dsh-powerup-update-mode-item' },
              h('input', {
                type: 'checkbox',
                checked: installMode.restart !== false,
                onChange: (event) => setInstallMode({ restart: event.target.checked === true }),
              }),
              h('span', null, t('update.modeRestartLabel')),
            ),
          ),
          h('p', { className: 'dsh-powerup-update-note' }, t(modeSummaryKey)),
          h('p', { className: 'dsh-powerup-update-note' }, t('update.modeRemembered')),
        );

        const footer = (() => {
          if (view.phase === 'install-new') {
            const specReady = String(view.spec ?? '').trim() !== '';
            return [
              h('button', { key: 'cancel', type: 'button', className: 'dsh-powerup-update-ghost', onClick: close }, t('update.cancel')),
              h('button', {
                key: 'ask',
                type: 'button',
                className: 'dsh-powerup-update-ghost',
                disabled: !specReady,
                title: t('update.askHint'),
                onClick: () => startInstallNew({ mode: null }),
              }, t('update.askInstall')),
              h('button', {
                key: 'start',
                type: 'button',
                className: 'dsh-powerup-update-primary',
                disabled: !specReady,
                title: t('update.autoHint', {
                  enable: installMode.enable === false ? t('update.off') : t('update.on'),
                  restart: installMode.restart === false ? t('update.off') : t('update.on'),
                }),
                onClick: () => startInstallNew({ mode: installMode }),
              }, t('update.installNewStart')),
            ];
          }
          if (view.phase === 'choose') {
            return [
              h('button', { key: 'cancel', type: 'button', className: 'dsh-powerup-update-ghost', onClick: close }, t('update.cancel')),
              view.self === true
                ? null
                : h('button', {
                  key: 'ask',
                  type: 'button',
                  className: 'dsh-powerup-update-ghost',
                  disabled: !installReady,
                  title: t('update.askHint'),
                  onClick: () => startUpdate({ mode: null }),
                }, t('update.askInstall')),
              h('button', {
                key: 'start',
                type: 'button',
                className: 'dsh-powerup-update-primary',
                disabled: !installReady,
                title: !installReady
                  ? t('update.oneClickNoVersion')
                  : view.self === true
                    ? t('update.selfInstallHint', { version: quickVersion })
                    : t('update.autoHint', {
                      enable: installMode.enable === false ? t('update.off') : t('update.on'),
                      restart: installMode.restart === false ? t('update.off') : t('update.on'),
                    }),
                onClick: () => startUpdate({ mode: installMode }),
              }, t('update.installNow')),
            ].filter(Boolean);
          }
          if (view.phase === 'enable') {
            return [
              h('button', { key: 'later', type: 'button', className: 'dsh-powerup-update-ghost', disabled: view.enabling === true, onClick: enableLater }, t('update.enableLater')),
              h('button', { key: 'now', type: 'button', className: 'dsh-powerup-update-primary', disabled: view.enabling === true, onClick: enableNow }, view.enabling === true ? t('update.step.enabling') : t('update.enableNow')),
            ];
          }
          if (view.phase === 'restart') {
            const supported = view.restart?.supported === true;
            return [
              h('button', { key: 'later', type: 'button', className: 'dsh-powerup-update-ghost', disabled: view.restarting === true, onClick: skipRestart }, supported ? t('update.restartLater') : t('update.close')),
              supported ? h('button', { key: 'now', type: 'button', className: 'dsh-powerup-update-primary', disabled: view.restarting === true, onClick: restartNow }, view.restarting === true ? t('update.restarting') : t('update.restartNow')) : null,
            ].filter(Boolean);
          }
          if (view.phase === 'restarting' || view.phase === 'working' || view.phase === 'self-updating' || view.phase === 'loading') return [];
          return [
            h('button', { key: 'done', type: 'button', className: 'dsh-powerup-update-primary', onClick: close }, view.phase === 'done' ? t('update.doneButton') : t('update.close')),
          ];
        })();

        const currentChoice = view.choices.find((item) => item.key === view.registryKey) ?? view.choices[0];

        /** Rows of the floating version list, including its loading/error states. */
        const versionRows = (() => {
          if (view.versionsState === 'loading') {
            return [h('div', { key: 'state', className: 'dsh-powerup-update-list-state' },
              h('div', { className: 'dsh-powerup-update-status' },
                h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
                t('update.loadingVersions'),
              ),
            )];
          }
          if (view.versionsState === 'error') {
            return [h('div', { key: 'state', className: 'dsh-powerup-update-list-state' },
              notice('error', h(WarnIcon, { size: 14 }), null, t('update.versionsFailed', { message: view.versionsError ?? '' })),
              h('button', {
                type: 'button',
                className: 'dsh-powerup-update-ghost',
                onClick: () => loadVersions(tokenRef.current, view.name, currentChoice, view.choices, false),
              }, t('update.retry')),
            )];
          }
          if ((view.versions ?? []).length === 0) {
            return [h('div', { key: 'state', className: 'dsh-powerup-update-list-state' },
              h('p', { className: 'dsh-powerup-update-note' }, t('update.versionsEmpty')),
            )];
          }
          return [
            h('div', { key: 'head', className: 'dsh-powerup-update-list-head' },
              h('span', null, t('update.versionsCount', { count: view.versions.length })),
              view.versionsRegistry === null || view.versionsRegistry === undefined
                ? null
                : h('span', { title: view.versionsRegistry.hint }, view.versionsRegistry.hint),
            ),
            ...view.versions.map((version) => {
              const tagKind = versionTagKind(version, view.currentVersion, view.latest);
              return h('button', {
                key: version,
                type: 'button',
                role: 'option',
                className: 'dsh-powerup-update-version',
                'aria-selected': version === view.version ? 'true' : 'false',
                'data-current': version === view.currentVersion ? '' : undefined,
                onClick: () => chooseVersion(version),
              },
              h('span', null, version),
              h('span', { className: 'dsh-powerup-update-trailing' },
                tagKind === null ? null : h('span', {
                  className: `dsh-powerup-update-tag${tagKind === 'latest' ? '' : ' is-current'}`,
                }, t(tagKind === 'current-latest' ? 'update.currentAndLatest' : tagKind === 'current' ? 'update.currentTag' : 'update.latest')),
                version === view.version ? h('span', { className: 'dsh-powerup-update-check' }, h(CheckIcon, { size: 13 })) : null,
              ),
              );
            }),
          ];
        })();

        const body = (() => {
          if (view.phase === 'loading') {
            return h('div', { className: 'dsh-powerup-update-status' },
              h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
              t('update.loading'),
            );
          }
          if (view.phase === 'self-updating') {
            return [
              h('div', { key: 'status', className: 'dsh-powerup-update-status' },
                h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
                t('update.selfUpdating'),
              ),
              h('p', { key: 'note', className: 'dsh-powerup-update-note' }, t('update.selfRefresh')),
              h('span', { key: 'name', className: 'dsh-powerup-update-name' }, view.name),
            ];
          }
          if (view.phase === 'blocked') {
            return notice('error', h(WarnIcon, { size: 15 }), t('update.unsupportedTitle'), view.error ?? t('update.notRemovable'));
          }
          if (view.phase === 'install-new') {
            return [
              h('p', { key: 'intro', className: 'dsh-powerup-update-note' }, t('update.installNewIntro')),
              h('div', { key: 'spec', className: 'dsh-powerup-update-field' },
                h('label', { className: 'dsh-powerup-update-label', htmlFor: 'dsh-powerup-install-spec' }, t('update.installNewSpecLabel')),
                h('input', {
                  id: 'dsh-powerup-install-spec',
                  ref: inputRef,
                  className: 'dsh-powerup-update-input',
                  type: 'text',
                  value: view.spec ?? '',
                  placeholder: t('update.installNewSpecPlaceholder'),
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: (event) => {
                    const spec = event.target.value;
                    setView((current) => current === null ? current : { ...current, spec, formError: null });
                    // Reading the package's versions never blocks: the field
                    // stays editable while the registry answers.
                    const seq = specSeq.current + 1;
                    specSeq.current = seq;
                    const token = tokenRef.current;
                    if (token === null) return;
                    window.setTimeout(() => {
                      if (specSeq.current !== seq || tokenRef.current !== token) return;
                      void loadSpecVersions(token, spec);
                    }, 450);
                  },
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') void startInstallNew({ mode: installMode });
                  },
                }),
                view.versionsState !== 'ready' || (view.versions ?? []).length === 0
                  ? null
                  : h('div', { className: 'dsh-powerup-update-spec-hint' },
                    h('span', { className: 'dsh-powerup-update-note' }, t('update.specVersionsHint', {
                      count: view.versions.length,
                      version: view.latest ?? view.versions[0],
                    })),
                    h('button', {
                      type: 'button',
                      className: 'dsh-powerup-update-ghost',
                      onClick: () => {
                        const name = packageNameFromSpec(view.spec);
                        const newest = view.latest ?? view.versions[0];
                        if (name === null || newest === undefined) return;
                        setView((current) => current === null ? current : { ...current, spec: `${name}@${newest}`, formError: null });
                      },
                    }, t('update.specUseLatest', { version: view.latest ?? view.versions[0] })),
                  ),
                view.formError === null || view.formError === undefined
                  ? null
                  : notice('error', h(WarnIcon, { size: 14 }), null, view.formError),
              ),
              installModeBlock,
            ];
          }
          if (view.phase === 'choose') {
            return [
              h('div', { key: 'summary', className: 'dsh-powerup-update-summary' },
                h('div', { className: 'dsh-powerup-update-now' },
                  h('span', { className: 'label' }, t('update.current')),
                  h('code', null, view.currentVersion ?? '—'),
                  view.installed === false ? h('span', { className: 'dsh-powerup-update-note' }, t('update.installedChip')) : null,
                ),
                h('span', { className: 'dsh-powerup-update-name' }, view.name),
              ),
              view.self === true
                ? notice('warn', h(WarnIcon, { size: 14 }), null, t('update.selfUpdateWarning'))
                : null,
              h('div', { key: 'version', className: 'dsh-powerup-update-field' },
                h('label', { className: 'dsh-powerup-update-label', htmlFor: 'dsh-powerup-update-version' }, t('update.versionLabel')),
                h('div', { className: 'dsh-powerup-update-row', ref: versionRef },
                  h('input', {
                    id: 'dsh-powerup-update-version',
                    ref: inputRef,
                    className: 'dsh-powerup-update-input',
                    type: 'text',
                    value: view.version ?? '',
                    placeholder: t('update.versionPlaceholder'),
                    autoComplete: 'off',
                    spellCheck: false,
                    onChange: (event) => setView((current) => current === null ? current : { ...current, version: event.target.value, formError: null }),
                    onKeyDown: (event) => {
                      if (event.key === 'Enter') void startUpdate({ mode: installMode });
                    },
                  }),
                  h('button', {
                    type: 'button',
                    className: 'dsh-powerup-update-toggle',
                    'aria-expanded': showVersions ? 'true' : 'false',
                    'aria-controls': 'dsh-powerup-update-versions',
                    onClick: toggleVersionList,
                  },
                  showVersions ? t('update.hideVersions') : t('update.chooseVersion'),
                  h('span', { className: 'chevron' }, h(ChevronDownIcon, { size: 12 })),
                  ),
                ),
                view.formError === null || view.formError === undefined
                  ? null
                  : notice('error', h(WarnIcon, { size: 14 }), null, view.formError),
              ),
              h('div', { key: 'registry', className: 'dsh-powerup-update-field' },
                h('span', { className: 'dsh-powerup-update-label' }, t('update.registry')),
                h('div', { className: 'dsh-powerup-update-select', ref: registryRef },
                  h('button', {
                    type: 'button',
                    className: 'dsh-powerup-update-select-trigger',
                    'aria-haspopup': 'listbox',
                    'aria-expanded': view.registryOpen === true ? 'true' : 'false',
                    onClick: toggleRegistry,
                  },
                  h('span', { className: 'dsh-powerup-update-select-value' }, currentChoice?.label ?? ''),
                  h('span', { className: 'dsh-powerup-update-select-host' }, currentChoice?.hint ?? ''),
                  h('span', { className: 'chevron' }, h(ChevronDownIcon, { size: 12 })),
                  ),
                ),
                view.versionsRegistry === null || view.versionsRegistry === undefined
                  ? null
                  : h('span', { className: 'dsh-powerup-update-note' }, t('update.registryFrom', { registry: view.versionsRegistry.hint })),
              ),
              view.self === true
                ? null
                : installModeBlock,
            ];
          }
          if (view.phase === 'working') {
            const label = view.step === 'removing'
              ? t('update.step.removing')
              : view.step === 'installing'
                ? t('update.step.installing', { version: view.logLabel ?? '' })
                : view.step === 'rollback'
                  ? t('update.step.rollback', { version: view.rollbackVersion ?? view.currentVersion ?? '' })
                  : view.step === 'enabling'
                    ? t('update.step.enabling')
                    : t('update.step.checking');
            return [
              h('div', { key: 'status', className: 'dsh-powerup-update-status' },
                h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
                label,
              ),
              h('div', { key: 'summary', className: 'dsh-powerup-update-summary' },
                h('span', { className: 'dsh-powerup-update-name' }, view.name),
              ),
              view.log === '' ? null : h('div', { key: 'log', className: 'dsh-powerup-update-field' },
                h('span', { className: 'dsh-powerup-update-label' }, t('update.log')),
                h('pre', { className: 'dsh-powerup-update-log' }, view.log),
              ),
            ];
          }
          if (view.phase === 'enable') {
            return [
              notice('success', h(CheckIcon, { size: 15 }), t('update.enableTitle'), t('update.enableDesc')),
              h('div', { key: 'summary', className: 'dsh-powerup-update-summary' },
                h('span', { className: 'dsh-powerup-update-name' }, view.name),
                h('div', { className: 'dsh-powerup-update-now' },
                  h('span', { className: 'label' }, t('update.versionLabel')),
                  h('code', null, view.installedVersion ?? '—'),
                ),
              ),
              view.enableError === null || view.enableError === undefined
                ? null
                : notice('error', h(WarnIcon, { size: 14 }), t('update.errorTitle'), t('update.enableFailed', { message: view.enableError })),
            ];
          }
          if (view.phase === 'restart') {
            const supported = view.restart?.supported === true;
            return [
              notice('success', h(CheckIcon, { size: 15 }), t('update.restartTitle'), t('update.restartDesc')),
              h('div', { key: 'summary', className: 'dsh-powerup-update-summary' },
                h('span', { className: 'dsh-powerup-update-name' }, view.name),
                h('div', { className: 'dsh-powerup-update-now' },
                  h('span', { className: 'label' }, t('update.versionLabel')),
                  h('code', null, view.installedVersion ?? '—'),
                ),
              ),
              supported ? null : notice('warn', h(WarnIcon, { size: 14 }), null, t('update.restartUnsupported', { reason: view.restart?.reason ?? '' })),
              view.restartError === null || view.restartError === undefined
                ? null
                : notice('error', h(WarnIcon, { size: 14 }), t('update.errorTitle'), t('update.restartFailed', { message: view.restartError })),
            ];
          }
          if (view.phase === 'restarting') {
            return h('div', { className: 'dsh-powerup-update-status' },
              h('span', { className: 'dsh-powerup-update-spinner', 'aria-hidden': 'true' }),
              t('update.restarting'),
            );
          }
          if (view.phase === 'done') {
            return [
              notice('success', h(CheckIcon, { size: 15 }), t('update.doneTitle'), view.enabled === false
                ? t('update.doneDisabled', { name: view.name, version: view.installedVersion ?? '' })
                : t('update.doneInstalled', { name: view.name, version: view.installedVersion ?? '' })),
              view.restartSkipped === true ? h('p', { key: 'restart', className: 'dsh-powerup-update-note' }, t('update.doneRestart')) : null,
              view.skippedEnable === true ? h('p', { key: 'skipped-enable', className: 'dsh-powerup-update-note' }, t('update.oneClickSkippedEnable')) : null,
              view.enableError === null || view.enableError === undefined
                ? null
                : notice('error', h(WarnIcon, { size: 14 }), t('update.errorTitle'), t('update.enableFailed', { message: view.enableError })),
              view.enableError === null || view.enableError === undefined
                ? null
                : h('p', { key: 'enable-failed', className: 'dsh-powerup-update-note' }, t('update.oneClickEnableFailed')),
              view.restartUnsupported === null || view.restartUnsupported === undefined
                ? null
                : notice('warn', h(WarnIcon, { size: 14 }), null, t('update.restartUnsupported', { reason: view.restartUnsupported })),
              view.restartError === null || view.restartError === undefined
                ? null
                : notice('error', h(WarnIcon, { size: 14 }), t('update.errorTitle'), t('update.restartFailed', { message: view.restartError })),
              view.autoClose === true
                ? h('p', { key: 'auto-close', className: 'dsh-powerup-update-note' }, t('update.doneAutoClose', { seconds: Math.round(ONE_CLICK_AUTO_CLOSE_MS / 1000) }))
                : null,
            ];
          }
          if (view.phase === 'error') {
            return [
              notice('error', h(WarnIcon, { size: 15 }), t('update.errorTitle'), view.error ?? t('update.unknown')),
              view.rolledBack === true
                ? notice('success', h(CheckIcon, { size: 15 }), t('update.rollbackOkTitle'), t('update.rollbackOkDesc', {
                  name: view.name,
                  version: view.rollbackVersion ?? view.currentVersion ?? '',
                }))
                : null,
              view.rollbackError !== undefined && view.rollbackError !== null
                ? notice('warn', h(WarnIcon, { size: 15 }), t('update.rollbackFailedTitle'), t('update.rollbackFailedDesc', { message: view.rollbackError }))
                : null,
              view.rollbackUnavailable === true
                ? notice('warn', h(WarnIcon, { size: 15 }), t('update.rollbackFailedTitle'), t('update.rollbackUnavailable'))
                : null,
              h('span', { key: 'name', className: 'dsh-powerup-update-name' }, view.name),
            ];
          }
          return null;
        })();

        const fallbackPopover = { left: 24, top: 120, width: 320, maxHeight: 260 };

        return h(React.Fragment, null,
          h('div', {
            className: 'dsh-powerup-update-mask',
            onMouseDown: (event) => {
              if (event.target === event.currentTarget) close();
            },
          },
          h('div', {
            className: 'dsh-powerup-update-dialog',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-labelledby': 'dsh-powerup-update-title',
          },
          h('div', { className: 'dsh-powerup-update-head' },
            h('div', { className: 'dsh-powerup-update-heading' },
              h('h2', { id: 'dsh-powerup-update-title' }, t('update.title')),
              h('p', { title }, title),
            ),
            canClose ? h('button', { type: 'button', className: 'dsh-powerup-update-close', 'aria-label': t('update.close'), onClick: close }, '×') : null,
          ),
          h('div', { className: 'dsh-powerup-update-body' }, body),
          footer.length === 0 ? null : h('div', { className: 'dsh-powerup-update-foot' }, footer),
          ),
          ),
          view.listOpen === true
            ? h('div', {
              id: 'dsh-powerup-update-versions',
              ref: versionPanelRef,
              className: 'dsh-powerup-update-popover dsh-powerup-update-list',
              role: 'listbox',
              'aria-label': t('update.versionLabel'),
              style: view.listPopover ?? fallbackPopover,
            }, versionRows)
            : null,
          view.registryOpen === true
            ? h('div', {
              ref: registryPanelRef,
              className: 'dsh-powerup-update-popover dsh-powerup-update-select-menu',
              role: 'listbox',
              'aria-label': t('update.registry'),
              style: view.registryPopover ?? fallbackPopover,
            }, view.choices.map((choice) => {
              const isDefault = choice.key === view.defaultRegistryKey;
              const isChosen = choice.key === view.registryKey;
              return h('div', {
                key: choice.key,
                role: 'option',
                tabIndex: 0,
                className: 'dsh-powerup-update-option',
                'aria-selected': isChosen ? 'true' : 'false',
                onClick: () => chooseRegistry(choice.key),
                onKeyDown: (event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  chooseRegistry(choice.key);
                },
              },
              h('span', { className: 'dsh-powerup-update-option-copy' },
                h('span', { className: 'dsh-powerup-update-option-title' }, choice.label),
                h('span', { className: 'dsh-powerup-update-option-host' }, choice.hint),
              ),
              isDefault
                ? h('span', { className: 'dsh-powerup-update-default-tag', title: t('update.defaultHint') }, t('update.defaultTag'))
                : h('button', {
                  type: 'button',
                  className: 'dsh-powerup-update-default',
                  title: t('update.setDefault'),
                  'aria-label': `${t('update.setDefault')} ${choice.label}`,
                  onClick: (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDefaultRegistry(choice);
                  },
                }, h(StarIcon, { size: 12 })),
              isChosen ? h('span', { className: 'dsh-powerup-update-check' }, h(CheckIcon, { size: 13 })) : null,
              );
            }))
            : null,
        );
      }
