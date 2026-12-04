      function installStyles(ctx) {
        try {
          const style = document.createElement('style');
          style.setAttribute('data-dsh-powerup', '');
          style.textContent = CSS + '\n' + LAUNCHER_CSS + '\n' + SESSION_SWITCH_CSS + '\n' + LOCATE_CSS + '\n' + SCROLL_TOP_CSS + '\n' + THEME_TOGGLE_CSS + '\n' + RENDERING_CSS + '\n' + QUICK_REPLIES_CSS + '\n' + PROMPTS_CSS + '\n' + PROGRESS_CSS;
          document.head.appendChild(style);
          ctx.effect(() => () => style.remove(), 'dsh-powerup: styles');
        } catch (error) {
          console.warn('[dsh-powerup] style injection failed:', error?.message ?? error);
        }
      }

