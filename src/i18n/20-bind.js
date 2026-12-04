      // ------------------------------------------------------------------
      // Translator wiring
      // ------------------------------------------------------------------
      let translateCurrent = makeFallbackTranslate();

      function bindLocale(ctx) {
        const locale = ctx.get('locale');
        if (locale === undefined || typeof locale.register !== 'function') return;
        try {
          const dispose = locale.register(NS, DICT);
          if (typeof locale.bind === 'function') translateCurrent = locale.bind(NS);
          ctx.effect(() => () => {
            translateCurrent = makeFallbackTranslate();
            try {
              dispose?.();
            } catch {
              /* Removing a dictionary must never break unload. */
            }
          }, 'dsh-powerup: dictionaries');
        } catch (error) {
          console.warn('[dsh-powerup] locale registration failed:', error?.message ?? error);
        }
      }

