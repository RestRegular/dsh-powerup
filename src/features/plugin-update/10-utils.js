      // ------------------------------------------------------------------
      // Plugin update: entry button on the built-in Plugins page + dialog
      // ------------------------------------------------------------------
      const PLUGIN_REGISTRY_MEMORY_KEY = 'dsh.plugin-manager.install-registry';
      const POWERUP_REGISTRY_KEY = 'dsh-powerup:update-registry:v1';
      const INSTALL_MODE_KEY = 'dsh-powerup:install-mode:v1';
      const PENDING_RESTART_KEY = 'dsh-powerup:pending-restart:v1';
      const UPDATE_API = '/dsh-powerup/api/restart';
      /** Host route that closes the whole application. */
      const CLOSE_API = '/dsh-powerup/api/close';
      const AUDIT_API = '/dsh-powerup/api/audit';
      const SELF_UPDATE_API = '/dsh-powerup/api/self-update';
      const JOB_KILL_API = '/dsh-powerup/api/job-kill';
      /** Character cap shared by the stop dialog and the Host normalizer. */
      const JOB_STOP_REASON_MAX = 200;
      const OFFICIAL_REGISTRY = 'https://registry.npmjs.org/';
      const REGISTRY_HOSTS = new Map([
        ['registry.npmjs.org', 'update.registryDefault'],
        ['registry.npmmirror.com', 'update.registryMirror'],
      ]);

      /** The npm registry host of a URL, or the URL as written. */
      function registryHost(url) {
        try {
          return new URL(url).host;
        } catch {
          return String(url ?? '');
        }
      }

      /** A registry URL with one trailing slash, for building metadata URLs. */
      function normalizeRegistry(url) {
        const value = String(url ?? '').trim();
        return value.endsWith('/') ? value : `${value}/`;
      }

      /** A registry value the Host compares as a string; null means "pnpm's own". */
      function registryValue(choice) {
        return choice === null || choice === undefined ? null : choice.value;
      }

      /** The concrete URL to read metadata from. */
      function registryFetchUrl(choice) {
        return normalizeRegistry(choice?.url ?? OFFICIAL_REGISTRY);
      }

      /**
       * Read the registry the built-in Add plugin dialog remembers. The store
       * persists its snapshot under this localStorage key as plain JSON.
       * @returns {{ kind: string, registry?: string | null, url?: string } | null}
       */
      function readRememberedRegistry() {
        try {
          const raw = localStorage.getItem(PLUGIN_REGISTRY_MEMORY_KEY);
          if (typeof raw !== 'string' || raw === '') return null;
          const parsed = JSON.parse(raw);
          if (parsed === null || typeof parsed !== 'object') return null;
          return parsed;
        } catch {
          return null;
        }
      }

      /**
       * Read the registry the user starred as Power-Up's list default.
       * @returns {{ key?: string, value?: string | null, url?: string, label?: string, hint?: string } | null}
       */
      function readDefaultRegistry() {
        try {
          const raw = localStorage.getItem(POWERUP_REGISTRY_KEY);
          if (typeof raw !== 'string' || raw === '') return null;
          const parsed = JSON.parse(raw);
          if (parsed === null || typeof parsed !== 'object') return null;
          return parsed;
        } catch {
          return null;
        }
      }

      /**
       * Persist the registry the update list should start from.
       * @param {{ key: string, value: string | null, url: string, label: string, hint: string }} choice
       */
      function writeDefaultRegistry(choice) {
        try {
          localStorage.setItem(POWERUP_REGISTRY_KEY, JSON.stringify({
            key: choice.key,
            value: choice.value,
            url: choice.url,
            label: choice.label,
            hint: choice.hint,
          }));
        } catch {
          /* A full or private store keeps the in-memory selection. */
        }
      }

      /**
       * The install mode the user last chose in the dialog: whether the new
       * copy is enabled automatically and whether a required restart happens
       * without asking.
       * @returns {{ enable: boolean, restart: boolean } | null} null when the
       *   user never chose one, so the settings defaults apply.
       */
      function readInstallMode() {
        try {
          const raw = localStorage.getItem(INSTALL_MODE_KEY);
          if (typeof raw !== 'string' || raw === '') return null;
          const parsed = JSON.parse(raw);
          if (parsed === null || typeof parsed !== 'object') return null;
          return { enable: parsed.enable !== false, restart: parsed.restart !== false };
        } catch {
          return null;
        }
      }

      /**
       * Remember the dialog's install mode for the next open.
       * @param {{ enable?: boolean, restart?: boolean }} mode
       */
      function writeInstallMode(mode) {
        try {
          localStorage.setItem(INSTALL_MODE_KEY, JSON.stringify({
            enable: mode?.enable !== false,
            restart: mode?.restart !== false,
          }));
        } catch {
          /* A full or private store keeps the in-memory choice. */
        }
      }

      /**
       * The mode a freshly opened dialog starts from: the last choice, else the
       * 能力增强 page's two defaults.
       * @param {{ oneClickEnable?: boolean, oneClickRestart?: boolean }} settings
       * @returns {{ enable: boolean, restart: boolean }}
       */
      function resolveInstallMode(settings) {
        const remembered = readInstallMode();
        if (remembered !== null) return remembered;
        return {
          enable: settings?.oneClickEnable !== false,
          restart: settings?.oneClickRestart !== false,
        };
      }

      /** Pending-restart records for this browser session (cleared by a real restart). */
      function readPendingRestarts() {
        try {
          const raw = sessionStorage.getItem(PENDING_RESTART_KEY);
          if (typeof raw !== 'string' || raw === '') return [];
          const parsed = JSON.parse(raw);
          return Array.isArray(parsed) ? parsed.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.name === 'string') : [];
        } catch {
          return [];
        }
      }

      /**
       * @param {Array<{ name: string, version?: string, reason?: string, at?: number }>} entries
       */
      function writePendingRestarts(entries) {
        try {
          sessionStorage.setItem(PENDING_RESTART_KEY, JSON.stringify(entries));
        } catch {
          /* The badge is a hint; failing to persist it must not break updates. */
        }
      }

      /**
       * The registry choices the update dialog offers: the Host's configured
       * default (with the URL pnpm actually names), each configured fallback,
       * the built-in Add dialog's remembered custom address, and Power-Up's
       * own starred default.
       * @param {{ registry: string | null, fallbackRegistries: string[], resolved: string | null } | null} registries
       * @param {object | null} remembered
       * @param {object | null} powerupDefault
       * @param {(key: string) => string} t
       * @returns {Array<{ key: string, label: string, hint: string, value: string | null, url: string }>}
       */
      function buildRegistryChoices(registries, remembered, powerupDefault, t) {
        const choices = [];
        const seen = new Set();
        const add = (choice) => {
          const key = choice.value === null ? 'default' : normalizeRegistry(choice.value);
          if (seen.has(key)) return;
          seen.add(key);
          choices.push({ ...choice, key });
        };
        const fallbacks = Array.isArray(registries?.fallbackRegistries) ? registries.fallbackRegistries : [];
        const resolved = typeof registries?.resolved === 'string' ? registries.resolved : OFFICIAL_REGISTRY;
        add({
          label: t('update.registryDefault'),
          hint: registryHost(resolved),
          value: registries?.registry ?? null,
          url: normalizeRegistry(registries?.registry ?? resolved),
        });
        for (const fallback of fallbacks) {
          if (typeof fallback !== 'string' || fallback.trim() === '') continue;
          const host = registryHost(fallback);
          add({
            label: REGISTRY_HOSTS.has(host) ? t(REGISTRY_HOSTS.get(host)) : host,
            hint: host,
            value: fallback,
            url: normalizeRegistry(fallback),
          });
        }
        if (remembered !== null && remembered.kind === 'custom' && typeof remembered.url === 'string' && remembered.url.trim() !== '') {
          add({
            label: t('update.registryCustom'),
            hint: registryHost(remembered.url),
            value: remembered.url.trim(),
            url: normalizeRegistry(remembered.url),
          });
        }
        const rememberedOffered = remembered !== null
          && remembered.kind === 'offered'
          && typeof remembered.registry === 'string'
          && remembered.registry.trim() !== ''
          ? remembered.registry
          : null;
        if (rememberedOffered !== null) {
          add({
            label: t('update.registryCustom'),
            hint: registryHost(rememberedOffered),
            value: rememberedOffered.trim(),
            url: normalizeRegistry(rememberedOffered),
          });
        }
        if (powerupDefault !== null && typeof powerupDefault === 'object') {
          const value = powerupDefault.value === undefined ? null : powerupDefault.value;
          const url = powerupDefault.url ?? value ?? OFFICIAL_REGISTRY;
          add({
            label: typeof powerupDefault.label === 'string'
              ? powerupDefault.label
              : (value === null ? t('update.registryDefault') : t('update.registryCustom')),
            hint: typeof powerupDefault.hint === 'string' ? powerupDefault.hint : registryHost(url),
            value,
            url: normalizeRegistry(url),
          });
        }
        if (choices.length === 0) {
          add({
            label: t('update.registryDefault'),
            hint: registryHost(OFFICIAL_REGISTRY),
            value: null,
            url: OFFICIAL_REGISTRY,
          });
        }
        return choices;
      }

      /**
       * Find the offered registry matching a persisted Power-Up default.
       * @param {Array<{ key: string, value: string | null, url: string }>} choices
       * @param {{ key?: string, value?: string | null, url?: string } | null} stored
       * @returns {object | undefined}
       */
      function matchStoredChoice(choices, stored) {
        if (stored === null || typeof stored !== 'object') return undefined;
        if (typeof stored.key === 'string') {
          const byKey = choices.find((choice) => choice.key === stored.key);
          if (byKey !== undefined) return byKey;
        }
        const value = stored.value === undefined ? null : stored.value;
        if (value === null) return choices.find((choice) => choice.value === null);
        const wanted = normalizeRegistry(value ?? stored.url ?? OFFICIAL_REGISTRY);
        return choices.find((choice) => choice.value !== null && normalizeRegistry(choice.value) === wanted)
          ?? choices.find((choice) => normalizeRegistry(choice.url) === wanted);
      }

      /**
       * Choose the registry the update list starts from: Power-Up's starred
       * default, then what the Add dialog remembered, then the configured one.
       * @param {Array<{ key: string, value: string | null, url: string }>} choices
       * @param {object | null} remembered
       * @param {object | null} powerupDefault
       * @returns {object}
       */
      function pickRegistryChoice(choices, remembered, powerupDefault) {
        const starred = matchStoredChoice(choices, powerupDefault);
        if (starred !== undefined) return starred;
        if (remembered !== null && typeof remembered === 'object') {
          if (remembered.kind === 'offered') {
            const wanted = remembered.registry === null ? null : normalizeRegistry(remembered.registry);
            const match = choices.find((choice) => (wanted === null
              ? choice.value === null
              : choice.value !== null && normalizeRegistry(choice.value) === wanted));
            if (match !== undefined) return match;
          }
          if (remembered.kind === 'custom' && typeof remembered.url === 'string') {
            const wanted = normalizeRegistry(remembered.url);
            const match = choices.find((choice) => normalizeRegistry(choice.value ?? choice.url) === wanted);
            if (match !== undefined) return match;
          }
        }
        return choices[0];
      }

      /** The lookup order: the chosen registry first, then the other offered URLs. */
      function lookupRegistries(choices, chosen) {
        const ordered = [];
        const seen = new Set();
        for (const choice of [chosen, ...choices]) {
          if (choice === null || choice === undefined) continue;
          const url = registryFetchUrl(choice);
          if (seen.has(url)) continue;
          seen.add(url);
          ordered.push(choice);
        }
        return ordered;
      }

      /** Split a version into its release and prerelease parts. */
      function versionParts(version) {
        const text = String(version ?? '').trim().replace(/^v/u, '');
        const match = /^(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/u.exec(text);
        if (match === null) return null;
        return {
          release: match[1].split('.').map((part) => Number.parseInt(part, 10)),
          prerelease: match[2] === undefined ? null : match[2].split('.'),
        };
      }

      /** Semver-ish descending comparator that keeps unparseable versions last. */
      function compareVersionsDesc(a, b) {
        const left = versionParts(a);
        const right = versionParts(b);
        if (left === null && right === null) return String(b).localeCompare(String(a));
        if (left === null) return 1;
        if (right === null) return -1;
        for (let index = 0; index < Math.max(left.release.length, right.release.length); index += 1) {
          const diff = (right.release[index] ?? 0) - (left.release[index] ?? 0);
          if (diff !== 0) return diff;
        }
        if (left.prerelease === null && right.prerelease === null) return 0;
        if (left.prerelease === null) return -1;
        if (right.prerelease === null) return 1;
        for (let index = 0; index < Math.max(left.prerelease.length, right.prerelease.length); index += 1) {
          const l = left.prerelease[index];
          const r = right.prerelease[index];
          if (l === undefined) return 1;
          if (r === undefined) return -1;
          const lNumber = /^\d+$/u.test(l);
          const rNumber = /^\d+$/u.test(r);
          if (lNumber && rNumber) {
            const diff = Number(r) - Number(l);
            if (diff !== 0) return diff;
          } else if (lNumber !== rNumber) {
            return lNumber ? 1 : -1;
          } else {
            const diff = r.localeCompare(l);
            if (diff !== 0) return diff;
          }
        }
        return 0;
      }

      /** Sorted, deduplicated version keys from registry metadata. */
      function sortVersions(versions) {
        const seen = new Set();
        const list = [];
        for (const version of versions ?? []) {
          if (typeof version !== 'string' || version === '' || seen.has(version)) continue;
          seen.add(version);
          list.push(version);
        }
        return list.sort(compareVersionsDesc);
      }

      /**
       * Which status a version row carries. The installed and the latest
       * version can be the same; that row gets one combined tag instead of two
       * chips sharing the trailing space.
       * @param {string} version
       * @param {string | null | undefined} current
       * @param {string | null | undefined} latest
       * @returns {'current-latest' | 'current' | 'latest' | null}
       */
      function versionTagKind(version, current, latest) {
        const isCurrent = typeof current === 'string' && current !== '' && version === current;
        const isLatest = typeof latest === 'string' && latest !== '' && version === latest;
        if (isCurrent && isLatest) return 'current-latest';
        if (isCurrent) return 'current';
        if (isLatest) return 'latest';
        return null;
      }

      /**
       * Read the versions the registry publishes for one package. The
       * abbreviated metadata keeps the response small; both npm and npmmirror
       * send permissive CORS headers for this GET.
       * @param {string} registry
       * @param {string} name
       * @param {AbortSignal | undefined} signal
       * @returns {Promise<{ versions: string[], latest: string | null }>}
       */
      async function fetchRegistryVersions(registry, name, signal) {
        const encoded = String(name).split('/').map((part) => encodeURIComponent(part).replace(/%40/gu, '@')).join('/');
        const url = `${normalizeRegistry(registry)}${encoded}`;
        let response = await fetch(url, {
          signal,
          headers: { accept: 'application/vnd.npm.install-v1+json' },
        });
        if (!response.ok) {
          // Older or private registries may not serve the abbreviated document.
          response = await fetch(url, { signal });
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const versions = sortVersions(Object.keys(data?.versions ?? {}));
        const latest = typeof data?.['dist-tags']?.latest === 'string' ? data['dist-tags'].latest : null;
        return { versions, latest };
      }

      /**
       * Normalize a typed version. Only concrete versions are accepted: the
       * update removes the old copy before installing, so a typo must be
       * rejected while the plugin is still installed.
       * @param {unknown} value
       * @returns {string} the version without a leading `v`, or '' when invalid.
       */
      function normalizeVersionInput(value) {
        const text = String(value ?? '').trim().replace(/^v/u, '');
        if (text === '' || /\s/u.test(text) || text.includes('@')) return '';
        return /^\d+(?:\.\d+)*(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(text) ? text : '';
      }

      /**
       * The version both install paths target: whatever is in the dialog's
       * version input. One-click install reads the same input instead of the
       * registry's newest version, so it can also reinstall or downgrade.
       * @param {{ version?: unknown }} view
       * @returns {string} a concrete version, or '' when the input is invalid.
       */
      function installVersion(view) {
        return normalizeVersionInput(view?.version);
      }

      /** A display title for a bundle, following the page's locale fallback. */
      function packageDisplayTitle(pkg) {
        const title = pkg?.meta?.title;
        if (typeof title === 'string' && title !== '') return title;
        if (title !== null && typeof title === 'object') {
          const locale = String(navigator?.language ?? '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
          const localized = title[locale] ?? title.en;
          if (typeof localized === 'string' && localized !== '') return localized;
        }
        return String(pkg?.name ?? '');
      }

      /** The last path segment of a package name (`@scope/pkg` -> `pkg`). */
      function packageBaseName(name) {
        const text = String(name ?? '');
        const slash = text.lastIndexOf('/');
        return slash === -1 ? text : text.slice(slash + 1);
      }

      /** The last segment without a leading `dsh-` (`@scope/dsh-pocket` -> `pocket`). */
      function packageShortName(name) {
        return packageBaseName(name).replace(/^dsh-/u, '');
      }

      /**
       * Resolve the bundle a launcher tile stands for.
       *
       * A tile carries the panel's label and its `sidebar.panellist` id, never
       * the npm package name, and plugin authors register that id either as the
       * full package name (`@scope/dsh-visual-browser`), as the bare package
       * name (`dsh-disk-cleaner`) or as the short name (`versions`, `pocket`).
       * The id is the stable structural identifier, so it is matched
       * structurally — full name, last segment, last segment without the
       * `dsh-` prefix — and the display title is only tried afterwards: it is
       * user-facing copy that follows the locale, so it can differ from the
       * sidebar label entirely (`可视化浏览器` vs `浏览器总览`).
       *
       * The answer drives an uninstall/reinstall of the matched package, so a
       * match must be unique. The three structural tests are pooled into one
       * candidate set rather than tried in order: a weaker test must not win
       * over a package that only answers a stronger one (`@other/memory`
       * matches on its last segment while `@restregular/dsh-memory` matches
       * only without its prefix). Several candidates — or none — return
       * undefined and the caller falls back to the generic install card
       * instead of guessing. Installed bundles break a tie: the menu only
       * opens on a tile that is already on screen.
       *
       * @param {unknown} list bundles from `pluginManager.listBundles()`
       * @param {{ label?: string, key?: string } | null} target
       * @returns {object | undefined} the unique bundle, or undefined
       */
      function matchTileBundle(list, target) {
        const label = typeof target?.label === 'string' ? target.label.trim() : '';
        const key = typeof target?.key === 'string' ? target.key.trim() : '';
        const packages = (Array.isArray(list) ? list : []).filter(
          (pkg) => pkg !== null && typeof pkg === 'object' && typeof pkg.name === 'string',
        );
        /** The single member of a candidate set, or undefined when it is not unique. */
        const only = (candidates) => {
          if (candidates.length === 1) return candidates[0];
          if (candidates.length === 0) return undefined;
          const installed = candidates.filter((pkg) => pkg.installed === true);
          return installed.length === 1 ? installed[0] : undefined;
        };
        if (key !== '') {
          const structural = packages.filter(
            (pkg) => pkg.name === key || packageBaseName(pkg.name) === key || packageShortName(pkg.name) === key,
          );
          const hit = only(structural);
          if (hit !== undefined) return hit;
          if (structural.length > 0) return undefined;
        }
        if (label === '') return undefined;
        const titled = packages.filter((pkg) => packageDisplayTitle(pkg) === label);
        if (titled.length > 0) return only(titled);
        return only(packages.filter((pkg) => {
          const title = pkg?.meta?.title;
          if (title === null || typeof title !== 'object') return false;
          return Object.values(title).some((value) => value === label);
        }));
      }

      /** The human sentence for a refused inspection. */
      function inspectReason(value, t) {
        if (value?.problem === 'already-installed') return t('update.alreadyInstalled');
        if (value?.problem === 'not-found') return t('update.notFound');
        if (value?.problem === 'not-a-bundle') return t('update.notBundle');
        return String(value?.reason ?? t('update.unknown'));
      }

      /** The diagnostic or localized sentence for a failed management operation. */
      function operationReason(value, t) {
        const code = value?.error?.code;
        if (code === 'management-required' || code === 'not-removable') return t('update.notRemovable');
        if (code === 'stop-profile') return t('update.stopProfile');
        if (code === 'not-bundle') return t('update.notBundle');
        if (code === 'already-installed') return t('update.alreadyInstalled');
        const diagnostic = value?.error?.diagnostic ?? value?.packageResult?.output ?? '';
        const text = String(diagnostic).trim();
        return text === '' ? t('update.unknown') : text;
      }

      /** A short error sentence. */
      function errorText(error) {
        return String(error?.message ?? error ?? '').trim();
      }

      /** A unique request id for the install stream. */
      function newRequestId() {
        try {
          if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
        } catch {
          /* Fall through to the timestamp form. */
        }
        return `powerup-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      }

      /**
       * Reinstall the version an update removed. The update removes the old
       * copy before the new spec is inspected, so a refused inspection or a
       * failed install leaves the plugin missing; this puts the old version
       * back with the enabled state it had before the update.
       * @param {{ installBundle: Function }} manager
       * @param {{ name: string, version: string | null | undefined, enabled?: boolean, registry?: string | null }} target
       * @param {(key: string, params?: object) => string} t
       * @returns {Promise<{ version: string }>}
       */
      async function restorePreviousBundle(manager, target, t) {
        const version = typeof target.version === 'string' ? target.version.trim() : '';
        if (version === '') throw new Error(t('update.rollbackUnavailable'));
        const installed = await manager.installBundle(`${target.name}@${version}`, {
          enabled: target.enabled !== false,
          requestId: newRequestId(),
          registry: target.registry ?? null,
        });
        if (!installed.ok) throw new Error(installed.error?.message ?? t('update.unknown'));
        const value = installed.value ?? {};
        if (value.error !== undefined || value.application === 'failed') throw new Error(operationReason(value, t));
        if (value.application === 'cancelled') throw new Error(t('update.cancelled'));
        return {
          version: typeof value.version === 'string' && value.version !== '' ? value.version : version,
          restartRequired: value.application === 'restart-required',
          restartReason: typeof value.restartReason === 'string' ? value.restartReason : '',
        };
      }

      /**
       * Apply an automatic install mode after the bundle was written: enable the
       * new copy and restart DSH, each only when the mode asks for it. The mode
       * is the pair the dialog offered, so all four combinations behave:
       * neither → stop at `done`; enable only → enable, no restart; restart only
       * → restart without enabling; both → enable then restart.
       * A restart that is skipped (mode off, nothing pending, unsupported
       * runtime) ends in `done` with `autoClose`, so the dialog dismisses
       * itself; an enable or restart failure ends in `done` without `autoClose`
       * and carries its reason, and a failed enable stops before restarting.
       * @param {{
       *   manager: { setBundleEnabled: Function },
       *   name: string,
       *   installedVersion: string,
       *   restartRequired: boolean,
       *   mode: { enable?: boolean, restart?: boolean },
       *   apply: (patch: object) => void,
       *   isCurrent: () => boolean,
       *   recordPending: (entry: { name: string, version: string, reason: string }) => void,
       *   readRestartCapability: () => Promise<{ supported: boolean, reason: string }>,
       *   requestRestart: () => Promise<void>,
       *   t: (key: string, params?: object) => string,
       * }} input
       * @returns {Promise<void>}
       */
      async function runInstallMode(input) {
        const {
          manager, name, installedVersion, restartRequired, mode,
          apply, isCurrent, recordPending, readRestartCapability, requestRestart, t,
        } = input;
        const autoEnable = mode?.enable !== false;
        const autoRestart = mode?.restart !== false;
        /**
         * Restart DSH, or report why it could not happen.
         * @param {boolean} enabled whether the new copy ended up enabled
         */
        const restartNow = async (enabled) => {
          const restart = await readRestartCapability();
          if (!isCurrent()) return;
          if (restart.supported !== true) {
            apply({
              phase: 'done',
              step: null,
              installedVersion,
              enabled,
              restartSkipped: true,
              restartUnsupported: restart.reason,
              autoClose: true,
            });
            return;
          }
          apply({ phase: 'restarting', step: null, installedVersion, enabled, restarting: true });
          try {
            await requestRestart();
          } catch (error) {
            apply({
              phase: 'done',
              step: null,
              installedVersion,
              enabled,
              restartError: errorText(error) || t('update.unknown'),
              autoClose: false,
            });
          }
        };
        if (!autoEnable && !autoRestart) {
          apply({
            phase: 'done',
            step: null,
            installedVersion,
            enabled: false,
            restartRequired,
            restartSkipped: true,
            skippedEnable: true,
            autoClose: true,
          });
          return;
        }
        if (!autoEnable) {
          // Nothing to enable: the installed copy stays disabled, so a restart
          // only matters when the Host says the new files need one.
          if (!restartRequired) {
            apply({
              phase: 'done',
              step: null,
              installedVersion,
              enabled: false,
              restartRequired: false,
              restartSkipped: true,
              skippedEnable: true,
              autoClose: true,
            });
            return;
          }
          recordPending({ name, version: installedVersion, reason: '' });
          await restartNow(false);
          return;
        }
        apply({ phase: 'working', step: 'enabling', installedVersion, restartRequired });
        let enabledValue;
        try {
          const enabled = await manager.setBundleEnabled(name, true);
          if (!isCurrent()) return;
          if (!enabled.ok) throw new Error(enabled.error?.message ?? t('update.unknown'));
          enabledValue = enabled.value ?? {};
          if (enabledValue.error !== undefined || enabledValue.application === 'failed') throw new Error(operationReason(enabledValue, t));
          if (enabledValue.application === 'cancelled') throw new Error(t('update.cancelled'));
        } catch (error) {
          apply({
            phase: 'done',
            step: null,
            installedVersion,
            enabled: false,
            enableError: errorText(error) || t('update.unknown'),
            autoClose: false,
          });
          return;
        }
        const needsRestart = restartRequired || enabledValue.application === 'restart-required';
        if (needsRestart) {
          recordPending({
            name,
            version: installedVersion,
            reason: enabledValue.restartReason ?? '',
          });
        }
        if (!autoRestart) {
          apply({ phase: 'done', step: null, installedVersion, enabled: true, restartSkipped: true, autoClose: true });
          return;
        }
        if (!needsRestart) {
          // The Host applied the change in place: restarting would only cost the
          // user a session reload.
          apply({ phase: 'done', step: null, installedVersion, enabled: true, restartSkipped: true, autoClose: true });
          return;
        }
        await restartNow(true);
      }

      /**
       * The package name of a registry install spec. Git, tarball, and local
       * paths return null; their installed name comes from the Host result.
       * @param {unknown} spec
       * @returns {string | null}
       */
      function packageNameFromSpec(spec) {
        const text = String(spec ?? '').trim();
        if (text === '' || text.startsWith('.') || text.startsWith('link:') || text.startsWith('file:') || text.includes('://')) return null;
        const at = text.lastIndexOf('@');
        if (at > 0) return text.slice(0, at);
        return text;
      }

      /**
       * Ask the Host which profile bundles were written after it started.
       * @returns {Promise<Array<{ name: string, version?: string, reason?: string }>>}
       */
      async function fetchAuditEntries() {
        try {
          const response = await fetch(AUDIT_API, { headers: { accept: 'application/json' } });
          const data = await response.json();
          if (response.ok && data?.ok === true && Array.isArray(data.entries)) return data.entries;
        } catch {
          /* An older Host without the audit route simply returns none. */
        }
        return [];
      }

      /** The glyph on the injected card button (static; no external asset). */
      const UPDATE_BUTTON_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M8 10.6V3.1M5.2 5.9 8 3.1l2.8 2.8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.9 10.4v1A1.6 1.6 0 0 0 4.5 13h7a1.6 1.6 0 0 0 1.6-1.6v-1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>';

      /** Tooltip/accessible label for one injected update button. */
      function updateButtonLabel(name, t) {
        return `${t('update.button')} · ${name}`;
      }

      /**
       * Ensure every third-party card in the built-in "Installed plugins"
       * group carries one update button and, when its update waits for a
       * restart, a small restart tag. Idempotent, so React re-renders and the
       * observer can call it repeatedly.
       * @param {Document} doc
       * @param {(name: string) => void} open
       * @param {string[]} pendingNames
       * @param {(key: string, params?: object) => string} t
       * @param {Set<Element>} buttons
       */
      function ensureUpdateButtons(doc, open, pendingNames, t, buttons) {
        if (doc === null || doc === undefined || typeof doc.querySelectorAll !== 'function') return;
        const pending = new Set(Array.isArray(pendingNames) ? pendingNames : []);
        const cards = doc.querySelectorAll('[data-plugin-group="bundles"] [data-plugin-package]');
        for (const card of cards) {
          const name = card.getAttribute('data-plugin-package');
          if (typeof name !== 'string' || name === '') continue;
          let button = card.querySelector('[data-dsh-powerup-update]');
          if (button === null || button === undefined) {
            const head = card.firstElementChild;
            const end = head === null || head === undefined ? null : head.lastElementChild;
            if (end === null || end === undefined) continue;
            button = doc.createElement('button');
            button.type = 'button';
            button.className = 'dsh-powerup-update-button';
            button.setAttribute('data-dsh-powerup-update', '');
            button.innerHTML = UPDATE_BUTTON_ICON;
            button.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              open(name);
            });
            end.insertBefore(button, end.firstChild);
            buttons.add(button);
          }
          const label = updateButtonLabel(name, t);
          if (button.title !== label) button.title = label;
          if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);

          let tag = card.querySelector('[data-dsh-powerup-restart-tag]');
          if (pending.has(name)) {
            if (tag === null || tag === undefined) {
              const head = card.firstElementChild;
              const main = head === null || head === undefined ? null : head.children?.[1];
              const titleRow = main === null || main === undefined ? null : main.firstElementChild;
              if (titleRow !== null && titleRow !== undefined) {
                tag = doc.createElement('span');
                tag.className = 'dsh-powerup-restart-tag';
                tag.setAttribute('data-dsh-powerup-restart-tag', '');
                titleRow.appendChild(tag);
              }
            }
            if (tag !== null && tag !== undefined) {
              const text = t('restart.tag');
              if (tag.textContent !== text) tag.textContent = text;
              if (tag.title !== t('restart.tagHint')) tag.title = t('restart.tagHint');
            }
          } else if (tag !== null && tag !== undefined) {
            tag.remove();
          }
        }
        for (const button of [...buttons]) if (button.isConnected !== true) buttons.delete(button);
      }

      /**
       * Put the pending count and a restart button beside the Installed
       * plugins heading. The bar is always present on that page; its count
       * state changes between "N need a restart" and "none need a restart".
       * @param {Document} doc
       * @param {number} count
       * @param {() => void} onRestart
       * @param {(key: string, params?: object) => string} t
       */
      function ensureRestartBar(doc, count, onRestart, t) {
        if (doc === null || doc === undefined || typeof doc.querySelector !== 'function') return;
        const group = doc.querySelector('[data-plugin-group="bundles"]');
        if (group === null || group === undefined) return;
        const head = group.firstElementChild;
        if (head === null || head === undefined) return;
        let bar = group.querySelector('[data-dsh-powerup-restart-bar]');
        if (bar === null || bar === undefined) {
          bar = doc.createElement('div');
          bar.className = 'dsh-powerup-restart-bar';
          bar.setAttribute('data-dsh-powerup-restart-bar', '');
          const label = doc.createElement('span');
          label.className = 'dsh-powerup-restart-count';
          const button = doc.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-restart-action';
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            onRestart();
          });
          bar.appendChild(label);
          bar.appendChild(button);
          head.appendChild(bar);
        }
        const label = bar.firstElementChild;
        const button = bar.lastElementChild;
        const idle = count <= 0;
        const text = idle ? t('restart.none') : t('restart.pending', { count });
        if (label !== null && label !== undefined) {
          if (label.textContent !== text) label.textContent = text;
          label.setAttribute('data-state', idle ? 'idle' : 'pending');
        }
        const action = t('restart.action');
        if (button !== null && button !== undefined) {
          if (button.textContent !== action) button.textContent = action;
          button.setAttribute('data-state', idle ? 'idle' : 'pending');
        }
      }
