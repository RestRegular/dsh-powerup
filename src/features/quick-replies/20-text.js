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

      /**
       * Replies whose raw sentinel block the user asked to see. The block is
       * hidden by default (the buttons stand in for it), and this remembers
       * the few replies where the user flipped it back on so the locate loop
       * keeps honouring that choice across React re-renders.
       */
      const quickReplySourceRevealed = new Set();

      /** Whether the raw block of one reply is currently shown. */
      function isQuickReplySourceRevealed(flowKey) {
        return typeof flowKey === 'string' && flowKey !== '' && quickReplySourceRevealed.has(flowKey);
      }

      /** Remember the user's choice for one reply. Returns the stored value. */
      function setQuickReplySourceRevealed(flowKey, revealed) {
        if (typeof flowKey !== 'string' || flowKey === '') return false;
        const value = revealed === true;
        if (value) quickReplySourceRevealed.add(flowKey);
        else quickReplySourceRevealed.delete(flowKey);
        return value;
      }

      /** Flip the stored choice for one reply. Returns the new value. */
      function toggleQuickReplySourceRevealed(flowKey) {
        return setQuickReplySourceRevealed(flowKey, !isQuickReplySourceRevealed(flowKey));
      }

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
       * Every sentinel block in the session has its visibility applied on the
       * way — hidden by default, shown where the user asked to see the source —
       * including older replies that already retired, so the transcript never
       * disagrees with the toggle.
       * @param {string} sessionId
       */
      function findQuickReplyTextBlock(sessionId) {
        if (typeof document === 'undefined' || document === null) return null;
        const rows = quickReplyRows(sessionId);
        let live = null;
        for (let index = rows.length - 1; index >= 0; index -= 1) {
          const row = rows[index];
          // Wait for the reply to finish streaming: until then the block is
          // still being written, so hiding it would flash an empty gap.
          const streaming = typeof row.querySelector === 'function' && row.querySelector('[data-streaming]') !== null;
          const flowKey = row.getAttribute('data-chat-flow-key') ?? '';
          // Apply visibility to every sentinel block in this reply, not just
          // the last one. When the model emits several fenced blocks, every
          // raw block is hidden so only the parsed options are shown; the
          // buttons are built from the last parseable block only.
          const hits = findQuickReplyBlocksInRow(row);
          if (hits.length === 0) continue;
          if (streaming) continue;
          for (const hit of hits) applyQuickReplyTextVisibility(hit.block, flowKey);
          if (live !== null) continue;
          const last = hits[hits.length - 1];
          const options = parseQuickReplyTextOptions(last.text);
          if (options.length === 0) continue;
          if (hasUserRowAfter(sessionId, row)) continue;
          live = { block: last.block, options, flowKey };
        }
        return live;
      }

      /** Every assistant reply row of one session, oldest first. */
      function quickReplyRows(sessionId) {
        if (typeof document === 'undefined' || document === null) return [];
        const rows = Array.from(document.querySelectorAll('[data-chat-flow-kind="assistant-step"]'));
        const result = [];
        for (const row of rows) {
          const part = row.getAttribute('data-chat-group-part');
          if (part !== null && part !== 'response') continue;
          if (sessionId !== undefined && sessionId !== '') {
            const body = row.closest('[data-conversation-session]');
            if (body === null || body.getAttribute('data-conversation-session') !== sessionId) continue;
          }
          result.push(row);
        }
        return result;
      }

      /**
       * All sentinel blocks inside one reply row, in document order, each with
       * its raw text. Older replies may carry several fenced blocks; callers
       * hide every one of them and parse options out of the last one only.
       */
      function findQuickReplyBlocksInRow(row) {
        if (row === null || row === undefined || typeof row.querySelectorAll !== 'function') return [];
        const blocks = Array.from(row.querySelectorAll('.md-code-block'));
        const found = [];
        for (const block of blocks) {
          const content = block.querySelector('[data-code-block-content]');
          const text = content === null ? '' : content.textContent ?? '';
          if (!isQuickReplyTextBlock(text)) continue;
          found.push({ block, text });
        }
        return found;
      }

      /** The last sentinel block inside one reply row, with its raw text. */
      function findQuickReplyBlockInRow(row) {
        const found = findQuickReplyBlocksInRow(row);
        return found.length === 0 ? null : found[found.length - 1];
      }

      /**
       * The sentinel block that belongs to the reply whose action row hosts
       * the source toggle. `host` is that action row, or anything inside it:
       * the row lives in the turn tail, and the reply it closes is the last
       * assistant row of the same turn. Matching on the turn number keeps one
       * turn's button from pointing at an older turn's block, which would
       * otherwise happen because every turn renders its own tail.
       * @param {Element} host
       */
      function findQuickReplySourceNear(host) {
        if (host === null || host === undefined || typeof host.closest !== 'function') return null;
        const tail = host.closest('[data-turn-tail]');
        if (tail === null || tail === undefined) return null;
        const turn = tail.getAttribute('data-turn-tail');
        const body = typeof tail.closest === 'function' ? tail.closest('[data-conversation-session]') : null;
        const sessionId = body === null || body === undefined
          ? ''
          : body.getAttribute('data-conversation-session') ?? '';
        let found = null;
        for (const row of quickReplyRows(sessionId)) {
          const rowTurn = row.getAttribute('data-chat-turn');
          if (turn !== null && turn !== '' && rowTurn !== null && rowTurn !== '') {
            if (rowTurn !== turn) continue;
          } else if (typeof tail.compareDocumentPosition === 'function'
            && (tail.compareDocumentPosition(row) & 4) !== 0) {
            // No turn number to match on: keep only rows before this tail.
            continue;
          }
          const hits = findQuickReplyBlocksInRow(row);
          if (hits.length === 0) continue;
          // Return *all* blocks of that reply so the source toggle can flip
          // every raw block together when the model emitted several.
          found = {
            blocks: hits.map((hit) => hit.block),
            block: hits[hits.length - 1].block,
            flowKey: row.getAttribute('data-chat-flow-key') ?? '',
          };
        }
        return found;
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
       * Apply the user's choice for one reply to its raw block: hidden unless
       * that reply's source is being shown. React may restore the element on a
       * re-render, so this is re-applied by the locate loop and by the toggle
       * button. The host wraps a fenced block in a `fenceSeat` spacer, which
       * would otherwise leave a gap behind, so that wrapper follows along.
       * Returns whether the block is now visible.
       * @param {Element} block
       * @param {string} flowKey
       */
      function applyQuickReplyTextVisibility(block, flowKey) {
        if (block === null || block === undefined) return false;
        const revealed = isQuickReplySourceRevealed(flowKey);
        const display = revealed ? '' : 'none';
        if (typeof block.setAttribute === 'function') {
          block.setAttribute('data-powerup-quick-replies-source', '');
        }
        if (block.style !== undefined && block.style.display !== display) block.style.display = display;
        const seat = typeof block.closest === 'function' ? block.closest('[class*="fenceSeat"]') : null;
        if (seat !== null && seat !== undefined && seat.style.display !== display) seat.style.display = display;
        return revealed;
      }

      /**
       * Apply the user's choice to every raw block of one reply at once, so a
       * reply with several fenced blocks reveals/hides them together.
       * @param {Element[]} blocks
       * @param {string} flowKey
       */
      function applyQuickReplyBlocksVisibility(blocks, flowKey) {
        if (!Array.isArray(blocks)) return false;
        let revealed = false;
        for (const block of blocks) {
          revealed = applyQuickReplyTextVisibility(block, flowKey) || revealed;
        }
        return revealed;
      }
