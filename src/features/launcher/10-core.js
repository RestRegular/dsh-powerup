      // ------------------------------------------------------------------
      // Sidebar launcher: the panel list as an adaptive icon grid
      // ------------------------------------------------------------------
      /** localStorage key holding the launcher's order and folders. */
      const LAUNCHER_STORAGE_KEY = 'dsh-powerup:launcher:v1';
      /** Prefix that marks a top-level entry as a folder instead of a panel. */
      const LAUNCHER_GROUP_PREFIX = 'group:';
      /** Pixel distance before a press turns into a drag. */
      const LAUNCHER_DRAG_THRESHOLD = 6;
      /** Tile key of the host's "more panels" launcher. */
      const LAUNCHER_MORE_KEY = '__more';
      /** Tile key of the Power-Up "back to conversation" tile. */
      const LAUNCHER_CHAT_KEY = '__chat';
      /** Tile key of the Power-Up "restart DSH" tile. */
      const LAUNCHER_RESTART_KEY = '__restart';
      /** Tile key of the Power-Up "close DSH" tile. */
      const LAUNCHER_CLOSE_KEY = '__close';
      /** 16-grid chat glyph for the synthetic "back to conversation" tile. */
      const LAUNCHER_CHAT_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M2.8 3.4h10.4v6.8H7.4L4.4 12.8v-2.6H2.8V3.4Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>';
      /**
       * 16-grid restart glyph: a ring with the arrowhead sitting exactly on the
       * top tangent, so the wedge and the arc line up instead of floating off
       * the opening (the previous Material glyph read as detached).
       */
      const LAUNCHER_RESTART_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M11.94 5.34A4.75 4.75 0 1 1 8 3.25" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/><path d="M7.85 1.45 11 3.25 7.85 5.05Z" fill="currentColor"/></svg>';
      /** 16-grid power glyph for the synthetic "close DSH" tile. */
      const LAUNCHER_CLOSE_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" focusable="false"><path d="M8 2.9v5.2" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/><path d="M5.77 3.81A4.75 4.75 0 1 0 10.23 3.81" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/></svg>';
      /**
       * Bridge to the Plugins overlay's React restart prompt. The launcher is
       * plain DOM and cannot render React, so the overlay publishes its opener
       * here while it is mounted; the synthetic restart tile calls it and gets
       * the same confirmation, capability check and locale-aware copy.
       */
      const restartPromptBridge = { open: null };
      /** Same bridge for the "close DSH" confirmation. */
      const closePromptBridge = { open: null };
      /**
       * Bridge to the PluginUpdateOverlay's install dialog. The launcher is
       * plain DOM and cannot render React, so the overlay publishes its
       * per-plugin install opener here while it is mounted; the launcher action
       * menu calls it with the tile it was opened on, so the card is already
       * scoped to that plugin.
       */
      const launcherInstallBridge = { open: null };
      /**
       * Shared action-menu registry: entries contributed by optional
       * sub-features. Each entry: { id, label, hint, icon (svg string), run }.
       * The menu is empty until a sub-feature registers an entry, so the
       * right-click menu ships empty by default.
       */
      const launcherMenuEntries = new Map();

      /**
       * Last resort for a host where the Plugins overlay (and with it the
       * React app-action prompt) is not mounted: confirm with the browser and
       * ask the Host route directly. Unreachable on a normal desktop/web host,
       * where `remote.pluginManager` mounts the overlay.
       *
       * @param {{ api: string, action: 'restart' | 'close', titleKey: string, descKey: string, unsupportedKey: string, failedKey: string }} options
       */
      async function appActionWithoutPrompt(options) {
        const t = (key, params) => translateCurrent(key, params);
        try {
          const capability = await fetch(options.api, { headers: { accept: 'application/json' } })
            .then((response) => response.json());
          if (capability?.supported !== true) {
            window.alert(t(options.unsupportedKey, { reason: capability?.reason ?? '' }));
            return;
          }
          const tasks = Array.isArray(capability?.runningTasks) ? capability.runningTasks : [];
          if (window.confirm(t(options.titleKey) + ' ' + t(options.descKey)) !== true) return;
          // With unfinished tasks, the last-resort path offers the forced
          // variant through a second confirmation and resumes by default.
          let force = false;
          let resume = false;
          if (tasks.length > 0) {
            if (window.confirm(t('restart.tasksTitle', { count: tasks.length }) + '\n' + t('restart.tasksHint')) !== true) return;
            force = true;
            resume = window.confirm(t(options.action === 'close' ? 'restart.resumeLabelClose' : 'restart.resumeLabel') + '\n' + t('restart.resumeHint')) === true;
          }
          const response = await fetch(options.api, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: options.action, force, resume }),
          });
          const data = await response.json().catch(() => null);
          if (!response.ok || data?.ok !== true) throw new Error(data?.error ?? 'HTTP ' + response.status);
        } catch (error) {
          window.alert(t(options.failedKey, { message: error?.message ?? String(error) }));
        }
      }

      function restartWithoutPrompt() {
        return appActionWithoutPrompt({
          api: UPDATE_API,
          action: 'restart',
          titleKey: 'restart.title',
          descKey: 'restart.desc',
          unsupportedKey: 'update.restartUnsupported',
          failedKey: 'update.restartFailed',
        });
      }

      function closeWithoutPrompt() {
        return appActionWithoutPrompt({
          api: CLOSE_API,
          action: 'close',
          titleKey: 'close.title',
          descKey: 'close.desc',
          unsupportedKey: 'close.unsupported',
          failedKey: 'close.failed',
        });
      }

      function launcherGroupEntry(groupId) {
        return LAUNCHER_GROUP_PREFIX + groupId;
      }

      function launcherEntryGroupId(entry) {
        return typeof entry === 'string' && entry.startsWith(LAUNCHER_GROUP_PREFIX)
          ? entry.slice(LAUNCHER_GROUP_PREFIX.length)
          : null;
      }

      function makeLauncherGroupId() {
        return 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      }

      /**
       * Reconcile the saved launcher state with the panels that exist right now.
       * Unknown panel keys (unregistered, unpinned) are dropped; panels without
       * a saved position are appended in host order; folders left empty vanish.
       * Pure so the smoke test can cover the merge rules without a DOM.
       * @param {unknown} raw stored value (already parsed)
       * @param {string[]} panelKeys panel keys in host registration order
       * @returns {{order: string[], groups: Record<string, {id: string, name: string, items: string[]}>}}
       */
      function normalizeLauncherState(raw, panelKeys) {
        const known = new Set(Array.isArray(panelKeys) ? panelKeys : []);
        if (raw === null || typeof raw !== 'object') return { order: [...known], groups: {} };
        const groups = {};
        const assigned = new Set();
        const rawGroups = raw.groups !== null && typeof raw.groups === 'object' ? raw.groups : {};
        for (const [groupId, value] of Object.entries(rawGroups)) {
          if (value === null || typeof value !== 'object' || typeof groupId !== 'string' || groupId === '') continue;
          const items = [];
          const list = Array.isArray(value.items) ? value.items : [];
          for (const key of list) {
            if (typeof key !== 'string' || !known.has(key) || assigned.has(key)) continue;
            assigned.add(key);
            items.push(key);
          }
          if (items.length === 0) continue;
          groups[groupId] = {
            id: groupId,
            name: typeof value.name === 'string' ? value.name : '',
            items,
          };
        }
        const order = [];
        const seen = new Set();
        const rawOrder = Array.isArray(raw.order) ? raw.order : [];
        for (const entry of rawOrder) {
          if (typeof entry !== 'string' || seen.has(entry)) continue;
          const groupId = launcherEntryGroupId(entry);
          if (groupId !== null) {
            if (Object.prototype.hasOwnProperty.call(groups, groupId)) {
              order.push(entry);
              seen.add(entry);
            }
            continue;
          }
          if (!known.has(entry) || assigned.has(entry)) continue;
          order.push(entry);
          seen.add(entry);
        }
        for (const key of known) {
          if (assigned.has(key) || seen.has(key)) continue;
          order.push(key);
          seen.add(key);
        }
        for (const groupId of Object.keys(groups)) {
          const entry = launcherGroupEntry(groupId);
          if (seen.has(entry)) continue;
          order.push(entry);
          seen.add(entry);
        }
        return { order, groups };
      }

      /**
       * Replace a folder entry with its members, in the folder's own order, at
       * the exact position the folder occupied. Used by "ungroup" so dissolving
       * a folder is a pure expansion and never scatters the icons to the end.
       * @param {string[]} order current top-level order
       * @param {string} folderEntry the `group:<id>` entry being dissolved
       * @param {string[]} items member keys in folder order
       * @returns {string[]} the new top-level order
       */
      function dissolveGroupOrder(order, folderEntry, items) {
        const source = Array.isArray(order) ? order : [];
        const list = source.filter((entry) => entry !== folderEntry);
        const index = source.indexOf(folderEntry);
        const members = [];
        for (const key of Array.isArray(items) ? items : []) {
          if (typeof key !== 'string' || key === '') continue;
          if (list.includes(key) || members.includes(key)) continue;
          members.push(key);
        }
        const insertAt = index < 0 ? list.length : Math.min(index, list.length);
        list.splice(insertAt, 0, ...members);
        return list;
      }

      /**
       * DOM-driven controller for the sidebar launcher.
       *
       * It works on the host's own `<nav>` panel list: it adds a marker class,
       * turns the list into an `auto-fill` grid, injects synthetic folder tiles,
       * hides the host rows that moved into a folder, and drives drag sorting
       * and the folder flyout with plain DOM (React owns the rows, so every
       * change here is idempotent and re-applied after the host re-renders).
       *
       * Everything it needs from the plugin arrives through `deps`, which keeps
       * this region self-contained and testable.
       * @param {{t?: Function, format?: Function, isEnabled?: Function, read?: Function, write?: Function, listPanels?: Function}} deps
       */
      function createLauncherCore(deps) {
        const options = deps ?? {};
        const t = typeof options.t === 'function' ? options.t : (key) => key;
        const formatText = typeof options.format === 'function'
          ? options.format
          : (template, params) => String(template).replace(/\{(\w+)\}/g, (match, key) =>
            params !== undefined && params !== null && key in params ? String(params[key]) : match);
        const isEnabled = typeof options.isEnabled === 'function' ? options.isEnabled : () => true;
        const readRaw = typeof options.read === 'function' ? options.read : () => null;
        const writeRaw = typeof options.write === 'function' ? options.write : () => {};
        const listPanels = typeof options.listPanels === 'function' ? options.listPanels : () => [];
        const selectConversation = typeof options.selectConversation === 'function' ? options.selectConversation : () => {};
        const openRestart = typeof options.openRestart === 'function' ? options.openRestart : () => false;
        const openClose = typeof options.openClose === 'function' ? options.openClose : () => false;
        /** Right-click action menu enabled (the launcherContextMenu sub-feature). */
        const menuEnabled = typeof options.menuEnabled === 'function' ? options.menuEnabled : () => false;
        /** Extra entries for the action menu, contributed by optional sub-features. */
        const menuEntries = typeof options.menuEntries === 'function' ? options.menuEntries : () => [];
        /** Shared registry of entries contributed by optional sub-features. */
        const menuRegistry = options.menuRegistry instanceof Map ? options.menuRegistry : null;
        /** Open the 能力增强 page (the menu's "settings" entry). */
        const openSettings = typeof options.openSettings === 'function' ? options.openSettings : () => false;

        let nav = null;
        let docObserver = null;
        let navObserver = null;
        let healthTimer = null;
        let queued = 0;
        let syncing = false;
        let started = false;
        let state = { order: [], groups: {} };
        let pendingLoad = true;
        let hostTiles = [];
        let folderButtons = new Map();
        let chatButton = null;
        let restartButton = null;
        let closeButton = null;
        let dropLine = null;
        let drag = null;
        let popup = null;
        let popupDrag = null;
        /** One reposition per frame while the host keeps scrolling. */
        let popupPositionQueued = false;

        function warn(message, error) {
          try {
            console.warn('[dsh-powerup] ' + message, error?.message ?? error);
          } catch {
            /* Console output must never break the launcher. */
          }
        }

        function hasDocument() {
          return typeof document !== 'undefined'
            && document !== null
            && typeof document.querySelector === 'function'
            && document.body !== null
            && document.body !== undefined;
        }

        function scheduleSync() {
          if (queued !== 0 || !started) return;
          if (typeof requestAnimationFrame === 'function') {
            queued = requestAnimationFrame(() => {
              queued = 0;
              sync();
            });
            return;
          }
          if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') {
            queued = window.setTimeout(() => {
              queued = 0;
              sync();
            }, 0);
          }
        }

        function navLooksLikePanelList(candidate) {
          if (candidate === null || candidate === undefined) return false;
          if (typeof candidate.children !== 'object' || candidate.children === null) return false;
          for (const child of [...candidate.children]) {
            if (child.tagName === 'BUTTON') return true;
            /* 0.2.2+ wraps each row in a cell element (div.panelEntry /
               span.moreAnchor) that holds the row button as its first child. */
            if (typeof child.querySelector === 'function' && child.querySelector(':scope > button') !== null) return true;
          }
          return false;
        }

        function queryNav() {
          if (!hasDocument()) return null;
          const marked = document.querySelector('nav[class*="panelList"], nav.dsh-powerup-launcher');
          if (marked !== null && marked !== undefined) return marked;
          const candidates = typeof document.querySelectorAll === 'function' ? document.querySelectorAll('nav') : [];
          for (const candidate of candidates) {
            if (navLooksLikePanelList(candidate)) return candidate;
          }
          return null;
        }

        function observeDocument() {
          if (docObserver !== null || typeof MutationObserver !== 'function' || !hasDocument()) return;
          const root = document.body ?? document.documentElement;
          if (root === null || root === undefined) return;
          docObserver = new MutationObserver(() => {
            const next = queryNav();
            if (next === null) return;
            if (docObserver !== null) {
              docObserver.disconnect();
              docObserver = null;
            }
            attachNav(next);
          });
          docObserver.observe(root, { childList: true, subtree: true });
        }

        function attachNav(element) {
          nav = element;
          element.classList.add('dsh-powerup-launcher');
          if (navObserver !== null) navObserver.disconnect();
          if (typeof MutationObserver === 'function') {
            navObserver = new MutationObserver(() => {
              if (!syncing) scheduleSync();
            });
            navObserver.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
          }
          sync();
        }

        /** True when a row button is the host's "More" launcher (it opens a menu). */
        function rowOpensMenu(buttonEl, wrapper) {
          if (buttonEl === null || typeof buttonEl.getAttribute !== 'function') return false;
          if (buttonEl.hasAttribute('aria-haspopup') || buttonEl.hasAttribute('aria-expanded')) return true;
          if (wrapper !== undefined && wrapper !== null && typeof wrapper.className === 'string'
            && wrapper.className.includes('moreAnchor')) return true;
          return false;
        }

        /** Resolve the host panel rows (and the "more" launcher) into tile records. */
        function collectHostTiles(container) {
          const byLabel = new Map();
          let panels = [];
          try {
            panels = listPanels() ?? [];
          } catch {
            panels = [];
          }
          if (Array.isArray(panels)) {
            for (const panel of panels) {
              if (panel === null || typeof panel !== 'object') continue;
              if (typeof panel.id !== 'string' || typeof panel.label !== 'string') continue;
              if (!byLabel.has(panel.label)) byLabel.set(panel.label, panel.id);
            }
          }
          const tiles = [];
          const usedKeys = new Set();
          for (const child of [...container.children]) {
            if (child.hasAttribute('data-powerup-folder')
              || child.hasAttribute('data-powerup-chat')
              || child.hasAttribute('data-powerup-restart')
              || child.hasAttribute('data-powerup-close')) continue;
            if (typeof child.classList === 'object' && child.classList !== null && child.classList.contains('dsh-powerup-drop-line')) continue;
            /* A host row is either the button itself (older sidebars) or a
               wrapper that carries the row plus its unpin overlay (0.2.2+:
               `div.panelEntry` per panel, `span.moreAnchor` for More). The
               wrapper is the grid cell; its row button is the click target. */
            let gridEl = child;
            let buttonEl = null;
            if (child.tagName === 'BUTTON') buttonEl = child;
            else if (typeof child.querySelector === 'function') {
              buttonEl = child.querySelector(':scope > button[class*="panelRow"]');
              if (buttonEl === null) buttonEl = child.querySelector(':scope > button:not([class*="panelUnpin"])');
              if (buttonEl === null) buttonEl = child.querySelector(':scope > button');
              if (buttonEl === null) continue;
            } else continue;
            const label = buttonEl.getAttribute('aria-label') ?? '';
            if (label === '') continue;
            const isMore = rowOpensMenu(buttonEl, child);
            let key = isMore ? LAUNCHER_MORE_KEY : (byLabel.get(label) ?? 'label:' + label);
            if (key !== LAUNCHER_MORE_KEY && usedKeys.has(key)) {
              let suffix = 2;
              while (usedKeys.has(key + '~' + suffix)) suffix += 1;
              key = key + '~' + suffix;
            }
            usedKeys.add(key);
            gridEl.setAttribute('data-powerup-grid', key);
            if (isMore) gridEl.setAttribute('data-powerup-more', '');
            else gridEl.removeAttribute('data-powerup-more');
            const glyph = typeof gridEl.querySelector === 'function'
              ? gridEl.querySelector('[class*="panelGlyph"], span[aria-hidden="true"]')
              : null;
            tiles.push({
              key,
              label,
              gridEl,
              buttonEl,
              isMore,
              glyphHtml: glyph === null ? '' : glyph.innerHTML,
              active: false,
            });
          }
          return tiles;
        }

        function detectWide(tiles) {
          for (const tile of tiles) {
            if (tile.isMore) continue;
            if (typeof tile.buttonEl.querySelector === 'function' && tile.buttonEl.querySelector('[class*="panelTitle"]') !== null) return true;
            if (tile.buttonEl.children.length >= 2) return true;
          }
          return false;
        }

        function tileByKeyMap() {
          const map = new Map();
          for (const tile of hostTiles) map.set(tile.key, tile);
          return map;
        }

        function buildFolderTile(groupId, group, tiles) {
          let button = folderButtons.get(groupId);
          if (button === undefined || button.isConnected !== true) {
            button = document.createElement('button');
            button.type = 'button';
            button.className = 'dsh-powerup-folder';
            button.setAttribute('data-powerup-folder', groupId);
            button.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              if (drag !== null && drag.active) return;
              toggleFolder(groupId, button);
            });
            nav.appendChild(button);
            folderButtons.set(groupId, button);
          }
          button.setAttribute('data-powerup-folder', groupId);
          button.setAttribute('aria-label', group.name === '' ? t('launcher.groupDefault') : group.name);
          button.setAttribute('title', group.name === '' ? t('launcher.groupDefault') : group.name);
          const signature = group.name + '\u0000' + group.items.join('\u0000');
          if (button.getAttribute('data-powerup-signature') !== signature) {
            button.setAttribute('data-powerup-signature', signature);
            button.textContent = '';
            const stack = document.createElement('span');
            stack.className = 'dsh-powerup-folder-stack';
            for (const key of group.items.slice(0, 4)) {
              const tile = tiles.get(key);
              const mini = document.createElement('span');
              mini.className = 'dsh-powerup-folder-mini';
              mini.innerHTML = tile === undefined ? '' : tile.glyphHtml;
              stack.appendChild(mini);
            }
            if (group.items.length === 1) stack.classList.add('is-single');
            const name = document.createElement('span');
            name.className = 'dsh-powerup-folder-name';
            name.textContent = group.name === '' ? t('launcher.groupDefault') : group.name;
            button.append(stack, name);
          }
          return button;
        }

        /** Refresh a synthetic tile's label and tooltip without churning text. */
        function setSyntheticLabel(button, label, hint) {
          button.setAttribute('aria-label', label);
          button.setAttribute('title', hint === undefined ? label : hint);
          const text = typeof button.querySelector === 'function' ? button.querySelector('.dsh-powerup-synth-label') : null;
          if (text !== null && text.textContent !== label) text.textContent = label;
        }

        /** Build a synthetic tile: shared grid styling, one glyph, one label. */
        function createSyntheticTile(className, attribute, icon) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'dsh-powerup-synth ' + className;
          button.setAttribute(attribute, '');
          button.innerHTML = '<span class="dsh-powerup-synth-glyph" aria-hidden="true">' + icon + '</span><span class="dsh-powerup-synth-label"></span>';
          return button;
        }

        /** The synthetic "back to conversation" tile, created once and re-used. */
        function ensureChatButton() {
          if (chatButton !== null && chatButton.isConnected === true) return chatButton;
          const button = createSyntheticTile('dsh-powerup-chat', 'data-powerup-chat', LAUNCHER_CHAT_ICON);
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (drag !== null && drag.active) return;
            closePopup();
            try {
              selectConversation();
            } catch (error) {
              warn('conversation could not be selected:', error);
            }
          });
          nav.appendChild(button);
          chatButton = button;
          return button;
        }

        /**
         * The synthetic "restart DSH" tile, created once and re-used. It hands
         * the click to the React restart prompt owned by the Plugins overlay,
         * so the sidebar and the pending-restart bar share one confirmation.
         */
        function ensureRestartButton() {
          if (restartButton !== null && restartButton.isConnected === true) return restartButton;
          const button = createSyntheticTile('dsh-powerup-restart', 'data-powerup-restart', LAUNCHER_RESTART_ICON);
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (drag !== null && drag.active) return;
            closePopup();
            try {
              if (openRestart() === false) warn('the restart prompt is not available in this host');
            } catch (error) {
              warn('restart prompt could not be opened:', error);
            }
          });
          nav.appendChild(button);
          restartButton = button;
          return button;
        }

        /**
         * The synthetic "close DSH" tile. Like the restart tile it opens the
         * React confirmation owned by the Plugins overlay (same dialog, its own
         * route), so closing asks before ending the app.
         */
        function ensureCloseButton() {
          if (closeButton !== null && closeButton.isConnected === true) return closeButton;
          const button = createSyntheticTile('dsh-powerup-close', 'data-powerup-close', LAUNCHER_CLOSE_ICON);
          button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (drag !== null && drag.active) return;
            closePopup();
            try {
              if (openClose() === false) warn('the close prompt is not available in this host');
            } catch (error) {
              warn('close prompt could not be opened:', error);
            }
          });
          nav.appendChild(button);
          closeButton = button;
          return button;
        }

        /** The synthetic tile buttons, for drag candidates and hit-testing. */
        function syntheticTileButtons() {
          return new Map([
            [LAUNCHER_CHAT_KEY, chatButton],
            [LAUNCHER_RESTART_KEY, restartButton],
            [LAUNCHER_CLOSE_KEY, closeButton],
          ]);
        }

        /**
         * Full tile records for the synthetic tiles, so a folder can list,
         * stack and open them exactly like a host panel row.
         */
        function syntheticTileRecords() {
          const records = new Map();
          const add = (key, button, label, glyph, active) => {
            if (button === null || button.isConnected !== true) return;
            records.set(key, {
              key,
              label,
              glyphHtml: glyph,
              buttonEl: button,
              gridEl: button,
              isMore: false,
              active: active === true,
            });
          };
          add(LAUNCHER_CHAT_KEY, chatButton, t('launcher.backToConversation'), LAUNCHER_CHAT_ICON,
            hostTiles.every((tile) => tile.active !== true));
          add(LAUNCHER_RESTART_KEY, restartButton, t('launcher.restart'), LAUNCHER_RESTART_ICON);
          add(LAUNCHER_CLOSE_KEY, closeButton, t('launcher.close'), LAUNCHER_CLOSE_ICON);
          return records;
        }

        /** Host rows plus synthetic tiles; folders can hold either kind. */
        function tileMap() {
          return new Map([...syntheticTileRecords(), ...tileByKeyMap()]);
        }

        /**
         * Apply the shared state (label, visibility, grid position) to one
         * synthetic tile. A tile that a folder hides disappears from the grid.
         */
        function syncSyntheticTile(button, key, label, hint, wide, memberOf, orderIndex) {
          setSyntheticLabel(button, label, hint);
          button.style.display = wide && !memberOf.has(key) ? '' : 'none';
          const position = orderIndex.get(key);
          button.style.order = position === undefined ? '' : String(position);
        }

        function hideDropLine() {
          if (dropLine !== null) dropLine.style.display = 'none';
          if (nav !== null && typeof nav.querySelectorAll === 'function') {
            for (const element of nav.querySelectorAll('.dsh-powerup-merge-target')) element.classList.remove('dsh-powerup-merge-target');
          }
        }

        function clearVisuals() {
          closePopup();
          endDrag();
          hideDropLine();
          folderButtons.forEach((button) => button.remove());
          folderButtons = new Map();
          if (chatButton !== null) chatButton.style.display = 'none';
          if (restartButton !== null) restartButton.style.display = 'none';
          if (closeButton !== null) closeButton.style.display = 'none';
          if (dropLine !== null) {
            dropLine.remove();
            dropLine = null;
          }
          if (nav !== null) {
            nav.classList.remove('dsh-powerup-launcher', 'dsh-powerup-launcher-wide');
            for (const tile of hostTiles) {
              tile.gridEl.classList.remove('dsh-powerup-dragging', 'dsh-powerup-merge-target');
              tile.gridEl.style.order = '';
              tile.gridEl.style.display = '';
            }
          }
          hostTiles = [];
        }

        function readPersisted() {
          try {
            const text = readRaw();
            if (typeof text !== 'string' || text === '') return null;
            return JSON.parse(text);
          } catch {
            return null;
          }
        }

        function sync() {
          if (!started || syncing || !hasDocument()) return;
          if (nav === null || nav.isConnected !== true) {
            const next = queryNav();
            if (next === null) {
              if (docObserver === null) observeDocument();
              return;
            }
            attachNav(next);
            return;
          }
          syncing = true;
          try {
            if (isEnabled() !== true) {
              clearVisuals();
              return;
            }
            nav.classList.add('dsh-powerup-launcher');
            hostTiles = collectHostTiles(nav);
            const wide = detectWide(hostTiles);
            nav.classList.toggle('dsh-powerup-launcher-wide', wide);
            const panelKeys = [LAUNCHER_CHAT_KEY, LAUNCHER_RESTART_KEY, LAUNCHER_CLOSE_KEY, ...hostTiles.map((tile) => tile.key)];
            if (pendingLoad) {
              pendingLoad = false;
              state = normalizeLauncherState(readPersisted(), panelKeys);
            } else {
              state = normalizeLauncherState(state, panelKeys);
            }
            const memberOf = new Map();
            for (const group of Object.values(state.groups)) {
              for (const key of group.items) memberOf.set(key, group.id);
            }
            const orderIndex = new Map(state.order.map((entry, index) => [entry, index]));
            for (const tile of hostTiles) {
              tile.active = tile.buttonEl.getAttribute('aria-current') === 'page';
              const hidden = wide && memberOf.has(tile.key);
              /* Inline display (not a class): React rewrites className when the
                 active panel changes and would drop an added class. */
              tile.gridEl.style.display = hidden ? 'none' : '';
              const position = orderIndex.get(tile.key);
              tile.gridEl.style.order = position === undefined ? '' : String(position);
              if (tile.active) tile.gridEl.setAttribute('data-powerup-active', '');
              else tile.gridEl.removeAttribute('data-powerup-active');
            }
            const chat = ensureChatButton();
            syncSyntheticTile(chat, LAUNCHER_CHAT_KEY, t('launcher.backToConversation'), undefined, wide, memberOf, orderIndex);
            chat.classList.toggle('is-active', hostTiles.every((tile) => tile.active !== true));
            const restart = ensureRestartButton();
            syncSyntheticTile(restart, LAUNCHER_RESTART_KEY, t('launcher.restart'), t('launcher.restartHint'), wide, memberOf, orderIndex);
            const close = ensureCloseButton();
            syncSyntheticTile(close, LAUNCHER_CLOSE_KEY, t('launcher.close'), t('launcher.closeHint'), wide, memberOf, orderIndex);
            const tiles = tileMap();
            const live = new Set();
            for (const [groupId, group] of Object.entries(state.groups)) {
              live.add(groupId);
              const button = buildFolderTile(groupId, group, tiles);
              button.style.display = wide ? '' : 'none';
              const position = orderIndex.get(launcherGroupEntry(groupId));
              button.style.order = position === undefined ? String(state.order.length + 2) : String(position);
              const active = group.items.some((key) => tiles.get(key)?.active === true);
              button.classList.toggle('is-active', active);
            }
            for (const [groupId, button] of [...folderButtons]) {
              if (live.has(groupId)) continue;
              button.remove();
              folderButtons.delete(groupId);
            }
            if (popup !== null && popupDrag === null) {
              if (state.groups[popup.groupId] === undefined) closePopup();
              else refreshPopup();
            }
            /* The host re-renders the sidebar constantly (a new session, a
               pin, a status dot). Keep an open action menu in step instead of
               leaving it with a stale entry list. */
            if (actionMenu !== null) refreshActionMenu();
          } catch (error) {
            warn('launcher sync failed:', error);
          } finally {
            syncing = false;
          }
        }

        function save() {
          try {
            writeRaw(JSON.stringify(state));
          } catch (error) {
            warn('launcher state could not be saved:', error);
          }
        }

        // ----------------------------------------------------------------
        // Folder flyout
        // ----------------------------------------------------------------
        function toggleFolder(groupId, anchor) {
          if (popup !== null && popup.groupId === groupId) {
            closePopup();
            return;
          }
          openFolder(groupId, anchor);
        }

        function openFolder(groupId, anchor) {
          if (!hasDocument() || state.groups[groupId] === undefined) return;
          closePopup();
          const element = document.createElement('div');
          element.className = 'dsh-powerup-folder-pop';
          element.setAttribute('role', 'dialog');
          element.setAttribute('aria-label', state.groups[groupId].name === '' ? t('launcher.groupDefault') : state.groups[groupId].name);
          element.setAttribute('data-powerup-folder-pop', groupId);
          document.body.appendChild(element);
          popup = { element, groupId, anchor };
          renderPopup();
          positionPopup();
          const reveal = () => {
            if (popup !== null && popup.element === element) element.classList.add('is-open');
          };
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
          else reveal();
          document.addEventListener('pointerdown', onPopupOutside, true);
          document.addEventListener('keydown', onPopupKey, true);
          if (typeof window !== 'undefined' && window !== null && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', onPopupViewportChange, true);
            window.addEventListener('scroll', onPopupViewportChange, true);
          }
        }

        function closePopup() {
          if (popup === null) return;
          endPopupDrag();
          const element = popup.element;
          popup = null;
          document.removeEventListener('pointerdown', onPopupOutside, true);
          document.removeEventListener('keydown', onPopupKey, true);
          if (typeof window !== 'undefined' && window !== null && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', onPopupViewportChange, true);
            window.removeEventListener('scroll', onPopupViewportChange, true);
          }
          element.classList.remove('is-open');
          const remove = () => {
            if (element.parentNode !== null) element.remove();
          };
          if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') {
            window.setTimeout(remove, 170);
          } else {
            remove();
          }
        }

        function onPopupOutside(event) {
          if (popup === null) return;
          const target = event.target;
          if (target === null || target === undefined) return;
          if (typeof popup.element.contains === 'function' && popup.element.contains(target)) return;
          if (popup.anchor !== null && popup.anchor !== undefined && typeof popup.anchor.contains === 'function' && popup.anchor.contains(target)) return;
          closePopup();
        }

        function onPopupKey(event) {
          if (popup === null || event.key !== 'Escape') return;
          const target = event.target;
          const tag = target !== null && target !== undefined && typeof target.tagName === 'string' ? target.tagName : '';
          if (tag === 'INPUT' && typeof popup.element.contains === 'function' && popup.element.contains(target)) return;
          closePopup();
        }

        /**
         * Scrolling and resizing are not dismissals. The host scrolls its own
         * transcript while a response streams and appends rows as it goes; a
         * resize can come from the devtools or a zoom. Only an outside press,
         * `Escape`, or the folder going away closes the flyout, so follow the
         * anchor instead of tearing the panel down.
         */
        function onPopupViewportChange(event) {
          if (popup === null) return;
          const target = event === null || event === undefined ? null : event.target;
          if (target !== null && target !== undefined
            && typeof popup.element.contains === 'function' && popup.element.contains(target)) return;
          schedulePopupPosition();
        }

        /** Coalesce position updates coming from host re-renders and scrolls. */
        function schedulePopupPosition() {
          if (popup === null || popupPositionQueued) return;
          popupPositionQueued = true;
          const run = () => {
            popupPositionQueued = false;
            if (popup !== null) positionPopup();
          };
          if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
          else run();
        }

        // ----------------------------------------------------------------
        // Action menu (right-click on the launcher)
        // ----------------------------------------------------------------
        let actionMenu = null;

        /** Close and unmount the right-click action menu. */
        function closeActionMenu() {
          if (actionMenu === null) return;
          const element = actionMenu.element;
          actionMenu = null;
          document.removeEventListener('pointerdown', onActionMenuOutside, true);
          document.removeEventListener('keydown', onActionMenuKey, true);
          if (typeof window !== 'undefined' && window !== null && typeof window.removeEventListener === 'function') {
            window.removeEventListener('resize', onActionMenuViewportChange, true);
            window.removeEventListener('scroll', onActionMenuViewportChange, true);
          }
          element.remove();
        }

        /**
         * The menu is anchored to a pointer position, not to a node, so a
         * scroll or a resize can never invalidate it: clamp it back into the
         * viewport and keep it open. Only an outside press, `Escape`, or an
         * explicit action dismisses it — the host appends transcript rows and
         * scrolls them into view while a response streams, and that must not
         * tear down a menu the user is reading.
         */
        function onActionMenuViewportChange(event) {
          if (actionMenu === null) return;
          const target = event === null || event === undefined ? null : event.target;
          if (target !== null && target !== undefined
            && typeof actionMenu.element.contains === 'function' && actionMenu.element.contains(target)) return;
          positionActionMenu();
        }

        /** Clamp the open menu into the viewport, keeping its pointer origin. */
        function positionActionMenu() {
          if (actionMenu === null) return;
          const element = actionMenu.element;
          const width = element.offsetWidth || 200;
          const height = element.offsetHeight || 80;
          const viewWidth = (typeof window !== 'undefined' && window !== null && window.innerWidth) || 1280;
          const viewHeight = (typeof window !== 'undefined' && window !== null && window.innerHeight) || 900;
          const margin = 10;
          element.style.left = Math.round(Math.max(margin, Math.min(actionMenu.x, viewWidth - width - margin))) + 'px';
          element.style.top = Math.round(Math.max(margin, Math.min(actionMenu.y, viewHeight - height - margin))) + 'px';
        }

        /** A stable signature of the menu's current entries, for refresh checks. */
        function actionMenuSignature(entries) {
          return entries
            .map((entry) => (entry.separator === true ? '|' : `${entry.id}\u0000${entry.label ?? ''}`))
            .join('\u0001');
        }

        /**
         * Re-read the entries while the menu is open. A sub-feature that
         * appears or disappears (an installable plugin, a settings page) must
         * change the menu in place instead of leaving a stale list behind.
         */
        function refreshActionMenu() {
          if (actionMenu === null) return;
          const entries = currentMenuEntries(actionMenu.target);
          if (entries.length === 0) {
            closeActionMenu();
            return;
          }
          if (actionMenuSignature(entries) === actionMenu.signature) {
            positionActionMenu();
            return;
          }
          actionMenu.signature = actionMenuSignature(entries);
          actionMenu.entries = entries;
          fillActionMenu(actionMenu.element, entries);
          positionActionMenu();
        }

        /** Build the menu rows into an existing menu element. */
        function fillActionMenu(element, entries) {
          element.textContent = '';
          for (const entry of entries) {
            if (entry.separator === true) {
              const sep = document.createElement('div');
              sep.className = 'dsh-powerup-action-menu-sep';
              sep.setAttribute('role', 'separator');
              element.appendChild(sep);
              continue;
            }
            const item = document.createElement('button');
            item.type = 'button';
            item.className = 'dsh-powerup-action-menu-item';
            item.setAttribute('role', 'menuitem');
            if (typeof entry.id === 'string' && entry.id !== '') item.setAttribute('data-powerup-menu-entry', entry.id);
            if (typeof entry.icon === 'string' && entry.icon !== '') {
              const icon = document.createElement('span');
              icon.className = 'dsh-powerup-action-menu-icon';
              icon.setAttribute('aria-hidden', 'true');
              icon.innerHTML = entry.icon;
              item.appendChild(icon);
            }
            const label = document.createElement('span');
            label.className = 'dsh-powerup-action-menu-label';
            label.textContent = typeof entry.label === 'string' && entry.label !== '' ? entry.label : entry.id;
            item.appendChild(label);
            if (typeof entry.hint === 'string' && entry.hint !== '') {
              item.setAttribute('title', entry.hint);
              item.setAttribute('aria-label', entry.hint);
            }
            item.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              closeActionMenu();
              try {
                entry.run();
              } catch (error) {
                warn('launcher menu entry failed:', error);
              }
            });
            element.appendChild(item);
          }
        }

        function onActionMenuOutside(event) {
          if (actionMenu === null) return;
          const target = event.target;
          if (target === null || target === undefined) return;
          if (typeof actionMenu.element.contains === 'function' && actionMenu.element.contains(target)) return;
          closeActionMenu();
        }

        function onActionMenuKey(event) {
          if (actionMenu === null || event.key !== 'Escape') return;
          closeActionMenu();
        }

        /**
         * Collect the entries the menu should show right now: the built-in
         * launcher actions first, then whatever optional sub-features
         * contributed (via the registry Map and the `menuEntries` hook).
         * Built-ins mean the menu is never empty, so right-click always does
         * something instead of silently doing nothing.
         * @param {object | null} target the tile or button the menu was opened
         *   on, so an entry can act on that specific tile instead of a default
         * @returns {Array<object>} normalized entry records
         */
        function currentMenuEntries(target = null) {
          const collected = [];
          const push = (entry) => {
            if (entry === null || typeof entry !== 'object') return;
            if (typeof entry.id !== 'string' || entry.id === '') return;
            if (typeof entry.run !== 'function') return;
            if (collected.some((existing) => existing.id === entry.id)) return;
            collected.push(entry);
          };
          for (const entry of builtinMenuEntries()) push(entry);
          if (menuRegistry !== null) {
            for (const entry of menuRegistry.values()) push(entry);
          }
          try {
            const extra = menuEntries(target);
            if (Array.isArray(extra)) for (const entry of extra) push(entry);
          } catch (error) {
            warn('launcher menu entries failed:', error);
          }
          return collected;
        }

        /** The always-available launcher actions. */
        function builtinMenuEntries() {
          return [
            {
              id: 'open-settings',
              label: t('launcher.menuSettings'),
              hint: t('launcher.menuSettingsHint'),
              run: () => {
                if (openSettings() !== true) toastMessage(t('launcher.menuSettingsUnavailable'));
              },
            },
          ];
        }

        /**
         * Forget the saved order/folders and re-apply host order. No longer a
         * menu entry (the layout is reset by re-pinning instead); kept for the
         * debug surface and for hosts that want to script it.
         */
        function resetLauncherLayout() {
          state = { order: [], groups: {} };
          pendingLoad = false;
          try {
            writeRaw('');
          } catch (error) {
            warn('launcher layout could not be cleared:', error);
          }
          closePopup();
          sync();
        }

        /**
         * Open the launcher action menu at a pointer position.
         * @param {number} x viewport x
         * @param {number} y viewport y
         * @param {object | null} target the tile descriptor the menu was opened
         *   on, so an entry can act on that specific tile
         */
        function openActionMenu(x, y, target = null) {
          if (!hasDocument()) return;
          const entries = currentMenuEntries(target);
          if (entries.length === 0) return;
          closeActionMenu();
          const element = document.createElement('div');
          element.className = 'dsh-powerup-action-menu';
          element.setAttribute('role', 'menu');
          element.setAttribute('aria-label', t('launcher.menuTitle'));
          fillActionMenu(element, entries);
          if (element.childElementCount === 0) return;
          document.body.appendChild(element);
          actionMenu = { element, x, y, target, entries, signature: actionMenuSignature(entries) };
          positionActionMenu();
          document.addEventListener('pointerdown', onActionMenuOutside, true);
          document.addEventListener('keydown', onActionMenuKey, true);
          if (typeof window !== 'undefined' && window !== null && typeof window.addEventListener === 'function') {
            window.addEventListener('resize', onActionMenuViewportChange, true);
            window.addEventListener('scroll', onActionMenuViewportChange, true);
          }
          const first = element.querySelector('[role="menuitem"]');
          if (first !== null && typeof first.focus === 'function') first.focus();
        }

        /** Capture-phase contextmenu handler: opens the action menu on the launcher nav and inside folder flyouts. */
        function onNavContextMenu(event) {
          if (menuEnabled() !== true) return;
          const target = event.target;
          if (!(target instanceof Element) && (target === null || typeof target?.closest !== 'function')) return;
          if (typeof target.closest !== 'function') return;
          /* The folder flyout is appended to document.body, not the nav, so a
             right-click on one of its tiles never matched the nav-only check.
             Accept both surfaces. */
          const inNav = target.closest('nav.dsh-powerup-launcher') !== null;
          const inFolder = popup !== null && target.closest('.dsh-powerup-folder-pop') !== null;
          if (!inNav && !inFolder) return;
          // Do not hijack the browser menu inside text fields (launcher rename).
          if (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') !== null) return;
          event.preventDefault();
          event.stopPropagation();
          /* A right-click inside a folder would otherwise leave the flyout open
             underneath the action menu; close it so only the menu remains. */
          if (inFolder) closePopup();
          /* Which tile was right-clicked decides what the menu's entries act
             on: the install entry opens that plugin's own install card. */
          openActionMenu(event.clientX, event.clientY, describeTile(target));
        }

        function positionPopup() {
          if (popup === null) return;
          /* The host replaces sidebar rows on its own re-renders; a folder
             button that was rebuilt is still the right anchor, so re-resolve
             it by group id before giving up on the current node. */
          if (popup.anchor === null || popup.anchor === undefined
            || popup.anchor.isConnected === false
            || typeof popup.anchor.getBoundingClientRect !== 'function') {
            const live = folderButtons.get(popup.groupId);
            if (live !== undefined && live !== null && live.isConnected === true) popup.anchor = live;
          }
          const anchor = popup.anchor;
          const element = popup.element;
          if (anchor === null || anchor === undefined || typeof anchor.getBoundingClientRect !== 'function') return;
          const rect = anchor.getBoundingClientRect();
          if (rect.width === 0 && rect.height === 0) {
            /* No geometry yet (a collapsed sidebar, a hidden tile): keep the
               panel where it is rather than snapping it to the corner. */
            return;
          }
          const width = element.offsetWidth || 0;
          const height = element.offsetHeight || 0;
          const viewWidth = (typeof window !== 'undefined' && window !== null && window.innerWidth) || 1280;
          const viewHeight = (typeof window !== 'undefined' && window !== null && window.innerHeight) || 900;
          const gap = 8;
          const margin = 10;
          let left = rect.right + gap;
          let originX = 'left';
          if (left + width > viewWidth - margin) {
            const alternate = rect.left - gap - width;
            if (alternate >= margin) {
              left = alternate;
              originX = 'right';
            } else {
              left = Math.max(margin, viewWidth - width - margin);
            }
          }
          const top = Math.max(margin, Math.min(rect.top - 6, viewHeight - height - margin));
          element.style.left = Math.round(left) + 'px';
          element.style.top = Math.round(top) + 'px';
          element.style.transformOrigin = originX + ' 22%';
        }

        function popupSignature(group) {
          return group.name + '\u0000' + group.items.join('\u0000');
        }

        /** Re-render the flyout only when its roster or name actually changed. */
        function refreshPopup() {
          if (popup === null) return;
          const group = state.groups[popup.groupId];
          if (group === undefined) {
            closePopup();
            return;
          }
          if (popup.signature === popupSignature(group)) {
            positionPopup();
            return;
          }
          renderPopup();
        }

        function renderPopup() {
          if (popup === null) return;
          const group = state.groups[popup.groupId];
          if (group === undefined) {
            closePopup();
            return;
          }
          popup.signature = popupSignature(group);
          const element = popup.element;
          element.textContent = '';
          const head = document.createElement('div');
          head.className = 'dsh-powerup-folder-pop-head';          const title = document.createElement('button');
          title.type = 'button';
          title.className = 'dsh-powerup-folder-pop-title';
          title.textContent = group.name === '' ? t('launcher.groupDefault') : group.name;
          title.setAttribute('title', t('launcher.renameHint'));
          title.addEventListener('click', beginRename);
          const count = document.createElement('span');
          count.className = 'dsh-powerup-folder-pop-count';
          count.textContent = formatText(t('launcher.count'), { count: group.items.length });
          const dissolve = document.createElement('button');
          dissolve.type = 'button';
          dissolve.className = 'dsh-powerup-folder-pop-action';
          dissolve.textContent = t('launcher.dissolve');
          dissolve.addEventListener('click', () => dissolveGroup(popup === null ? null : popup.groupId));
          head.append(title, count, dissolve);
          const grid = document.createElement('div');
          grid.className = 'dsh-powerup-folder-grid';
          const tiles = tileMap();
          for (const key of group.items) {
            const tile = tiles.get(key);
            if (tile === undefined) continue;
            const item = document.createElement('div');
            item.className = 'dsh-powerup-folder-item';
            item.setAttribute('role', 'button');
            item.setAttribute('tabindex', '0');
            item.setAttribute('aria-label', tile.label);
            item.setAttribute('data-powerup-item', key);
            const glyph = document.createElement('span');
            glyph.className = 'dsh-powerup-folder-item-glyph';
            glyph.innerHTML = tile.glyphHtml;
            const label = document.createElement('span');
            label.className = 'dsh-powerup-folder-item-label';
            label.textContent = tile.label;
            const remove = document.createElement('span');
            remove.className = 'dsh-powerup-folder-item-remove';
            remove.setAttribute('role', 'button');
            remove.setAttribute('tabindex', '0');
            remove.setAttribute('aria-label', t('launcher.removeItem'));
            remove.setAttribute('title', t('launcher.removeItem'));
            remove.textContent = '\u00d7';
            remove.addEventListener('click', (event) => {
              event.preventDefault();
              event.stopPropagation();
              removeFromGroup(popup === null ? null : popup.groupId, key);
            });
            remove.addEventListener('keydown', (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              event.stopPropagation();
              removeFromGroup(popup === null ? null : popup.groupId, key);
            });
            item.append(glyph, label, remove);
            item.addEventListener('pointerdown', onPopupItemPointerDown);
            item.addEventListener('click', () => {
              if (popupDrag !== null && popupDrag.moved === true) return;
              selectPanel(tile);
            });
            item.addEventListener('keydown', (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              selectPanel(tile);
            });
            grid.appendChild(item);
          }
          element.append(head, grid);
          positionPopup();
        }

        // ----------------------------------------------------------------
        // Drag inside the flyout: reorder members, or drag one out to the grid
        // ----------------------------------------------------------------
        function popupItemElements() {
          if (popup === null) return [];
          return [...popup.element.querySelectorAll('.dsh-powerup-folder-item')];
        }

        function onPopupItemPointerDown(event) {
          if (popup === null) return;
          if (event.button !== undefined && event.button !== 0) return;
          const target = event.target;
          if (target === null || target === undefined || typeof target.closest !== 'function') return;
          if (target.closest('.dsh-powerup-folder-item-remove') !== null) return;
          const item = target.closest('.dsh-powerup-folder-item');
          if (item === null) return;
          const key = item.getAttribute('data-powerup-item');
          if (key === null || key === '') return;
          popupDrag = {
            groupId: popup.groupId,
            key,
            item,
            startX: event.clientX,
            startY: event.clientY,
            active: false,
            moved: false,
            outside: false,
            ghost: null,
            offsetX: 0,
            offsetY: 0,
          };
          document.addEventListener('pointermove', onPopupItemMove, { capture: true, passive: false });
          document.addEventListener('pointerup', onPopupItemUp, true);
          document.addEventListener('pointercancel', onPopupItemUp, true);
        }

        function beginPopupDrag() {
          if (popupDrag === null || popup === null) return;
          popupDrag.active = true;
          popupDrag.moved = true;
          const rect = popupDrag.item.getBoundingClientRect();
          const ghost = popupDrag.item.cloneNode(true);
          ghost.className = 'dsh-powerup-folder-item-ghost';
          ghost.removeAttribute('data-powerup-item');
          ghost.style.width = rect.width + 'px';
          ghost.style.height = rect.height + 'px';
          ghost.style.left = rect.left + 'px';
          ghost.style.top = rect.top + 'px';
          document.body.appendChild(ghost);
          popupDrag.ghost = ghost;
          popupDrag.offsetX = popupDrag.startX - rect.left;
          popupDrag.offsetY = popupDrag.startY - rect.top;
          popupDrag.item.classList.add('is-dragging');
          popup.element.classList.add('is-reordering');
        }

        function onPopupItemMove(event) {
          if (popupDrag === null || popup === null) return;
          if (!popupDrag.active) {
            const dx = event.clientX - popupDrag.startX;
            const dy = event.clientY - popupDrag.startY;
            if (Math.sqrt(dx * dx + dy * dy) < 5) return;
            beginPopupDrag();
          }
          if (typeof event.preventDefault === 'function') event.preventDefault();
          if (popupDrag.ghost !== null) {
            popupDrag.ghost.style.left = Math.round(event.clientX - popupDrag.offsetX) + 'px';
            popupDrag.ghost.style.top = Math.round(event.clientY - popupDrag.offsetY) + 'px';
          }
          const rect = popup.element.getBoundingClientRect();
          const outside = event.clientX < rect.left - 12 || event.clientX > rect.right + 12
            || event.clientY < rect.top - 12 || event.clientY > rect.bottom + 12;
          if (outside !== popupDrag.outside) {
            popupDrag.outside = outside;
            popup.element.classList.toggle('is-dragging-out', outside);
          }
          if (outside) return;
          const hit = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(event.clientX, event.clientY) : null;
          const targetItem = hit !== null && hit !== undefined && typeof hit.closest === 'function' ? hit.closest('.dsh-powerup-folder-item') : null;
          if (targetItem === null || targetItem === popupDrag.item || popup.element.contains(targetItem) !== true) return;
          const targetRect = targetItem.getBoundingClientRect();
          const centerX = targetRect.left + targetRect.width / 2;
          const centerY = targetRect.top + targetRect.height / 2;
          /* Same row → compare along the row; another row → compare vertically. */
          const sameRow = Math.abs(event.clientY - centerY) <= targetRect.height / 2;
          const before = sameRow ? event.clientX < centerX : event.clientY < centerY;
          const grid = targetItem.parentNode;
          if (grid === null) return;
          if (before) grid.insertBefore(popupDrag.item, targetItem);
          else grid.insertBefore(popupDrag.item, targetItem.nextSibling);
        }

        function endPopupDrag() {
          document.removeEventListener('pointermove', onPopupItemMove, { capture: true, passive: false });
          document.removeEventListener('pointerup', onPopupItemUp, true);
          document.removeEventListener('pointercancel', onPopupItemUp, true);
          if (popupDrag !== null) {
            if (popupDrag.ghost !== null) popupDrag.ghost.remove();
            if (popupDrag.item !== undefined) popupDrag.item.classList.remove('is-dragging');
            if (popup !== null) popup.element.classList.remove('is-reordering', 'is-dragging-out');
          }
          popupDrag = null;
        }

        function onPopupItemUp() {
          if (popupDrag === null) return;
          const data = popupDrag;
          const active = data.active;
          const outside = data.outside;
          endPopupDrag();
          if (!active) return;
          suppressNextClick();
          if (popup === null) return;
          if (outside) {
            if (detachFromGroup(data.groupId, data.key)) {
              closePopup();
              sync();
            }
            return;
          }
          const group = state.groups[data.groupId];
          if (group === undefined) return;
          const items = popupItemElements()
            .map((element) => element.getAttribute('data-powerup-item'))
            .filter((key) => typeof key === 'string' && key !== '');
          if (items.length !== group.items.length) {
            renderPopup();
            return;
          }
          state = { order: state.order, groups: { ...state.groups, [data.groupId]: { ...group, items } } };
          save();
          sync();
        }

        function beginRename() {
          if (popup === null) return;
          const group = state.groups[popup.groupId];
          if (group === undefined) return;
          const current = popup.element.querySelector('.dsh-powerup-folder-pop-title');
          if (current === null) return;
          const input = document.createElement('input');
          input.type = 'text';
          input.className = 'dsh-powerup-folder-pop-input';
          input.value = group.name;
          input.placeholder = t('launcher.groupDefault');
          input.setAttribute('maxlength', '24');
          const commit = () => {
            if (popup === null) return;
            const target = state.groups[popup.groupId];
            if (target === undefined) return;
            const name = input.value.trim().slice(0, 24);
            if (name === target.name) {
              renderPopup();
              return;
            }
            state = { order: state.order, groups: { ...state.groups, [popup.groupId]: { ...target, name } } };
            save();
            sync();
          };
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commit();
            } else if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              renderPopup();
            }
          });
          input.addEventListener('blur', commit);
          current.replaceWith(input);
          if (typeof input.focus === 'function') {
            input.focus();
            if (typeof input.select === 'function') input.select();
          }
        }

        /**
         * Activate one grid or folder flyout tile. The host's "more" row is
         * wrapped in a Menu root; when a folder hides it, the menu would anchor
         * to a zero-sized element, so briefly restore its box (transparent) and
         * let the host open the menu near the grid, then hide it again.
         */
        function selectPanel(tile) {
          try {
            const hiddenMore = tile.isMore === true
              && tile.gridEl !== undefined
              && typeof tile.gridEl.style === 'object'
              && tile.gridEl.style.display === 'none';
            if (hiddenMore) {
              const element = tile.gridEl;
              const restore = { display: element.style.display, opacity: element.style.opacity, pointerEvents: element.style.pointerEvents };
              element.style.display = '';
              element.style.opacity = '0';
              element.style.pointerEvents = 'none';
              if (typeof element.getBoundingClientRect === 'function') void element.getBoundingClientRect();
              tile.buttonEl.click();
              const reset = () => {
                element.style.display = restore.display;
                element.style.opacity = restore.opacity;
                element.style.pointerEvents = restore.pointerEvents;
              };
              if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') window.setTimeout(reset, 400);
              else reset();
            } else {
              tile.buttonEl.click();
            }
          } catch (error) {
            warn('panel could not be selected:', error);
          }
          closePopup();
        }

        /**
         * Take one member out of a folder and put it back on the grid right
         * after the folder (the folder dissolves when it becomes empty).
         * @returns {boolean} whether the member was removed.
         */
        function detachFromGroup(groupId, key) {
          if (groupId === null || typeof groupId !== 'string' || typeof key !== 'string') return false;
          const group = state.groups[groupId];
          if (group === undefined) return false;
          const items = group.items.filter((entry) => entry !== key);
          const groups = { ...state.groups };
          const folderEntry = launcherGroupEntry(groupId);
          let order = state.order.filter((entry) => entry !== key);
          const folderIndex = order.indexOf(folderEntry);
          if (items.length === 0) {
            delete groups[groupId];
            order = order.filter((entry) => entry !== folderEntry);
            if (folderIndex >= 0) order.splice(folderIndex, 0, key);
            else order.push(key);
          } else {
            groups[groupId] = { ...group, items };
            const insertAt = folderIndex >= 0 ? folderIndex + 1 : order.length;
            order.splice(insertAt, 0, key);
          }
          state = { order: dedupeEntries(order), groups };
          save();
          return true;
        }

        function removeFromGroup(groupId, key) {
          if (!detachFromGroup(groupId, key)) return;
          sync();
        }

        function dissolveGroup(groupId) {
          if (groupId === null || typeof groupId !== 'string') return;
          const group = state.groups[groupId];
          if (group === undefined) return;
          const groups = { ...state.groups };
          delete groups[groupId];
          const order = dissolveGroupOrder(state.order, launcherGroupEntry(groupId), group.items);
          state = { order, groups };
          save();
          closePopup();
          sync();
        }

        // ----------------------------------------------------------------
        // Drag sorting and folder merging
        // ----------------------------------------------------------------
        function topLevelCandidates(excludeKey) {
          const candidates = [];
          const synthetic = syntheticTileButtons();
          for (const entry of state.order) {
            if (entry === excludeKey) continue;
            const synth = synthetic.get(entry);
            if (synth !== undefined) {
              if (synth !== null && synth.isConnected === true && synth.style.display !== 'none') {
                candidates.push({ key: entry, el: synth, kind: 'synthetic' });
              }
              continue;
            }
            const groupId = launcherEntryGroupId(entry);
            if (groupId !== null) {
              const button = folderButtons.get(groupId);
              if (button !== undefined && button.isConnected === true) candidates.push({ key: entry, el: button, kind: 'folder' });
              continue;
            }
            const tile = hostTiles.find((candidate) => candidate.key === entry);
            if (tile === undefined) continue;
            if (tile.gridEl.style.display === 'none') continue;
            candidates.push({ key: entry, el: tile.gridEl, kind: 'panel' });
          }
          return candidates;
        }

        function describeTile(target) {
          if (target === null || target === undefined || typeof target.closest !== 'function') return null;
          /* Folder flyout items carry their tile key on data-powerup-item and
             live outside the nav, so resolve them before the nav-only paths. */
          const folderItem = target.closest('[data-powerup-item]');
          if (folderItem !== null && popup !== null && popup.element.contains(folderItem)) {
            const key = folderItem.getAttribute('data-powerup-item');
            const tile = tileMap().get(key);
            if (tile !== undefined) {
              return { kind: tile.isMore ? 'more' : 'panel', key: tile.key, label: tile.label, gridEl: tile.gridEl };
            }
          }
          const button = target.closest('button');
          if (button !== null && nav !== null && nav.contains(button)) {
            const described = describeButton(button);
            if (described !== null) return described;
          }
          /* A press on the cell padding (or the unpin overlay) still belongs to
             the tile that owns the cell. */
          const cell = target.closest('[data-powerup-grid]');
          if (cell === null || nav === null || !nav.contains(cell)) return null;
          const key = cell.getAttribute('data-powerup-grid');
          const folderId = cell.getAttribute('data-powerup-folder');
          if (folderId !== null) {
            const group = state.groups[folderId];
            if (group === undefined) return null;
            return { kind: 'folder', key: launcherGroupEntry(folderId), gridEl: cell, label: group.name };
          }
          const tile = hostTiles.find((candidate) => candidate.key === key);
          if (tile === undefined) return null;
          return { kind: tile.isMore ? 'more' : 'panel', key: tile.key, gridEl: tile.gridEl, label: tile.label };
        }

        function describeButton(button) {
          if (button.hasAttribute('data-powerup-chat')) {
            return { kind: 'chat', key: LAUNCHER_CHAT_KEY, gridEl: button, label: t('launcher.backToConversation') };
          }
          if (button.hasAttribute('data-powerup-restart')) {
            return { kind: 'restart', key: LAUNCHER_RESTART_KEY, gridEl: button, label: t('launcher.restart') };
          }
          if (button.hasAttribute('data-powerup-close')) {
            return { kind: 'close', key: LAUNCHER_CLOSE_KEY, gridEl: button, label: t('launcher.close') };
          }
          const folderId = button.getAttribute('data-powerup-folder');
          if (folderId !== null) {
            const group = state.groups[folderId];
            if (group === undefined) return null;
            return { kind: 'folder', key: launcherGroupEntry(folderId), gridEl: button, label: group.name };
          }
          const tile = hostTiles.find((candidate) => candidate.buttonEl === button);
          if (tile === undefined) return null;
          return { kind: tile.isMore ? 'more' : 'panel', key: tile.key, gridEl: tile.gridEl, label: tile.label };
        }

        function onPointerDown(event) {
          if (!started || event.button !== undefined && event.button !== 0) return;
          if (nav === null || !nav.classList.contains('dsh-powerup-launcher-wide')) return;
          if (popup !== null && typeof popup.element.contains === 'function' && popup.element.contains(event.target)) return;
          const descriptor = describeTile(event.target);
          if (descriptor === null) return;
          drag = {
            descriptor,
            startX: event.clientX,
            startY: event.clientY,
            active: false,
            ghost: null,
            offsetX: 0,
            offsetY: 0,
            drop: null,
          };
          document.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
          document.addEventListener('pointerup', onPointerUp, true);
          document.addEventListener('pointercancel', onPointerUp, true);
          document.addEventListener('keydown', onDragKey, true);
        }

        function onDragKey(event) {
          if (event.key !== 'Escape') return;
          endDrag();
        }

        function beginDrag() {
          if (drag === null) return;
          drag.active = true;
          closePopup();
          const gridEl = drag.descriptor.gridEl;
          const rect = gridEl.getBoundingClientRect();
          const ghost = gridEl.cloneNode(true);
          ghost.className = 'dsh-powerup-drag-ghost';
          ghost.removeAttribute('data-powerup-grid');
          ghost.removeAttribute('data-powerup-more');
          ghost.removeAttribute('data-powerup-host');
          ghost.removeAttribute('aria-label');
          ghost.style.width = rect.width + 'px';
          ghost.style.height = rect.height + 'px';
          ghost.style.left = rect.left + 'px';
          ghost.style.top = rect.top + 'px';
          ghost.style.order = '';
          document.body.appendChild(ghost);
          drag.ghost = ghost;
          drag.offsetX = drag.startX - rect.left;
          drag.offsetY = drag.startY - rect.top;
          gridEl.classList.add('dsh-powerup-dragging');
          hideDropLine();
        }

        function moveGhost(x, y) {
          if (drag === null || drag.ghost === null) return;
          drag.ghost.style.left = Math.round(x - drag.offsetX) + 'px';
          drag.ghost.style.top = Math.round(y - drag.offsetY) + 'px';
        }

        function onPointerMove(event) {
          if (drag === null) return;
          if (!drag.active) {
            const dx = event.clientX - drag.startX;
            const dy = event.clientY - drag.startY;
            if (Math.sqrt(dx * dx + dy * dy) < LAUNCHER_DRAG_THRESHOLD) return;
            beginDrag();
          }
          if (typeof event.preventDefault === 'function') event.preventDefault();
          moveGhost(event.clientX, event.clientY);
          updateDrop(event.clientX, event.clientY);
        }

        function updateDrop(x, y) {
          if (drag === null || !drag.active || nav === null) return;
          const navRect = nav.getBoundingClientRect();
          if (x < navRect.left - 24 || x > navRect.right + 24 || y < navRect.top - 24) {
            /* Released far outside the launcher: drop is a no-op, not an append. */
            drag.drop = null;
            hideDropLine();
            return;
          }
          const candidates = topLevelCandidates(drag.descriptor.key);
          let drop = null;
          for (const candidate of candidates) {
            if (candidate.el === undefined || typeof candidate.el.getBoundingClientRect !== 'function') continue;
            const rect = candidate.el.getBoundingClientRect();
            if (rect.width === 0 && rect.height === 0) continue;
            if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
            const centerX = rect.left + rect.width / 2;
            const centerY = rect.top + rect.height / 2;
            const nearCenter = Math.abs(x - centerX) <= rect.width * 0.28 && Math.abs(y - centerY) <= rect.height * 0.32;
            if (nearCenter) {
              drop = { kind: 'merge', target: candidate };
            } else {
              drop = { kind: 'insert', index: candidates.indexOf(candidate) + (x < centerX ? 0 : 1), anchor: rect, after: x >= centerX };
            }
            break;
          }
          if (drop === null) {
            let index = candidates.length;
            for (let cursor = 0; cursor < candidates.length; cursor += 1) {
              const rect = candidates[cursor].el.getBoundingClientRect();
              if (y < rect.top) {
                index = cursor;
                break;
              }
              if (y <= rect.bottom && x < rect.left + rect.width / 2) {
                index = cursor;
                break;
              }
            }
            const anchor = index < candidates.length && candidates[index] !== undefined
              ? candidates[index].el.getBoundingClientRect()
              : (candidates.length > 0 ? candidates[candidates.length - 1].el.getBoundingClientRect() : null);
            drop = { kind: 'insert', index, anchor, after: index >= candidates.length };
          }
          drag.drop = drop;
          paintDrop(drop, candidates);
        }

        function paintDrop(drop, candidates) {
          if (nav === null) return;
          for (const candidate of candidates) candidate.el.classList.remove('dsh-powerup-merge-target');
          if (drop.kind === 'merge') {
            hideDropLine();
            if (drop.target !== undefined && drop.target.el !== undefined) drop.target.el.classList.add('dsh-powerup-merge-target');
            return;
          }
          let rect = drop.anchor;
          let after = drop.after === true;
          if (rect === null || rect === undefined) {
            if (drop.index < candidates.length && candidates[drop.index] !== undefined) rect = candidates[drop.index].el.getBoundingClientRect();
            else if (candidates.length > 0) {
              rect = candidates[candidates.length - 1].el.getBoundingClientRect();
              after = true;
            }
          }
          if (rect === null || rect === undefined) {
            hideDropLine();
            return;
          }
          if (dropLine === null) {
            dropLine = document.createElement('div');
            dropLine.className = 'dsh-powerup-drop-line';
            dropLine.setAttribute('aria-hidden', 'true');
            nav.appendChild(dropLine);
          }
          const navRect = nav.getBoundingClientRect();
          dropLine.style.left = Math.round((after ? rect.right + 1 : rect.left - 1) - navRect.left) + 'px';
          dropLine.style.top = Math.round(rect.top - navRect.top) + 'px';
          dropLine.style.height = Math.round(rect.height) + 'px';
          dropLine.style.display = 'block';
        }

        function endDrag() {
          document.removeEventListener('pointermove', onPointerMove, { capture: true, passive: false });
          document.removeEventListener('pointerup', onPointerUp, true);
          document.removeEventListener('pointercancel', onPointerUp, true);
          document.removeEventListener('keydown', onDragKey, true);
          if (drag !== null) {
            if (drag.ghost !== null) drag.ghost.remove();
            if (drag.descriptor !== undefined && drag.descriptor.gridEl !== undefined) drag.descriptor.gridEl.classList.remove('dsh-powerup-dragging');
          }
          hideDropLine();
          drag = null;
        }

        function suppressNextClick() {
          const swallow = (event) => {
            if (typeof event.preventDefault === 'function') event.preventDefault();
            if (typeof event.stopPropagation === 'function') event.stopPropagation();
          };
          document.addEventListener('click', swallow, true);
          if (typeof window !== 'undefined' && window !== null && typeof window.setTimeout === 'function') {
            window.setTimeout(() => document.removeEventListener('click', swallow, true), 80);
          } else {
            document.removeEventListener('click', swallow, true);
          }
        }

        function onPointerUp() {
          if (drag === null) return;
          const active = drag.active;
          const descriptor = drag.descriptor;
          const drop = drag.drop;
          endDrag();
          if (!active) return;
          suppressNextClick();
          if (drop !== null && drop.kind === 'merge' && drop.target !== undefined) {
            performMerge(descriptor.key, drop.target.key);
          } else if (drop !== null && drop.kind === 'insert') {
            performReorder(descriptor.key, drop.index);
          } else {
            sync();
          }
        }

        function performReorder(key, index) {
          const order = state.order.filter((entry) => entry !== key);
          const clamped = Math.max(0, Math.min(index, order.length));
          order.splice(clamped, 0, key);
          state = { order: dedupeEntries(order), groups: state.groups };
          save();
          sync();
        }

        function dedupeEntries(entries) {
          const seen = new Set();
          const result = [];
          for (const entry of entries) {
            if (typeof entry !== 'string' || seen.has(entry)) continue;
            seen.add(entry);
            result.push(entry);
          }
          return result;
        }

        function performMerge(sourceKey, targetKey) {
          if (sourceKey === targetKey) return;
          const sourceGroupId = launcherEntryGroupId(sourceKey);
          const targetGroupId = launcherEntryGroupId(targetKey);
          if (sourceGroupId !== null && sourceGroupId === targetGroupId) return;
          const groups = { ...state.groups };
          let order = [...state.order];
          let sourceItems = [];
          let sourceName = '';
          if (sourceGroupId !== null) {
            const source = groups[sourceGroupId];
            if (source === undefined) return;
            sourceItems = [...source.items];
            sourceName = source.name;
            delete groups[sourceGroupId];
          } else {
            sourceItems = [sourceKey];
          }
          order = order.filter((entry) => entry !== sourceKey);
          if (targetGroupId !== null) {
            const target = groups[targetGroupId];
            if (target === undefined) return;
            const items = [...target.items];
            for (const key of sourceItems) if (!items.includes(key)) items.push(key);
            groups[targetGroupId] = { ...target, items, name: target.name !== '' ? target.name : sourceName };
          } else {
            const groupId = sourceGroupId !== null ? sourceGroupId : makeLauncherGroupId();
            const items = [];
            for (const key of sourceItems) if (!items.includes(key)) items.push(key);
            if (!items.includes(targetKey)) items.push(targetKey);
            groups[groupId] = { id: groupId, name: sourceName, items };
            const position = order.indexOf(targetKey);
            if (position >= 0) order[position] = launcherGroupEntry(groupId);
            else order.push(launcherGroupEntry(groupId));
          }
          state = { order: dedupeEntries(order), groups };
          save();
          sync();
        }

        function start() {
          if (started || !hasDocument()) return;
          started = true;
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('contextmenu', onNavContextMenu, true);
          const element = queryNav();
          if (element !== null) attachNav(element);
          else observeDocument();
          if (typeof window !== 'undefined' && window !== null && typeof window.setInterval === 'function') {
            healthTimer = window.setInterval(() => {
              if (!started) return;
              if (nav !== null && nav.isConnected === true) return;
              const next = queryNav();
              if (next !== null) attachNav(next);
              else if (docObserver === null) observeDocument();
            }, 2000);
          }
          sync();
        }

        function stop() {
          started = false;
          if (queued !== 0) {
            try {
              if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(queued);
              else if (typeof window !== 'undefined' && window !== null && typeof window.clearTimeout === 'function') window.clearTimeout(queued);
            } catch {
              /* A cancelled frame is already gone. */
            }
            queued = 0;
          }
          if (healthTimer !== null) {
            try {
              if (typeof window.clearInterval === 'function') window.clearInterval(healthTimer);
            } catch {
              /* Nothing else to clear. */
            }
            healthTimer = null;
          }
          if (navObserver !== null) {
            navObserver.disconnect();
            navObserver = null;
          }
          if (docObserver !== null) {
            docObserver.disconnect();
            docObserver = null;
          }
          if (typeof document !== 'undefined' && document !== null && typeof document.removeEventListener === 'function') {
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('contextmenu', onNavContextMenu, true);
          }
          closeActionMenu();
          clearVisuals();
          if (chatButton !== null) {
            chatButton.remove();
            chatButton = null;
          }
          if (restartButton !== null) {
            restartButton.remove();
            restartButton = null;
          }
          if (closeButton !== null) {
            closeButton.remove();
            closeButton = null;
          }
          state = { order: [], groups: {} };
          pendingLoad = true;
          nav = null;
        }

        return {
          start,
          stop,
          sync,
          // Exposed for the smoke test only; the plugin never calls these.
          __debug: {
            getState: () => state,
            setState: (next) => {
              state = normalizeLauncherState(next, hostTiles.filter((tile) => !tile.isMore).map((tile) => tile.key));
            },
            getNav: () => nav,
            collectHostTiles,
            detectWide,
            rowOpensMenu,
            currentMenuEntries,
            resetLauncherLayout,
            getActionMenu: () => actionMenu,
            openActionMenu,
            closeActionMenu,
            refreshActionMenu,
            getPopup: () => popup,
            openFolder,
          },
        };
      }

      /**
       * Start the sidebar launcher upgrade. The core owns all DOM work; this
       * adapter supplies translations, the settings flag, storage, and the
       * registered panel ids that key the saved order and folders.
       * @param {object} ctx client plugin context
       * @returns {object | null} the core, or null when the host has no DOM
       */
      function installLauncher(ctx) {
        const listPanels = () => {
          try {
            const slots = ctx.get('slots');
            if (slots === undefined || slots === null || typeof slots.entriesOfSlot !== 'function') return [];
            const entries = slots.entriesOfSlot('sidebar.panellist');
            if (!Array.isArray(entries)) return [];
            return entries.map((entry) => {
              const options = entry?.options ?? {};
              let label;
              try {
                label = typeof options.label === 'function' ? options.label() : options.label;
              } catch {
                label = undefined;
              }
              return { id: options.id, label };
            });
          } catch {
            return [];
          }
        };
        const core = createLauncherCore({
          t: (key, params) => translateCurrent(key, params),
          format,
          isEnabled: () => getSettings().launcher !== false,
          read: () => {
            try {
              return localStorage.getItem(LAUNCHER_STORAGE_KEY);
            } catch {
              return null;
            }
          },
          write: (value) => {
            try {
              localStorage.setItem(LAUNCHER_STORAGE_KEY, value);
            } catch {
              /* The in-memory order still works for this page. */
            }
          },
          listPanels,
          selectConversation: () => {
            const layout = ctx.get('layout');
            if (layout !== undefined && layout !== null && typeof layout.selectPanel === 'function') layout.selectPanel(null);
          },
          openRestart: () => {
            if (restartPromptBridge.open !== null) {
              restartPromptBridge.open();
              return true;
            }
            void restartWithoutPrompt();
            return true;
          },
          openClose: () => {
            if (closePromptBridge.open !== null) {
              closePromptBridge.open();
              return true;
            }
            void closeWithoutPrompt();
            return true;
          },
          menuEnabled: () => getSettings().launcher !== false && getSettings().launcherContextMenu === true,
          menuEntries: (target) => {
            const entries = [];
            if (getSettings().launcher !== false && getSettings().launcherContextMenu === true && getSettings().launcherMenuInstall === true) {
              entries.push({
                id: 'install-plugin',
                label: translateCurrent('launcher.menuInstall'),
                hint: translateCurrent('launcher.menuInstallHint'),
                run: () => {
                  /* The tile the menu was opened on names the plugin, so the
                     install card opens already scoped to it. */
                  if (launcherInstallBridge.open !== null) launcherInstallBridge.open(target ?? null);
                  else toastMessage(translateCurrent('launcher.menuInstallUnavailable'));
                },
              });
            }
            return entries;
          },
          menuRegistry: launcherMenuEntries,
          openSettings: () => {
            const layout = ctx.get('layout');
            if (layout !== undefined && layout !== null && typeof layout.selectPanel === 'function') {
              layout.selectPanel('powerup');
              return true;
            }
            return false;
          },
        });
        ctx.effect(() => {
          core.start();
          const off = subscribeSettings(() => core.sync());
          return () => {
            off();
            core.stop();
          };
        }, 'dsh-powerup: sidebar launcher');
        return core;
      }
