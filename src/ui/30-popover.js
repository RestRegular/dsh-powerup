      /**
       * Place a floating panel under an anchor, flipping above when the space
       * below is short, and clamp it to the viewport.
       * @param {{ getBoundingClientRect: () => DOMRect }} anchor
       * @param {number} minWidth
       * @param {number} preferredHeight
       * @returns {{ left: number, width: number, top?: number, bottom?: number, maxHeight: number }}
       */
      function popoverPlacement(anchor, minWidth, preferredHeight, options) {
        const rect = anchor.getBoundingClientRect();
        const gap = 6;
        const margin = 12;
        const opts = options ?? {};
        const viewportWidth = typeof window === 'undefined' ? 1280 : window.innerWidth;
        const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
        const width = Math.min(Math.max(rect.width, minWidth), Math.max(200, viewportWidth - margin * 2));
        const left = Math.min(Math.max(margin, rect.left), Math.max(margin, viewportWidth - width - margin));
        const spaceBelow = viewportHeight - rect.bottom - margin - gap;
        const spaceAbove = rect.top - margin - gap;
        // 'up' forces upward expansion (composer at the screen bottom); 'auto'
        // keeps the original flip-when-cramped behavior used by the hero.
        const above = opts.preferUp === true
          ? spaceAbove >= Math.min(preferredHeight, 180)
          : spaceBelow < Math.min(preferredHeight, 180) && spaceAbove > spaceBelow;
        return {
          left,
          width,
          ...(above ? { bottom: viewportHeight - rect.top + gap } : { top: rect.bottom + gap }),
          maxHeight: Math.max(120, Math.min(preferredHeight, above ? spaceAbove : spaceBelow)),
        };
      }

      /**
       * Whether two `getBoundingClientRect` snapshots describe the same
       * rectangle. A reposition on scroll re-reads the anchor constantly; this
       * keeps an unchanged rect from re-rendering the panel.
       * @param {{ left: number, top: number, width: number, height: number } | null | undefined} left
       * @param {{ left: number, top: number, width: number, height: number } | null | undefined} right
       * @returns {boolean}
       */
      function sameRect(left, right) {
        if (left === null || left === undefined || right === null || right === undefined) return false;
        return left.left === right.left
          && left.top === right.top
          && left.width === right.width
          && left.height === right.height;
      }
