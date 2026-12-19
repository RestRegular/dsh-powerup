      // ------------------------------------------------------------------
      // Quick replies: show / hide the raw source of one reply.
      //
      // The plugin hides the `powerup-replies` block and renders the options as
      // buttons instead. Some replies are worth reading as written — the exact
      // labels, separators and any line the parser ignored — so this adds one
      // button to the assistant action row (the copy / like / branch row) that
      // flips the raw block of *that* reply back on.
      //
      // The slot `conversation.chat.assistant-actions` is the host's own
      // extension point for exactly this row: the host renders it between the
      // copy button and the branch button, and hands it `messageId` (plus the
      // session scope). A hidden probe span gives us a DOM anchor inside the
      // row; `findQuickReplySourceNear` resolves the reply that row closes.
      //
      // No polling here: every assistant turn renders its own tail, so a timer
      // per row would scan the transcript N times. The turn tail only mounts
      // once its turn ended — the block is already rendered by then — so a
      // locate on mount plus a few bounded retries covers a late paint, and the
      // option scan (which runs every 400 ms anyway) is what re-applies the
      // visibility after a React re-render.
      // ------------------------------------------------------------------
      /** Delays for the bounded re-locate after mount, in milliseconds. */
      const QUICK_REPLIES_SOURCE_RETRIES = [400, 1200, 3000];

      function QuickReplySourceToggle({ sessionId, messageId, t }) {
        const settings = useSettings();
        const probeRef = useRef(null);
        // The flow key of the reply this row closes ('' = no quick-reply block).
        const [flowKey, setFlowKey] = useState('');
        const [revealed, setRevealed] = useState(false);
        const keyRef = useRef('');

        useEffect(() => {
          // With the feature off nothing is hidden, so there is nothing to flip.
          if (!settings.quickReplies) {
            keyRef.current = '';
            setFlowKey('');
            setRevealed(false);
            return undefined;
          }
          let alive = true;
          const timers = [];
          const locate = () => {
            if (!alive) return true;
            const found = findQuickReplySourceNear(probeRef.current);
            const nextKey = found === null ? '' : found.flowKey;
            if (nextKey !== keyRef.current) {
              keyRef.current = nextKey;
              setFlowKey(nextKey);
            }
            if (found !== null) applyQuickReplyBlocksVisibility(found.blocks, found.flowKey);
            const nextRevealed = isQuickReplySourceRevealed(nextKey);
            setRevealed((current) => (current === nextRevealed ? current : nextRevealed));
            return found !== null;
          };
          if (locate()) return () => { alive = false; };
          for (const delay of QUICK_REPLIES_SOURCE_RETRIES) {
            timers.push(window.setTimeout(() => {
              if (alive && locate()) timers.forEach((timer) => window.clearTimeout(timer));
            }, delay));
          }
          return () => {
            alive = false;
            for (const timer of timers) window.clearTimeout(timer);
          };
        }, [sessionId, messageId, settings.quickReplies]);

        const toggle = useCallback(() => {
          const found = findQuickReplySourceNear(probeRef.current);
          const key = found === null ? keyRef.current : found.flowKey;
          if (key === '') return;
          const next = toggleQuickReplySourceRevealed(key);
          keyRef.current = key;
          setFlowKey(key);
          setRevealed(next);
          if (found !== null) applyQuickReplyBlocksVisibility(found.blocks, found.flowKey);
        }, []);

        const probe = h('span', { ref: probeRef, hidden: true, 'aria-hidden': 'true' });
        if (flowKey === '') return probe;
        const label = t(revealed ? 'quickReplies.hideSource' : 'quickReplies.showSource');
        return h(React.Fragment, null,
          probe,
          h('button', {
            type: 'button',
            className: 'dsh-powerup-quick-replies-source',
            'aria-label': label,
            'aria-pressed': revealed ? 'true' : 'false',
            title: label,
            onMouseDown: (event) => event.preventDefault(),
            onClick: toggle,
          }, h(revealed ? EyeOffIcon : EyeIcon, { size: 16 })),
        );
      }
