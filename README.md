# 能力增强

Small, opt-in upgrades for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
The upgrades include a **right-click action menu in the Trajectory view**, a
**copyable step reference** that an agent can resolve back into the raw session
data, an optional **stop reason for background jobs**, an in-place
**plugin installer**, and a **sidebar launcher** that turns the left sidebar's
panel list into an adaptive icon grid with drag sorting, folders, a
back-to-conversation tile, and restart/close tiles. It also adds a
**task-progress panel** with three-layer requirements and browsable history, a
**direct-ask button** for one-shot model answers without an Agent, and
**quick-reply options** that let the Agent offer tappable text buttons under its
last reply.

## Install

```bash
dsh plugin --profile web add @restregular/dsh-powerup
```

Then open a session, switch to **Trajectory**, and right-click a record row.

## What it does

Right-click a trajectory record:

- **Copy content** — copy the full text of the record.
- **Copy as quote** — produce a Markdown blockquote with the record kind.
- **Quote in composer** — insert that quote into the current input box.
- **Open record details** — open the host's record inspector.
- **Fork from here** — fork the session at that record (inclusive).
- **Copy step reference** — copy `dsh-step:<session-id>/<step-id>`; the
  `powerup_step_read` tool turns that string back into the raw session data.
- **Copy session ID**.

Right-click empty space in the ledger:

- **Export trajectory JSON** — save the current trajectory snapshot.
- **Copy session ID**.
- **Open the 能力增强 page** — the sidebar control panel.

The sidebar **能力增强** page turns the menu on or off and lists the available
actions. Every switch and option on that page lives in one settings document on
this machine (`~/.dsh/dsh-powerup/settings.json`), so the desktop app and any
browser opening the same Host always see the same values — flip something in
the app and a browser tab picks it up. It also holds the **install mode**
defaults (auto-enable and auto-restart), which seed the install dialog the first
time it opens; a pair chosen inside the dialog is remembered there instead.

`localStorage` is only a cache now: it paints the page before the Host answers
and seeds a fresh profile on the very first run. The Host document is
authoritative, so it never overwrites a stored value, and the page re-reads it
when a tab becomes active again — that is how a change made in the app reaches
an already-open browser tab without a reload.

### Switch sessions from the title

Clicking the current conversation title opens a dropdown of the sessions that
are running, each prefixed with its workspace name; picking one switches the
conversation. The title is only marked with a `data-*` attribute — React keeps
owning the crumb — and the dropdown is a body-level fixed panel, so the header's
drag area and clipping cannot swallow it. The title row is also a window-drag
region, so a press that moves more than a few pixels is treated as a drag and
never opens the panel.

The panel behaves like the host's own background-jobs popover: it stays open
while the page keeps changing. Streaming output, new records, a refreshed job
list or a session starting/stopping only re-render the rows in place. If the
host replaces the crumb node the panel re-anchors onto the new one instead of
closing; if the current session changes, the header disappears, or the panel's
title is clicked again, it closes. `Esc` and a click anywhere outside also
close it. It is on by default and can be turned off in the 能力增强 page.

### Stop a background job with a reason

The session header's background jobs panel keeps the host's list, live output,
and stop button. Clicking a running job's stop button opens a themed 能力增强
dialog instead of the host's two-press stop. The dialog is portaled to the
document body, so it renders above the jobs menu (which is itself a body portal)
and is not clipped by any slot's stacking context; its colors come only from
`--dsw-alias-*` tokens, so light and dark themes both work.

- The reason field is optional; an empty field keeps the host's default
  `cancelled by the user` reason. `Enter` confirms while `Esc` cancels.
- Confirming stops the job through the Host route, which records
  `cancelled by the user: <reason>`. The completion notice injected into the
  session and the shell tool's result therefore carry the reason.
- If the button cannot be resolved to a live job, the click is left alone and
  the host's original stop flow runs unchanged.

### Menu keys

`↑` / `↓` move, `Home` / `End` jump, `Enter` runs, `Esc` closes.

### Step references

**Copy step reference** copies a single line such as
`dsh-step:session-1a2b…/turn.0.step.3`. The reference carries the session id
plus a stable step id:

| Step id | Copied from | Resolves to |
| --- | --- | --- |
| `turn.<turn>.step.<step>` | an assistant row | every raw event between `step/start` and `step/end` |
| `call.<call-id>` | a tool row | that tool call and its `tool/result` |
| `seq.<n>` | any other raw-event row | that single event |
| `index.<n>` | a synthetic row | nothing — the menu disables the action |

Paste the line into the session and the agent can call
**`powerup_step_read`**, a read-only Host tool registered while both `tools` and
`sessionQuery` are composed:

```json
{ "ref": "dsh-step:session-1a2b…/turn.0.step.3", "requests": false }
```

It returns the raw events as JSON. Optional arguments: `before` / `after` add up
to 50 neighboring events on each side, and `requests: true` also includes the
`request/header` snapshots (the full system prompt and tool schemas), which are
omitted by default because they are large. The tool is workspace-agnostic: it
reads the session named in the reference through `ctx.sessionQuery`, so an agent
can open a step in a session it never had to locate on disk.

### Quick replies

The Agent writes its options as a fenced block at the end of the reply:

````text
```powerup-replies
@quick-replies
继续 :: 请继续完成剩下的步骤
换个方案 :: 换一个方案试试
```
````

Each line is `label :: message`: the short button text, then the full text sent
when it is tapped. `::` also accepts `：：` and `=>` as the separator. The plugin
parses the block out of the rendered reply, hides it so the raw format never
shows in the transcript, and renders the options as buttons. A system-prompt
section documents the format, so the Agent knows when and how to offer options
without extra setup — no tool call is involved, which also suits setups where
tool calls are unavailable or where the Agent should answer in one shot.

- **Where they appear.** Up to 8 options render as stacked buttons directly
  above the copy / like / dislike / branch actions of the **last assistant
  message** — visually attached to the reply they follow. The buttons follow
  the newest message as the conversation advances.
- **What a tap does.** Tapping an option sends its `message` as a normal user
  message through the session controller. It is a real message: it enters the
  transcript and the Agent responds to it.
- **Insert instead of send.** Each option has a small button beside it. It only
  writes the option's `message` into the composer (appending to whatever is
  already typed, as one undo step), so the text can be edited before sending.
  Inserting sends nothing, so the options stay on screen; the next real send
  retires them like any other message.
- **When they clear.** The options disappear as soon as the user sends *any*
  message — tapping an option, pressing Enter in the composer, or clicking the
  host's Send button.
- **Seeing the source.** The action row of a reply that carries options gains
  one extra icon (an eye) beside copy / like / branch: it shows that reply's raw
  `powerup-replies` block and hides it again on a second click. The choice is
  per reply — showing one reply's source never reveals another's — and it
  survives re-renders, so scrolling or streaming does not flip it back. Replies
  without a block get no extra icon.
- **Scoped and safe.** The options live in the reply itself and are read out of
  the active session's transcript, so one conversation's buttons never leak into
  another, and nothing can go stale on disk.
- **Toggle.** The **Quick reply options** switch on the 能力增强 page controls
  the feature: turning it off withdraws the injected system-prompt section and
  stops the reply scan; turning it back on restores both. The switch is kept in
  sync between the browser and the Host and persists across restarts.

### Sidebar launcher

The left sidebar's global panel buttons (Conversation, Files, Plugins, and the
entries other plugins add) become an icon grid instead of a one-per-row list:

- **Columns follow the width.** The list is an `auto-fill` grid of
  `minmax(58px, 1fr)` cells, so widening the sidebar adds columns and narrowing
  it removes them — there is no fixed column count to break.
- **Icons above labels.** Each tile stacks a 20px icon over an 11px caption, one
  line with an ellipsis when the label is long. The host's per-row unpin button
  is hidden inside the grid, so a tile is one click target.
- **Drag to sort.** Press and drag a tile; a ghost follows the pointer and a
  thin accent line marks the insertion point. Order is stored per browser.
- **Drop onto a tile's middle to build a folder.** Dropping on the middle of
  another icon folds both into a folder tile (like a Windows Start menu folder);
  dropping on a folder adds to it; dropping a folder onto an icon or another
  folder merges them. Click a folder and the contained icons appear in a flyout
  anchored to the tile, scaling in from its edge. Inside the flyout: click an
  entry to open that panel, `×` removes it from the folder, click the title to
  rename the folder, and **Ungroup** returns every member to the grid.
- **A host row may be a wrapper, not a bare button.** DSH 0.2.2 wraps each
  panel row in a cell element (`div.panelEntry` holding `button.panelRow` plus
  its `panelUnpin` overlay) and the extra-panels menu in a `span.moreAnchor`.
  The launcher treats any direct child that owns a direct button as one tile:
  the wrapper becomes the grid cell and its row button the click target, so the
  unpin overlay can be hidden without losing the row. The host's "More" entry is
  recognised by `aria-haspopup` / `aria-expanded` (or the `moreAnchor` wrapper),
  never by "not a button", so every panel row keeps its own slot id.
- **The host's "More" entry is a tile too.** It gets the same stacked
  icon/label tile and can be dragged like any other panel, including into a
  folder.
- **A synthetic "Back to conversation" tile.** the plugin adds one extra tile of
  its own (chat glyph + label) that calls `layout.selectPanel(null)` to return
  to the Conversation; it highlights when no global panel is selected and can be
  placed anywhere by dragging, including into a folder.
- **Task-aware restart and close.** `GET /dsh-powerup/api/restart|close` also
  reports `runningTasks` (live running Agents and running background jobs). When
  any task is unfinished the normal confirm is blocked: the dialog lists the
  sessions and offers a **Force restart / Force close** path that stops every
  running Agent and job first. That forced path has an extra **Resume tasks after
  restart / Resume tasks on next launch** option (on by default, with an optional
  custom continuation prompt). With resume enabled the Host cancels each running
  Agent, kills running jobs, and records the affected sessions in
  `~/.dsh/dsh-powerup/task-resume.json`; on the next successful startup it sends
  each session a queued "continue" prompt through `sessionController.prompt`
  (which resumes cold sessions), then removes the delivered records. With resume
  disabled the forced path only stops the work and keeps no records.
- **A synthetic "Restart DSH" tile.** A second synthetic tile (a ring with the
  arrowhead tangent to the top, i.e. the arrow lines up with the arc) plus
  `重启` / `Restart` opens the same restart confirmation the pending-restart
  bar uses: the tile only calls into that React prompt, so there is one dialog,
  one capability read (`GET /dsh-powerup/api/restart`) and one set of copy. The
  confirmation explains that running tasks are interrupted; only a runtime that
  can relaunch itself (the desktop app) enables the confirm button.
- **A synthetic "Close DSH" tile.** A power-symbol tile plus `关闭` / `Close`
  opens a close confirmation (same dialog and copy conventions as restart) and
  posts to `GET/POST /dsh-powerup/api/close`, which ends the Electron app without
  relaunching it. Like the other synthetic tiles it drags anywhere, including
  into a folder.
- **Folders take every tile.** Host panels, the host's "More" entry and
  the plugin's own tiles all merge the same way: drop one onto the middle of
  another, or onto a folder, and it becomes a member; drag it out of the flyout
  to put it back on the grid. The three synthetic tiles are hidden with the rest
  of the grid in the collapsed rail.
- **Ungroup expands in place.** Dissolving a folder puts its icons back on the
  grid exactly where the folder sat, in the folder's own order — nothing jumps
  to the end of the grid.
- **Drag inside a folder.** Tiles in the flyout are drag handles: drag one over
  another to reorder the folder's contents, or drag it out of the flyout and
  drop it anywhere else to put it back on the grid right after the folder
  (the folder dissolves once it is empty). The folder flyout never re-renders
  while it is being dragged.
- **Collapsed sidebar stays native.** When the sidebar collapses to its 56px
  rail there are no labels to stack, so the launcher steps aside and the host's
  rail rendering takes over untouched.
- **Right-click the launcher for its action menu.** Right-clicking anywhere in
  the grid opens a small action menu at the pointer with **Open Power-Up
  settings** (`layout.selectPanel('powerup')`). The menu is a plain DOM node
  appended to `<body>` — the launcher cannot render React — so it carries its
  own stylesheet, positions itself with a viewport clamp, and closes only on an
  outside pointer-down or `Escape`. Scrolling and resizing never dismiss it: the
  host scrolls its transcript and re-renders the sidebar while a response
  streams, so the menu re-clamps itself into the viewport and refreshes its
  entry list in place instead of vanishing under the pointer. Optional
  sub-features contribute
  extra entries through the shared `launcherMenuEntries` registry, which is how
  the opt-in **Install plugin** entry joins the same menu: right-clicking a
  specific tile makes that entry open *that* plugin's install card — the same
  per-plugin dialog the plugin card's install icon opens — instead of a generic
  spec field. Text fields are exempt, so renaming a folder keeps the browser's
  own menu. The tile is resolved to a package by its `sidebar.panellist` id,
  which authors write either as the full package name
  (`@restregular/dsh-visual-browser`), as the bare name (`dsh-disk-cleaner`) or
  as the short name (`versions`, `pocket`); the sidebar label is only used when
  the id matches nothing (a folder has no id at all), because the label is
  locale copy that may not equal the plugin's own title. A match must be
  unique — two packages answering the same id fall back to the generic card
  rather than reinstalling the wrong plugin.
- The grid can be switched off on the 能力增强 page; order and folders survive
  the switch and are kept in `localStorage`.

### Workspace prompts

Save reusable prompts and drop one into a new session without retyping it.

- Open the sidebar **能力增强** page, switch on **Workspace prompts**, then open
  the **Prompts** tab. Prompts are grouped by workspace, each group collapsible,
  and every prompt card stays folded to just its title plus edit/delete until you
  open it. Create a prompt with an optional title, an optional workspace scope,
  and the prompt body. Without a title the dropdown shows the first few
  characters of the body. A blank workspace scope makes the prompt available in
  every workspace; otherwise it appears only in that one.
- Prompts are split into two sections: **Global** (visible in every workspace)
  and **This workspace**. Each section can hold custom named groups, which can
  be collapsed and expanded. Prompts not in any group are shown at the same
  level as the group headers, under **Ungrouped**. In the **Prompts** settings
  tab you can create, rename and delete groups for each scope, and **drag a
  prompt onto a group header to move it** (or onto Ungrouped to take it out of
  a group), and **drop a prompt onto another prompt to reorder them within the
  same group**. Deleting a group never deletes its prompts — they become
  ungrouped.
- In the New Session row, to the right of the Agent preset, a dropdown lists the
  prompts available in the current workspace, grouped the same way. In an
  **ongoing session** the same picker also appears in the composer's bottom
  tool row, just right of the permission dropdown; there its menu opens
  **upward**. **Clicking a prompt fills the composer** so you can keep editing
  before sending. Each row also has a **Send now** button that fills and
  submits immediately, and an **Edit** icon button that opens the prompt dialog
  to change its title, scope and text.
- **Create a new prompt…** in the dropdown opens an in-conversation dialog. A
  prompt created here is pinned to the current workspace — you may only keep
  that scope or switch to **All workspaces**, never pick another workspace.
  Closing the dialog keeps what you typed, so reopening it restores the draft
  until the prompt is actually created. The **Prompts** settings tab can also
  create and manage prompts freely across workspaces; both use the same
  dsh-memory-style segmented tabs and cards.
- Prompts are stored on disk under the active workspace, in
  `.dsh/dsh-powerup/prompts.json`; they travel with the workspace rather than
  living in the browser.

## Install a plugin

Open the built-in **Plugins** page. Every third-party card under **Installed
plugins** gains a small install icon in its action area. Clicking it opens the
install dialog:

1. The dialog opens on the chooser immediately and reads the package's published
   versions from the Host's configured registries in the background — the same
   list the **Add plugin** dialog offers, including the npmmirror fallback.
   Nothing waits on the network: the version field is editable while the list
   loads, and the newest version drops into it as soon as the list arrives (a
   version you typed always wins). Star any registry to make it the plugin's
   default for later installs; otherwise the list starts from the Add dialog's
   remembered choice.
2. Type a version or pick one from the floating version list. The version in the
   input is authoritative: both install actions install exactly that version, so
   reinstalling or downgrading works. The installed version is tagged
   **Current**; the newest is tagged **latest**, and a version that is both uses
   one **Current · latest** tag.
3. **安装方式 (install mode)** is the pair of switches the dialog shows:
   auto-enable and auto-restart-when-needed, independent of each other, so all
   four combinations work:

   | auto-enable | restart when needed | what happens after the install |
   | --- | --- | --- |
   | on | on | enables, then restarts only if the Host reports `restart-required` |
   | on | off | enables and stops at the completion panel |
   | off | on | leaves it disabled, restarts only when the install itself needs one |
   | off | off | leaves it disabled and does not restart |

   **安装** applies the mode and skips both questions; **手动确认** keeps the
   enable/restart questions. The pair is remembered in
   `localStorage['dsh-powerup:install-mode:v1']`, and the 能力增强 page's two rows
   are the defaults a fresh profile starts from. Whenever no restart happens the
   completion panel closes itself after a few seconds; install, enable and
   restart failures stay on screen with their reason, and a failed enable stops
   before any restart. The plugin's own install keeps its background handoff and
   only offers **手动确认**.
4. Otherwise, confirming removes the installed copy, checks the spec the way
   **Add plugin** does, and installs the selected version without enabling it.
   Because the old copy is already gone at that point, a refused check or a
   failed install automatically re-installs the removed version with its
   previous enabled state; the dialog reports both the failure and the rollback
   result.
5. The dialog then asks whether to enable the new version.
6. After enabling, it asks whether to restart DSH. On the desktop app the
   `lib/restart-helper.cjs` helper relaunches the exact executable after the old
   Host exits; under `dsh web` the dialog explains that the terminal owns the
   process.
7. A management call that reports `restart-required` keeps a **Restart needed**
   tag on the card and adds the plugin to the count beside the **Installed
   plugins** heading. The heading bar is always present — with **No plugins need
   a restart** and the restart button when nothing is pending — and a **Restart
   DSH** button confirms and performs the same restart. The Host also audits
   profile bundle directories written after it started, so installs made through
   the built-in **Add plugin** / **Install** UI, or before this page loaded, are
   marked too.

The plugin installs itself through the same dialog: its own card keeps the
**Install** button and the version field, and only the manual *Ask me*
confirmation (plus the install-mode switches) is hidden, because that path
removes the bundle from this very client. Because removing the plugin unloads
this panel, the Host answers first and then hands `removeBundle` → `inspect` →
`installBundle(enabled: true)` to the built-in manager service, which keeps
running after the plugin's Host fiber is unloaded. The panel closes; refresh the
page when the install finishes. Typing `@restregular/dsh-powerup@<version>` into
the **Install a new plugin** field takes the same handoff instead of the
client-side remove+install, so a self-install can be started from either place.

## Design notes

- **Theme-safe by construction.** Every surface, border, text color, hover and
  switch state uses the host's `--dsw-alias-*` tokens. The switch follows the
  host convention (`--dsw-alias-border-l3` / `--dsw-alias-switch-thumb` off,
  `--dsw-alias-brand-primary` + `--dsw-alias-label-primary-foreground` on), so
  it stays readable in both light and dark themes. The only literal colors live
  inside the plugin's brand SVG artwork.
- **Two icons, two jobs.** `icon.svg` is the 256px brand tile shown by the
  Plugin Manager. The sidebar uses the same double-chevron mark as a 16-grid,
  `fill:none`, `stroke:currentColor` line drawing, but without the tile frame:
  the mark gets the full grid, so the chevrons and the amber baseline never
  collide with a border. The reference line artwork is
  `design/sidebar-icon.svg`; the runtime copy lives in `client.js`.
- **The step reference is plain coordinates plus one Host reader.** The Client
  copies only `dsh-step:<session-id>/<step-id>` — no data, no URL, no port — so
  the line survives restarts and can be pasted into any agent. The Host half
  registers `powerup_step_read` when `tools` and `sessionQuery` are composed,
  resolves the step through `sessionQuery.readSession` (raw events, ascending
  seq), and returns the matching event window as JSON. A nested `run_code`
  sub-call has no raw `tool/call` event of its own, so it falls back to the step
  that owns it. Nothing is written to disk and no public route is added.
- **No imports from Harness Client packages.** The menu is plain React + CSS and
  observes the trajectory package's own `data-*` contracts. If those attributes
  change, row-specific actions degrade gracefully; session-level actions in the
  empty ledger area keep working.
- **The stop reason rides the host's own job registry.** The panel belongs to
  `@deepseek-ai/dsh-client-ui-jobs`, so the plugin does not replace it: a capture
  listener recognizes its `button[data-kill-state]`, maps the button to the live
  row (DOM order plus the row's `title` label), and opens the reason dialog.
  The typed reason goes to `POST /dsh-powerup/api/job-kill`, which calls the
  registry's `kill(id, session, reason)` — the same admission the built-in
  Remote uses, with the reason settlement merges into the job's `detail` line.
- **A floating surface is dismissed by the user, not by the host.** Every popup
  the plugin owns (launcher action menu and folder flyout, trajectory context
  menu, stop-reason dialog, version and registry lists) treats scrolling and
  resizing as repositioning events: the transcript scrolls itself while a
  response streams, and the sidebar re-renders on every pin or status change, so
  a surface that closed on `scroll` vanished under the pointer exactly when the
  user was reading it. They close only on an outside pointer-down, `Escape`, or
  their own action — and the ones anchored to a node re-resolve that node (or
  re-clamp the pointer position) when the host replaces it.
- **The launcher upgrades the host list in place.** It never re-renders the
  host's own panel rows: it marks the `<nav>`, applies grid/tile CSS, appends
  synthetic folder tiles, hides the rows that moved into a folder with an
  inline `display` (React rewrites `className` when the active panel changes and
  would drop an added class), and sorts with the grid's `order` property. Host
  rows are resolved by shape — a direct `<button>`, or a cell wrapper
  (`div.panelEntry` since 0.2.2, the More `Menu` root `<span>`) whose direct
  child is that button — so one code path covers both the panel rows and the
  more menu, and only `aria-haspopup` / `aria-expanded` / `moreAnchor` marks a
  row as More.
- **The DOM launcher borrows the React app-action prompts.** The launcher is
  plain DOM and cannot render React, so the Plugins overlay publishes
  `openRestart` and `openClose` in module-level bridges while it is mounted; the
  synthetic restart/close tiles call them, and get the exact confirmations,
  capability checks and localized copy the pending-restart bar uses — nothing is
  duplicated. If the overlay is not mounted at all (a host without
  `remote.pluginManager`), each tile falls back to a browser confirm over the
  same Host route.
- **Every sync write is idempotent.** The launcher observes its own `<nav>`
  with a `MutationObserver`, so a write that changes a watched subtree on every
  sync turns into an infinite loop — and a loop rebuilds the folder flyout
  continuously, which makes normal clicks miss (the node under the pointer is
  replaced between `pointerdown` and `click`). Setting `textContent` to the same
  string still emits a `childList` mutation, so the synthetic chat/restart/close
  tiles only write their labels when they actually changed, folder tiles rebuild
  only when
  their signature changed, and the flyout re-renders only when its roster or
  name changed. A
  `MutationObserver` re-applies that after every host render, and the module
  falls back to the native rail whenever the wide layout disappears.
- **Launcher state is tiny and self-healing.** `dsh-powerup:launcher:v1` stores
  only an order array plus group records. `normalizeLauncherState` drops panels
  that no longer exist (unregistered or unpinned), appends new ones in host
  order, and dissolves empty folders, so plugin changes never wedge the layout
  or lose the settings of the panels that remain.
- **The install entry uses the built-in page's contracts.** The Plugins page has
  no per-card slot, so the overlay injects one button into every
  `[data-plugin-group="bundles"] [data-plugin-package]` card and re-asserts it
  after React renders. Version listing is a plain registry `GET`; removal and
  installation use the same `remote.pluginManager` calls as **Add plugin**. The
  Host adds three loopback-only routes: `/dsh-powerup/api/restart` for the
  process restart, `/dsh-powerup/api/close` for closing the app without a
  relaunch, and `/dsh-powerup/api/self-update` for the self-install handoff.
- **the plugin's own install outlives its unload.** The Host route sends its
  answer, then a timer starts `removeBundle` → `inspect` →
  `installBundle(enabled: true)` through the built-in manager service. Removing
  the bundle unloads the plugin's own Host fiber, but the manager service and the
  pending promise stay in the Host process, so the reinstall finishes; failures
  are appended to `~/.dsh/powerup/self-update.log`. The Host captures the
  version it was loaded from before removal and re-installs that version if the
  check or install fails, so a failed self-install does not leave 能力增强
  missing.
  Both entries funnel into one `handOverSelfUpdate` helper — the self card's
  primary button and a typed spec naming this package — so there is exactly one
  place that posts the handoff and one place that records the pending restart.
- **The install mode is a client-side decision.** Both install actions use the
  version in the dialog input (so reinstall and downgrade are allowed). The pair
  is remembered per browser in `localStorage['dsh-powerup:install-mode:v1']` and
  seeded from the shared settings document
  (`~/.dsh/dsh-powerup/settings.json`, mirrored into `localStorage` as a cache),
  so the 能力增强 page supplies the defaults while the dialog keeps the choice the
  user last made there. An automatic run installs disabled — the same shape as
  **Add plugin** — then enables through `setBundleEnabled` when the mode asks for
  it, and posts the restart only when the mode asks for it *and* the Host reports
  the change needs one. With auto-enable off the new copy stays disabled; a
  failed enable stops before any restart. When no restart happens the completion
  panel closes on a timer; install, enable, and restart failures stay on screen
  with their reason instead.
- **The stop dialog is a body portal with host-dialog chrome.** `shell.overlay`
  is an absolute layer at `z-index: 20`, and the host jobs menu is a
  `document.body` portal at `z-index: 100`; a high z-index inside the overlay
  layer therefore still loses. The reason popover is rendered through
  `react-dom`'s `createPortal` into `document.body` and uses `z-index: 1400`.
  Its surface (`--dsw-alias-bg-layer-2`, `--dsw-radius-panel`,
  `--dsw-elevation-prominent`), 34px input, and buttons mirror the host dialog
  and menu primitives; the confirm button reuses the host's armed-stop
  treatment (red border, 12% red fill, red text) instead of inventing a solid
  danger style. Without `react-dom` it falls back to in-place rendering.
- **Restart status lives in this browser session.** A management result that
  says `restart-required` is written to `sessionStorage`; the card gets a
  **Restart needed** tag and the group heading gets a count plus a restart
  button. The Client also wraps the shared `remote.pluginManager` methods so an
  install started from the built-in Add plugin/Install dialogs is observed, and
  asks the Host audit route for profile bundles whose files are newer than the
  Host process. A real app restart clears the session, while a page refresh
  keeps the markers.
- **The dialog mirrors the host modal.** The backdrop is
  `--dsw-alias-bg-mask-1` with the shared mask blur, the surface is
  `--dsw-alias-bg-layer-2` with `--dsw-radius-panel` and
  `--dsw-elevation-prominent`, and the primary button uses
  `--dsw-alias-button-primary-fill` / `-hover`, so the dialog follows both
  themes instead of inventing its own palette. The registry picker and version
  list are custom controls built from `--dsw-alias-*` tokens; both open as
  fixed-position popovers anchored to their triggers, so they never grow the
  dialog or get clipped by its scroll area.

### Conversation rendering enhancements

A feature set for more readable conversations, toggled as a whole on the
能力增强 page. Its first sub-feature is **reply masking**: each rule matches
Agent reply prose and replaces matching fragments. Reasoning blocks, tool calls
and user messages are never touched — only the assistant's answer text,
including the final task summary.

Each rule has:
- a pattern, with a per-rule **Regex** toggle (on = regular expression with
  `g/u/m/s` flags so `^`/`$` match line boundaries and `.` crosses newlines;
  off = plain literal text),
- a replacement (blank removes the match; a **Default** button fills in
  `[已屏蔽]`),
- an enable switch.

Global rules are managed on the 能力增强 page's **Masking** tab. Workspace rules
are managed from the **能力增强** tab in any conversation header (it appears
after Trajectory). Both prompts and workspace rules live in ONE central store
under `~/.dsh/dsh-powerup/` (`prompts.json` / `mask-rules.json`), with each
record carrying its own workspace id, so the settings page can manage every
workspace together. Older per-workspace files are migrated automatically on
first access.

### Task progress snapshot

A **Progress** button in the session header generates a structured view of
what the current task has accomplished so far, without blocking or disturbing
the running agent:

- **Off to the side.** Clicking the button asks the Host to start a separate
  model call that reuses the session's own provider/model. That call reads a
  compact copy of the recent conversation, runs under its own abort/timeout,
  writes **nothing** to the session log, and never touches the agent's turn —
  you can keep working while it runs. The panel polls until it settles.
- **Model picks the structure.** The report is one JSON object whose `mode`
  the model chooses from `checklist`, `phases`, `milestones`, or `tree`, with
  status badges, progress meter, blockers, and per-node details rendered for
  that shape. The Host validates and normalizes the result before it reaches
  the UI.
- **Model-rendered extras.** The report may include a `display` array of blocks
  (`text`, `kv`, `callout`, `bars`, `code`) that the panel renders directly, so
  the model can surface any additional user-facing content it finds useful
  without the plugin needing to anticipate every format.
- The feature is on by default and can be switched off on the 能力增强 page;
  reports are cached per session in memory and marked stale after a minute.

### Progress requirements, resizable panel and history

Requirements are a **list of records** (just like prompts), managed in the
the plugin page's dedicated **Requirements** tab and in the conversation's
plugin settings tab. On creation you pick the workspace (or "all workspaces");
only scopes that actually contain requirements are listed. Each record can be
enabled/disabled, edited and deleted. When generating progress you **check the
requirements you want** — checked ones fill an editable text box that you may
freely modify, and generation/refresh uses the full box text verbatim. The panel
also has a **New requirement** entry with a modal: pick the workspace (or "all
workspaces") there, and clicks inside the modal no longer close the progress
panel.
The panel uses **tabs** below the header: **Progress**, **Refresh progress**
(the requirements box) and **Raw output** — requirements and the raw AI text are
no longer embedded in the progress body. The header also carries the **same
model selector as the composer**: changing the model here changes the one used
for the next progress call. Stage cards (checklist steps, phases, milestones
and tree nodes) are **collapsible** by clicking anywhere on their row. The panel
is wider by default, resizable from its bottom-right corner (size persisted),
and its header tint shifts from blue toward warning red as the report ages.
Every refresh adds a new report to a per-session history stored on disk; older
reports stay browsable and are never discarded. The panel can clear the history
explicitly. The **Refresh** button lives in the "Refresh progress" tab beside
"New requirement"; while a call runs it becomes **Cancel**, and the panel
returns to the Progress tab when it settles. A configurable **cooldown**
(default 5 seconds, set on the 能力增强 page) prevents accidental repeat
refreshes.

### Direct ask (no Agent)

An **icon-only** lightning button in the composer toggles a fixed, DSH-styled
light Q&A panel. The panel is pinned directly above the **real composer** — same
width, centred on the same vertical axis — and is **not draggable or resizable**:
as the composer grows while typing, only the panel height changes, so it never
drifts out of alignment. While it is open, other plugins' composer controls are
hidden and the rest of the conversation is covered: you see only the light Q&A
panel and the original input box. That box is **reused in full** — text drafting,
the file "+" picker, command insertion, permission dropdown, model selector and
the send button all work as usual, but their effects are scoped to the Q&A only:
sending answers here (never writes to the session), picked files become Q&A
context, permissions are inert, and the chosen model drives the answer. The
composer is snapshotted on open and **restored exactly** on close, including its
draft and attachments: the session's own draft is stashed and the box blanked in
the same click that opens the panel (so the panel never opens over text that
belongs to the session), and the snapshot is written back — and persisted — on
close. It supports **continuous multi-turn Q&A** with **Chat**
and **History** tabs. History is stored per **conversation**, each with an
inline-editable title; a settings toggle can generate that title from the first
message via one tiny, token-capped request. Both the open conversation and the
archive are **persisted on disk**, so they survive a reload, a different browser
and a profile move. The open conversation of a session lives in the workspace
that owns it (`<workspace>/.dsh/dsh-powerup/direct-ask-history.json`), so the
Q&A of a project travels with that project; a session no workspace claims keeps
living in the central 能力增强 store (`~/.dsh/dsh-powerup/direct-ask-history.json`),
and the shared archive stays there for every workspace — an archived
conversation carries no session or workspace id, so copying it per workspace
would fork the History tab. A one-time pass moves the records older releases
wrote centrally into their workspaces; only finished exchanges are written
(a streaming or failed turn never reloads as a stuck bubble), and the file
excerpts attached as context are kept by name only. The browser copy written by
older releases is migrated into that store on first open. The title bar carries
only the title, the new-chat "+" and the close button — no explanatory
one-liner. Two caps in the card's **More** section control how much is kept:
**saved conversations** (1–500, default 30) and **turns per conversation**
(1–2000, default 200). Both are enforced on the Host as well as in the browser,
so the newest records win and a lowered cap trims the file immediately.
Messages appear immediately as pending bubbles; answers are
**rendered as Markdown**; failures render inline.
Prior turns are flattened into a single user message per call, avoiding the
"LLM_FAILED" error on the second message. "+" starts a new chat. This is
deliberately **not an Agent**: it uses a single `llm.prepareCall` + stream call
per turn with a short
instruction, so no system prompt sections, tools, skills, memory or background
jobs are involved, and nothing is written to the session log. Toggle it off on
the 能力增强 page if you don't want the button.

### Dual send buttons

When enabled on the 能力增强 page, two compact controls appear at the right of
the composer: a queued send and an interrupt (steer) send. They bypass the
system "busy Enter" preference:

- **Enter** always queues the message as a next turn.
- **Ctrl+Shift+Enter** (Cmd+Shift+Enter on macOS) always interrupts the running
  turn with the message.

Plain Shift+Enter still inserts a newline, IME composition and slash/mention
menus are left to the host, and an empty draft keeps the host's retry behavior.

### Quick replies implementation notes

There is no Host tool and no stored state: the options live in the reply text.
The Host owns exactly one thing — a `ctx.systemPrompt.section`
(`dsh-powerup:quick-replies`) documenting the `powerup-replies` fence — so the
feature is discoverable without a setup step and costs nothing when disabled.

On the Client side, a `conversation.input.right` contribution portals a mount
node into the host's last `[data-turn-tail]` — the container around the assistant
message's `IconActions` row — inserted before its first child so the options sit
above the copy/like buttons. The mount re-elects the tail as new turns arrive. A
capture-phase click listener on the host Send button and a capture-phase keydown
listener on Enter retire the options, so any user message clears them; tapping an
option sends it via `session.prompt` and clears them the same way.

The insert button only fills the composer: it uses the slot's `inputActions`
(`captureInsertion` + `insertText`, the same revision-guarded path the prompt
picker uses) and falls back to `setDraft` with the current `useInput` draft when
the host exposes no insertion face. It persists the draft and focuses the
composer, shows the shared "inserted" toast, and deliberately skips both
`session.prompt` and the version-guarded clear so the options remain.

The Client scans the transcript on a 400 ms timer: it walks
`[data-chat-flow-kind="assistant-step"]` rows of the active session, reads the
text of each `.md-code-block` body
(`[data-code-block-content]` — the rendered banner replaces an unknown fence
language with a generic label, so the language is not recoverable from the DOM),
and treats a block as the sentinel when it carries the `@quick-replies` marker
line or when every non-empty line parses as `label :: message`. A single
option-looking line is never enough, so ordinary code samples are left alone.

Every recognised block is hidden (both the block and the host's `fenceSeat`
wrapper), including older replies that already retired, so the raw fence never
surfaces when scrolling back — except where the user asked to read it. One
`Set` of flow keys remembers those replies; `applyQuickReplyTextVisibility` is
the only writer of `display`, so the scan and the toggle button always agree.
The toggle itself is a
`conversation.chat.assistant-actions` contribution (`order` 30, the host's own
extension point for that row): it renders a hidden probe span, resolves the
reply the row closes by walking back from `[data-turn-tail]` to the last
assistant row of the same turn, and re-applies the visibility on click. It does
not poll — every turn renders its own tail, so a timer per row would scan the
transcript N times; a bounded retry after mount covers a late paint, and the
400 ms option scan is what restores the choice after a React re-render. Only the
newest reply without a user message
after it publishes options; the flow key of a dismissed block is remembered so a
slow re-render cannot resurrect buttons the user already answered. Blocks still
streaming are skipped until the reply settles, which avoids hiding a half-written
fence.

Disabling the feature is a real teardown, not just visual hiding: the Client
POSTs the switch to the Host, whose controller disposes the prompt section;
re-enabling re-registers it. The effect follows the host's `ctx.effect` contract
(registration in the effect body, disposal returned as the cleanup), so a toggle
cannot leave a stale registration behind.

## Development

The client source lives in `src/`, one module per feature; the shipped
`client.js` is generated by concatenating those modules into a single classic
script (the host merges every client bundle into one script realm, so the
artifact must stay self-contained).

```bash
node scripts/build.mjs          # concatenate src/ -> client.js
node scripts/build.mjs --check  # fail when client.js is stale (runs before tests)
pnpm test                       # build check + full test suite
```

### Source layout

| Path | Contents |
|---|---|
| `src/prelude/` | IIFE wrapper, runtime shims, plugin constants, module exports |
| `src/i18n/` | zh/en dictionaries and translator wiring |
| `src/stores/` | settings, workspace prompts, mask rules (cache + subscription) |
| `src/features/<name>/` | one directory per feature (launcher, context-menu, progress, quick-replies, plugin-update, direct-ask, ...) |
| `src/ui/` | shared icons, styles, toast, popover placement, markdown renderer, 能力增强 page |
| `src/core/` | cross-feature installers (style injection) |
| `src/apply.js` | `PREINSTALL` steps + the `REGISTRY` table that registers every host slot |

### Adding a feature

1. Create `src/features/<name>/` with the feature's code (it shares the
   factory scope — do not redeclare existing top-level names).
2. Add one entry to `REGISTRY` in `src/apply.js` (slot, options, component,
   label; use `inject` for services that may arrive late).
3. Add styles to `src/styles/10-css.js`, dictionary keys to `src/i18n/10-dict.js`,
   and exports used by tests to `src/prelude/90-exports.js`.
4. `node scripts/build.mjs && pnpm test`.

`node test/smoke.mjs` loads the real Client module with React/browser doubles,
applies it to a fake slot context, and checks registrations, icons, helpers,
theme tokens, the step-reference copy path, the stop-reason mapping, the Host
routes, and the manifest. `node test/host.mjs` exercises the step-reference codec
and resolver plus the `powerup_step_read` tool against a fake `sessionQuery` and
a raw event log.

## License

MIT © RestRegular
