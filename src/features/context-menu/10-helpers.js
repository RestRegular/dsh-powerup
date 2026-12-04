      // ------------------------------------------------------------------
      // Clipboard + trajectory helpers
      // ------------------------------------------------------------------
      function shortId(id) {
        return typeof id === 'string' && id.length > 0 ? id.slice(0, 8) : '—';
      }

      async function copyText(text) {
        if (typeof text !== 'string' || text === '') throw new Error('empty');
        try {
          if (navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text);
            return true;
          }
        } catch {
          /* Fall through to the textarea path. */
        }
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        area.style.pointerEvents = 'none';
        document.body.appendChild(area);
        try {
          area.select();
          const ok = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
          if (!ok) throw new Error('copy-command-failed');
          return true;
        } finally {
          area.remove();
        }
      }

      /** Decode the ledger row identity into the trajectory record id parts. */
      function rowKeyParts(row) {
        const raw = row.getAttribute('data-trajectory-row-key');
        if (typeof raw !== 'string' || raw === '') return [];
        try {
          return decodeURIComponent(raw).split('\u0000');
        } catch {
          return [];
        }
      }

      /**
       * The trajectory record id behind a ledger row. The DOM attribute is the
       * URI-encoded record id; a folded summary row appends a raw
       * `\0summary\0<kind>` suffix that is not part of the record identity.
       */
      function rowRecordId(row) {
        const raw = row.getAttribute('data-trajectory-row-key');
        if (typeof raw !== 'string' || raw === '') return '';
        let decoded = raw;
        try {
          decoded = decodeURIComponent(raw);
        } catch {
          /* Keep the literal attribute. */
        }
        const summaryCut = decoded.indexOf('\u0000summary\u0000');
        return summaryCut === -1 ? decoded : decoded.slice(0, summaryCut);
      }

      /**
       * The step id a step reference carries: assistant rows resolve to their
       * turn/step, tool rows to their call id, raw-event rows to their seq.
       * Synthetic index rows have no stable identity and yield `''`.
       */
      function rowStepId(row) {
        const recordId = rowRecordId(row);
        if (recordId === '') return '';
        const parts = recordId.split('\u0000');
        if (parts.length < 3) return '';
        if (parts[0] === 'assistant') {
          // `assistant\0T\0S` today; `assistant\0turn\0T\0step\0S` in older logs.
          const turn = Number(parts[1] === 'turn' ? parts[2] : parts[1]);
          const step = Number(parts[1] === 'turn' ? parts[4] : parts[2]);
          if (Number.isInteger(turn) && Number.isInteger(step) && turn >= 0 && step >= 0) {
            return `turn.${turn}.step.${step}`;
          }
          return '';
        }
        if (parts[1] === 'call' && parts[2] !== '') return `call.${encodeURIComponent(parts[2])}`;
        if (parts[1] === 'seq' && Number.isInteger(Number(parts[2]))) return `seq.${Number(parts[2])}`;
        return '';
      }

      /** The reference the Host step reader resolves: session id + step id. */
      function rowStepReference(sessionId, stepId) {
        if (typeof sessionId !== 'string' || sessionId === '' || stepId === '') return '';
        return `${STEP_REF_PREFIX}${sessionId}/${stepId}`;
      }

      /** The full visible content of one ledger row. */
      function rowText(row) {
        const cell = row.querySelector('td:nth-child(2)');
        if (cell === null) return '';
        const titled = cell.querySelector('span[title]');
        const full = titled?.getAttribute('title');
        if (typeof full === 'string' && full.trim() !== '') return full.trim();
        return (cell.innerText || cell.textContent || '').trim();
      }

      function rowKind(row) {
        return row.getAttribute('data-kind') || '';
      }

      function rowKindLabel(row) {
        const label = row.querySelector('[data-role-kind]')?.textContent?.trim();
        return label || '';
      }

      function markdownQuote(row, t) {
        const text = rowText(row);
        if (text === '') return '';
        const kind = rowKindLabel(row) || t('menu.record');
        const quoted = text.split('\n').map((line) => `> ${line}`).join('\n');
        return `> **${kind}**\n${quoted}`;
      }

      function containsCallId(value, callId, seen, depth) {
        if (depth > 9 || value === null || typeof value !== 'object') return false;
        if (seen.has(value)) return false;
        seen.add(value);
        if (value.callId === callId) return true;
        for (const key of Object.keys(value)) {
          if (key === 'schema' || key === 'result' || key === 'output') continue;
          if (containsCallId(value[key], callId, seen, depth + 1)) return true;
        }
        return false;
      }

      function findCallSeq(nodes, callId) {
        if (!Array.isArray(nodes) || typeof callId !== 'string' || callId === '') return null;
        for (const node of nodes) {
          if (node === null || typeof node !== 'object') continue;
          if (containsCallId(node, callId, new Set(), 0) && Number.isFinite(node.seq)) return node.seq;
        }
        return null;
      }

      /**
       * Resolve the inclusive event seq a row can be forked at. The row key is
       * the trajectory package's own stable identity: `kind\0seq\0N`,
       * `kind\0call\0ID`, or `assistant\0turn\0T\0step\0S`.
       */
      function resolveForkSeq(row, snapshot) {
        const parts = rowKeyParts(row);
        if (parts.length === 0) return null;
        // Assistant records use the "assistant", turn, step record id (see
        // ui-trajectory's trajectoryRecordId); older/other rows use the
        // "kind", "seq", N or "kind", "call", ID forms.
        if (parts[0] === 'assistant' && parts.length >= 3) {
          const turn = Number(parts[1]);
          const step = Number(parts[2]);
          const requests = Array.isArray(snapshot?.requests) ? snapshot.requests : [];
          const request = requests.find((candidate) =>
            candidate !== null
            && candidate.purpose === 'assistant'
            && candidate.turn === turn
            && candidate.step === step);
          if (request === undefined) return null;
          return Number.isFinite(request.resultSeq) ? request.resultSeq : (Number.isFinite(request.startSeq) ? request.startSeq : null);
        }
        if (parts[1] === 'seq') {
          const seq = Number(parts[2]);
          return Number.isFinite(seq) ? seq : null;
        }
        if (parts[1] === 'call') {
          return findCallSeq(snapshot?.eventNodes, parts[2]);
        }
        return null;
      }

      function jsonSafe(value, seen) {
        if (value === null || typeof value !== 'object') {
          return typeof value === 'bigint' ? String(value) : value;
        }
        if (seen.has(value)) return '[circular]';
        seen.add(value);
        if (Array.isArray(value)) return value.map((item) => jsonSafe(item, seen));
        if (value instanceof Map) {
          const out = {};
          for (const [key, entry] of value.entries()) out[String(key)] = jsonSafe(entry, seen);
          return out;
        }
        if (value instanceof Set) return [...value].map((item) => jsonSafe(item, seen));
        const out = {};
        for (const key of Object.keys(value)) {
          const entry = value[key];
          if (typeof entry === 'function') continue;
          out[key] = jsonSafe(entry, seen);
        }
        return out;
      }

      function downloadJson(filename, data) {
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }

      function insertIntoComposer(value) {
        const actions = bridge.inputActions;
        if (actions === null || actions === undefined) return false;
        if (typeof actions.captureInsertion !== 'function' || typeof actions.insertText !== 'function') return false;
        try {
          const span = actions.captureInsertion();
          if (actions.insertText(value, span) === true) {
            actions.persistDraft?.();
            return true;
          }
        } catch {
          /* Fall back to the clipboard. */
        }
        return false;
      }

