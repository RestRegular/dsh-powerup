
      /**
       * Standalone toast for installers outside the React tree (e.g. the theme
       * toggle). Reuses the overlay's toast class so it looks native.
       */
      let standaloneToast = null;
      function toastMessage(message) {
        if (typeof message !== 'string' || message === '' || !hasDocumentSafe()) return;
        if (standaloneToast !== null) standaloneToast.remove();
        const node = document.createElement('div');
        node.className = 'dsh-powerup-toast';
        node.setAttribute('role', 'status');
        node.textContent = message;
        document.body.appendChild(node);
        standaloneToast = node;
        setTimeout(() => {
          if (standaloneToast === node) standaloneToast = null;
          node.remove();
        }, 2400);
      }

      function hasDocumentSafe() {
        return typeof document !== 'undefined' && document !== null && document.body !== null;
      }

