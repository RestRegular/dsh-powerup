      /**
       * Render a floating panel at the document root. Slot containers own
       * stacking contexts (`position:fixed; z-index:…`), so a high z-index
       * inside a slot still loses to a body-level popover such as the jobs menu.
       * Portaling escapes that context; without react-dom the node stays in
       * place rather than failing.
       * @param {object} node
       * @returns {object}
       */
      function renderInBody(node) {
        const body = typeof document === 'undefined' || document === null ? null : document.body;
        return createPortal !== null && body !== null ? createPortal(node, body) : node;
      }

      /**
       * Safe stand-ins for the host's standard hooks on older hosts. DSH 0.2.3
       * added `useMobile` / `useDocumentPortal` to every slot's standard props,
       * and the host ModelSelect now calls both while rendering. We re-render
       * that component inside the progress panel, so a missing hook used to
       * throw a TypeError, crash the whole header-utilities slot entry and
       * silently hide the progress entry button. Forward the real hooks from
       * the slot props; fall back to these when they are absent.
       */
      const BodyPortal = ({ children }) => renderInBody(children);
      const fallbackUseMobile = () => false;
      const fallbackUseDocumentPortal = () => BodyPortal;

      const NS = 'dsh-powerup';
      const SETTINGS_KEY = 'dsh-powerup:settings:v1';
      /**
       * Reusable prompts. Shape: [{id,title,text,workspaceId}] (workspaceId ''
       * = all workspaces). They live on disk, not in the browser.
       */
      /** Last prompt used per workspace, for the dropdown button label. */
      const PROMPTS_LAST_KEY = 'dsh-powerup:prompts:last:v1';
      /**
       * In-progress "new prompt" dialog text, kept in memory so closing and
       * reopening the dialog restores what the user had already typed instead
       * of resetting it. Cleared once the prompt is actually created.
       */
      const promptCreateDraft = { workspaceId: null, title: '', text: '', scope: 'current' };
      /** In-progress "new requirement" dialog draft (progress panel). */
      const requirementCreateDraft = { workspaceId: null, title: '', text: '', scope: 'current' };
      /** Fallback bucket when the hero cannot resolve an owning workspace yet. */
      const UNSCOPED_WORKSPACE = '__unscoped__';
      const VERSION = '0.19.17';
      const MENU_GAP = 8;
      const MENU_WIDTH = 248;
      /** Reference scheme understood by the Host's `powerup_step_read` tool. */
      const STEP_REF_PREFIX = 'dsh-step:';
      /** How long a one-click update's completion panel stays open when nothing restarts. */
      const ONE_CLICK_AUTO_CLOSE_MS = 4000;

