/**
 * Build script: maintains client.js as a concatenation of src/ modules.
 *
 * The host concatenates every client bundle into ONE classic-script realm, so
 * the shipped artifact must stay a single self-contained client.js (top-level
 * bindings of different plugins share the same lexical scope). This script is
 * the bridge between the readable src/ tree and that artifact.
 *
 *   node build.mjs            concatenate src/ (in MANIFEST order) -> client.js
 *   node build.mjs --split    carve the existing client.js into src/ files
 *   node build.mjs --check    concatenate and compare against client.js (exit 1 on drift)
 *
 * MANIFEST lists every src file with the original 1-based line range it was
 * carved from (`from`/`to`, inclusive). Phase 1 keeps concatenation
 * byte-identical to the pre-split client.js; later edits may reorganize code
 * between files, and then `from`/`to` only documents where the file came from
 * (they are not used when concatenating).
 *
 * Order matters: the host factory body shares one function scope, and
 * `const` bindings are read at execution time while `function` declarations
 * hoist. Keep the manifest order stable unless a change is deliberate.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const clientPath = path.join(root, 'client.js');
const srcDir = path.join(root, 'src');

const MANIFEST = [
  // Wrapper: header comment, IIFE open, ModuleLoader registration, factory open.
  { file: 'prelude/00-wrapper-open.js', from: 1, to: 55 },
  // React/runtime shims, plugin constants (NS, storage keys, VERSION, ...).
  { file: 'prelude/10-runtime.js', from: 56, to: 108 },
  // Dictionaries (zh/en) + locale detection/formatting helpers.
  { file: 'i18n/10-dict.js', from: 109, to: 1017 },
  // Settings store (localStorage) + subscription hooks.
  { file: 'stores/10-settings.js', from: 1018, to: 1118 },
  // Workspace prompts store (Host route backed, in-memory cache).
  { file: 'stores/20-prompts.js', from: 1119, to: 1245 },
  // Mask rules store (global localStorage + workspace file) + compile/apply.
  { file: 'stores/30-mask-rules.js', from: 1246, to: 1454 },
  // Sidebar launcher: storage model, drag/folder core, installer.
  { file: 'features/launcher/10-core.js', from: 1455, to: 3141 },
  // Session-scoped bridge publishing sessionId/snapshot/composer actions.
  { file: 'features/bridge/10-bridge.js', from: 3142, to: 3188 },
  // Workspace prompts UI: hero/composer pickers, create/edit modal.
  { file: 'features/prompts/10-ui.js', from: 3189, to: 3874 },
  // Shared 16-grid icon set (currentColor, host stroke convention).
  { file: 'ui/10-icons.js', from: 3875, to: 4173 },
  // All stylesheet constants (LAUNCHER_CSS, CSS, ..., PROGRESS_CSS).
  { file: 'styles/10-css.js', from: 4174, to: 4907 },
  // Session title switcher in the sidebar session rows.
  { file: 'features/session-switch/10-core.js', from: 4908, to: 5631 },
  // "Locate current session" button in the workspace header.
  { file: 'features/locate-session/10-core.js', from: 5632, to: 5828 },
  // Back-to-top button for the sidebar.
  { file: 'features/scroll-top/10-core.js', from: 5829, to: 5989 },
  // Standalone toast shared by non-React installers.
  { file: 'ui/20-toast.js', from: 5990, to: 6014 },
  // Light/dark theme toggle in the sidebar brand row.
  { file: 'features/theme-toggle/10-core.js', from: 6015, to: 6207 },
  // Page refresh button in the sidebar brand row (independent switch).
  { file: 'features/page-refresh/10-core.js' },
  // DOM-based reply masking for assistant prose.
  { file: 'features/reply-mask/10-core.js', from: 6208, to: 6334 },
  // Installs every stylesheet constant as one <style> node.
  { file: 'core/10-install-styles.js', from: 6335, to: 6346 },
  // Trajectory context menu: clipboard/trajectory row helpers.
  { file: 'features/context-menu/10-helpers.js', from: 6347, to: 6571 },
  // Trajectory context menu: the overlay component.
  { file: 'features/context-menu/20-overlay.js', from: 6572, to: 6762 },
  // One-click plugin update: registry/version utils + page button injection.
  { file: 'features/plugin-update/10-utils.js', from: 6763, to: 7477 },
  // Shared popover placement helper.
  { file: 'ui/30-popover.js', from: 7478, to: 7509 },
  // Job stop reason: DOM targeting helpers.
  { file: 'features/job-stop/10-utils.js', from: 7510, to: 7578 },
  // Job stop reason: the overlay component.
  { file: 'features/job-stop/20-overlay.js', from: 7579, to: 7796 },
  // One-click plugin update: the overlay component.
  { file: 'features/plugin-update/20-overlay.js', from: 7797, to: 9146 },
  // Trajectory context menu: menu item builders.
  { file: 'features/context-menu/30-items.js', from: 9147, to: 9329 },
  // Workspace settings: workspace picker + mask rule editor controls.
  { file: 'features/workspace-settings/10-controls.js', from: 9330, to: 9540 },
  // Dual send: session state hooks (useSessionRunning, useHostBusyEnter).
  { file: 'features/dual-send/10-hooks.js', from: 9541, to: 9624 },
  // Minimal markdown renderer for model answers.
  { file: 'ui/40-markdown.js', from: 9625, to: 9763 },
  // Direct ask: persisted conversation history (Host-backed, cached in memory).
  // Added after the one-time split, so it has no line range to carve from.
  { file: 'features/direct-ask/05-history.js' },
  // Direct ask: composer takeover + side-channel Q&A button.
  { file: 'features/direct-ask/10-button.js', from: 9764, to: 10322 },
  // Dual send: queued/interrupt composer buttons.
  { file: 'features/dual-send/20-buttons.js', from: 10323, to: 10435 },
  // Quick replies: tappable message options published by the Agent.
  { file: 'features/quick-replies/10-quick-replies.js', from: 10436, to: 10657 },
  // Quick replies: text mode — parse the fenced block out of the reply.
  // Added after the one-time split, so it has no line range to carve from.
  { file: 'features/quick-replies/20-text.js' },
  // Quick replies: the show/hide button for the raw option block.
  // Added after the one-time split, so it has no line range to carve from.
  { file: 'features/quick-replies/30-source-toggle.js' },
  // Workspace settings view tab + prompt management cards.
  { file: 'features/workspace-settings/20-view.js', from: 10658, to: 11121 },
  // The Power-Up page (feature cards, tabs, detail modal).
  { file: 'ui/50-page.js', from: 11122, to: 11469 },
  // Translator wiring (locale service registration, translateCurrent).
  { file: 'i18n/20-bind.js', from: 11470, to: 11493 },
  // Task progress: requirements store + Host API endpoints.
  { file: 'features/progress/10-store.js', from: 11494, to: 11562 },
  // Task progress: requirement forms + manager UI.
  { file: 'features/progress/20-ui.js', from: 11563, to: 11840 },
  // Task progress: report rendering + header button/panel.
  { file: 'features/progress/30-display.js', from: 11841, to: 12565 },
  // apply(ctx): installs every feature and registers every slot.
  { file: 'apply.js', from: 12566, to: 12733 },
  // Module export object (feature surface for tests and the host).
  { file: 'prelude/90-exports.js', from: 12734, to: 12876 },
  // IIFE close.
  { file: 'prelude/99-wrapper-close.js', from: 12877, to: 12877 },
];

function readOriginalLines() {
  return fs.readFileSync(clientPath, 'utf8').split('\n');
}

function carve(lines) {
  for (const entry of MANIFEST) {
    // Entries added after the split have no range: they are author-only files.
    if (typeof entry.from !== 'number' || typeof entry.to !== 'number') continue;
    const slice = lines.slice(entry.from - 1, entry.to);
    const target = path.join(srcDir, entry.file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Keep each file newline-terminated so plain concatenation reproduces the
    // original byte stream (split('\n') consumed one separator per line).
    fs.writeFileSync(target, slice.join('\n') + '\n', 'utf8');
    console.log(`split  ${entry.file}  (${entry.from}-${entry.to}, ${slice.length} lines)`);
  }
}

function concatenate() {
  const parts = MANIFEST.map((entry) => fs.readFileSync(path.join(srcDir, entry.file), 'utf8'));
  return parts.join('');
}

function writeClient(source) {
  fs.writeFileSync(clientPath, source, 'utf8');
}

const mode = process.argv[2] ?? '';

if (mode === '--split') {
  carve(readOriginalLines());
} else if (mode === '--check') {
  const built = concatenate();
  const current = fs.readFileSync(clientPath, 'utf8');
  if (built === current) {
    console.log('client.js is in sync with src/');
  } else {
    console.error('client.js differs from the src/ concatenation; run `node build.mjs`');
    process.exit(1);
  }
} else {
  writeClient(concatenate());
  console.log(`built client.js from ${MANIFEST.length} src files`);
}
