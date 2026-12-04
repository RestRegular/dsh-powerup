      /**
       * Minimal, self-contained Markdown renderer for short model answers.
       * The host exposes no markdown service, so this handles the common subset:
       * fenced code, headings, lists, blockquotes, rules, inline code/bold/italic
       * and plain paragraphs (line breaks preserved). Returns React nodes.
       */
      function renderInlineMarkdown(text, keyPrefix) {
        if (typeof text !== 'string' || text === '') return null;
        // Split out inline code first so its contents are never formatted.
        const segments = [];
        const codeRe = /`([^`]+)`/gu;
        let last = 0;
        let match;
        let i = 0;
        while ((match = codeRe.exec(text)) !== null) {
          if (match.index > last) segments.push({ kind: 'text', value: text.slice(last, match.index) });
          segments.push({ kind: 'code', value: match[1] });
          last = match.index + match[0].length;
        }
        if (last < text.length) segments.push({ kind: 'text', value: text.slice(last) });
        const nodes = [];
        for (const seg of segments) {
          if (seg.kind === 'code') {
            nodes.push(h('code', { key: `${keyPrefix}-c${i++}`, className: 'dsh-powerup-md-inline-code' }, seg.value));
            continue;
          }
          // Bold/italic within a plain segment.
          const parts = [];
          const re = /(\*\*[^*]+\*\*|\*[^*]+\*|__[^_]+__|_[^_]+_)/gu;
          let cursor = 0;
          let m;
          while ((m = re.exec(seg.value)) !== null) {
            if (m.index > cursor) parts.push(seg.value.slice(cursor, m.index));
            const token = m[0];
            const strong = (token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'));
            const inner = strong ? token.slice(2, -2) : token.slice(1, -1);
            parts.push(strong
              ? h('strong', { key: `${keyPrefix}-b${i++}` }, inner)
              : h('em', { key: `${keyPrefix}-i${i++}` }, inner));
            cursor = m.index + token.length;
          }
          if (cursor < seg.value.length) parts.push(seg.value.slice(cursor));
          nodes.push(...parts);
        }
        return nodes.length === 1 && typeof nodes[0] === 'string' ? nodes[0] : nodes;
      }

      function renderMarkdown(text) {
        if (typeof text !== 'string' || text.trim() === '') return null;
        const lines = text.replace(/\r\n?/gu, '\n').split('\n');
        const out = [];
        let i = 0;
        let key = 0;
        const k = () => `md-${key++}`;
        while (i < lines.length) {
          const line = lines[i];
          // Fenced code block.
          if (/^\s*```/u.test(line)) {
            const lang = line.trim().slice(3).trim();
            const code = [];
            i += 1;
            while (i < lines.length && !/^\s*```/u.test(lines[i])) {
              code.push(lines[i]);
              i += 1;
            }
            if (i < lines.length) i += 1; // closing fence
            out.push(h('pre', { key: k(), className: 'dsh-powerup-md-code' + (lang ? ` lang-${lang}` : '') },
              h('code', null, code.join('\n'))));
            continue;
          }
          // Horizontal rule.
          if (/^\s*(---+|\*\*\*+|___+)\s*$/u.test(line)) {
            out.push(h('hr', { key: k(), className: 'dsh-powerup-md-hr' }));
            i += 1;
            continue;
          }
          // Heading.
          const heading = /^\s*(#{1,6})\s+(.*)$/u.exec(line);
          if (heading !== null) {
            const level = Math.min(6, heading[1].length);
            const Tag = `h${level + 2}`;
            out.push(h(Tag, { key: k(), className: 'dsh-powerup-md-heading' }, renderInlineMarkdown(heading[2], k())));
            i += 1;
            continue;
          }
          // Blockquote (consecutive > lines).
          if (/^\s*>\s?/u.test(line)) {
            const quote = [];
            while (i < lines.length && /^\s*>\s?/u.test(lines[i])) {
              quote.push(lines[i].replace(/^\s*>\s?/u, ''));
              i += 1;
            }
            out.push(h('blockquote', { key: k(), className: 'dsh-powerup-md-quote' }, quote.map((q, j) => h('div', { key: j }, renderInlineMarkdown(q, k())))));
            continue;
          }
          // Unordered / ordered list.
          const ul = /^\s*[-*+]\s+(.*)$/u.exec(line);
          const ol = /^\s*\d+[.)]\s+(.*)$/u.exec(line);
          if (ul !== null || ol !== null) {
            const ordered = ol !== null;
            const items = [];
            const itemRe = ordered ? /^\s*\d+[.)]\s+(.*)$/u : /^\s*[-*+]\s+(.*)$/u;
            while (i < lines.length) {
              const m = itemRe.exec(lines[i]);
              if (m === null) break;
              items.push(h('li', { key: k() }, renderInlineMarkdown(m[1], k())));
              i += 1;
            }
            out.push(h(ordered ? 'ol' : 'ul', {
              key: k(), className: ordered ? 'dsh-powerup-md-ol' : 'dsh-powerup-md-ul',
            }, items));
            continue;
          }
          // Blank line: skip.
          if (line.trim() === '') { i += 1; continue; }
          // Paragraph: gather consecutive plain lines until a block starter.
          const para = [];
          while (i < lines.length && lines[i].trim() !== ''
            && !/^\s*```/u.test(lines[i]) && !/^\s*>/u.test(lines[i])
            && !/^\s*(#{1,6})\s/u.test(lines[i])
            && !/^\s*[-*+]\s/u.test(lines[i]) && !/^\s*\d+[.)]\s/u.test(lines[i])
            && !/^\s*(---+|\*\*\*+|___+)\s*$/u.test(lines[i])) {
            para.push(lines[i]);
            i += 1;
          }
          if (para.length > 0) {
            out.push(h('p', { key: k(), className: 'dsh-powerup-md-p' },
              para.map((p, j) => h(React.Fragment, { key: j }, renderInlineMarkdown(p, k()), j < para.length - 1 ? h('br') : null))));
          }
        }
        return out.length === 1 ? out[0] : h('div', { className: 'dsh-powerup-md' }, out);
      }

      /**
       * Lightning-bolt button in the composer (icon only). Opens a floating,
       * draggable + resizable DSH-styled Q&A window that talks straight to the
       * model — no Agent, system prompt, tools or skills. Supports continuous
       * multi-turn Q&A and a browsable/clearable history of past exchanges.
       */
