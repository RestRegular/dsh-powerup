      // ------------------------------------------------------------------
      // Icons (16-grid, currentColor, host stroke convention)
      // ------------------------------------------------------------------
      const ICON_VIEW_BOX = '0 0 16 16';

      function Icon({ size = 16, children }) {
        return h('svg', {
          width: size,
          height: size,
          viewBox: ICON_VIEW_BOX,
          fill: 'none',
          'aria-hidden': 'true',
          focusable: 'false',
        }, children);
      }

      function LauncherIcon({ size = 16 }) {
        return h(Icon, { size },
          h('rect', {
            x: '2.6', y: '2.6', width: '4.6', height: '4.6', rx: '1.3',
            stroke: 'currentColor', strokeWidth: '1.2',
          }),
          h('rect', {
            x: '8.8', y: '2.6', width: '4.6', height: '4.6', rx: '1.3',
            stroke: 'currentColor', strokeWidth: '1.2',
          }),
          h('rect', {
            x: '2.6', y: '8.8', width: '4.6', height: '4.6', rx: '1.3',
            stroke: 'currentColor', strokeWidth: '1.2',
          }),
          h('path', {
            d: 'M9.4 11.1h3.4M11.1 9.4v3.4',
            stroke: 'currentColor', strokeWidth: '1.2', strokeLinecap: 'round',
          }),
        );
      }

      function LocateIcon({ size = 16 }) {
        return h(Icon, { size },
          h('circle', { cx: '8', cy: '8', r: '4.6', stroke: 'currentColor', strokeWidth: '1.3' }),
          h('circle', { cx: '8', cy: '8', r: '1.4', fill: 'currentColor' }),
          h('path', {
            d: 'M8 1.2v2.2M8 12.6v2.2M1.2 8h2.2M12.6 8h2.2',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      function PowerUpLineIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M4.4 6.9 8 3.3l3.6 3.6',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.4',
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M4.4 11.7 8 8.1l3.6 3.6',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.4',
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M6.3 13.9h3.4', fill: 'none', stroke: 'currentColor',
            strokeWidth: '1.4', strokeLinecap: 'round',
          }),
        );
      }

      function ScrollTopIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M8 12.5V3.5M4.2 7.3 8 3.5l3.8 3.8',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.4',
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M3 14h10', fill: 'none', stroke: 'currentColor',
            strokeWidth: '1.4', strokeLinecap: 'round',
          }),
        );
      }

      function BrandMark({ size = 56 }) {
        return h('svg', {
          width: size, height: size, viewBox: '0 0 256 256', fill: 'none', 'aria-hidden': 'true',
        },
        h('defs', null,
          h('linearGradient', {
            id: 'dsh-powerup-brand-bg', x1: '32', y1: '24', x2: '224', y2: '232',
            gradientUnits: 'userSpaceOnUse',
          },
          h('stop', { stopColor: '#8B5CF6' }),
          h('stop', { offset: '0.55', stopColor: '#6D3BE0' }),
          h('stop', { offset: '1', stopColor: '#4C1D95' }),
          ),
          h('linearGradient', {
            id: 'dsh-powerup-brand-chevron', x1: '78', y1: '56', x2: '178', y2: '178',
            gradientUnits: 'userSpaceOnUse',
          },
          h('stop', { stopColor: '#FFFFFF' }),
          h('stop', { offset: '1', stopColor: '#D8FFF4' }),
          ),
        ),
        h('rect', { x: '16', y: '16', width: '224', height: '224', rx: '56', fill: 'url(#dsh-powerup-brand-bg)' }),
        h('path', {
          d: 'M78 102 128 56l50 46', stroke: 'url(#dsh-powerup-brand-chevron)',
          strokeWidth: '22', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', {
          d: 'M78 178 128 132l50 46', stroke: '#9DF2DB',
          strokeWidth: '22', strokeLinecap: 'round', strokeLinejoin: 'round',
        }),
        h('path', { d: 'M96 212h64', stroke: '#FFC94D', strokeWidth: '10', strokeLinecap: 'round' }),
        );
      }

      function CopyIcon({ size = 16 }) {
        return h(Icon, { size },
          h('rect', {
            x: '5.2', y: '5.2', width: '8.3', height: '8.3', rx: '2',
            stroke: 'currentColor', strokeWidth: '1.3',
          }),
          h('path', {
            d: 'M10.8 5.2V4.1A1.6 1.6 0 0 0 9.2 2.5H4.1A1.6 1.6 0 0 0 2.5 4.1v5.1a1.6 1.6 0 0 0 1.6 1.6h1.1',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      function QuoteIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M5.4 4.1C4.1 4.8 3.3 5.9 3.3 7.4v4.3h4.2V7.4H5.6c0-.8.4-1.4 1.1-1.8L5.4 4.1Zm6 0C10.1 4.8 9.3 5.9 9.3 7.4v4.3h4.2V7.4h-1.9c0-.8.4-1.4 1.1-1.8l-1.3-1.5Z',
            fill: 'currentColor',
          }),
        );
      }

      function ComposerIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M8 2.7v6.5M5.4 6.9 8 9.5l2.6-2.6',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M3 11.7v.8A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5v-.8',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      function InspectIcon({ size = 16 }) {
        return h(Icon, { size },
          h('circle', {
            cx: '7.1', cy: '7.1', r: '3.7', stroke: 'currentColor', strokeWidth: '1.3',
          }),
          h('path', {
            d: 'm9.9 9.9 3 3', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      function ForkIcon({ size = 16 }) {
        return h(Icon, { size },
          h('circle', { cx: '4', cy: '3.5', r: '1.5', stroke: 'currentColor', strokeWidth: '1.2' }),
          h('circle', { cx: '4', cy: '12.5', r: '1.5', stroke: 'currentColor', strokeWidth: '1.2' }),
          h('circle', { cx: '12', cy: '8', r: '1.5', stroke: 'currentColor', strokeWidth: '1.2' }),
          h('path', {
            d: 'M4 5v6M4 8h4.2a2.8 2.8 0 0 0 2.8-2.8V6.5',
            stroke: 'currentColor', strokeWidth: '1.2', strokeLinecap: 'round',
          }),
        );
      }

      function ExportIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M8 2.6v6.8M5.3 6.7 8 9.4l2.7-2.7',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M3 11.5v.9A1.6 1.6 0 0 0 4.6 14h6.8a1.6 1.6 0 0 0 1.6-1.6v-.9',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      function HashIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M6.2 2.6 5 13.4M11 2.6 9.8 13.4M3.2 6.2h9.6M2.8 9.8h9.6',
            stroke: 'currentColor', strokeWidth: '1.2', strokeLinecap: 'round',
          }),
        );
      }

      function TagIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M2.9 7.2V3.6a.7.7 0 0 1 .7-.7h3.6a.7.7 0 0 1 .5.2l5.4 5.4a.9.9 0 0 1 0 1.3l-2.9 2.9a.9.9 0 0 1-1.3 0L3.1 7.7a.7.7 0 0 1-.2-.5Z',
            stroke: 'currentColor', strokeWidth: '1.25', strokeLinejoin: 'round',
          }),
          h('circle', { cx: '5.5', cy: '5.5', r: '.85', fill: 'currentColor' }),
        );
      }

      function LayoutIcon({ size = 16 }) {
        return h(Icon, { size },
          h('rect', {
            x: '2.4', y: '2.8', width: '11.2', height: '10.4', rx: '1.8',
            stroke: 'currentColor', strokeWidth: '1.3',
          }),
          h('path', { d: 'M6.2 2.8v10.4', stroke: 'currentColor', strokeWidth: '1.3' }),
        );
      }

      function UpdateIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M8 10.6V3.1M5.2 5.9 8 3.1l2.8 2.8',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M2.9 10.4v1A1.6 1.6 0 0 0 4.5 13h7a1.6 1.6 0 0 0 1.6-1.6v-1',
            stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      /** A lightning bolt: the one-click update action. */
      function QuickIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M9.1 1.9 3.9 8.7h3.1L6.9 14l5.2-6.8H9L9.1 1.9Z',
            fill: 'currentColor',
          }),
        );
      }

      function StopIcon({ size = 16 }) {
        return h(Icon, { size },
          h('rect', {
            x: '3.2', y: '3.2', width: '9.6', height: '9.6', rx: '1.7',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.3',
          }),
        );
      }

      function CheckIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'm3.2 8.4 3 3 6.6-6.8',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.6',
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
        );
      }

      /** A radar/target glyph for the task-progress side call. */
      function ProgressIcon({ size = 16 }) {
        return h(Icon, { size },
          h('circle', { cx: '8', cy: '8', r: '5.8', fill: 'none', stroke: 'currentColor', strokeWidth: '1.2' }),
          h('circle', { cx: '8', cy: '8', r: '2.6', fill: 'none', stroke: 'currentColor', strokeWidth: '1.2' }),
          h('path', { d: 'M8 8 12.4 3.6', stroke: 'currentColor', strokeWidth: '1.2', strokeLinecap: 'round' }),
          h('circle', { cx: '8', cy: '8', r: '.9', fill: 'currentColor' }),
        );
      }

      function ChevronDownIcon({ size = 12 }) {
        return h(Icon, { size },
          h('path', {
            d: 'm4 6 4 4 4-4',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.4',
            strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
        );
      }

      function StarIcon({ size = 12 }) {
        return h(Icon, { size },
          h('path', {
            d: 'm8 2.6 1.6 3.3 3.6.5-2.6 2.5.6 3.6L8 10.8l-3.2 1.7.6-3.6L2.8 6.4l3.6-.5L8 2.6Z',
            fill: 'currentColor',
          }),
        );
      }

      function WarnIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M8 2.6 14 13H2L8 2.6Z',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.3', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M8 6.3v3.1M8 11.4v.1',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.3', strokeLinecap: 'round',
          }),
        );
      }

      /** An open eye: "show the raw text of this reply". */
      function EyeIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M1.6 8s2.4-4.1 6.4-4.1S14.4 8 14.4 8s-2.4 4.1-6.4 4.1S1.6 8 1.6 8Z',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.25', strokeLinejoin: 'round',
          }),
          h('circle', {
            cx: '8', cy: '8', r: '1.9',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.25',
          }),
        );
      }

      /** A struck-through eye: "hide it again". */
      function EyeOffIcon({ size = 16 }) {
        return h(Icon, { size },
          h('path', {
            d: 'M6.2 4.1A7.4 7.4 0 0 1 8 3.9c4 0 6.4 4.1 6.4 4.1a11.7 11.7 0 0 1-2.2 2.6M4.3 5.2A11.6 11.6 0 0 0 1.6 8s2.4 4.1 6.4 4.1a7.3 7.3 0 0 0 2.6-.5',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round', strokeLinejoin: 'round',
          }),
          h('path', {
            d: 'M2.6 2.6l10.8 10.8',
            fill: 'none', stroke: 'currentColor', strokeWidth: '1.25', strokeLinecap: 'round',
          }),
        );
      }
