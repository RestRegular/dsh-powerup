/**
 * dsh-powerup — Client half.
 *
 * Power-Up is the home for small, opt-in upgrades to the Harness UI. The first
 * upgrade is a context menu in the built-in Trajectory ledger:
 *
 *   - right-click a record row to copy its text, copy a Markdown quote, quote
 *     it into the composer, open its inspector, fork the session at that
 *     record, or copy the session id;
 *   - right-click the empty ledger area for session-level actions (fork the
 *     latest completed turn, export the trajectory snapshot, open this page).
 *
 * Implementation notes:
 *   - The ledger belongs to `@deepseek-ai/dsh-client-ui-trajectory`. We do not
 *     import its modules; we observe its own `data-*` contracts and read the
 *     session-scoped `useTrajectory` hook from a tiny header utility.
 *   - `shell.overlay` owns the menu and the toast. It is root-scoped, so a
 *     hidden `conversation.session.header.utilities` bridge publishes the
 *     active session id, trajectory snapshot and composer actions into a
 *     module-level store.
 *   - Every surface uses `--dsw-alias-*` theme tokens, so light and dark themes
 *     are inherited from the host. Literal colors exist only inside the brand
 *     SVG artwork.
 *   - The whole file is wrapped in an IIFE: client bundles are concatenated
 *     into one classic-script realm and top-level bindings would collide.
 */
(() => {
  const MODULE_ID = '@restregular/dsh-powerup';

  /** Whether the host facade already holds a factory for this module id. */
  function alreadyRegistered() {
    const factories = window.__ModuleLoader__?.factories;
    return factories !== undefined && typeof factories.has === 'function' && factories.has(MODULE_ID);
  }

  if (alreadyRegistered()) return;

  window.__ModuleLoader__.load({
    id: MODULE_ID,
    factory: (require) => {
      const React = require('react');
      const h = React.createElement;
      const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React;
      // react-dom is a seed module in the host's ModuleLoader (the built-in
      // Client packages require it too). Fall back to in-place rendering when
      // it is missing, so an older host loses layering but keeps working.
      const createPortal = (() => {
        try {
          const dom = require('react-dom');
          return dom !== null && dom !== undefined && typeof dom.createPortal === 'function' ? dom.createPortal : null;
        } catch {
          return null;
        }
      })();

