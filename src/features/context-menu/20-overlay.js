      // ------------------------------------------------------------------
      // Overlay: context menu + toast
      // ------------------------------------------------------------------
      function PowerUpOverlay({ ctx }) {
        const settings = useSettings();
        const [menu, setMenu] = useState(null);
        const [toast, setToast] = useState(null);
        const [position, setPosition] = useState(null);
        const menuRef = useRef(null);
        const toastTimer = useRef(null);

        const t = useCallback((key, params) => translateCurrent(key, params), []);

        const notify = useCallback((message) => {
          setToast(message);
          if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
          toastTimer.current = window.setTimeout(() => {
            toastTimer.current = null;
            setToast(null);
          }, 2200);
        }, []);

        useEffect(() => () => {
          if (toastTimer.current !== null) {
            window.clearTimeout(toastTimer.current);
            toastTimer.current = null;
          }
        }, []);

        const close = useCallback(() => {
          setMenu(null);
          setPosition(null);
        }, []);

        const runAction = useCallback(async (item) => {
          if (item === null || item === undefined || item.disabled === true) return;
          try {
            await item.run();
          } catch (error) {
            notify(format(t('toast.actionFailed'), { message: error?.message ?? String(error) }));
          }
        }, [notify, t]);

        useEffect(() => {
          if (!settings.contextMenu) {
            close();
            return undefined;
          }
          const onContextMenu = (event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const pane = target.closest('[data-trajectory-scroll]');
            if (pane === null) return;
            if (target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""], a')) return;
            const row = target.closest('tr[data-trajectory-row-key]');
            event.preventDefault();
            event.stopPropagation();
            const snapshot = bridge.trajectory;
            const sessionId = bridge.sessionId;
            const items = row !== null ? buildRowItems(row, snapshot, t, sessionId, ctx, notify) : buildSessionItems(snapshot, sessionId, t, ctx, notify);
            let x = event.clientX;
            let y = event.clientY;
            if (x === 0 && y === 0) {
              const anchor = row ?? pane;
              const rect = anchor.getBoundingClientRect();
              x = rect.left + Math.min(24, rect.width / 2);
              y = rect.top + Math.min(24, rect.height / 2);
            }
            setPosition({ x, y });
            setMenu({
              x,
              y,
              row,
              sessionId,
              title: row !== null ? rowKindLabel(row) || t('menu.record') : t('menu.blank'),
              items,
            });
          };
          const onPointerDown = (event) => {
            if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return;
            close();
          };
          const onKeyDown = (event) => {
            if (event.key === 'Escape') close();
          };
          const onScroll = (event) => {
            if (menuRef.current !== null && event.target instanceof Node && menuRef.current.contains(event.target)) return;
            close();
          };
          const onResize = () => close();
          document.addEventListener('contextmenu', onContextMenu, true);
          document.addEventListener('pointerdown', onPointerDown, true);
          document.addEventListener('keydown', onKeyDown, true);
          document.addEventListener('scroll', onScroll, true);
          window.addEventListener('resize', onResize);
          window.addEventListener('blur', onResize);
          return () => {
            document.removeEventListener('contextmenu', onContextMenu, true);
            document.removeEventListener('pointerdown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown, true);
            document.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', onResize);
            window.removeEventListener('blur', onResize);
          };
        }, [settings.contextMenu, close, t, ctx, notify]);

        useLayoutEffect(() => {
          if (menu === null || menuRef.current === null) return;
          const rect = menuRef.current.getBoundingClientRect();
          const maxX = Math.max(MENU_GAP, window.innerWidth - rect.width - MENU_GAP);
          const maxY = Math.max(MENU_GAP, window.innerHeight - rect.height - MENU_GAP);
          const x = Math.min(Math.max(MENU_GAP, menu.x), maxX);
          const y = Math.min(Math.max(MENU_GAP, menu.y), maxY);
          if (position === null || position.x !== x || position.y !== y) setPosition({ x, y });
        }, [menu, position]);

        useEffect(() => {
          if (menu === null || menuRef.current === null) return;
          const first = menuRef.current.querySelector('[role="menuitem"]:not(:disabled)');
          first?.focus?.();
        }, [menu]);

        if (menu === null) {
          return toast === null ? null : h('div', { className: 'dsh-powerup-toast', role: 'status' }, toast);
        }

        const left = position?.x ?? menu.x;
        const top = position?.y ?? menu.y;
        return h(React.Fragment, null,
          h('div', {
            className: 'dsh-powerup-menu',
            role: 'menu',
            'aria-label': t('menu.title'),
            ref: menuRef,
            style: { left, top },
            onKeyDown: (event) => {
              const items = [...(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') ?? [])];
              if (items.length === 0) return;
              const active = document.activeElement;
              const index = items.indexOf(active);
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                items[(index + 1) % items.length]?.focus?.();
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                items[index <= 0 ? items.length - 1 : index - 1]?.focus?.();
              } else if (event.key === 'Home') {
                event.preventDefault();
                items[0]?.focus?.();
              } else if (event.key === 'End') {
                event.preventDefault();
                items[items.length - 1]?.focus?.();
              } else if (event.key === 'Tab') {
                close();
              }
            },
          },
          h('div', { className: 'dsh-powerup-menu-head' },
            h('span', { className: 'dsh-powerup-menu-head-icon' }, h(PowerUpLineIcon, { size: 13 })),
            h('span', null, t('menu.title')),
            h('span', { className: 'dsh-powerup-menu-kind', title: menu.title }, menu.title),
          ),
          ...menu.items.map((item, index) => item.type === 'separator'
            ? h('div', { key: `sep-${index}`, className: 'dsh-powerup-menu-sep', role: 'separator' })
            : h('button', {
              key: item.id,
              type: 'button',
              role: 'menuitem',
              className: 'dsh-powerup-item',
              disabled: item.disabled === true,
              title: item.title,
              onClick: () => {
                if (item.disabled === true) return;
                close();
                runAction(item);
              },
            },
            h('span', { className: 'dsh-powerup-item-icon' }, item.icon),
            h('span', { className: 'dsh-powerup-item-text' }, item.label),
            item.hint ? h('span', { className: 'dsh-powerup-item-hint' }, item.hint) : null,
            )),
          h('div', { className: 'dsh-powerup-menu-foot' },
            h('span', null, t('menu.title')),
            h('span', { className: 'dsh-powerup-dot' }),
            h('span', { className: 'dsh-powerup-menu-foot-id', title: menu.sessionId ?? '' }, shortId(menu.sessionId)),
          ),
          toast === null ? null : h('div', { className: 'dsh-powerup-toast', role: 'status' }, toast),
        ),
      );
      }

