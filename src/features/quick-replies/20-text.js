      // ------------------------------------------------------------------
      // Quick replies, text mode.
      //
      // Instead of calling a tool, the Agent appends a fenced code block to its
      // reply:
      //
      //   ```powerup-replies
      //   @quick-replies
      //   继续 :: 好的，请继续
      //   ```
      //
      // The plugin parses the block out of the rendered message, hides the raw
      // block, and renders the options as the same pill buttons the tool mode
      // produces. The rendered DOM no longer carries the fence language (the
      // banner shows a generic "code" label), so detection works from the block
      // body: the marker line, or every non-empty line being an option line.
      // ------------------------------------------------------------------
      const QUICK_REPLIES_TEXT_FENCE = 'powerup-replies';
      const QUICK_REPLIES_TEXT_MARKER = '@quick-replies';
      const QUICK_REPLIES_TEXT_LIMIT = 8;
      const QUICK_REPLIES_TEXT_LABEL_LIMIT = 80;
      const QUICK_REPLIES_TEXT_MESSAGE_LIMIT = 4000;
      const QUICK_REPLIES_TEXT_SEPARATOR = /[ \t]*(?:::|：：|=>)[ \t]*/u;

      /** Parse one `label :: message` line, or null when it is not one. */
      function parseQuickReplyTextLine(line) {
        const text = String(line ?? '').trim();
        if (text === '' || text === QUICK_REPLIES_TEXT_MARKER) return null;
        const match = QUICK_REPLIES_TEXT_SEPARATOR.exec(text);
        if (match === null) return null;
        const label = text.slice(0, match.index).trim().slice(0, QUICK_REPLIES_TEXT_LABEL_LIMIT);
        const message = text.slice(match.index + match[0].length).trim().slice(0, QUICK_REPLIES_TEXT_MESSAGE_LIMIT);
        if (label === '' || message === '') return null;
        return { label, message };
      }

      /**
       * Decide whether a rendered code block's text is the quick-reply block.
       * A lone option-looking line inside an ordinary sample must not match, so
       * without the marker line we require at least two option lines.
       */
      function isQuickReplyTextBlock(content) {
        const lines = String(content ?? '')
          .replace(/\r\n?/gu, '\n')
          .split('\n')
          .map((line) => line.trim())
          .filter((line) => line !== '');
        if (lines.length === 0) return false;
        if (lines[0] === QUICK_REPLIES_TEXT_MARKER) return true;
        if (lines.length < 2) return false;
        return lines.every((line) => parseQuickReplyTextLine(line) !== null);
      }

      /** Parse the options out of a rendered code block's text. */
      function parseQuickReplyTextOptions(content) {
        const options = [];
        const seen = new Set();
        for (const line of String(content ?? '').replace(/\r\n?/gu, '\n').split('\n')) {
          if (options.length >= QUICK_REPLIES_TEXT_LIMIT) break;
          const option = parseQuickReplyTextLine(line);
          if (option === null) continue;
          const key = `${option.label}\u0000${option.message}`;
          if (seen.has(key)) continue;
          seen.add(key);
          options.push(option);
        }
        return options;
      }

      /**
       * Find the last quick-reply block rendered inside an assistant reply of
       * this session. Returns the block element plus its parsed options, or
       * null when the user has already sent a message after that reply (the
       * options are retired by any user message, exactly like tool mode).
       *
       * Every sentinel block in the session is hidden on the way, including
       * older replies that already retired, so the raw fence never shows up in
       * the transcript after the user scrolls back.
       * @param {string} sessionId
       */
      function findQuickReplyTextBlock(sessionId) {
        if (typeof document === 'undefined' || document === null) return null;
        const rows = Array.from(document.querySelectorAll('[data-chat-flow-kind="assistant-step"]'));
        let live = null;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          const row = rows[index];
          const part = row.getAttribute('data-chat-group-part');
          if (part !== null && part !== 'response') continue;
          if (sessionId !== undefined && sessionId !== '') {
            const body = row.closest('[data-conversation-session]');
            if (body === null || body.getAttribute('data-conversation-session') !== sessionId) continue;
          }
          // Wait for the reply to finish streaming: until then the block is
          // still being written, so hiding it would flash an empty gap.
          const streaming = typeof row.querySelector === 'function' && row.querySelector('[data-streaming]') !== null;
          const blocks = Array.from(row.querySelectorAll('.md-code-block'));
          for (let cursor = blocks.length - 1; cursor >= 0; cursor -= 1) {
            const block = blocks[cursor];
            const content = block.querySelector('[data-code-block-content]');
            const text = content === null ? '' : content.textContent ?? '';
            if (!isQuickReplyTextBlock(text)) continue;
            if (streaming) continue;
            hideQuickReplyTextBlock(block);
            if (live !== null) continue;
            const options = parseQuickReplyTextOptions(text);
            if (options.length === 0) continue;
            if (hasUserRowAfter(sessionId, row)) continue;
            live = { block, options, flowKey: row.getAttribute('data-chat-flow-key') ?? '' };
          }
        }
        return live;
      }

      /** Whether the user already replied after `row` (options are retired then). */
      function hasUserRowAfter(sessionId, row) {
        const rows = Array.from(document.querySelectorAll('[data-chat-flow-kind="user"]'));
        for (const candidate of rows) {
          if (sessionId !== undefined && sessionId !== '') {
            const body = candidate.closest('[data-conversation-session]');
            if (body === null || body.getAttribute('data-conversation-session') !== sessionId) continue;
          }
          // Node.DOCUMENT_POSITION_FOLLOWING === 4
          if ((row.compareDocumentPosition(candidate) & 4) !== 0) return true;
        }
        return false;
      }

      /**
       * Hide the raw block from the rendered reply. React may restore the
       * element on a re-render, so this is re-applied by the locate loop.
       * The host wraps a fenced block in a `fenceSeat` spacer, which would
       * otherwise leave a gap behind, so that wrapper is hidden too.
       * @param {Element} block
       */
      function hideQuickReplyTextBlock(block) {
        if (block === null || block === undefined) return;
        if (block.style.display === 'none') return;
        block.setAttribute('data-powerup-quick-replies-source', '');
        block.style.display = 'none';
        const seat = typeof block.closest === 'function' ? block.closest('[class*="fenceSeat"]') : null;
        if (seat !== null && seat !== undefined) seat.style.display = 'none';
      }
