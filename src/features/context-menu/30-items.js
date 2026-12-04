      function buildRowItems(row, snapshot, t, sessionId, ctx, notify) {
        const text = rowText(row);
        const forkSeq = resolveForkSeq(row, snapshot);
        const quote = markdownQuote(row, t);
        const hasText = text !== '';
        const hasSession = typeof sessionId === 'string' && sessionId !== '';
        const stepId = rowStepId(row);
        const stepReference = rowStepReference(hasSession ? sessionId : '', stepId);
        return [
          {
            id: 'copy',
            label: t('menu.copy'),
            icon: h(CopyIcon, { size: 15 }),
            disabled: !hasText,
            run: async () => {
              if (!hasText) {
                notify(t('toast.empty'));
                return;
              }
              await copyText(text);
              notify(t('toast.copied'));
            },
          },
          {
            id: 'quote',
            label: t('menu.quote'),
            icon: h(QuoteIcon, { size: 15 }),
            disabled: !hasText,
            run: async () => {
              if (!hasText) {
                notify(t('toast.empty'));
                return;
              }
              await copyText(quote || text);
              notify(t('toast.copied'));
            },
          },
          {
            id: 'insert',
            label: t('menu.insert'),
            icon: h(ComposerIcon, { size: 15 }),
            disabled: !hasText,
            run: async () => {
              if (!hasText) {
                notify(t('toast.empty'));
                return;
              }
              const value = `${quote || text}\n`;
              if (insertIntoComposer(value)) {
                notify(t('toast.inserted'));
                return;
              }
              await copyText(value);
              notify(t('toast.insertFallback'));
            },
          },
          {
            id: 'inspect',
            label: t('menu.inspect'),
            icon: h(InspectIcon, { size: 15 }),
            run: async () => {
              if (row.hasAttribute('data-request-only')) {
                const requestButton = row.querySelector('button[data-label]');
                if (requestButton !== null) {
                  requestButton.click();
                  return;
                }
              }
              row.click();
            },
          },
          { type: 'separator' },
          {
            id: 'fork',
            label: t('menu.fork'),
            icon: h(ForkIcon, { size: 15 }),
            hint: forkSeq === null ? undefined : t('menu.forkHint'),
            disabled: forkSeq === null,
            title: forkSeq === null ? t('menu.noFork') : undefined,
            run: async () => {
              await forkAt(ctx, forkSeq, sessionId, notify, t);
            },
          },
          {
            id: 'stepref',
            label: t('menu.stepRef'),
            icon: h(TagIcon, { size: 15 }),
            disabled: stepReference === '',
            title: stepReference === '' ? t('menu.noStepRef') : undefined,
            run: async () => {
              if (stepReference === '') {
                notify(t('menu.noStepRef'));
                return;
              }
              await copyText(stepReference);
              notify(t('toast.stepRefCopied'));
            },
          },
          {
            id: 'session',
            label: t('menu.session'),
            icon: h(HashIcon, { size: 15 }),
            disabled: !hasSession,
            run: async () => {
              await copyText(sessionId);
              notify(t('toast.sessionCopied'));
            },
          },
        ];
      }

      function buildSessionItems(snapshot, sessionId, t, ctx, notify) {
        return [
          {
            id: 'export',
            label: t('menu.export'),
            icon: h(ExportIcon, { size: 15 }),
            disabled: snapshot === undefined || snapshot === null,
            run: async () => {
              try {
                const payload = {
                  plugin: MODULE_ID,
                  version: VERSION,
                  exportedAt: new Date().toISOString(),
                  sessionId: sessionId ?? null,
                  trajectory: jsonSafe(snapshot, new Set()),
                };
                downloadJson(`dsh-powerup-trajectory-${shortId(sessionId)}-${Date.now()}.json`, payload);
                notify(t('toast.exported'));
              } catch (error) {
                notify(format(t('toast.exportFailed'), { message: error?.message ?? String(error) }));
              }
            },
          },
          {
            id: 'session',
            label: t('menu.session'),
            icon: h(HashIcon, { size: 15 }),
            disabled: typeof sessionId !== 'string' || sessionId === '',
            run: async () => {
              await copyText(sessionId ?? '');
              notify(t('toast.sessionCopied'));
            },
          },
          { type: 'separator' },
          {
            id: 'panel',
            label: t('menu.panel'),
            icon: h(LayoutIcon, { size: 15 }),
            run: async () => {
              const layout = ctx.get('layout');
              if (layout !== undefined && typeof layout.selectPanel === 'function') layout.selectPanel('powerup');
            },
          },
        ];
      }

      async function forkAt(ctx, seq, sessionId, notify, t) {
        const sessions = ctx?.get?.('sessions');
        if (sessions === undefined || typeof sessions.fork !== 'function') {
          notify(t('toast.forkUnavailable'));
          return;
        }
        if (typeof sessionId !== 'string' || sessionId === '') {
          notify(t('toast.noSession'));
          return;
        }
        let childId;
        try {
          childId = await sessions.fork({ sessionId, atSeq: seq, increaseTitle: true });
        } catch (error) {
          notify(format(t('toast.forkFailed'), { message: error?.message ?? String(error) }));
          return;
        }
        try {
          const workspace = ctx.get('uiWorkspace');
          if (workspace !== undefined && typeof workspace.openSession === 'function') workspace.openSession(childId);
        } catch {
          /* The fork exists even when the UI cannot open it immediately. */
        }
        notify(t('toast.forked'));
      }

