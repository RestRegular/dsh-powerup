import assert from 'node:assert/strict';
import fs, { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// The Host half writes its stores under DSH_HOME. Point it at a throwaway
// directory before the Host module is imported, so running the suite never
// touches the real profile's settings, prompts or quick-reply state.
const sandboxHome = mkdtempSync(path.join(tmpdir(), 'powerup-smoke-'));
const savedDshHome = process.env.DSH_HOME;
process.env.DSH_HOME = sandboxHome;
process.on('exit', () => {
  if (savedDshHome === undefined) delete process.env.DSH_HOME;
  else process.env.DSH_HOME = savedDshHome;
  rmSync(sandboxHome, { recursive: true, force: true });
});

// The Host half imports the DSH tool DSL. Map it to a local stub so the suite
// runs outside a DSH installation; every other specifier resolves normally.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-tools') {
      return { url: new URL('./dsh-tools-stub.mjs', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

// ---------------------------------------------------------------------------
// Minimal browser + React doubles. The Client half is a classic script that
// registers a factory; this harness exercises the real module body without a
// DOM or a browser.
// ---------------------------------------------------------------------------
let hookCursor = 0;
let hookState = [];
/** Effect callbacks captured during the last render, so a test can run them. */
let pendingEffects = [];

function resetHooks() {
  hookCursor = 0;
  hookState = [];
  pendingEffects = [];
}

/** Re-render without losing hook state (a second pass sees the updated state). */
function beginRender() {
  hookCursor = 0;
  pendingEffects = [];
}

const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return {
      type,
      props: {
        ...(props ?? {}),
        children: children.flat(Infinity).filter((child) => child !== null && child !== undefined && child !== false),
      },
    };
  },
  useState(initial) {
    const index = hookCursor++;
    if (!(index in hookState)) hookState[index] = typeof initial === 'function' ? initial() : initial;
    return [hookState[index], (next) => {
      hookState[index] = typeof next === 'function' ? next(hookState[index]) : next;
    }];
  },
  useEffect(fn, deps) { hookCursor++; pendingEffects.push({ fn, deps }); },
  useLayoutEffect() { hookCursor++; },
  useRef(initial) {
    const index = hookCursor++;
    if (!(index in hookState)) hookState[index] = { current: initial };
    return hookState[index];
  },
  useCallback(fn) { hookCursor++; return fn; },
  useMemo(fn) { hookCursor++; return fn(); },
};

globalThis.window = {
  __ModuleLoader__: {
    factories: new Map(),
    entries: new Map(),
    load({ id, factory }) { this.entries.set(id, factory); },
  },
  setTimeout: () => 0,
  clearTimeout: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
  innerWidth: 1280,
  innerHeight: 900,
};

globalThis.document = {
  createElement() {
    return {
      style: {},
      textContent: '',
      setAttribute() {},
      appendChild() {},
      remove() {},
    };
  },
  head: { appendChild() {} },
  body: { appendChild() {}, removeChild() {} },
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
  activeElement: null,
};

Object.defineProperty(globalThis, 'navigator', { value: { language: 'zh-CN' }, configurable: true });
Object.defineProperty(globalThis, 'localStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  configurable: true,
});
Object.defineProperty(globalThis, 'sessionStorage', {
  value: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  configurable: true,
});
globalThis.Element = class Element {};
globalThis.Node = class Node {};

const clientPath = path.join(root, 'client.js');
const source = fs.readFileSync(clientPath, 'utf8');
assert.ok(source.includes("window.__ModuleLoader__.load"), 'client.js uses the ModuleLoader contract');
assert.ok(!/\bconst MODULE_ID\b[\s\S]{0,40}\n(?!\s*\/\/)/.test(source.split('\n')[0] ?? ''), 'top-level bindings are wrapped');
assert.equal(typeof source, 'string');

// Execute the classic script. It registers exactly one factory.
new Function(source)();
const loader = window.__ModuleLoader__;
assert.ok(loader.entries.has('@restregular/dsh-powerup'), 'module id is registered');
const factory = loader.entries.get('@restregular/dsh-powerup');
assert.equal(typeof factory, 'function');

const portalCalls = [];
const ReactDOM = {
  createPortal(node, container) {
    portalCalls.push(container);
    return { portal: node, container };
  },
};
const requireStub = (id) => {
  if (id === 'react') return React;
  if (id === 'react-dom') return ReactDOM;
  throw new Error(`unexpected require: ${id}`);
};

let moduleExports;
let dictionary = null;
const registrations = [];
const effects = [];
const slots = {
  inject(_key, callback) {
    const disposer = callback();
    return () => { if (typeof disposer === 'function') disposer(); };
  },
  register(options, component) {
    registrations.push({ options, component });
    return () => {};
  },
};
const locale = {
  register(_ns, dicts) { dictionary = dicts; return () => {}; },
  bind() {
    return (key, params) => {
      const table = dictionary?.zh ?? {};
      const template = table[key] ?? key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (match, name) => name in params ? String(params[name]) : match);
    };
  },
  subscribe() { return () => {}; },
};
const sessions = { fork: async () => 'child-session' };
const workspace = { openSession() {} };
const layout = { selectPanel() {} };
const pluginBundles = [
  { name: '@acme/dsh-widget', official: false, installed: true, enabled: true, removable: true, version: '1.2.3', availability: 'profile', rows: [] },
  { name: '@restregular/dsh-powerup', official: false, installed: true, enabled: true, removable: true, version: '0.1.0', availability: 'profile', rows: [] },
];
const fakeJobsState = {
  rows: {
    'session-1': [
      { id: 'bash-live', kind: 'bash', label: 'sleep 600', status: 'running', startedAt: 10 },
      { id: 'bash-done', kind: 'bash', label: 'git status', status: 'completed', startedAt: 5, finishedAt: 9 },
    ],
  },
  getSnapshot() { return { rows: this.rows, observed: {} }; },
  subscribe() { return () => {}; },
};
const fakeJobs = { state: fakeJobsState, kill() { throw new Error('not used in the smoke test'); } };
const pluginManager = {
  async listBundles() { return { ok: true, value: pluginBundles }; },
  async listPlugins() { return { ok: true, value: [] }; },
  async registries() {
    return { ok: true, value: { registry: null, fallbackRegistries: ['https://registry.npmmirror.com/'], resolved: 'https://registry.npmjs.org/' } };
  },
  async inspect() { return { ok: true, value: { status: 'accepted', kind: 'registry', bundle: true } }; },
  async removeBundle() { return { ok: true, value: { application: 'applied' } }; },
  async installBundle() { return { ok: true, value: { application: 'applied', bundle: '@acme/dsh-widget', version: '1.3.0' } }; },
  async setBundleEnabled() { return { ok: true, value: { application: 'applied' } }; },
};
const remote = { $on() { return () => {}; } };
const scopes = [];
const ctx = {
  get(name) {
    if (name === 'slots') return slots;
    if (name === 'locale') return locale;
    if (name === 'sessions') return sessions;
    if (name === 'uiWorkspace') return workspace;
    if (name === 'layout') return layout;
    return undefined;
  },
  inject(deps, callback) {
    const scope = {
      get(name) {
        if (name === 'remote.pluginManager') return pluginManager;
        if (name === 'remote') return remote;
        if (name === 'jobs') return fakeJobs;
        if (name === 'theme') return undefined;
        return ctx.get(name);
      },
      effect(fn, label) {
        return ctx.effect(fn, label);
      },
    };
    scopes.push({ deps, scope });
    const disposer = callback(scope);
    return typeof disposer === 'function' ? disposer : () => {};
  },
  effect(fn, label) {
    const cleanup = fn();
    effects.push({ label, cleanup });
    return cleanup;
  },
};

moduleExports = factory(requireStub);
assert.equal(typeof moduleExports.apply, 'function');
assert.deepEqual(moduleExports.inject, ['slots', 'locale']);
moduleExports.apply(ctx);

assert.equal(registrations.length, 14, 'fourteen slot registrations');
const bySlot = new Map(registrations.map((entry) => [entry.options.name, entry]));
for (const slot of ['sidebar.panellist', 'main', 'shell.overlay', 'conversation.session.header.utilities', 'conversation.hero.options', 'conversation.input.right', 'conversation.input.left', 'conversation.view']) {
  assert.ok(bySlot.has(slot), `registered ${slot}`);
}
assert.ok(registrations.some((entry) => entry.options.name === 'conversation.input.right' && entry.options.id === 'powerup-dual-send'), 'dual-send registered in composer');
assert.ok(registrations.some((entry) => entry.options.name === 'conversation.input.right' && entry.options.id === 'powerup-direct-ask'), 'direct-ask button registered in the composer');
assert.ok(registrations.some((entry) => entry.options.name === 'conversation.input.right' && entry.options.id === 'powerup-quick-replies'), 'quick replies registered in the composer');
const sourceToggle = registrations.find((entry) => entry.options.name === 'conversation.chat.assistant-actions');
assert.ok(sourceToggle !== undefined, 'the source toggle registers in the assistant action row');
assert.equal(sourceToggle.options.id, 'powerup-quick-replies-source');
assert.equal(sourceToggle.options.order, 30, 'it sits after the host copy button and the read-aloud button');
const composerPrompt = registrations.find((entry) => entry.options.name === 'conversation.input.left');
assert.equal(composerPrompt.options.id, 'powerup-prompts-composer', 'prompt picker is registered in the ongoing-session composer');
assert.equal(bySlot.get('conversation.view').options.id, 'powerup-settings');
assert.ok(registrations.some((entry) => entry.options.name === 'conversation.session.header.utilities' && entry.options.id === 'powerup-progress'), 'task progress button registered in header utilities');
assert.equal(bySlot.get('conversation.hero.options').options.id, 'powerup-prompts');
assert.equal(bySlot.get('sidebar.panellist').options.id, 'powerup');
assert.equal(bySlot.get('main').options.key, 'powerup');
// Every registered component must render without a ReferenceError: the 0.19.17
// refactor moved component closures out of apply(ctx), and a bare `ctx` in one
// of them only throws when the host actually renders the slot (blank page).
// Bridge-like entries legitimately return null (they are hidden publishers),
// so the assertion is "does not throw and returns falsy-or-element".
for (const { options, component } of registrations) {
  const rendered = component({});
  assert.ok(rendered === null || rendered === undefined || typeof rendered === 'object',
    `component for ${options.name} (${options.id ?? options.key ?? ''}) renders`);
}
const overlayIds = registrations.filter((entry) => entry.options.name === 'shell.overlay').map((entry) => entry.options.id).sort();
assert.deepEqual(overlayIds, ['powerup-context-menu', 'powerup-job-stop', 'powerup-plugin-update'], 'context menu, stop reason, and update overlay');
assert.ok(registrations.some((entry) => entry.options.id === 'powerup-plugin-update'), 'plugin update overlay registered');
assert.ok(scopes.some((entry) => entry.deps.includes('remote.pluginManager')), 'update overlay waits for the plugin manager remote');
assert.ok(scopes.some((entry) => entry.deps.includes('jobs')), 'stop overlay waits for the client jobs service');

// Sidebar icon: the host passes size/active; the component must stay a 16-grid
// currentColor line drawing.
resetHooks();
const iconHost = moduleExports.__test.PowerUpLineIcon({ size: 20 });
assert.equal(typeof iconHost.type, 'function');
const iconTree = iconHost.type(iconHost.props);
assert.equal(iconTree.type, 'svg');
assert.equal(iconTree.props.width, 20);
assert.equal(iconTree.props.viewBox, '0 0 16 16');
const iconChildren = iconTree.props.children;
assert.ok(iconChildren.some((child) => child?.props?.stroke === 'currentColor'));
assert.ok(!iconChildren.some((child) => child?.type === 'rect'), 'line icon has no tile frame');
assert.ok(!JSON.stringify(iconTree).includes('#'), 'line icon has no fixed color');

// Page renders with the default settings.
resetHooks();
const page = moduleExports.__test.PowerUpPage({ ctx });
assert.equal(page.type, 'div');
assert.ok(JSON.stringify(page).includes('dsh-powerup-hero'));
assert.ok(JSON.stringify(page).includes('dsh-powerup-detail-link'), 'cards carry a details link');
assert.ok(JSON.stringify(page).includes('侧边栏快捷按钮'), 'the sidebar buttons group has a feature card');
assert.ok(!JSON.stringify(page).includes('dsh-powerup-card-detail'), 'detail rows stay folded until expanded');

// The detail modal renders two titled sections: description and tutorial.
resetHooks();
const detailModal = moduleExports.__test.FeatureDetailModal({
  card: {
    iconComp: moduleExports.__test.PowerUpLineIcon,
    titleKey: 'page.featureTitle',
    descKey: 'page.featureDesc',
    howParts: ['one', 'two'],
  },
  t: (key) => moduleExports.__test.DICT.zh[key] ?? key,
  onClose() {},
});
const detailJson = JSON.stringify(detailModal);
assert.ok(detailJson.includes('具体描述'), 'detail modal has a 具体描述 section');
assert.ok(detailJson.includes('使用教程'), 'detail modal has a 使用教程 section');
assert.ok(detailJson.includes('dsh-powerup-step-num'), 'tutorial parts render as numbered steps');

// Sub-options live under the "More" link beside the Details link (link style,
// line chevron, no rotation), never duplicated in the detail modal; the
// launcher card no longer carries a redundant More.
assert.ok(/dsh-powerup-more-link\{[^}]*text-decoration:underline/u.test(moduleExports.__test.CSS), 'the More button is link-styled');
assert.ok(!/rotate\(180deg\)[^}]*fold/u.test(moduleExports.__test.CSS) && !/fold-chevron/u.test(moduleExports.__test.CSS), 'the More link has no rotating chevron');
assert.ok(/fold-line/u.test(moduleExports.__test.CSS), 'the More link keeps a line icon');
assert.ok(!/card\.detail \?\? null/u.test(source), 'the detail modal does not render sub-option settings');
// The launcher card carries the action-menu sub-feature settings (0.19.19):
// right-click menu + coupled install entry, both default off.
assert.ok(/featureCard\('launcher'[\s\S]{0,400}launcherContextMenu/u.test(source), 'the launcher card carries the action-menu settings');
// The menu is on by default (it carries the launcher's own entries); the
// install entry inside it stays opt-in.
assert.ok(/DEFAULT_SETTINGS[\s\S]{0,400}launcherContextMenu: true/u.test(source), 'the action menu is on by default');
assert.ok(/DEFAULT_SETTINGS[\s\S]{0,400}launcherMenuInstall: false/u.test(source), 'the install entry stays opt-in');
assert.ok(/launcherContextMenu === false && merged\.launcherMenuInstall === true/u.test(source), 'disabling the menu disables its install entry');

// The theme service is a late-provided dependency: wait for it on cold start.
assert.ok(/ctx\.inject\(\['theme'\], \(scope\) => \{ install\(scope\); \}\)/u.test(source), 'theme toggle waits for the late theme service');

// Overlay renders nothing until a context menu opens, but the component body
// must be valid in the root overlay slot.
resetHooks();
const overlay = moduleExports.__test.PowerUpOverlay({ ctx });
assert.equal(overlay, null);

// Bridge renders nothing and publishes through its layout effect.
resetHooks();
const bridge = moduleExports.__test.PowerUpBridge({
  sessionId: 'session-1',
  useTrajectory: (selector) => selector({ requests: [], eventNodes: [] }),
  inputActions: {},
});
assert.equal(bridge, null);

// Hero prompt picker: renders a trigger, resolves the workspace, and fills or
// sends the prompt through the slot's inputActions. The management tab renders
// cards and a create form.
resetHooks();
const hero = moduleExports.__test.HeroPromptsControl({
  sessionId: 'session-1',
  inputActions: { setDraft() {}, submit() {}, persistDraft() {}, focus() {} },
  useWorkspaces: (selector) => selector({ items: [{ workspaceId: 'ws-1', sessionIds: ['session-1'] }] }),
});
assert.ok(hero !== null && JSON.stringify(hero).includes('dsh-powerup-prompt-trigger'), 'hero renders the trigger');
assert.ok(JSON.stringify(hero).includes('dsh-powerup-prompt-trigger-label'));
resetHooks();

// The dropdown renders an icon-only edit button per row that delegates to
// onEdit without picking or sending the prompt.
{
  const prompt = { id: 'e1', title: '编辑我', text: 'body', workspaceId: '' };
  const created = [];
  const makeNode = () => {
    const node = {
      className: '', attrs: {}, listeners: {}, innerHTML: '', textContent: '', children: [],
      style: {}, parentNode: null,
      setAttribute(name, value) { this.attrs[name] = value; },
      appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
      insertBefore(child, ref) {
        child.parentNode = this;
        const index = ref === null ? this.children.length : this.children.indexOf(ref);
        this.children.splice(index < 0 ? this.children.length : index, 0, child);
        return child;
      },
      removeChild(child) { this.children = this.children.filter((c) => c !== child); child.parentNode = null; return child; },
      get firstChild() { return this.children[0] ?? null; },
      append(...kids) { for (const kid of kids) this.appendChild(kid); },
      addEventListener(type, fn) { this.listeners[type] = fn; },
      removeEventListener() {}, contains: () => false,
      remove() { if (this.parentNode) this.parentNode.removeChild(this); },
      classList: { add() {}, remove() {} },
    };
    return node;
  };
  const savedCreate = globalThis.document.createElement;
  globalThis.document.createElement = () => {
    const node = makeNode();
    created.push(node);
    return node;
  };
  let edited = null;
  let picked = 0;
  let sent = 0;
  moduleExports.__test.openPromptPopover({
    anchor: { setAttribute() {}, contains: () => false },
    t: (key) => key,
    sections: [{ key: 'global', label: 'Global', groups: [{ id: '', name: '', items: [prompt], isUngrouped: true }] }],
    collapsed: new Set(),
    onToggleGroup: () => {},
    placement: () => ({ left: 0, top: 0, width: 100, maxHeight: 100 }),
    onPick: () => { picked += 1; },
    onSend: () => { sent += 1; },
    onEdit: (p) => { edited = p; },
    onDispose: () => {},
  });
  globalThis.document.createElement = savedCreate;
  const editBtn = created.find((node) => node.attrs['data-prompt-edit'] === 'e1');
  assert.ok(editBtn, 'each prompt row has an edit button');
  assert.ok(editBtn.innerHTML.includes('<svg'), 'the edit action is icon-only');
  assert.equal(editBtn.attrs['aria-label'], 'prompts.edit', 'edit button is labelled for accessibility');
  editBtn.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(edited, prompt, 'clicking edit delegates to onEdit');
  assert.equal(picked, 0, 'editing does not pick the prompt');
  assert.equal(sent, 0, 'editing does not send the prompt');
  assert.ok(moduleExports.__test.DICT.zh['prompts.editTitle'], 'edit dialog title is localized');
}
resetHooks();
const manager = moduleExports.__test.PromptManager({ ctx });
assert.ok(manager.type === 'div' || manager.type === undefined, 'manager renders a tree');

// The management tab groups prompts by workspace, each group collapsible, and
// every prompt card stays folded to just its title plus edit/delete.
{
  moduleExports.__test.writePrompts([
    { id: 'g1', title: '全局一号', text: 'global body', workspaceId: '' },
    { id: 'w1', title: '工作区一号', text: 'workspace body', workspaceId: 'ws-1' },
    { id: 'w2', title: '工作区二号', text: 'workspace body 2', workspaceId: 'ws-1' },
  ]);
  resetHooks();
  const tree = moduleExports.__test.PromptManager({ ctx });
  const json = JSON.stringify(tree);
  assert.ok(json.includes('dsh-powerup-prompt-group'), 'prompts render inside groups');
  assert.ok(json.includes('dsh-powerup-prompt-group-toggle'), 'each group has a collapsible header');
  assert.ok(json.includes('dsh-powerup-prompt-scope'), 'prompts are split into workspace/global scope sections');
  assert.ok(json.includes('dsh-powerup-prompt-ungrouped'), 'the ungrouped pseudo-group exists');
  assert.ok(json.includes('data-prompt-drag'), 'prompt cards are draggable');
  assert.ok(!json.includes('dsh-powerup-prompt-preview'), 'folded cards no longer show a body preview');
  const folded = (json.match(/dsh-powerup-prompt-card folded/gu) ?? []).length;
  assert.equal(folded, 3, 'every prompt card starts folded');
  moduleExports.__test.writePrompts([]);
}

// Prompt groups: group records are filtered out of readPrompts, mixed records
// round-trip through writeAll, and groupPrompts buckets by groupId with an
// ungrouped pseudo-section last. Orphan groupIds fall back to ungrouped.
{
  const store = moduleExports.__test;
  store.writeAll([
    { id: 'p1', title: 'Alpha', text: 'a', workspaceId: 'ws-1', groupId: 'g1' },
    { id: 'p2', title: 'Beta', text: 'b', workspaceId: 'ws-1', groupId: '' },
    { id: 'p3', title: 'Orphan', text: 'c', workspaceId: 'ws-1', groupId: 'gone' },
    { id: 'g1', kind: 'group', name: '常用', workspaceId: 'ws-1' },
    { id: 'gg', kind: 'group', name: '全局组', workspaceId: '' },
  ]);
  assert.deepEqual(store.readPrompts().map((p) => p.id), ['p1', 'p2', 'p3'], 'groups are not prompts');
  assert.deepEqual(store.readGroups().map((g) => g.id), ['g1', 'gg'], 'groups are readable separately');
  const sections = store.groupPrompts(store.readPrompts(), store.readGroups(), 'ws-1');
  assert.deepEqual(sections.map((s) => s.id), ['g1', ''], 'custom groups first, ungrouped last');
  assert.deepEqual(sections[0].items.map((p) => p.id), ['p1'], 'grouped prompt lands in its group');
  assert.deepEqual(sections[1].items.map((p) => p.id), ['p2', 'p3'], 'ungrouped and orphan stay loose');
  assert.equal(sections[1].isUngrouped, true, 'the loose section is marked ungrouped');
  const globalSections = store.groupPrompts(store.readPrompts(), store.readGroups(), '');
  assert.equal(globalSections[0].group.name, '全局组', 'global groups are scoped to global');
  store.writePrompts(store.readPrompts());
  assert.equal(store.readGroups().length, 2, 'writePrompts preserves group records');
  store.writeAll([]);
}

// The in-session create dialog keeps whatever was typed when it is closed and
// reopened for the same workspace, and resets after a successful create.
{
  const draft = moduleExports.__test.promptCreateDraft;
  assert.ok(draft !== null && typeof draft === 'object', 'the create draft is exported for tests');
  assert.equal(typeof draft.title, 'string');
  assert.equal(typeof draft.text, 'string');
  draft.workspaceId = null;
  draft.title = '';
  draft.text = '';
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------
const { resolveForkSeq, markdownQuote, jsonSafe, rowKeyParts, DICT, CSS } = moduleExports.__test;

function rowWithKey(key) {
  return {
    getAttribute(name) {
      if (name === 'data-trajectory-row-key') return encodeURIComponent(key);
      if (name === 'data-kind') return key.split('\u0000')[0] ?? '';
      return null;
    },
    querySelector(selector) {
      if (selector === 'td:nth-child(2)') {
        return {
          querySelector: () => ({ getAttribute: () => 'hello\nworld' }),
          innerText: 'hello\nworld',
        };
      }
      if (selector === '[data-role-kind]') return { textContent: 'User' };
      return null;
    },
  };
}

const translate = (key) => DICT.en[key] ?? key;
const translateParams = (key, params) => {
  const template = DICT.en[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/gu, (match, name) => name in params ? String(params[name]) : match);
};

const assistantRow = rowWithKey(`assistant\u00003\u00002`);
assert.equal(
  resolveForkSeq(assistantRow, { requests: [{ purpose: 'assistant', turn: 3, step: 2, resultSeq: 42 }] }),
  42,
);
assert.equal(resolveForkSeq(rowWithKey(`tool\u0000seq\u000010`), {}), 10);
assert.equal(
  resolveForkSeq(rowWithKey(`tool\u0000call\u0000abc`), { eventNodes: [{ seq: 7, blocks: [{ callId: 'abc' }] }] }),
  7,
);
assert.equal(resolveForkSeq(rowWithKey(`tool\u0000index\u00005`), {}), null);

assert.equal(rowKeyParts(assistantRow).length, 3);
assert.equal(
  markdownQuote(rowWithKey(`user\u0000seq\u00009`), translate),
  '> **User**\n> hello\n> world',
);

// Step references: the copied string is session id + a resolvable step id.
assert.equal(moduleExports.__test.rowRecordId(assistantRow), 'assistant\u00003\u00002');
assert.equal(moduleExports.__test.rowStepId(assistantRow), 'turn.3.step.2');
assert.equal(moduleExports.__test.rowStepId(rowWithKey(`tool\u0000call\u0000call_abc`)), 'call.call_abc');
assert.equal(moduleExports.__test.rowStepId(rowWithKey(`tool\u0000seq\u000010`)), 'seq.10');
assert.equal(moduleExports.__test.rowStepId(rowWithKey(`user\u0000index\u00005`)), '');
assert.equal(
  moduleExports.__test.rowRecordId(rowWithKey(`assistant\u00003\u00002\u0000summary\u0000assistant`)),
  'assistant\u00003\u00002',
  'a folded summary suffix is not part of the record identity',
);
assert.equal(
  moduleExports.__test.rowStepReference('session-1', 'turn.3.step.2'),
  'dsh-step:session-1/turn.3.step.2',
);
assert.equal(moduleExports.__test.rowStepReference('', 'turn.3.step.2'), '');

const notices = [];
const rowItems = moduleExports.__test.buildRowItems(
  rowWithKey(`user\u0000index\u00005`),
  { requests: [], eventNodes: [] },
  translate,
  'session-1',
  ctx,
  (message) => notices.push(message),
);
assert.deepEqual(
  rowItems.filter((item) => item.type !== 'separator').map((item) => item.id),
  ['copy', 'quote', 'insert', 'inspect', 'fork', 'stepref', 'session'],
);
assert.equal(rowItems.find((item) => item.id === 'copy').label, 'Copy content');
assert.equal(rowItems.find((item) => item.id === 'fork').disabled, true);
assert.equal(rowItems.find((item) => item.id === 'stepref').label, 'Copy step reference');
assert.equal(rowItems.find((item) => item.id === 'stepref').disabled, true, 'index rows have no stable step id');
assert.equal(rowItems.find((item) => item.id === 'session').disabled, false);

const copied = [];
const savedClipboard = globalThis.navigator.clipboard;
Object.defineProperty(globalThis.navigator, 'clipboard', {
  value: { writeText: async (value) => { copied.push(value); } },
  configurable: true,
});
const referenceItems = moduleExports.__test.buildRowItems(
  assistantRow,
  { requests: [{ purpose: 'assistant', turn: 3, step: 2, resultSeq: 42 }], eventNodes: [] },
  translate,
  'session-1',
  ctx,
  () => {},
);
const stepRefItem = referenceItems.find((item) => item.id === 'stepref');
assert.equal(stepRefItem.disabled, false);
await stepRefItem.run();
assert.deepEqual(copied, ['dsh-step:session-1/turn.3.step.2']);
Object.defineProperty(globalThis.navigator, 'clipboard', { value: savedClipboard, configurable: true });

const forkable = moduleExports.__test.buildRowItems(
  assistantRow,
  { requests: [{ purpose: 'assistant', turn: 3, step: 2, resultSeq: 42 }], eventNodes: [] },
  translate,
  'session-1',
  ctx,
  () => {},
);
assert.equal(forkable.find((item) => item.id === 'fork').disabled, false);
assert.equal(forkable.find((item) => item.id === 'fork').hint, 'inclusive');

const sessionItems = moduleExports.__test.buildSessionItems(undefined, undefined, translate, ctx, () => {});
assert.equal(sessionItems.find((item) => item.id === 'export').disabled, true);
assert.equal(sessionItems.find((item) => item.id === 'session').disabled, true);

const circular = { name: 'root', big: 10n, map: new Map([['k', 1]]), set: new Set([2]) };
circular.self = circular;
const safe = jsonSafe(circular, new Set());
assert.equal(safe.name, 'root');
assert.equal(safe.big, '10');
assert.equal(safe.map.k, 1);
assert.deepEqual(safe.set, [2]);
assert.equal(safe.self, '[circular]');

// Theme contract: no literal text/surface colors; the switch follows the host
// token convention remembered from dsh-memory (including label-primary-foreground).
assert.ok(CSS.includes('--dsw-alias-interactive-bg-hover'), 'hover token');
assert.ok(CSS.includes('--dsw-alias-switch-thumb'), 'switch thumb token');
assert.ok(CSS.includes('--dsw-alias-label-primary-foreground'), 'switch on-thumb token');
assert.ok(CSS.includes('--dsw-alias-brand-primary'), 'switch on-track token');
assert.ok(CSS.includes('--dsw-alias-label-primary'), 'primary text token');
assert.ok(!CSS.includes('body[data-ds-dark-theme]'), 'no manual dark-theme override');
assert.ok(!/background\s*:\s*#/.test(CSS), 'no literal background colors');
assert.ok(!/color\s*:\s*#/.test(CSS), 'no literal text colors');
assert.ok(CSS.includes('.dsh-powerup-update-option{box-sizing:border-box'), 'menu option padding is inside its width');
assert.ok(CSS.includes('.dsh-powerup-update-version{box-sizing:border-box'), 'version row padding is inside its width');
assert.ok(CSS.includes('overflow-x:hidden'), 'floating panels never scroll horizontally');
assert.ok(CSS.includes('.dsh-powerup-update-quick{'), 'the one-click button has its own accent style');
assert.ok(CSS.includes('.dsh-powerup-settings'), 'the page renders the one-click default rows');
assert.ok(CSS.includes('--dsw-alias-state-warn-label'), 'the one-click accent uses a host token');
assert.ok(CSS.includes('.dsh-powerup-jobstop{position:fixed;z-index:1400'), 'the stop panel sits above host popovers');
const stopRule = /\.dsh-powerup-jobstop\{([^}]*)\}/u.exec(CSS)?.[1] ?? '';
assert.ok(stopRule.includes('background:var(--dsw-alias-bg-layer-2)'), 'the stop panel uses the host dialog surface');
assert.ok(stopRule.includes('border-radius:var(--dsw-radius-panel)'), 'the stop panel uses the host panel radius');
assert.ok(stopRule.includes('box-shadow:var(--dsw-elevation-prominent)'), 'the stop panel uses the host dialog elevation');
assert.ok(
  /\.dsh-powerup-jobstop-confirm\{[^}]*border:\.5px solid color-mix\(in srgb,var\(--dsw-alias-state-error-primary\) 45%,transparent\)[^}]*background:color-mix\(in srgb,var\(--dsw-alias-state-error-primary\) 12%,transparent\)[^}]*color:var\(--dsw-alias-state-error-primary\)/u.test(CSS),
  'the stop confirm button reuses the host armed-stop treatment',
);
assert.ok(CSS.includes('--dsw-specific-menu'), 'the job kind chip uses the host menu token');
assert.ok(
  /\.dsh-powerup-jobstop-input\{[^}]*height:34px[^}]*border:\.5px solid var\(--dsw-alias-border-l4\)[^}]*border-radius:var\(--dsw-radius-md\)/u.test(CSS),
  'the reason input reuses the host input treatment',
);

// ---------------------------------------------------------------------------
// Sidebar launcher
// ---------------------------------------------------------------------------
const launcher = moduleExports.__test;

// The saved order/folders reconcile with the panels that exist right now.
assert.deepEqual(launcher.normalizeLauncherState(null, ['a', 'b', 'c']), { order: ['a', 'b', 'c'], groups: {} });
assert.deepEqual(
  launcher.normalizeLauncherState({ order: ['c'], groups: {} }, ['a', 'b', 'c']),
  { order: ['c', 'a', 'b'], groups: {} },
  'panels without a saved position are appended in host order',
);
const grouped = launcher.normalizeLauncherState(
  { order: ['b', 'group:g1'], groups: { g1: { id: 'g1', name: '工具', items: ['a', 'c'] } } },
  ['a', 'b', 'c'],
);
assert.deepEqual(grouped.order, ['b', 'group:g1']);
assert.deepEqual(grouped.groups.g1, { id: 'g1', name: '工具', items: ['a', 'c'] });
const cleaned = launcher.normalizeLauncherState(
  {
    order: ['missing', 'group:gone', 'a', 'a'],
    groups: { gone: { id: 'gone', name: '', items: [] }, kept: { id: 'kept', name: '', items: ['b', 'unknown', 'b'] } },
  },
  ['a', 'b'],
);
assert.deepEqual(cleaned.order, ['a', 'group:kept'], 'dropped folders and unknown panels leave the order, and a folder missing from it is restored');
assert.deepEqual(cleaned.groups.kept.items, ['b'], 'unknown and duplicate group members are dropped');
assert.deepEqual(launcher.normalizeLauncherState({ order: 'nope', groups: [] }, []), { order: [], groups: {} });

// The synthetic tiles (__more / __chat / __restart / __close) stay in the
// order and, exactly like host panels, can join a folder.
assert.equal(launcher.LAUNCHER_CHAT_KEY, '__chat');
assert.equal(launcher.LAUNCHER_RESTART_KEY, '__restart');
assert.equal(launcher.LAUNCHER_CLOSE_KEY, '__close');
assert.ok(launcher.LAUNCHER_RESTART_ICON.includes('<svg'), 'the restart tile ships its own glyph');
assert.ok(launcher.LAUNCHER_CLOSE_ICON.includes('<svg'), 'the close tile ships its own glyph');
const syntheticGrouped = launcher.normalizeLauncherState(
  { order: ['__chat'], groups: { g: { id: 'g', name: '操作', items: ['__more', '__restart', '__close'] } } },
  ['__chat', '__restart', '__close', '__more', 'a'],
);
assert.deepEqual(syntheticGrouped.groups.g.items, ['__more', '__restart', '__close'], 'synthetic tiles can join a folder');
assert.deepEqual(syntheticGrouped.order, ['__chat', 'a', 'group:g'], 'group members leave the grid order; the folder is kept');
const syntheticMixed = launcher.normalizeLauncherState(
  { order: ['a'], groups: { g: { id: 'g', name: '组', items: ['a', '__chat', '__more'] } } },
  ['__chat', '__close', '__more', 'a'],
);
assert.deepEqual(syntheticMixed.groups.g.items, ['a', '__chat', '__more']);
assert.deepEqual(syntheticMixed.order, ['__close', 'group:g'], 'unplaced tiles and a folder missing from the order are appended');
const unknownSynthetic = launcher.normalizeLauncherState(
  { order: ['a'], groups: { g: { id: 'g', name: '', items: ['a', '__ghost'] } } },
  ['__chat', 'a'],
);
assert.deepEqual(unknownSynthetic.groups.g.items, ['a'], 'unknown synthetic keys never become members');

// Ungroup expands the folder exactly where it sat, keeping member order.
assert.deepEqual(
  launcher.dissolveGroupOrder(['a', 'group:g', 'b'], 'group:g', ['x', 'y']),
  ['a', 'x', 'y', 'b'],
  'dissolving a folder inserts its members at the folder position, in folder order',
);
assert.deepEqual(
  launcher.dissolveGroupOrder(['a', 'b'], 'group:gone', ['x']),
  ['a', 'b', 'x'],
  'a folder missing from the order still appends its members',
);
assert.deepEqual(
  launcher.dissolveGroupOrder(['a', 'group:g', 'b'], 'group:g', ['__chat', 'a', 'x', 'x', '']),
  ['a', '__chat', 'x', 'b'],
  'synthetic members come back with their folder; duplicates and blank keys are skipped',
);
assert.deepEqual(launcher.dissolveGroupOrder(undefined, 'group:g', undefined), []);

// The core starts and stops safely without a real host sidebar.
const core = launcher.createLauncherCore({
  t: (key) => key,
  isEnabled: () => true,
  read: () => null,
  write: () => {},
  listPanels: () => [],
});
assert.equal(typeof core.start, 'function');
core.start();
core.sync();
core.stop();

// The launcher action-menu deps default to a disabled, empty menu.
const menuCore = launcher.createLauncherCore({
  t: (key) => key,
  isEnabled: () => true,
  read: () => null,
  write: () => {},
  listPanels: () => [],
});
menuCore.start();
menuCore.stop();
assert.ok(launcher.launcherMenuEntries instanceof Map, 'the launcher menu registry is a Map');
assert.equal(launcher.launcherMenuEntries.size, 0, 'the launcher action menu ships empty');

// The menu's built-in entries are the settings shortcut only: resetting the
// layout is no longer offered, and the install entry must know which tile the
// menu was opened on so it can open that plugin's own install card.
{
  const seen = [];
  const targetCore = launcher.createLauncherCore({
    t: (key) => key,
    isEnabled: () => true,
    read: () => null,
    write: () => {},
    listPanels: () => [],
    menuEnabled: () => true,
    openSettings: () => true,
    menuEntries: (target) => {
      seen.push(target);
      return [{
        id: 'install-plugin',
        label: 'install',
        run: () => {},
      }];
    },
  });
  const builtins = targetCore.__debug.currentMenuEntries({ kind: 'panel', key: 'powerup', label: 'Power-Up' });
  assert.deepEqual(builtins.map((entry) => entry.id), ['open-settings', 'install-plugin'],
    'the menu offers the settings entry plus the contributed install entry');
  assert.equal(builtins.some((entry) => entry.id === 'reset-layout'), false, 'the reset-layout entry is gone');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0], { kind: 'panel', key: 'powerup', label: 'Power-Up' },
    'the contributed entries receive the tile the menu was opened on');
  assert.equal(targetCore.__debug.currentMenuEntries().length, 2, 'no tile still yields the same entries');
  targetCore.stop();
}

// ---------------------------------------------------------------------------
// The launcher's floating surfaces survive host churn. The host appends a
// transcript row and scrolls it into view while a response streams, re-renders
// the sidebar on every pin/status change, and resizes its panes. None of that
// may tear down a menu or flyout the user is reading: only an outside press,
// Escape, or the surface's own action dismisses it.
// ---------------------------------------------------------------------------
{
  const handlers = { document: new Map(), window: new Map() };
  const listen = (map) => (type, fn) => {
    const list = map.get(type) ?? [];
    list.push(fn);
    map.set(type, list);
  };
  const unlisten = (map) => (type, fn) => {
    map.set(type, (map.get(type) ?? []).filter((entry) => entry !== fn));
  };
  const fire = (map, type, event) => {
    for (const fn of [...(map.get(type) ?? [])]) fn(event);
  };
  const count = (map, type) => (map.get(type) ?? []).length;

  /** A minimal element: enough for the launcher's plain-DOM surfaces. */
  const makeElement = () => {
    const node = {
      className: '',
      style: {},
      children: [],
      attrs: {},
      textContent: '',
      innerHTML: '',
      isConnected: false,
      offsetWidth: 180,
      offsetHeight: 96,
      classList: {
        add(name) { if (!node.className.split(/\s+/u).includes(name)) node.className = `${node.className} ${name}`.trim(); },
        remove(name) { node.className = node.className.split(/\s+/u).filter((part) => part !== name).join(' '); },
        contains(name) { return node.className.split(/\s+/u).includes(name); },
        toggle(name, force) {
          const want = force === undefined ? !this.contains(name) : force === true;
          if (want) this.add(name); else this.remove(name);
          return want;
        },
      },
      get childElementCount() { return node.children.length; },
      setAttribute(name, value) { node.attrs[name] = String(value); },
      getAttribute(name) { return node.attrs[name] ?? null; },
      hasAttribute(name) { return name in node.attrs; },
      removeAttribute(name) { delete node.attrs[name]; },
      appendChild(child) {
        node.children.push(child);
        child.parent = node;
        child.isConnected = true;
        return child;
      },
      append(...kids) { for (const kid of kids) node.appendChild(kid); },
      remove() { node.isConnected = false; },
      focus() {},
      addEventListener() {},
      removeEventListener() {},
      contains(target) {
        if (target === node) return true;
        return node.children.some((child) => typeof child.contains === 'function' && child.contains(target));
      },
      querySelector(selector) {
        const want = /\[role="([a-z]+)"\]/u.exec(selector)?.[1];
        for (const child of node.children) {
          if (want === undefined) continue;
          if (child.getAttribute('role') === want) return child;
          const nested = child.querySelector(selector);
          if (nested !== null) return nested;
        }
        return null;
      },
      querySelectorAll() { return []; },
    };
    return node;
  };

  const savedDocument = globalThis.document;
  const savedWindow = globalThis.window;
  const savedRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  globalThis.window = {
    ...savedWindow,
    innerWidth: 1280,
    innerHeight: 900,
    addEventListener: listen(handlers.window),
    removeEventListener: unlisten(handlers.window),
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  globalThis.document = {
    ...savedDocument,
    body: {
      children: [],
      appendChild(node) { node.isConnected = true; return node; },
    },
    createElement: () => makeElement(),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: listen(handlers.document),
    removeEventListener: unlisten(handlers.document),
  };

  const churnCore = launcher.createLauncherCore({
    t: (key) => key,
    isEnabled: () => true,
    read: () => null,
    write: () => {},
    listPanels: () => [],
    menuEnabled: () => true,
    openSettings: () => true,
  });
  churnCore.start();

  churnCore.__debug.openActionMenu(600, 300, { kind: 'panel', key: 'powerup', label: 'Power-Up' });
  assert.ok(churnCore.__debug.getActionMenu() !== null, 'right-click opens the action menu');

  // A new transcript entry scrolls the host content: the menu must stay open.
  fire(handlers.window, 'scroll', { target: { contains: () => false } });
  assert.ok(churnCore.__debug.getActionMenu() !== null, 'scrolling the transcript keeps the menu open');
  assert.equal(churnCore.__debug.getActionMenu().element.style.top, '300px', 'a scroll re-clamps instead of dismissing');

  // The sidebar re-renders on its own (a pin, a status dot): same menu, refreshed.
  const opened = churnCore.__debug.getActionMenu();
  churnCore.sync();
  assert.equal(churnCore.__debug.getActionMenu(), opened, 'a sidebar re-render keeps the same menu element');

  // A resize can move the menu out of the viewport: it clamps back in.
  globalThis.window.innerHeight = 200;
  fire(handlers.window, 'resize', { target: { contains: () => false } });
  assert.ok(churnCore.__debug.getActionMenu() !== null, 'a resize keeps the menu open');
  assert.equal(churnCore.__debug.getActionMenu().element.style.top, '94px', 'the menu clamps into the shrunken viewport');
  globalThis.window.innerHeight = 900;

  // An entry list that empties out closes the menu rather than showing a stub.
  churnCore.stop();
  assert.equal(churnCore.__debug.getActionMenu(), null, 'stopping the launcher closes the menu');
  assert.equal(count(handlers.window, 'scroll'), 0, 'stopping unregisters the menu scroll listener');
  assert.equal(count(handlers.document, 'pointerdown'), 0, 'stopping unregisters the outside-press listener');

  globalThis.document = savedDocument;
  globalThis.window = savedWindow;
  globalThis.requestAnimationFrame = savedRaf;
}

// ---------------------------------------------------------------------------
// Host row shapes. 0.2.2 wraps every panel row in a cell element
// (div.panelEntry, plus its unpin overlay) and the More row in span.moreAnchor,
// so a row is no longer a direct button child of the panel list.
// ---------------------------------------------------------------------------
const COMPOUND_ATTR = /\[([a-zA-Z-]+)(?:(\*?=)"([^"]*)")?\]/gu;
const COMPOUND_NOT = /:not\(([^)]*)\)/gu;

function classListOf(node) {
  return {
    contains: (name) => node.className.split(/\s+/u).includes(name),
    add: (name) => { node.className = `${node.className} ${name}`.trim(); },
    remove: (name) => { node.className = node.className.split(/\s+/u).filter((part) => part !== name).join(' '); },
    toggle: (name, force) => {
      const has = node.className.split(/\s+/u).includes(name);
      const want = force === undefined ? !has : force === true;
      if (want && !has) node.className = `${node.className} ${name}`.trim();
      if (!want && has) node.className = node.className.split(/\s+/u).filter((part) => part !== name).join(' ');
      return want;
    },
  };
}

function attributeValue(node, name) {
  if (name === 'class') return node.className;
  return node.attrs[name];
}

/** Parse one compound selector (`tag[a][b*="c"]:not([d])`) into a matcher. */
function parseCompound(text) {
  const notParts = [];
  for (const match of text.matchAll(COMPOUND_NOT)) notParts.push(parseCompound(match[1]));
  const bare = text.replace(COMPOUND_NOT, '');
  const tagMatch = /^[a-zA-Z][\w-]*/u.exec(bare);
  const tag = tagMatch === null ? null : tagMatch[0].toUpperCase();
  const tests = [];
  for (const match of bare.matchAll(COMPOUND_ATTR)) {
    const [, name, operator, value] = match;
    if (operator === undefined) tests.push((node) => attributeValue(node, name) !== undefined);
    else if (operator === '*=') tests.push((node) => (attributeValue(node, name) ?? '').includes(value));
    else tests.push((node) => attributeValue(node, name) === value);
  }
  return { tag, tests, notParts };
}

function nodeMatches(node, compound) {
  if (compound.tag !== null && node.tag !== compound.tag) return false;
  if (!compound.tests.every((test) => test(node))) return false;
  return !compound.notParts.some((part) => nodeMatches(node, part));
}

function descendantsOf(node) {
  const found = [];
  for (const child of node.children) found.push(child, ...descendantsOf(child));
  return found;
}

class FakeNode {
  constructor(tag, className = '') {
    this.tag = tag.toUpperCase();
    this.tagName = this.tag;
    this.className = className;
    this.attrs = {};
    this.children = [];
    this.innerHTML = '';
    this.textContent = '';
    this.style = {};
    this.classList = classListOf(this);
  }

  appendChild(child) {
    this.children.push(child);
    child.parent = this;
    return child;
  }

  /** Walk up the tree matching a simple attribute/class compound selector. */
  closest(selector) {
    const compound = parseCompound(selector.trim());
    let node = this;
    while (node !== undefined && node !== null) {
      if (nodeMatches(node, compound)) return node;
      node = node.parent;
    }
    return null;
  }

  /** Document order between two nodes of the same tree (subset of the DOM API). */
  compareDocumentPosition(other) {
    const chain = (node) => {
      const path = [];
      for (let cursor = node; cursor !== undefined && cursor !== null; cursor = cursor.parent) path.unshift(cursor);
      return path;
    };
    const mine = chain(this);
    const theirs = chain(other);
    let index = 0;
    while (index < mine.length && index < theirs.length && mine[index] === theirs[index]) index += 1;
    if (index === mine.length) return 0x14; // other is a descendant: FOLLOWING|CONTAINED_BY
    if (index === theirs.length) return 0x02; // other is an ancestor: PRECEDING
    const siblings = mine[index - 1].children;
    return siblings.indexOf(mine[index]) < siblings.indexOf(theirs[index]) ? 0x04 : 0x02;
  }

  setAttribute(name, value) {
    if (name === 'class') this.className = String(value);
    else this.attrs[name] = String(value);
  }

  getAttribute(name) {
    return name === 'class' ? this.className : this.attrs[name] ?? null;
  }

  hasAttribute(name) {
    return this.getAttribute(name) !== null;
  }

  removeAttribute(name) {
    if (name === 'class') this.className = '';
    else delete this.attrs[name];
  }

  querySelector(selector) {
    for (const part of selector.split(',')) {
      const trimmed = part.trim();
      const scoped = trimmed.startsWith(':scope >');
      const compound = parseCompound(scoped ? trimmed.slice(8).trim() : trimmed);
      const pool = scoped ? this.children : descendantsOf(this);
      for (const node of pool) {
        if (nodeMatches(node, compound)) return node;
      }
    }
    return null;
  }

  querySelectorAll(selector) {
    const found = [];
    for (const part of selector.split(',')) {
      const trimmed = part.trim();
      const scoped = trimmed.startsWith(':scope >');
      const compound = parseCompound(scoped ? trimmed.slice(8).trim() : trimmed);
      const pool = scoped ? this.children : descendantsOf(this);
      for (const node of pool) {
        if (nodeMatches(node, compound) && !found.includes(node)) found.push(node);
      }
    }
    return found;
  }
}

/** Build the 0.2.2+ sidebar shape: cell wrappers around row buttons. */
function buildHostNav(labels, { moreLabel = '更多' } = {}) {
  const nav = new FakeNode('nav', 'wtg9ga_panelList');
  const rows = [];
  labels.forEach((label, index) => {
    const cell = new FakeNode('div', index === 0 ? 'wtg9ga_panelEntry wtg9ga_panelEntryWide' : 'wtg9ga_panelEntry wtg9ga_panelEntryWide');
    const row = new FakeNode('button', 'wtg9ga_panelRow');
    row.setAttribute('aria-label', label);
    row.appendChild(new FakeNode('span', 'wtg9ga_panelGlyph'));
    row.appendChild(new FakeNode('span', 'wtg9ga_panelTitle wtg9ga_wide'));
    cell.appendChild(row);
    if (index > 0) {
      const unpin = new FakeNode('button', 'wtg9ga_panelUnpin');
      unpin.setAttribute('aria-label', `取消固定 ${label}`);
      cell.appendChild(unpin);
    }
    nav.appendChild(cell);
    rows.push({ cell, row });
  });
  const anchor = new FakeNode('span', '_root_70kcw_1 wtg9ga_moreAnchor');
  const moreRow = new FakeNode('button', 'wtg9ga_panelRow');
  moreRow.setAttribute('aria-label', moreLabel);
  moreRow.setAttribute('aria-haspopup', 'menu');
  moreRow.setAttribute('aria-expanded', 'false');
  moreRow.appendChild(new FakeNode('span', 'wtg9ga_panelGlyph'));
  moreRow.appendChild(new FakeNode('span', 'wtg9ga_panelTitle'));
  anchor.appendChild(moreRow);
  nav.appendChild(anchor);
  return { nav, rows, anchor, moreRow };
}

const hostLabels = ['插件', '技能中心', '插件市场', '随身访问', '自动化任务', '记忆系统', 'Power-Up'];
const hostIds = ['plugins', 'skill-center', 'dsh-market', 'pocket', 'schedules', 'memory', 'powerup'];
const shaped = buildHostNav(hostLabels);
const shapedCore = launcher.createLauncherCore({
  t: (key) => key,
  isEnabled: () => true,
  read: () => null,
  write: () => {},
  listPanels: () => hostLabels.map((label, index) => ({ id: hostIds[index], label })),
});
const shapedTiles = shapedCore.__debug.collectHostTiles(shaped.nav);
assert.equal(shapedTiles.length, hostLabels.length + 1, 'every host row becomes a tile, including More');
assert.deepEqual(
  shapedTiles.map((tile) => tile.key),
  [...hostIds, launcher.LAUNCHER_MORE_KEY],
  'panel rows keep their slot ids and only the menu row is More',
);
assert.equal(shapedTiles.filter((tile) => tile.isMore).length, 1, 'exactly one row is the More launcher');
assert.equal(shapedTiles.at(-1).isMore, true);
assert.equal(shapedTiles.at(-1).gridEl, shaped.anchor, 'the More cell is the wrapper, not the row button');
assert.equal(shapedTiles[0].gridEl, shaped.rows[0].cell, 'a panel cell is the wrapper that holds the unpin overlay');
assert.equal(shapedTiles[0].buttonEl, shaped.rows[0].row, 'the row button stays the click target');
assert.equal(shaped.rows[0].cell.getAttribute('data-powerup-grid'), 'plugins', 'the cell carries the grid key');
assert.equal(shaped.rows[0].cell.hasAttribute('data-powerup-more'), false, 'panel cells are not marked as More');
assert.equal(shaped.anchor.hasAttribute('data-powerup-more'), true, 'the menu cell is marked as More');
assert.equal(shapedCore.__debug.detectWide(shapedTiles), true, 'a labelled cell row is the wide sidebar');
assert.equal(shapedCore.__debug.rowOpensMenu(shaped.rows[0].row, shaped.rows[0].cell), false, 'a plain row is not a menu');
assert.equal(shapedCore.__debug.rowOpensMenu(shaped.moreRow, shaped.anchor), true, 'aria-haspopup marks the menu row');

// A row button without the wrapper class still resolves through the menu attrs.
const bareMore = new FakeNode('button', 'panelRow');
bareMore.setAttribute('aria-label', 'More');
bareMore.setAttribute('aria-haspopup', 'menu');
const bareNav = new FakeNode('nav', 'wtg9ga_panelList');
bareNav.appendChild(bareMore);
const bareTiles = shapedCore.__debug.collectHostTiles(bareNav);
assert.equal(bareTiles.length, 1);
assert.equal(bareTiles[0].key, launcher.LAUNCHER_MORE_KEY, 'a bare menu button is still More');
assert.equal(bareTiles[0].gridEl, bareMore, 'a bare row is its own grid cell');

// ---------------------------------------------------------------------------
// The folder flyout follows the same dismissal contract as the action menu:
// the host scrolling its own panes or re-rendering the sidebar repositions it
// instead of closing it, and a rebuilt folder tile is re-resolved by group id
// rather than stranding the panel.
// ---------------------------------------------------------------------------
{
  const handlers = { document: new Map(), window: new Map() };
  const listen = (map) => (type, fn) => {
    const list = map.get(type) ?? [];
    list.push(fn);
    map.set(type, list);
  };
  const unlisten = (map) => (type, fn) => {
    map.set(type, (map.get(type) ?? []).filter((entry) => entry !== fn));
  };
  const fire = (map, type, event) => {
    for (const fn of [...(map.get(type) ?? [])]) fn(event);
  };
  const makePop = () => {
    const node = {
      className: '',
      style: {},
      children: [],
      attrs: {},
      textContent: '',
      innerHTML: '',
      isConnected: false,
      offsetWidth: 220,
      offsetHeight: 160,
      get childElementCount() { return node.children.length; },
      setAttribute(name, value) { node.attrs[name] = String(value); },
      getAttribute(name) { return node.attrs[name] ?? null; },
      hasAttribute(name) { return name in node.attrs; },
      removeAttribute(name) { delete node.attrs[name]; },
      appendChild(child) { node.children.push(child); child.parent = node; child.isConnected = true; return child; },
      append(...kids) { for (const kid of kids) node.appendChild(kid); },
      remove() { node.isConnected = false; },
      focus() {},
      addEventListener() {},
      removeEventListener() {},
      contains: (target) => target === node,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    node.classList = classListOf(node);
    return node;
  };

  const savedDocument = globalThis.document;
  const savedWindow = globalThis.window;
  const savedRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  globalThis.window = {
    ...savedWindow,
    innerWidth: 1280,
    innerHeight: 900,
    addEventListener: listen(handlers.window),
    removeEventListener: unlisten(handlers.window),
    setTimeout: (fn) => { fn(); return 0; },
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  const host = buildHostNav(['插件']);
  host.nav.isConnected = true;
  globalThis.document = {
    ...savedDocument,
    body: { appendChild(node) { node.isConnected = true; return node; } },
    createElement: () => makePop(),
    querySelector: () => host.nav,
    querySelectorAll: () => [],
    addEventListener: listen(handlers.document),
    removeEventListener: unlisten(handlers.document),
  };

  const folderCore = launcher.createLauncherCore({
    t: (key) => key,
    isEnabled: () => true,
    read: () => null,
    write: () => {},
    listPanels: () => [{ id: 'plugins', label: '插件' }],
  });
  folderCore.start();
  assert.equal(folderCore.__debug.getNav(), host.nav, 'the core attaches to the host panel list');
  folderCore.__debug.setState({
    order: ['plugins', 'group:g'],
    groups: { g: { id: 'g', name: 'G', items: ['plugins'] } },
  });
  assert.deepEqual(folderCore.__debug.getState().groups.g.items, ['plugins'], 'the folder holds the host panel');
  const anchor = host.rows[0].row;
  folderCore.__debug.openFolder('g', anchor);
  assert.ok(folderCore.__debug.getPopup() !== null, 'the folder flyout opens');

  // Streaming content scrolls the transcript, then the sidebar re-renders.
  fire(handlers.window, 'scroll', { target: { contains: () => false } });
  assert.ok(folderCore.__debug.getPopup() !== null, 'scrolling the transcript keeps the flyout open');
  fire(handlers.window, 'resize', { target: { contains: () => false } });
  assert.ok(folderCore.__debug.getPopup() !== null, 'a resize keeps the flyout open');

  // The host rebuilds the sidebar, so the anchor node is gone.
  anchor.isConnected = false;
  folderCore.sync();
  assert.ok(folderCore.__debug.getPopup() !== null, 'a rebuilt sidebar never closes the flyout');

  // An outside press is still a dismissal, and stopping closes it too.
  fire(handlers.document, 'pointerdown', { target: { contains: () => false } });
  assert.equal(folderCore.__debug.getPopup(), null, 'an outside press still dismisses the flyout');
  folderCore.__debug.openFolder('g', folderCore.__debug.getNav());
  assert.ok(folderCore.__debug.getPopup() !== null, 'the flyout reopens');
  folderCore.stop();
  assert.equal(folderCore.__debug.getPopup(), null, 'stopping the launcher closes the flyout');

  globalThis.document = savedDocument;
  globalThis.window = savedWindow;
  globalThis.requestAnimationFrame = savedRaf;
}

// The launcher stylesheet keeps the adaptive column rule and the flyout layer.
assert.ok(launcher.LAUNCHER_CSS.includes('repeat(auto-fill,minmax(58px,1fr))'), 'the grid derives columns from the sidebar width');
assert.ok(launcher.LAUNCHER_CSS.includes('flex-direction:column'), 'tiles stack the icon above the label');
assert.ok(launcher.LAUNCHER_CSS.includes('.dsh-powerup-folder-pop{position:fixed'), 'the folder flyout floats above the sidebar');
assert.ok(launcher.LAUNCHER_CSS.includes('.dsh-powerup-drag-ghost'), 'drag feedback keeps a ghost tile');
assert.ok(launcher.LAUNCHER_CSS.includes('.dsh-powerup-synth{'), 'the synthetic chat/restart tiles share one grid style');
assert.ok(launcher.LAUNCHER_CSS.includes('.dsh-powerup-synth-label'), 'synthetic tiles keep their stacked caption');
// The grid styles the cell (the wrapper that also holds the unpin overlay) and
// the row button inside it, because 0.2.2 rows are no longer direct children.
assert.ok(launcher.LAUNCHER_CSS.includes('>[data-powerup-grid]'), 'grid cells are keyed on the wrapper marker, not on a bare row');
assert.ok(launcher.LAUNCHER_CSS.includes('[class*="panelUnpin"]{display:none!important}'), 'the unpin overlay is hidden inside the grid');
assert.ok(launcher.LAUNCHER_CSS.includes('>[data-powerup-grid]>button:not([class*="panelUnpin"])'), 'the row button inside a cell becomes the tile face');
assert.ok(!launcher.LAUNCHER_CSS.includes('>[data-powerup-more]>button'), 'no rule still assumes a bare button row');
for (const key of ['page.launcherTitle', 'page.launcherDesc', 'page.launcherToggle', 'page.launcherToggleHint', 'launcher.groupDefault', 'launcher.count', 'launcher.renameHint', 'launcher.dissolve', 'launcher.removeItem', 'launcher.backToConversation', 'launcher.restart', 'launcher.restartHint', 'launcher.close', 'launcher.closeHint', 'close.title', 'close.desc', 'close.cancel', 'close.confirm', 'close.closing', 'close.failed', 'close.unsupported']) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}

// ---------------------------------------------------------------------------
// Session title switcher
// ---------------------------------------------------------------------------
const switcher = moduleExports.__test;

// Only host-reported running sessions appear, in host list order; the current
// session is flagged and falls back through title -> displayTitle -> id.
assert.deepEqual(
  switcher.runningSessionRows({
    ids: ['a', 'b', 'c', 'd'],
    byId: {
      a: { running: true, displayTitle: 'Alpha' },
      b: { running: false, displayTitle: 'Beta' },
      c: { running: true, title: 'Gamma title', displayTitle: '' },
      d: { running: true },
    },
  }, 'c'),
  [
    { id: 'a', title: 'Alpha', current: false, status: 'running' },
    { id: 'c', title: 'Gamma title', current: true, status: 'running' },
    { id: 'd', title: 'd', current: false, status: 'running' },
  ],
  'idle sessions are excluded and titles fall back sensibly',
);
assert.deepEqual(switcher.runningSessionRows(null, undefined), [], 'a missing snapshot yields no rows');
assert.deepEqual(
  switcher.runningSessionRows({ ids: ['x', 'x'], byId: { x: { running: true, displayTitle: 'X' } } }, undefined),
  [{ id: 'x', title: 'X', current: false, status: 'running' }],
  'duplicate ids are emitted once',
);

// The switcher stylesheet floats above host popovers, uses only theme tokens,
// and marks the title as clickable without a fixed text colour.
assert.ok(switcher.SESSION_SWITCH_CSS.includes('[data-powerup-session-title]{cursor:pointer'), 'the title advertises a pointer cursor');
assert.ok(switcher.SESSION_SWITCH_CSS.includes('.dsh-powerup-session-pop{position:fixed;z-index:1500'), 'the dropdown floats above host popovers');
assert.ok(switcher.SESSION_SWITCH_CSS.includes('background:var(--dsw-alias-bg-layer-2)'), 'the dropdown uses the host dialog surface');
assert.ok(switcher.SESSION_SWITCH_CSS.includes('border-radius:var(--dsw-radius-panel'), 'the dropdown uses the host panel radius');
assert.ok(switcher.SESSION_SWITCH_CSS.includes('--dsw-elevation-stroke-color'), 'the dropdown uses the host elevation stroke');
assert.ok(switcher.SESSION_SWITCH_CSS.includes('gap:4px'), 'session options have spacing');
assert.ok(!/color\s*:\s*#/.test(switcher.SESSION_SWITCH_CSS), 'no literal text colours');

// Workspace prefix + truncation: options read "<workspace> · <title>", capped
// at 40 code points with an ellipsis and never splitting an astral emoji.
const workspaceOf = (id) => id === 'a' ? '研究项目' : '';
assert.deepEqual(
  switcher.runningSessionRows({
    ids: ['a', 'b'],
    byId: { a: { running: true, displayTitle: 'Alpha' }, b: { running: true, displayTitle: 'Beta' } },
  }, undefined, workspaceOf),
  [
    { id: 'a', title: '研究项目 · Alpha', current: false, status: 'running' },
    { id: 'b', title: 'Beta', current: false, status: 'running' },
  ],
  'known workspaces prefix the label, unknown ones fall back to the bare title',
);
const longLabel = switcher.runningSessionRows(
  { ids: ['x'], byId: { x: { running: true, displayTitle: '标题'.repeat(60) } } },
  undefined,
  () => '工作区',
)[0].title;
assert.ok([...longLabel].length <= 40, 'the option label is truncated to the max length');
assert.ok(longLabel.endsWith('\u2026'), 'a truncated label ends with an ellipsis');

// Session status: 'blocked' for pending questions, and finished-but-unseen
// sessions stay listed until the user switches to them.
assert.deepEqual(
  switcher.runningSessionRows(
    { ids: ['a', 'b'], byId: {
      a: { running: true, displayTitle: 'Alpha' },
      b: { running: true, displayTitle: 'Beta' },
    } },
    undefined,
    undefined,
    { statusOf: (id) => id === 'b' ? 'blocked' : 'running' },
  ),
  [
    { id: 'a', title: 'Alpha', current: false, status: 'running' },
    { id: 'b', title: 'Beta', current: false, status: 'blocked' },
  ],
  'a pending question marks the row blocked',
);
assert.deepEqual(
  switcher.runningSessionRows(
    { ids: ['a', 'b'], byId: {
      a: { running: true, displayTitle: 'Alpha' },
      b: { running: false, displayTitle: 'Beta' },
    } },
    'a',
    undefined,
    { extraIds: new Set(['b']), statusOf: () => 'running' },
  ),
  [
    { id: 'a', title: 'Alpha', current: true, status: 'running' },
    { id: 'b', title: 'Beta', current: false, status: 'running' },
  ],
  'a finished session stays until it has been opened',
);
assert.deepEqual(
  switcher.buildWorkspaceIndex(
    { items: [
      { workspaceId: 'w1', title: 'Alpha', sessionIds: ['s1'], path: '/x/alpha' },
      { workspaceId: 'w2', title: 'default-workspace', sessionIds: [], path: '/x/default-workspace' },
    ] },
    (title) => title === 'default-workspace' ? 'Default' : title,
  ),
  { bySession: { s1: 'Alpha' }, byPath: { alpha: 'Alpha', 'default-workspace': 'Default' } },
  'workspaces index by session id and normalized path leaf, mapping the default name',
);
for (const key of ['sessionSwitch.title', 'sessionSwitch.empty', 'sessionSwitch.hint']) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}

// The core starts/stops safely without a real header; clicking a synthetic
// title builds a dropdown of the supplied rows and delegates the selection.
const openedSessions = [];
let switchCore;
switchCore = switcher.createSessionSwitcherCore({
  t: (key) => DICT.en[key] ?? key,
  listRows: () => [
    { id: 'session-1', title: 'One', current: false },
    { id: 'session-2', title: 'Two', current: false },
  ],
  openSession: (id) => { openedSessions.push(id); },
});
assert.equal(typeof switchCore.start, 'function');
assert.equal(typeof switchCore._runningSessionRows, 'function');

// An open dropdown survives host re-renders: it re-anchors onto the replaced
// title instead of closing, and only a real view switch (no title left) or an
// outside click dismisses it. This mirrors the host's own background-jobs
// popover, which streams content without closing.
{
  const handlers = { document: new Map(), window: new Map() };
  const listen = (map) => (type, fn) => {
    const list = map.get(type) ?? [];
    list.push(fn);
    map.set(type, list);
  };
  const unlisten = (map) => (type, fn) => {
    map.set(type, (map.get(type) ?? []).filter((entry) => entry !== fn));
  };
  const fire = (map, type, event) => {
    for (const fn of [...(map.get(type) ?? [])]) fn(event);
  };
  const header = { tag: 'HEADER', attrs: { 'data-window-drag': '' } };
  const makeTitle = (sessionId) => {
    const title = {
      isConnected: true,
      header,
      className: 'host_crumbCurrent',
      attrs: { 'data-powerup-session-title': '' },
      style: {},
      classList: { add() {}, remove() {} },
      setAttribute(name, value) { this.attrs[name] = String(value); },
      getAttribute(name) { return this.attrs[name] ?? null; },
      hasAttribute(name) { return name in this.attrs; },
      getBoundingClientRect: () => ({ left: 320, top: 12, right: 520, bottom: 36, width: 200, height: 24 }),
      contains: () => false,
      closest(selector) {
        if (selector === '[data-powerup-session-title]') return this;
        if (selector === 'nav[class*="crumbs"]') return { tag: 'nav' };
        if (selector === 'header[data-window-drag]') return this.header;
        if (selector === '[data-conversation-session]') return { getAttribute: () => sessionId };
        return null;
      },
    };
    return title;
  };
  let titles = [];
  let currentId = 'session-1';
  let headerNodes = [header];
  let rows = [{ id: 'session-2', title: 'Two', current: false }];
  const savedDocument = globalThis.document;
  const savedWindow = globalThis.window;
  const savedRaf = globalThis.requestAnimationFrame;
  const savedObserver = globalThis.MutationObserver;
  globalThis.requestAnimationFrame = (fn) => { fn(); return 0; };
  globalThis.MutationObserver = undefined;
  globalThis.window = {
    ...savedWindow,
    innerWidth: 1280,
    innerHeight: 900,
    addEventListener: listen(handlers.window),
    removeEventListener: unlisten(handlers.window),
    setTimeout: (fn) => { fn(); return 0; },
  };
  globalThis.document = {
    ...savedDocument,
    body: {
      appendChild(node) { node.isConnected = true; },
    },
    createElement: () => ({
      className: '',
      style: {},
      children: [],
      isConnected: false,
      classList: { add() {}, remove() {} },
      setAttribute() {},
      getAttribute() { return null; },
      appendChild(child) { this.children.push(child); },
      append() { for (const child of arguments) this.children.push(child); },
      addEventListener() {},
      contains: () => false,
      remove() { this.isConnected = false; },
    }),
    querySelectorAll: (selector) => (selector === 'header[data-window-drag]'
      ? headerNodes.map(() => ({ querySelectorAll: () => titles }))
      : []),
    querySelector: (selector) => (selector === '[data-conversation-session]'
      ? { getAttribute: () => currentId }
      : null),
    addEventListener: listen(handlers.document),
    removeEventListener: unlisten(handlers.document),
  };

  const core = switcher.createSessionSwitcherCore({
    t: (key) => DICT.en[key] ?? key,
    currentSessionId: () => currentId,
    listRows: () => rows,
    openSession: () => {},
  });
  titles = [makeTitle('session-1')];
  core.start();
  assert.equal(core.getMarked().length, 1, 'the live title is marked');

  fire(handlers.document, 'click', {
    button: 0,
    clientX: 400,
    clientY: 24,
    target: titles[0],
    preventDefault() {},
    stopPropagation() {},
  });
  assert.ok(core.getPopup() !== null, 'clicking the title opens the dropdown');
  const firstAnchor = core.getPopup().anchor;

  // The host re-renders the crumb: a new node, same session, plus churn.
  titles[0].isConnected = false;
  const replacement = makeTitle('session-1');
  titles = [replacement];
  core.sync();
  assert.ok(core.getPopup() !== null, 'a host re-render keeps the dropdown open');
  assert.equal(core.getPopup().anchor, replacement, 'the dropdown re-anchors onto the new title');

  // A session starting or stopping changes the rows: the open panel follows
  // the new list instead of being closed and reopened.
  const savedNow = Date.now;
  let clock = savedNow();
  Date.now = () => clock;
  rows = [
    { id: 'session-2', title: 'Two', current: false },
    { id: 'session-3', title: 'Three', current: false },
  ];
  clock += 1000;
  core.sync();
  assert.equal(core.getPopup().rows.length, 2, 'a running session appears in the open list');
  Date.now = savedNow;

  // A switch to another session is a view switch: the dropdown closes.
  currentId = 'session-2';
  titles = [makeTitle('session-2')];
  core.sync();
  assert.equal(core.getPopup(), null, 'switching sessions closes the dropdown');

  // Reopen, then an outside press closes it as before.
  titles = [makeTitle('session-2')];
  core.sync();
  fire(handlers.document, 'click', {
    button: 0,
    clientX: 400,
    clientY: 24,
    target: titles[0],
    preventDefault() {},
    stopPropagation() {},
  });
  assert.ok(core.getPopup() !== null);
  fire(handlers.document, 'pointerdown', { target: { closest: () => null, contains: () => false } });
  assert.equal(core.getPopup(), null, 'an outside press still dismisses the dropdown');

  // Streaming content scrolls the transcript; that must not dismiss either.
  titles = [makeTitle('session-2')];
  core.sync();
  fire(handlers.document, 'click', {
    button: 0,
    clientX: 400,
    clientY: 24,
    target: titles[0],
    preventDefault() {},
    stopPropagation() {},
  });
  assert.ok(core.getPopup() !== null);
  fire(handlers.window, 'scroll', { target: { closest: () => null, contains: () => false } });
  assert.ok(core.getPopup() !== null, 'scrolling the transcript keeps the dropdown open');

  // The header itself disappears (session closed / another view): this is a
  // real switch, so the retries run out and the dropdown closes.
  const gone = core.getPopup().anchor;
  gone.isConnected = false;
  titles = [];
  core.sync();
  assert.equal(core.getPopup(), null, 'a vanished header closes the dropdown');

  // A title click is a toggle, never a reopen of a replaced anchor.
  titles = [makeTitle('session-2')];
  core.sync();
  fire(handlers.document, 'click', {
    button: 0,
    clientX: 400,
    clientY: 24,
    target: titles[0],
    preventDefault() {},
    stopPropagation() {},
  });
  assert.ok(core.getPopup() !== null);
  fire(handlers.document, 'click', {
    button: 0,
    clientX: 400,
    clientY: 24,
    target: titles[0],
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(core.getPopup(), null, 'a second title click closes the dropdown');
  assert.ok(firstAnchor !== replacement);
  core.stop();
  globalThis.document = savedDocument;
  globalThis.window = savedWindow;
  globalThis.requestAnimationFrame = savedRaf;
  globalThis.MutationObserver = savedObserver;
}

// Workspace locate button: starts/stops safely, and the locate glyph is a
// currentColor line drawing (no fixed color) like the other host icons.
const locateCore = switcher.createLocateSessionCore({
  t: (key) => key,
  currentSessionId: () => 'session-1',
  isEnabled: () => true,
});
assert.equal(typeof locateCore.start, 'function');
assert.equal(typeof locateCore.locate, 'function');
locateCore.start();
locateCore.locate();
locateCore.stop();
const locateIcon = switcher.LocateIcon({ size: 18 });
assert.equal(typeof locateIcon.type, 'function');
const locateTree = locateIcon.type(locateIcon.props);
assert.equal(locateTree.type, 'svg');
assert.equal(locateTree.props.width, 18);
assert.ok(JSON.stringify(locateTree).includes('currentColor'), 'locate icon inherits the host color');
assert.ok(switcher.LOCATE_CSS.includes('[data-sidebar-workspace-header] .dsh-powerup-locate'), 'locate button anchors on the workspace header');
// The host clips the toolbar action row at 60px (two 28px buttons + 4px gap),
// which hides a third button entirely; the marker must lift that cap but not
// fight the host's search-expanded collapse.
assert.ok(
  switcher.LOCATE_CSS.includes('[data-powerup-locate-actions]:not([class*="headerActionsHidden"]){max-width:none}'),
  'the marked action row is widened so the locate button stays visible',
);
assert.ok(
  !/\[data-powerup-locate-actions\][^{]*\{max-width:none[^}]*!important/.test(switcher.LOCATE_CSS),
  'the widening does not use !important against host styles',
);

// The button marks its action row so the widening rule can reach it, and the
// marker leaves with the button (no stale marker on a re-rendered row).
const markerWrites = [];
const fakeRow = {
  attributes: new Map(),
  children: [],
  setAttribute(name, value) {
    this.attributes.set(name, value);
    markerWrites.push(['set', name, value]);
  },
  removeAttribute(name) {
    this.attributes.delete(name);
    markerWrites.push(['remove', name]);
  },
  hasAttribute(name) {
    return this.attributes.has(name);
  },
  appendChild(child) {
    this.children.push(child);
    child.parentElement = this;
    child.isConnected = true;
  },
  querySelector: () => null,
};
const fakeHeader = { querySelector: (sel) => (sel.includes('headerActions') ? fakeRow : null) };
const realDocument = globalThis.document;
globalThis.document = {
  ...realDocument,
  querySelector: (sel) => (sel === '[data-sidebar-workspace-header]' ? fakeHeader : null),
  createElement: () => ({
    style: {},
    textContent: '',
    setAttribute() {},
    addEventListener() {},
    remove() { this.isConnected = false; },
  }),
};
const markedCore = switcher.createLocateSessionCore({
  t: (key) => key,
  currentSessionId: () => 'session-1',
  isEnabled: () => true,
});
markedCore.start();
assert.equal(fakeRow.attributes.get('data-powerup-locate-actions'), '', 'the action row is marked');
assert.equal(fakeRow.children.length, 1, 'the locate button is appended to the action row');
markedCore.stop();
assert.equal(fakeRow.attributes.has('data-powerup-locate-actions'), false, 'stopping removes the marker');
globalThis.document = realDocument;

// Sidebar back-to-top button: injected into the New Session row, visible only
// while a scroller is away from the top, and clicking resets both scrollers.
assert.ok(switcher.SCROLL_TOP_CSS.includes('.dsh-powerup-scrolltop[data-visible="true"]'), 'the button only shows when marked visible');
assert.ok(switcher.SCROLL_TOP_CSS.includes('[data-sidebar-scrollport]') === false, 'CSS stays scoped to the injected class');
const scrollTopIcon = switcher.ScrollTopIcon({ size: 18 });
const scrollTopTree = scrollTopIcon.type(scrollTopIcon.props);
assert.equal(scrollTopTree.type, 'svg');
assert.ok(JSON.stringify(scrollTopTree).includes('currentColor'), 'the back-to-top icon inherits host color');
{
  const outer = { scrollTop: 120, listeners: {}, scrollTo(opts) { this.scrollTop = opts.top; }, addEventListener(n, fn) { this.listeners[n] = fn; }, removeEventListener(n) { delete this.listeners[n]; } };
  const inner = { scrollTop: 0, listeners: {}, scrollTo(opts) { this.scrollTop = opts.top; }, addEventListener(n, fn) { this.listeners[n] = fn; }, removeEventListener(n) { delete this.listeners[n]; } };
  const newRow = { children: [], appendChild(child) { this.children.push(child); child.isConnected = true; child.parentElement = this; } };
  const savedQuerySelector = globalThis.document.querySelector;
  globalThis.document.querySelector = (sel) => {
    if (sel === '[class*="newSessionRow"]') return newRow;
    if (sel === '[data-sidebar-scrollport]') return outer;
    if (sel === '[data-sidebar-list-area]') return inner;
    return null;
  };
  const savedCreate = globalThis.document.createElement;
  let created = null;
  globalThis.document.createElement = () => {
    created = { style: {}, attributes: {}, setAttribute(n, v) { this.attributes[n] = v; }, addEventListener() {}, remove() { this.isConnected = false; } };
    return created;
  };
  const savedObserver = globalThis.MutationObserver;
  globalThis.MutationObserver = undefined;
  const core = switcher.createScrollToTopCore({ t: (key) => key, isEnabled: () => true });
  core.start();
  assert.equal(newRow.children.length, 1, 'the back-to-top button is appended to the New Session row');
  assert.equal(created.attributes['data-visible'], 'true', 'the button appears while the sidebar is scrolled down');
  core.toTop();
  assert.equal(outer.scrollTop, 0, 'clicking scrolls the outer sidebar viewport to the top');
  assert.equal(created.attributes['data-visible'], 'false', 'the button hides again at the top');
  core.stop();
  assert.equal(newRow.children.length, 1, 'stop detaches the button from the row via remove()');
  assert.equal(created.isConnected, false, 'stop removes the injected button');
  globalThis.document.querySelector = savedQuerySelector;
  globalThis.document.createElement = savedCreate;
  globalThis.MutationObserver = savedObserver;
}

// ---------------------------------------------------------------------------
// Plugin update helpers
// ---------------------------------------------------------------------------

// Theme toggle: respects the feature switch and flips the preferred palette.
// Page refresh is now a separate controller with its own switch.
{
  const brandRow = { children: [], appendChild(child) { this.children.push(child); child.isConnected = true; } };
  const savedQuerySelector = globalThis.document.querySelector;
  const savedCreate = globalThis.document.createElement;
  const savedObserver = globalThis.MutationObserver;
  globalThis.document.querySelector = (sel) => sel === '[class*="logoRow"]' ? brandRow : null;
  const created = [];
  globalThis.document.createElement = () => {
    const node = {
      style: {}, attributes: {}, isConnected: false,
      setAttribute(n, v) { this.attributes[n] = v; },
      getAttribute(n) { return this.attributes[n] ?? null; },
      addEventListener(type, listener) { this._listener = listener; },
      remove() { this.isConnected = false; brandRow.children = brandRow.children.filter((c) => c !== this); },
    };
    created.push(node);
    return node;
  };
  globalThis.MutationObserver = undefined;
  let themeEnabled = false;
  let theme = { preference: 'system', active: { colorScheme: 'light' } };
  let lastSet = null;
  const core = switcher.createThemeToggleCore({
    t: (key) => key,
    isEnabled: () => themeEnabled,
    getTheme: () => theme,
    setTheme: (id) => { lastSet = id; theme = { preference: id, active: { colorScheme: id } }; },
  });
  core.start();
  assert.equal(brandRow.children.length, 0, 'the theme button stays hidden while disabled');
  themeEnabled = true;
  core.sync();
  assert.equal(brandRow.children.length, 1, 'enabling injects only the theme button');
  const themeButton = created[0];
  assert.equal(themeButton.getAttribute('data-powerup-theme-toggle'), '', 'the button is the theme toggle');
  themeButton._listener({ preventDefault() {}, stopPropagation() {} });
  assert.equal(lastSet, 'dark', 'a click in light mode switches to dark');
  themeButton._listener({ preventDefault() {}, stopPropagation() {} });
  assert.equal(lastSet, 'light', 'a click in dark mode switches back to light');
  themeEnabled = false;
  core.sync();
  assert.equal(brandRow.children.length, 0, 'disabling removes the theme button');
  core.stop();

  // Page refresh is independent: its own switch, its own button, reload callback.
  let refreshEnabled = false;
  let reloads = 0;
  const refreshCore = switcher.createPageRefreshCore({
    t: (key) => key,
    isEnabled: () => refreshEnabled,
    reload: () => { reloads += 1; },
  });
  refreshCore.start();
  assert.equal(brandRow.children.length, 0, 'the refresh button stays hidden while disabled');
  refreshEnabled = true;
  refreshCore.sync();
  assert.equal(brandRow.children.length, 1, 'enabling injects only the refresh button');
  const refreshButton = created[created.length - 1];
  assert.equal(refreshButton.getAttribute('data-powerup-page-refresh'), '', 'the button is the page refresh');
  assert.equal(refreshButton.getAttribute('aria-label'), 'pageRefresh.label', 'the refresh button is labelled');
  refreshButton._listener({ preventDefault() {}, stopPropagation() {} });
  assert.equal(reloads, 1, 'clicking the refresh button reloads the DSH page');
  refreshEnabled = false;
  refreshCore.sync();
  assert.equal(brandRow.children.length, 0, 'disabling removes the refresh button');
  refreshCore.stop();
  globalThis.document.querySelector = savedQuerySelector;
  globalThis.document.createElement = savedCreate;
  globalThis.MutationObserver = savedObserver;
}

const update = moduleExports.__test;

assert.ok(/[.]dsh-powerup-prompt-new\{[^}]*white-space:nowrap/u.test(update.PROMPTS_CSS), 'the new-requirement button does not wrap its label');
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-directask-tabs{'), 'direct-ask uses separate chat/history tabs');
assert.ok(!update.PROGRESS_CSS.includes('.dsh-powerup-directask-subtitle'), 'the "no system prompt" one-liner is gone from the title bar');
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-directask-spacer{'), 'the title bar keeps a spacer so the controls stay right-aligned');
assert.ok(!/t\('directAsk\.subtitle'\)/u.test(source), 'the title bar no longer renders the subtitle');
assert.equal(update.DICT.zh['directAsk.subtitle'], undefined, 'the retired subtitle copy is gone from the zh dictionary');
assert.equal(update.DICT.en['directAsk.subtitle'], undefined, 'the retired subtitle copy is gone from the en dictionary');
assert.equal(typeof update.renderMarkdown, 'function', 'markdown renderer is exported');
assert.ok(/function findComposerSeat\(/u.test(source), 'direct-ask locates the real host composer');
assert.ok(/function findLastTurnTail\(/u.test(source), 'quick replies locate the last assistant turn-tail');
assert.ok(update.QUICK_REPLIES_CSS.includes('flex-direction:column'), 'quick replies stack vertically');
assert.ok(/\[data-turn-tail\]/u.test(source), 'quick replies anchor to the host message action row');
assert.ok(/dsh-powerup-quick-reply-insert/u.test(source) && /dsh-powerup-quick-reply-insert/u.test(update.QUICK_REPLIES_CSS),
  'each quick reply carries an insert-only button beside the send button');
const insertBody = /const insert = useCallback\(\(option\) => \{([\s\S]*?)\}, \[inputActions, translate\]\);/u.exec(source)?.[1] ?? '';
assert.ok(/actions\.captureInsertion\(\)/u.test(insertBody) && /actions\.insertText\(value, span\)/u.test(insertBody),
  'the insert button writes the option text into the composer through the host insertion face');
assert.ok(/toastMessage\(translate\('toast\.inserted'\)\)/u.test(insertBody), 'inserting reports success through the shared toast');
assert.ok(!/session\.prompt/u.test(insertBody) && !/clear\(\)/u.test(insertBody),
  'inserting neither sends a message nor clears the options');
assert.ok(/onClick: \(\) => insert\(option\)/u.test(source), 'the insert button never sends the message');
for (const key of ['quickReplies.insert']) {
  assert.ok(update.DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(update.DICT.en[key] !== undefined, `en dictionary has ${key}`);
}
// Text mode: the same options written as a fenced block in the reply.
{
  const { parseQuickReplyTextOptions, isQuickReplyTextBlock, parseQuickReplyTextLine } = update;
  assert.equal(typeof parseQuickReplyTextOptions, 'function', 'text mode parses options out of a rendered block');
  assert.deepEqual(parseQuickReplyTextOptions('@quick-replies\n继续 :: 好的\n再来 => 换一个'), [
    { label: '继续', message: '好的' },
    { label: '再来', message: '换一个' },
  ]);
  assert.equal(isQuickReplyTextBlock('@quick-replies\nA :: b'), true, 'the marker line identifies the block');
  assert.equal(isQuickReplyTextBlock('A :: b\nC :: d'), true, 'a pure option list is recognised too');
  assert.equal(isQuickReplyTextBlock('A :: b'), false, 'a lone line is not a list');
  assert.equal(isQuickReplyTextBlock('const a = 1;'), false);
  assert.equal(parseQuickReplyTextLine('@quick-replies'), null);
  assert.equal(parseQuickReplyTextLine('no separator here'), null);
  assert.equal(parseQuickReplyTextLine(' :: orphan'), null);
  // The rendered block is hidden and marked so the locate loop can tell it apart.
  assert.ok(/data-powerup-quick-replies-source/u.test(source), 'the parsed block is marked');
  assert.ok(/const display = revealed \? '' : 'none'/u.test(source),
    'the parsed block is hidden from the reply unless its source is being shown');
  assert.ok(/function applyQuickReplyTextVisibility\(/u.test(source), 'visibility is one shared helper');
  // One trigger only: the Agent writes the block, so the card has no sub-mode
  // selector and the retired keys are gone from both dictionaries.
  for (const key of ['page.quickRepliesMode', 'page.quickRepliesModeTool', 'page.quickRepliesModeText',
    'page.quickRepliesModeToolHint', 'page.quickRepliesModeTextHint']) {
    assert.equal(update.DICT.zh[key], undefined, `zh dictionary drops the retired ${key}`);
    assert.equal(update.DICT.en[key], undefined, `en dictionary drops the retired ${key}`);
  }
  assert.ok(!/segmentedRow/u.test(source), 'the shared segmented-row helper is gone with its only caller');
  assert.ok(!/dsh-powerup-segment/u.test(update.CSS), 'the segmented-control style is gone');
  assert.ok(!/featureCard\('quickReplies'[\s\S]{0,400}quickRepliesMode/u.test(source),
    'the quick-replies card carries no trigger-mode selector');
  resetHooks();
  const pageTree = moduleExports.__test.PowerUpPage({ ctx });
  const findCard = (tree) => {
    const stack = [tree];
    while (stack.length > 0) {
      const node = stack.pop();
      if (node?.props?.key === 'quickReplies') return node;
      for (const child of node?.props?.children ?? []) {
        if (child && typeof child === 'object') stack.push(child);
      }
    }
    return null;
  };
  assert.ok(findCard(pageTree) !== null, 'the quick-replies card is still rendered');

  // Locating the block in the live reply tree: the last assistant row that
  // still has no user message after it wins, and the raw block is hidden.
  const makeBlock = (text) => {
    const wrapper = new FakeNode('div', 'md-code-block');
    const content = new FakeNode('div', 'md-code-block-content');
    content.setAttribute('data-code-block-content', '');
    content.textContent = text;
    wrapper.appendChild(content);
    return wrapper;
  };
  const session = new FakeNode('div', 'chat');
  session.setAttribute('data-conversation-session', 's-1');
  const userRow = new FakeNode('div', 'row');
  userRow.setAttribute('data-chat-flow-kind', 'user');
  const assistantRow = new FakeNode('div', 'row');
  assistantRow.setAttribute('data-chat-flow-kind', 'assistant-step');
  assistantRow.setAttribute('data-chat-group-part', 'response');
  assistantRow.setAttribute('data-chat-flow-key', 'flow-7');
  const block = makeBlock('@quick-replies\n继续 :: 好的\n再来 :: 换一个');
  assistantRow.appendChild(block);
  session.appendChild(userRow);
  session.appendChild(assistantRow);
  const originalQuerySelectorAll = document.querySelectorAll;
  document.querySelectorAll = (selector) => session.querySelectorAll(selector);
  const found = update.findQuickReplyTextBlock('s-1');
  assert.ok(found !== null, 'the sentinel block is found in the last assistant row');
  assert.equal(found.flowKey, 'flow-7');
  assert.deepEqual(found.options, [
    { label: '继续', message: '好的' },
    { label: '再来', message: '换一个' },
  ]);
  // A user message after the reply retires the options, exactly like tool mode.
  const laterUser = new FakeNode('div', 'row');
  laterUser.setAttribute('data-chat-flow-kind', 'user');
  session.appendChild(laterUser);
  assert.equal(update.findQuickReplyTextBlock('s-1'), null, 'a later user message retires the options');
  assert.equal(block.style.display, 'none', 'a retired block is still hidden from the transcript');
  laterUser.remove?.();
  session.children.splice(session.children.indexOf(laterUser), 1);
  // Another session's rows are ignored.
  assert.equal(update.findQuickReplyTextBlock('s-2'), null, 'only the active session is scanned');
  // An ordinary code block never matches.
  const plain = makeBlock('const a = 1;\nconst b = 2;');
  const plainRow = new FakeNode('div', 'row');
  plainRow.setAttribute('data-chat-flow-kind', 'assistant-step');
  plainRow.setAttribute('data-chat-group-part', 'response');
  plainRow.appendChild(plain);
  const plainSession = new FakeNode('div', 'chat');
  plainSession.setAttribute('data-conversation-session', 's-3');
  plainSession.appendChild(plainRow);
  document.querySelectorAll = (selector) => plainSession.querySelectorAll(selector);
  assert.equal(update.findQuickReplyTextBlock('s-3'), null, 'ordinary code blocks are left alone');

  // The show/hide button lives in the assistant action row, which the host
  // renders in the turn tail; the reply it closes is the last assistant row
  // before that tail. Its state is per reply, so flipping one reply must not
  // reveal another reply's block.
  const tail = new FakeNode('div', 'turnTail');
  tail.setAttribute('data-turn-tail', '1');
  const actionRow = new FakeNode('div', 'actions');
  actionRow.setAttribute('data-clock', 'end');
  const probe = new FakeNode('span', '');
  actionRow.appendChild(probe);
  tail.appendChild(actionRow);
  session.appendChild(tail);
  document.querySelectorAll = (selector) => session.querySelectorAll(selector);
  const near = update.findQuickReplySourceNear(probe);
  assert.ok(near !== null, 'the action row resolves the reply that carries the block');
  assert.equal(near.flowKey, 'flow-7');
  assert.equal(near.block, block);
  assert.equal(update.isQuickReplySourceRevealed('flow-7'), false, 'the source starts hidden');
  update.findQuickReplyTextBlock('s-1');
  assert.equal(block.style.display, 'none', 'the raw block is hidden by default');
  assert.equal(update.toggleQuickReplySourceRevealed('flow-7'), true, 'the toggle flips one reply');
  update.findQuickReplyTextBlock('s-1');
  assert.equal(block.style.display, '', 'the chosen reply shows its raw block again');
  // A second reply keeps its own state.
  const otherBlock = makeBlock('@quick-replies\nA :: b');
  const otherRow = new FakeNode('div', 'row');
  otherRow.setAttribute('data-chat-flow-kind', 'assistant-step');
  otherRow.setAttribute('data-chat-group-part', 'response');
  otherRow.setAttribute('data-chat-flow-key', 'flow-9');
  otherRow.appendChild(otherBlock);
  session.appendChild(otherRow);
  update.findQuickReplyTextBlock('s-1');
  assert.equal(otherBlock.style.display, 'none', 'another reply stays hidden');
  update.setQuickReplySourceRevealed('flow-7', false);
  update.findQuickReplyTextBlock('s-1');
  assert.equal(block.style.display, 'none', 'hiding the source puts the block back');
  assert.equal(update.isQuickReplySourceRevealed(''), false, 'an empty key is never revealed');
  // The button component renders a hidden probe while the reply has no block,
  // and a labelled toggle once it does.
  const toggleModule = update.QuickReplySourceToggle;
  assert.equal(typeof toggleModule, 'function', 'the action-row component is exported');
  resetHooks();
  const idle = toggleModule({ sessionId: 's-1', messageId: 'm-1', t: (key) => key });
  assert.equal(idle.props.hidden, true, 'with no block the component renders only the anchor');
  // Once the locate effect has seen the block, the same component renders the
  // button. The effect is driven by hand: the harness has no timer loop, and
  // the component only schedules a bounded retry when the first locate misses.
  const savedTimeout = window.setTimeout;
  const savedClearTimeout = window.clearTimeout;
  window.setTimeout = () => 0;
  window.clearTimeout = () => {};
  resetHooks();
  toggleModule({ sessionId: 's-1', messageId: 'm-1', t: (key) => key });
  // The harness does not attach refs to elements, so wire the anchor by hand:
  // the first ref of the component is the probe inside the action row.
  hookState.find((slot) => slot !== null && typeof slot === 'object' && 'current' in slot).current = probe;
  for (const effect of pendingEffects) effect.fn();
  beginRender();
  const shown = toggleModule({ sessionId: 's-1', messageId: 'm-1', t: (key) => key });
  const button = shown.props.children.find((child) => child?.type === 'button');
  assert.ok(button !== undefined, 'the button appears once the reply carries a block');
  assert.equal(button.props['aria-pressed'], 'false');
  assert.equal(button.props['aria-label'], 'quickReplies.showSource');
  button.props.onClick();
  beginRender();
  const after = toggleModule({ sessionId: 's-1', messageId: 'm-1', t: (key) => key });
  const pressed = after.props.children.find((child) => child?.type === 'button');
  assert.equal(pressed.props['aria-pressed'], 'true', 'clicking the button shows the source');
  assert.equal(pressed.props['aria-label'], 'quickReplies.hideSource');
  assert.equal(block.style.display, '', 'the click reveals the raw block immediately');
  update.setQuickReplySourceRevealed('flow-7', false);
  window.setTimeout = savedTimeout;
  window.clearTimeout = savedClearTimeout;
  assert.ok(/dsh-powerup-quick-replies-source\{[^}]*width:calc\(28px/u.test(update.QUICK_REPLIES_CSS),
    'the toggle reuses the host action-button metrics');

  // Several sentinel blocks in one reply: every raw block is hidden, but only
  // the last parseable block supplies the buttons.
  {
    const multi = new FakeNode('div', 'chat');
    multi.setAttribute('data-conversation-session', 's-multi');
    const row = new FakeNode('div', 'row');
    row.setAttribute('data-chat-flow-kind', 'assistant-step');
    row.setAttribute('data-chat-group-part', 'response');
    row.setAttribute('data-chat-flow-key', 'flow-multi');
    row.setAttribute('data-chat-turn', '1');
    const first = makeBlock('@quick-replies\n旧选项 :: 旧消息');
    const second = makeBlock('@quick-replies\n新选项 :: 新消息');
    row.appendChild(first);
    row.appendChild(second);
    multi.appendChild(row);
    const tail = new FakeNode('div', 'turnTail');
    tail.setAttribute('data-turn-tail', '1');
    const probe = new FakeNode('span', '');
    tail.appendChild(probe);
    multi.appendChild(tail);
    document.querySelectorAll = (selector) => multi.querySelectorAll(selector);
    assert.equal(typeof update.findQuickReplyBlocksInRow, 'function', 'all blocks of a reply are exported');
    assert.equal(update.findQuickReplyBlocksInRow(row).length, 2, 'both sentinel blocks are found');
    const picked = update.findQuickReplyTextBlock('s-multi');
    assert.ok(picked !== null, 'a reply with several blocks still yields options');
    assert.deepEqual(picked.options, [{ label: '新选项', message: '新消息' }],
      'only the last block becomes the final options');
    assert.equal(first.style.display, 'none', 'the first raw block is hidden too');
    assert.equal(second.style.display, 'none', 'the last raw block is hidden');
    // The source toggle flips every block of the reply together.
    const nearMulti = update.findQuickReplySourceNear(probe);
    assert.equal(nearMulti.blocks.length, 2, 'the toggle resolves all blocks of the reply');
    update.applyQuickReplyBlocksVisibility(nearMulti.blocks, nearMulti.flowKey);
    update.setQuickReplySourceRevealed('flow-multi', true);
    update.applyQuickReplyBlocksVisibility(nearMulti.blocks, nearMulti.flowKey);
    assert.equal(first.style.display, '', 'revealing the source shows the first block');
    assert.equal(second.style.display, '', 'revealing the source shows the second block');
    update.setQuickReplySourceRevealed('flow-multi', false);
  }

  // Every turn renders its own tail, so the button must resolve the reply of
  // ITS turn: an older turn's block is never flipped by a newer turn's button.
  const multi = new FakeNode('div', 'chat');
  multi.setAttribute('data-conversation-session', 's-4');
  const turnRow = (turn, flowKey, text) => {
    const row = new FakeNode('div', 'row');
    row.setAttribute('data-chat-flow-kind', 'assistant-step');
    row.setAttribute('data-chat-group-part', 'response');
    row.setAttribute('data-chat-flow-key', flowKey);
    row.setAttribute('data-chat-turn', turn);
    row.appendChild(makeBlock(text));
    return row;
  };
  const turnTail = (turn) => {
    const node = new FakeNode('div', 'turnTail');
    node.setAttribute('data-turn-tail', turn);
    const row = new FakeNode('div', 'actions');
    const anchor = new FakeNode('span', '');
    row.appendChild(anchor);
    node.appendChild(row);
    return { node, anchor };
  };
  const firstRow = turnRow('1', 'flow-a', '@quick-replies\nA :: b');
  const firstTail = turnTail('1');
  const secondRow = turnRow('2', 'flow-b', '@quick-replies\nC :: d');
  const secondTail = turnTail('2');
  for (const node of [firstRow, firstTail.node, secondRow, secondTail.node]) multi.appendChild(node);
  document.querySelectorAll = (selector) => multi.querySelectorAll(selector);
  assert.equal(update.findQuickReplySourceNear(firstTail.anchor)?.flowKey, 'flow-a',
    'the first turn resolves its own reply');
  assert.equal(update.findQuickReplySourceNear(secondTail.anchor)?.flowKey, 'flow-b',
    'the second turn resolves its own reply');
  document.querySelectorAll = originalQuerySelectorAll;
}
assert.ok(/function createComposerTakeover\(/u.test(source), 'direct-ask snapshots and restores the composer on takeover');
{
  // Direct ask borrows the real composer: opening stashes the session's own
  // draft and blanks the box, closing writes the snapshot back. Exercise the
  // three helpers the component is built on.
  const { borrowComposerDraft, returnComposerDraft, writeComposerDraft } = update;
  const calls = [];
  const actions = {
    setDraft(text) { calls.push(['setDraft', text]); },
    persistDraft() { calls.push(['persistDraft']); },
  };
  const borrowed = borrowComposerDraft(actions, 'session draft\nsecond line');
  assert.deepEqual(borrowed, { draft: 'session draft\nsecond line', blanked: true }, 'opening stashes the draft and blanks the box');
  assert.deepEqual(calls, [['setDraft', ''], ['persistDraft']],
    'the blank is written through setDraft and persisted, so a reload cannot resurrect it');
  calls.length = 0;
  assert.equal(returnComposerDraft(actions, borrowed), true, 'closing restores the snapshot');
  assert.deepEqual(calls, [['setDraft', 'session draft\nsecond line'], ['persistDraft']],
    'the restore writes the exact original text back and persists it');
  calls.length = 0;
  assert.equal(returnComposerDraft(actions, null), false, 'nothing to restore after a cleared snapshot');
  assert.equal(writeComposerDraft(null, 'x'), false, 'a host without an input face is tolerated');
  assert.equal(borrowComposerDraft(undefined, undefined).draft, '', 'a missing draft reads as empty');
  const throwing = { setDraft() { throw new Error('locked'); }, persistDraft() { calls.push(['persistDraft']); } };
  assert.equal(writeComposerDraft(throwing, 'x'), false, 'a locked composer is reported, not thrown');
  assert.equal(calls.length, 0, 'a failed write never persists');
  // The component must use the helpers rather than hand-rolling the writes, and
  // must read the host face through a ref so the snapshot effect never re-runs
  // mid-open (a re-run would restore, then re-stash the already-blanked box).
  const toggleBody = /const toggle = useCallback\(\(\) => \{([\s\S]*?)\}, \[open\]\);/u.exec(source)?.[1] ?? '';
  assert.ok(/borrowComposerDraft\(actionsRef\.current, draftRef\.current\)/u.test(toggleBody),
    'opening direct ask stashes and blanks in the same click');
  assert.ok(/restoreComposerDraft\(snap\)/u.test(source), 'closing direct ask restores the snapshot');
  assert.ok(/const actionsRef = useRef\(inputActions\)/u.test(source),
    'the host input face is read through a ref so the snapshot effect never re-runs mid-open');
  assert.ok(!/inputActions\?\.setDraft\(''\)/u.test(source), 'direct ask never blanks the composer outside the borrow helper');
}
{
  // Persisted history: the panel reads and writes through the Host route, and
  // the browser-only copy from older releases is migrated once.
  const {
    ASK_HISTORY_API,
    ASK_HISTORY_LEGACY_KEY,
    askHistoryState,
    applyAskHistory,
    loadAskHistory,
    saveAskHistory,
    readLegacyAskHistory,
    dropLegacyAskHistory,
  } = update;
  assert.equal(ASK_HISTORY_API, '/dsh-powerup/api/direct-ask-history', 'history has its own Host route');
  assert.ok(/dsh-powerup:directask:history:v1/u.test(ASK_HISTORY_LEGACY_KEY), 'the legacy browser key is still known');
  assert.ok(/useAskHistory/u.test(source), 'the panel subscribes to the history mirror');
  assert.ok(!/localStorage\.setItem\('dsh-powerup:directask:history:v1'/u.test(source),
    'history is no longer written to the browser only');
  assert.ok(/const conversationRef = useRef\(conversation\)/u.test(source),
    'the latest conversation is readable from async callbacks');
  assert.ok(/void saveAskHistory\(sessionRef\.current, conversationRef\.current\)/u.test(source),
    'a finished exchange is written through to the Host');
  assert.ok(/askHistoryState\.rev \+= 1/u.test(source), 'every write bumps the mirror revision');
  // Both caps are user-tunable from the Power-Up page and clamped on write.
  assert.ok(/directAskHistoryLimit/u.test(source) && /directAskTurnsLimit/u.test(source),
    'the two history caps are settings');
  assert.equal(update.ASK_LIMIT_RANGES.directAskHistoryLimit.max, 500);
  assert.equal(update.ASK_LIMIT_RANGES.directAskTurnsLimit.max, 2000);
  assert.deepEqual(update.askHistoryLimits(), { conversations: 30, turns: 200 },
    'the defaults match the shipped limits');
  assert.ok(/numberRow\('directAskHistoryLimit'/u.test(source) && /numberRow\('directAskTurnsLimit'/u.test(source),
    'both caps render as number rows in the card More section');
  // A lowered cap trims the mirror the moment the setting changes.
  update.setSettings({ directAskHistoryLimit: 2, directAskTurnsLimit: 3 });
  assert.deepEqual(update.askHistoryLimits(), { conversations: 2, turns: 3 });
  applyAskHistory({
    current: {},
    conversations: Array.from({ length: 5 }, (_, i) => ({
      id: `c-${i}`, turns: Array.from({ length: 6 }, (_, j) => ({ question: `q${j}`, answer: `a${j}` })),
    })),
  });
  assert.equal(askHistoryState.conversations.length, 2, 'the archive is trimmed to the conversation cap');
  assert.equal(askHistoryState.conversations[0].turns.length, 3, 'each conversation is trimmed to the turn cap');
  update.setSettings({ directAskHistoryLimit: 30, directAskTurnsLimit: 200 });

  // The legacy reader tolerates a missing/broken entry.
  assert.deepEqual(readLegacyAskHistory(), []);
  const storage = new Map();
  const savedStorage = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key),
    },
    configurable: true,
  });
  storage.set(ASK_HISTORY_LEGACY_KEY, JSON.stringify([{ id: 'c-old', turns: [{ question: 'q', answer: 'a' }] }]));
  assert.equal(readLegacyAskHistory().length, 1, 'the legacy history is readable');
  dropLegacyAskHistory();
  assert.equal(storage.has(ASK_HISTORY_LEGACY_KEY), false, 'the legacy copy is dropped after migration');
  storage.set(ASK_HISTORY_LEGACY_KEY, '{broken');
  assert.deepEqual(readLegacyAskHistory(), [], 'a broken legacy entry reads as empty');

  // Loading and saving go through the Host route and adopt its normalized copy.
  const calls = [];
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    calls.push([url, init?.method ?? 'GET', init?.body]);
    if ((init?.method ?? 'GET') === 'POST') {
      const payload = JSON.parse(init.body);
      return {
        async json() {
          return {
            ok: true,
            version: 2,
            current: payload.current === undefined ? { 'session-1': { id: 'c-1', turns: [{ question: 'q', answer: 'a' }] } } : payload.current,
            conversations: payload.conversations ?? [{ id: 'c-1', title: 't', turns: [{ question: 'q', answer: 'a' }] }],
          };
        },
      };
    }
    return {
      async json() {
        return { ok: true, version: 2, current: { 'session-1': { id: 'c-1', turns: [{ question: 'q', answer: 'a' }] } }, conversations: [] };
      },
    };
  };
  applyAskHistory(null);
  askHistoryState.loaded = false;
  askHistoryState.sessionId = '';
  const loaded = await loadAskHistory('session-1', true);
  assert.equal(loaded.current['session-1'].id, 'c-1', 'the Host store is loaded');
  // The caps travel with the read so the Host trims to this browser's settings.
  assert.ok(calls[0][0].startsWith(`${ASK_HISTORY_API}?`), 'the read carries the two caps');
  assert.match(calls[0][0], /[?&]conversations=30\b/u);
  assert.match(calls[0][0], /[?&]turns=200\b/u);
  // The read names its session, so the Host can resolve that session's
  // workspace instead of guessing which document to open.
  assert.match(calls[0][0], /[?&]sessionId=session-1\b/u, 'the read carries the session id');
  assert.equal(askHistoryState.sessionId, 'session-1', 'the mirror remembers which workspace it reflects');
  // A session switch must reload: two workspaces are two documents.
  assert.equal((await loadAskHistory('session-2')), askHistoryState);
  assert.match(calls[calls.length - 1][0], /[?&]sessionId=session-2\b/u, 'switching sessions reloads the mirror');
  await loadAskHistory('session-1');
  const posted = await saveAskHistory('session-1', { id: 'c-1', turns: [{ question: 'q', answer: 'a' }] }, []);
  assert.equal(posted.ok, true);
  assert.equal(calls[calls.length - 1][1], 'POST');
  // An archive-only save must not send a `current` field at all.
  await saveAskHistory('session-1', undefined, [{ id: 'c-2', turns: [{ question: 'q2', answer: 'a2' }] }]);
  const body = JSON.parse(calls[calls.length - 1][2]);
  assert.equal('current' in body, false, 'an archive save leaves the open conversation untouched');
  // A clear request sends an explicit null.
  await saveAskHistory('session-1', null);
  assert.equal(JSON.parse(calls[calls.length - 1][2]).current, null, 'clearing sends an explicit null');
  globalThis.fetch = savedFetch;
  Object.defineProperty(globalThis, 'localStorage', { value: savedStorage, configurable: true });
  applyAskHistory(null);
}
{
  // End-to-end through the component: one click opens the panel, blanks the
  // composer and stashes the text; the snapshot effect records the model; its
  // cleanup on close writes the very same text back. Hooks are driven by hand
  // because the double only counts them.
  const directAsk = registrations.find((entry) => entry.options.id === 'powerup-direct-ask');
  const live = [];
  const inputActions = {
    setDraft(text) { live.push(['setDraft', text]); },
    persistDraft() { live.push(['persistDraft']); },
  };
  const render = () => directAsk.component({
    sessionId: 'session-1',
    inputActions,
    useInput: (selector) => selector({ draft: 'the session draft', attachmentIds: [] }),
  });
  /** The registry wraps the real component; call through the wrapper element. */
  // Each pass must restart the hook cursor: the double has no renderer, so a
  // stale cursor would hand the component a different slot every time.
  const renderInner = () => { beginRender(); const el = render(); return el.type(el.props); };
  resetHooks();
  const findButton = (tree) => tree?.props?.children?.find?.((child) => child?.type === 'button');
  assert.equal(typeof findButton(renderInner())?.props?.onClick, 'function', 'the lightning button is rendered');
  findButton(renderInner()).props.onClick();
  assert.deepEqual(live, [['setDraft', ''], ['persistDraft']],
    'opening direct ask blanks the composer and persists the blank in the same click');
  // The state update above flipped `open`; render again so the snapshot effect
  // sees it, then run that effect's cleanup as React would on close.
  beginRender();
  renderInner();
  const snapshotEffect = pendingEffects.find(({ fn }) => String(fn).includes('restoreComposerDraft(snap)'));
  assert.ok(snapshotEffect !== undefined, 'the snapshot/restore effect is mounted while open');
  live.length = 0;
  const cleanup = snapshotEffect.fn();
  assert.equal(typeof cleanup, 'function', 'the effect returns its restore cleanup');
  cleanup();
  assert.deepEqual(live, [['setDraft', 'the session draft'], ['persistDraft']],
    'closing direct ask writes the snapshotted session draft back');
}
assert.ok(/seat\.addEventListener\('click', onPointer, true\)/u.test(source), 'direct-ask intercepts the host Send button in capture phase');
assert.ok(/document\.addEventListener\('keydown', onKey, true\)/u.test(source), 'direct-ask intercepts host Enter in capture phase');
assert.ok(!/dsh-powerup-directask-composer/u.test(source), 'direct-ask no longer renders its own composer');
assert.ok(/new ResizeObserver\(update\)/u.test(source), 'direct-ask keeps its fixed position while the composer grows');
assert.ok(/dsh-powerup-directask-title-input/u.test(update.PROGRESS_CSS), 'conversation titles are editable');
assert.ok(/dsh-powerup-directask-window\{position:fixed;z-index:900/u.test(update.PROGRESS_CSS), 'direct-ask overlay sits below host composer popovers');
assert.ok(/seat\.closest\('\[data-conversation-content\]'\)/u.test(source), 'direct-ask overlay starts below the session title bar');
assert.ok(/seat\.querySelector\('\[data-composer-card\]'\)/u.test(source), 'direct-ask overlay matches the input card width and covers the task/plan dock');
assert.ok(/data-powerup-req-modal/u.test(source), 'requirement modal is marked so the progress panel ignores its clicks');
assert.ok(/data-powerup-ws-menu/u.test(source) && /\[data-powerup-model-menu\], \[data-powerup-ws-menu\]/u.test(source), 'workspace dropdown clicks do not close the progress panel');
assert.ok(/scopeOptions/u.test(source) && /prompts\.workspaceCurrent/u.test(source), 'requirement scope offers only current and all workspaces');
assert.ok(/useWorkspaces: props\?\.useWorkspaces/u.test(source) && /function ProgressControl\(\{ sessionId, useWorkspaces, useMobile, useDocumentPortal \}\)/u.test(source), 'progress control receives the scoped useWorkspaces hook');
assert.ok(/typeof useWorkspaces === 'function'\s*\? useWorkspaces\(workspaceSelector\)/u.test(source), 'workspace id resolves through the client useWorkspaces hook, not Host-only ctx.workspaces.list');
assert.ok(/resolveWorkspaceIdFromSnapshot\(snapshot, sessionId\)/u.test(source) && !/resolveWorkspaceIdFromSnapshot\(snapshot, sessionRef\.current\)/u.test(source),
  'workspace selector uses sessionId, not the later-declared sessionRef (TDZ would crash the control and hide its entry button)');
assert.ok(/function ProgressControl\(\{ sessionId, useWorkspaces, useMobile, useDocumentPortal \}\)/u.test(source),
  'progress control forwards the host standard hooks useMobile and useDocumentPortal');
assert.ok(/function ProgressModelSelect\(\{ sessionId, ctx, t: translate, useMobile, useDocumentPortal \}\)/u.test(source)
  && /useMobile: mobileHook/u.test(source) && /useDocumentPortal: portalHook/u.test(source),
  'the host ModelSelect receives useMobile/useDocumentPortal so opening the panel cannot crash the header utility slot');
assert.ok(/useMobile: props\?\.useMobile/u.test(source) && /useDocumentPortal: props\?\.useDocumentPortal/u.test(source),
  'the progress registration forwards the slot standard hooks to ProgressControl');
assert.ok(/function findModelDirectory\(/u.test(source) && /modelDirectories/u.test(source), 'direct-ask locates the host model directory for snapshot/restore');
assert.ok(/snap\.modelDir\.select\(snap\.model\)/u.test(source), 'direct-ask restores the previous model selection on close');
assert.ok(/@media \(max-width:767px\)\{\s*\.dsh-powerup-progress-panel\{left:8px !important/u.test(update.PROGRESS_CSS), 'progress panel becomes a full-width sheet on mobile');
assert.ok(/generateTitle/u.test(fs.readFileSync(new URL('../lib/direct-ask.js', import.meta.url), 'utf8')), 'LLM title generation exists');
assert.ok(/at the end of your turn, if you need to ask the user/i.test(fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8')),
  'quick-replies system prompt instructs the agent to offer tappable options when asking the user at turn end');
{
  const nodes = update.renderMarkdown('# Title\n\n- one\n- two\n\n**bold** and `code`');
  const flat = JSON.stringify(nodes);
  assert.match(flat, /Title/u);
  assert.match(flat, /dsh-powerup-md-ul/u);
  assert.match(flat, /dsh-powerup-md-inline-code/u);
  assert.match(flat, /strong/u);
}
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-progress-tabs{'), 'progress panel uses a top tab bar');
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-progress-item-toggle{'), 'progress stage cards are collapsible');
assert.ok(typeof update.ProgressItem === 'function', 'collapsible progress item is exported');
assert.ok(typeof update.RequirementCreateModal === 'function', 'session-side requirement modal is exported');
assert.ok(typeof update.ProgressModelSelect === 'function', 'progress header mounts the host model selector');
assert.ok(typeof update.findModelSelectEntry === 'function', 'host model slot entry lookup is exported');
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-progress-req-actions{'), 'refresh button shares the requirements action row');
assert.ok(update.PROGRESS_CSS.includes('.dsh-powerup-progress-model-seat{'), 'progress model seat is styled');
assert.ok(!source.includes("t('progress.generate')"), 'the standalone Generate progress button is gone');
assert.ok(/'progress\.refresh': '刷新进度'/u.test(source), 'refresh button is labelled 刷新进度');
assert.ok(/data-powerup-model-menu/u.test(source) && /dsh-powerup-model-menu-raise/u.test(update.PROGRESS_CSS),
  'the portaled host model menu is lifted above the panel and tagged so clicks inside it do not close the panel');
// The host portals the menu through useDocumentPortal, which nests it inside a
// `<div data-document-portal style="display:contents">` layer instead of making
// it a direct child of <body>. Matching only `body > …` found nothing there and
// left the menu under the panel, so the lookup must not be anchored to body.
assert.ok(!/querySelectorAll\('body > \[style\*="--dsh-model-anchor"\]'\)/u.test(source),
  'the model menu lookup is not limited to body direct children');
assert.ok(/querySelectorAll\('\[style\*="--dsh-model-anchor"\]'\)/u.test(source),
  'the model menu is found at any depth, including inside the document-portal layer');
assert.ok(/observer\.observe\(document\.body, \{ childList: true, subtree: true \}\)/u.test(source),
  'the observer watches the portal subtree so a menu mounted inside the layer is caught');
assert.ok(/aria-expanded'\) === 'false'/u.test(source), 'only the open menu is lifted');
assert.ok(/'dsh-powerup-prompt-new dsh-powerup-req-create'[\s\S]{0,200}'progress\.reqNew'\)[\s\S]{0,600}'dsh-powerup-progress-refresh'/u.test(source),
  'the refresh button sits to the right of the New requirement button');

// Every feature defaults on; a stored false (from older settings or the page
// switches) wins. The legacy `enabled` flag migrates to `contextMenu`.
const ALL_ON_SETTINGS = {
  contextMenu: true, launcher: true, launcherContextMenu: true, launcherMenuInstall: false, sessionSwitch: true, jobStop: true,
  update: true, locateSession: true, scrollToTop: true, sidebarButtons: true, themeToggle: true, themeToggleSystem: false, pageRefresh: true, contentRendering: true, dualSend: false, workspacePrompts: true,
  taskProgress: true, taskProgressCooldown: 5, quickReplies: true, directAsk: true, directAskAutoTitle: false,
  directAskHistoryLimit: 30, directAskTurnsLimit: 200, oneClickEnable: true, oneClickRestart: true,
};
const savedGetItem = globalThis.localStorage.getItem;
globalThis.localStorage.getItem = () => null;
assert.deepEqual(update.readSettings(), ALL_ON_SETTINGS);
// The Client's defaults and the Host document's defaults must be the same
// object shape, or a fresh browser would show one thing while the Host stored
// another.
{
  const { defaultSettings } = await import(new URL('../lib/settings.js', import.meta.url).href);
  assert.deepEqual(defaultSettings(), ALL_ON_SETTINGS, 'the Host defaults match the Client defaults');
}
globalThis.localStorage.getItem = () => '{"enabled":false}';
assert.deepEqual(update.readSettings(), { ...ALL_ON_SETTINGS, contextMenu: false }, 'the legacy enabled flag migrates to contextMenu');
globalThis.localStorage.getItem = () => JSON.stringify({
  contextMenu: false, launcher: false, launcherContextMenu: false, launcherMenuInstall: false, sessionSwitch: false, jobStop: false,
  update: false, locateSession: false, scrollToTop: false, sidebarButtons: false, themeToggle: false, pageRefresh: false, contentRendering: false, dualSend: true, workspacePrompts: false,
  taskProgress: false, quickReplies: false, directAsk: false, directAskAutoTitle: true,
  directAskHistoryLimit: 7, directAskTurnsLimit: 40, oneClickEnable: false, oneClickRestart: false,
});
assert.deepEqual(update.readSettings(), {
  contextMenu: false, launcher: false, launcherContextMenu: false, launcherMenuInstall: false, sessionSwitch: false, jobStop: false,
  update: false, locateSession: false, scrollToTop: false, sidebarButtons: false, themeToggle: false, themeToggleSystem: false, pageRefresh: false, contentRendering: false, dualSend: true, workspacePrompts: false,
  taskProgress: false, taskProgressCooldown: 5, quickReplies: false, directAsk: false, directAskAutoTitle: true,
  directAskHistoryLimit: 7, directAskTurnsLimit: 40, oneClickEnable: false, oneClickRestart: false,
});
globalThis.localStorage.getItem = savedGetItem;

// Every change also writes the shared Host settings document, so a switch set
// here is what another browser (and the desktop app) reads back.
{
  const savedFetch = globalThis.fetch;
  const posted = [];
  globalThis.fetch = async (url, init) => {
    posted.push({ url: String(url), init });
    return { ok: true, async json() { return { ok: true, settings: {} }; } };
  };
  const quickPosts = () => posted.filter((entry) => /\/api\/quick-replies$/u.test(entry.url));
  const settingsPosts = () => posted.filter((entry) => /\/api\/settings$/u.test(entry.url));

  update.setSettings({ quickReplies: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(quickPosts().length, 1, 'one sync POST on toggle');
  assert.match(quickPosts()[0].url, /\/dsh-powerup\/api\/quick-replies$/u);
  const body = JSON.parse(quickPosts()[0].init.body);
  assert.deepEqual(body, { action: 'set-enabled', enabled: false });
  assert.equal(settingsPosts().length, 1, 'the same change lands in the shared settings document');
  assert.deepEqual(JSON.parse(settingsPosts()[0].init.body), { settings: { quickReplies: false } });
  // An unchanged value must not re-post (a no-op toggle).
  update.setSettings({ quickReplies: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(quickPosts().length, 1, 'unchanged flag does not re-post');
  update.setSettings({ quickReplies: true });
  await new Promise((r) => setImmediate(r));
  assert.equal(quickPosts().length, 2);
  assert.deepEqual(JSON.parse(quickPosts()[1].init.body), { action: 'set-enabled', enabled: true });
  // The retired trigger-mode key is not a setting any more: writing it changes
  // nothing and must not reach the Host.
  update.setSettings({ quickRepliesMode: 'text' });
  await new Promise((r) => setImmediate(r));
  assert.equal(quickPosts().length, 2, 'the retired mode key posts nothing');
  globalThis.fetch = savedFetch;
}

// Loading is what makes a switch set in the desktop app visible in a browser:
// the shared document wins over this browser's own cache. A browser that never
// saved anything still shows its cached values, and hands them to the Host once
// so a fresh profile does not start from the defaults.
{
  const savedFetch = globalThis.fetch;
  const savedGetItem = globalThis.localStorage.getItem;
  // This browser has never stored anything: its cache is the defaults.
  globalThis.localStorage.getItem = () => null;
  let answer = { ok: true, stored: true, version: 1, settings: { quickReplies: false, dualSend: true } };
  const posts = [];
  globalThis.fetch = async (url, init) => {
    if (init?.method === 'POST') posts.push({ url: String(url), body: JSON.parse(init.body) });
    return { ok: true, async json() { return answer; } };
  };
  const adopted = await update.loadSettings(true);
  assert.equal(adopted.quickReplies, false, 'the Host document wins over the browser cache');
  assert.equal(update.getSettings().quickReplies, false, 'the store holds the shared value');
  assert.equal(update.getSettings().dualSend, true);
  assert.equal(posts.length, 0, 'an existing document is never overwritten on load');

  // A fresh profile: nothing stored yet, so this browser's cache seeds the file.
  answer = { ok: true, stored: false, version: 1, settings: update.defaultSettings ?? {} };
  globalThis.localStorage.getItem = () => JSON.stringify({ quickReplies: true, dualSend: false, taskProgressCooldown: 9 });
  update.applySettings(update.readSettings());
  const seeded = await update.loadSettings(true);
  assert.equal(seeded.quickReplies, true, 'the cache is kept when the Host has nothing');
  assert.equal(seeded.taskProgressCooldown, 9);
  assert.equal(posts.length, 1, 'a fresh profile is seeded exactly once');
  assert.deepEqual(posts[0].body.settings, seeded, 'the whole cache is handed to the Host');

  // An unreachable Host leaves the cache alone instead of blanking the page.
  globalThis.fetch = async () => { throw new Error('offline'); };
  const offline = await update.loadSettings(true);
  assert.equal(offline.quickReplies, true, 'an offline Host keeps the cached settings');

  globalThis.fetch = savedFetch;
  globalThis.localStorage.getItem = savedGetItem;
}

// Workspace prompts: storage shape, scoping, label fallback, and workspace
// resolution from the live workspace snapshot.
{
  const store = update;
  const savedSetItem = globalThis.localStorage.setItem;
  const savedGet = globalThis.localStorage.getItem;
  assert.deepEqual(store.readPrompts(), [], 'prompts default to an empty list');
  const list = [
    { id: 'a', title: 'Build', text: 'do the build', workspaceId: 'ws-1' },
    { id: 'b', title: '', text: 'a fairly long reusable prompt body', workspaceId: '' },
    { id: 'c', title: 'Other', text: 'other workspace', workspaceId: 'ws-2' },
    { id: '', title: 'Missing id', text: 'x', workspaceId: 'ws-1' },
  ];
  store.writePrompts(list);
  const parsed = store.readPrompts();
  assert.equal(parsed.length, 4, 'malformed ids are regenerated, records retained');
  assert.ok(parsed[3].id.length > 0);
  assert.deepEqual(store.promptsForWorkspace(parsed, 'ws-1').map((p) => p.id), ['a', 'b', parsed[3].id], 'global + matching workspace only');
  assert.deepEqual(store.promptsForWorkspace(parsed, 'ws-3').map((p) => p.id), ['b'], 'global prompt visible everywhere');
  const t = (key) => ({ 'prompts.summaryFallback': 'Untitled prompt' })[key] ?? key;
  assert.equal(store.promptLabel(parsed[0], t), 'Build', 'title wins');
  assert.equal(store.promptLabel(parsed[1], t), 'a fairly long reus…', 'body is truncated to first characters');
  assert.equal(store.promptLabel({ title: '', text: '' }, t), 'Untitled prompt', 'fallback label');
  const snapshot = { items: [{ workspaceId: 'ws-9', sessionIds: ['s-1'] }, { workspaceId: 'ws-2', sessionIds: ['s-2'] }] };
  assert.equal(store.resolveWorkspaceIdFromSnapshot(snapshot, 's-1'), 'ws-9');
  assert.equal(store.resolveWorkspaceIdFromSnapshot(snapshot, 'unknown'), '');
  globalThis.localStorage.getItem = savedGet;
  globalThis.localStorage.setItem = savedSetItem;

  // The prompt dropdown must scroll its list vertically only, never sideways,
  // and keep the New-prompt button pinned (flex-none) so it is never clipped.
  const css = store.PROMPTS_CSS;
  assert.ok(/\.dsh-powerup-prompt-pop-list\{[^}]*flex:1 1 auto[^}]*min-height:0[^}]*overflow-y:auto[^}]*overflow-x:hidden/.test(css), 'prompt list flexes and scrolls vertically only');
  assert.ok(/\.dsh-powerup-prompt-pop-create\{flex:none;/.test(css), 'new-prompt button never shrinks');
  assert.ok(/\.dsh-powerup-prompt-pop-list\{[^}]*gap:2px/.test(css), 'prompt list uses compact spacing');
  // The create dialog must not borrow the toast keyframes: those carry
  // translate(-50%) and would drag the full-screen mask sideways.
  assert.ok(!/dsh-powerup-prompt-modal-mask\{[^}]*animation:dsh-powerup-toast-in/.test(css), 'create dialog mask never reuses toast keyframes');
  assert.ok(/\.dsh-powerup-prompt-modal\{[^}]*animation:dsh-powerup-prompt-rise/.test(css), 'create dialog has an entrance animation');
  assert.ok(/\.dsh-powerup-prompt-modal-mask\.is-closing\{animation:dsh-powerup-prompt-mask-out/.test(css), 'create dialog mask has an exit animation');
  assert.ok(/\.dsh-powerup-prompt-modal\.is-closing\{animation:dsh-powerup-prompt-sink/.test(css), 'create dialog has an exit animation');
  assert.ok(/\.dsh-powerup-prompt-pop-send,\.dsh-powerup-prompt-pop-edit\{[^}]*width:26px/.test(css), 'direct-send and edit controls are icon buttons');
  assert.ok(/'data-prompt-edit'/.test(source), 'each prompt row carries an edit control');
  assert.ok(/onEdit:\s*\(prompt\) => setEditing\(prompt\)/.test(source), 'the edit action opens the edit dialog');
  // The row carries width:100% plus horizontal padding: without border-box the
  // row overflows the list and the send button on the right gets clipped.
  assert.ok(/\.dsh-powerup-prompt-pop-item\{box-sizing:border-box/.test(css), 'prompt row does not overflow the list');
  // Dual send contributes only the strategy the host's busy-Enter button does
  // not already cover, and only while a session is running with a draft.
  assert.ok(/const active = settings\.dualSend && trimmed !== '' && sessionRunning/.test(source), 'dual send needs a draft and a running session');
  assert.ok(/function useSessionRunning\(ctx, sessionId\)/.test(source), 'session running state is read from the host store');
  assert.ok(/list\.subscribe\(\(\) => setRunning\(read\(\)\)\)/.test(source), 'running state is followed live');
  assert.ok(/function useHostBusyEnter\(ctx\)/.test(source), 'busy Enter preference is read from the host config form');
  assert.ok(/ctx\.get\('configForms'\)\?\.get\?\.\('ui-conversation'\)/.test(source), 'busy Enter comes from the ui-conversation namespace');
  assert.ok(/value\.busyEnter/.test(source), 'the busyEnter field is read from the host section');
  assert.ok(/setBusyEnter|'steer' \? 'steer' : 'queue'/.test(source), 'busyEnter falls back to queue');
  assert.ok(/const ours = busyEnter === 'steer' \? 'queue' : 'steer'/.test(source), 'only the uncovered strategy is offered');
  assert.ok(!source.includes('[data-powerup-send-hidden]'), 'the host Send button is never hidden');
  assert.ok(/\.dsh-powerup-prompt-pop\{[^}]*overflow-x:hidden/.test(css), 'popover forbids horizontal overflow');
  // Coordinated radii: both dropdowns use a 10px outer shell and 8px inner controls.
  assert.ok(/\.dsh-powerup-prompt-pop\{[^}]*border-radius:10px/.test(css), 'prompt dropdown shell uses 10px radius');
  assert.ok(/\.dsh-powerup-ws-menu\{[^}]*border-radius:10px/.test(css), 'scope dropdown shell uses 10px radius');
  assert.ok(css.includes('.dsh-powerup-prompt-pop-scope{'), 'the dropdown has scope section headers');
  assert.ok(css.includes('.dsh-powerup-prompt-pop-group{'), 'the dropdown has collapsible group headers');
  assert.ok(css.includes('.dsh-powerup-prompt-pop-group-body{'), 'grouped rows are indented under a boundary rail');
  assert.ok(!css.includes('.dsh-powerup-prompt-pop-ungrouped-label{'), 'the dropdown no longer renders an Ungrouped title');
  assert.ok(/popoverPlacement\(node, 360, 480/.test(source), 'the prompt dropdown grows to a taller max height');
  assert.ok(css.includes('.dsh-powerup-prompt-card.drop-target'), 'drop targets highlight on drag');
  assert.ok(/reorderBefore\(/.test(source), 'dropping on a prompt reorders it within the group');
  assert.ok(/clearDragHighlight/.test(source) && /markDropTarget/.test(source), 'drag hover highlight is applied via DOM classes, not React state (no flicker)');
  assert.ok(!/setDragOver/.test(source), 'no setState on dragover/dragleave that would re-render on every drag event');
  assert.ok(css.includes('.dsh-powerup-prompt-scopes{'), 'the settings page renders scope sections');
  assert.ok(/\.dsh-powerup-group-form \.dsh-powerup-prompt-new\{[^}]*flex:none[^}]*white-space:nowrap/.test(css), 'group form buttons never shrink and overflow their label');
}

// Mask rules: normalization, global storage, regex compilation and application.
{
  const store = update;
  const savedGet = globalThis.localStorage.getItem;
  const savedSet = globalThis.localStorage.setItem;
  globalThis.localStorage.getItem = () => null;
  assert.deepEqual(store.readGlobalMaskRules(), [], 'mask rules default to an empty list');
  const rule = store.normalizeMaskRule({ pattern: '\\[内部\\d+\\]', replacement: '', enabled: true });
  assert.ok(rule.id.length > 0, 'mask rule gets an id');
  assert.equal(rule.scope, 'global', 'mask rule defaults to global scope');
  let storedRules = null;
  globalThis.localStorage.setItem = (key, value) => { assert.equal(key, store.MASK_RULES_KEY); storedRules = value; };
  globalThis.localStorage.getItem = () => storedRules;
  store.writeGlobalMaskRules([rule, { pattern: '(', enabled: true }, { pattern: 'x', enabled: false }]);
  const compiled = store.compileMaskRules(store.readGlobalMaskRules());
  assert.equal(compiled.length, 1, 'invalid regex and disabled rules are skipped');
  assert.equal(store.applyMaskRules('前面[内部123]后面', compiled), '前面后面', 'blank replacement removes the match');
  assert.equal(store.applyMaskRules('没有标记', compiled), '没有标记', 'no match leaves text unchanged');
  const custom = store.compileMaskRules([{ pattern: 'foo', replacement: 'BAR', enabled: true }]);
  assert.equal(store.applyMaskRules('foo foo', custom), 'BAR BAR', 'replacement and global flag work');
  const placeholder = store.compileMaskRules([{ pattern: 'foo', replacement: store.MASK_PLACEHOLDER, enabled: true }]);
  assert.equal(store.applyMaskRules('a foo b', placeholder), 'a ' + store.MASK_PLACEHOLDER + ' b', 'default placeholder replacement works');
  // Multiline: ^/$ match line boundaries (m) and . crosses newlines (s).
  // Use a non-greedy body so ^/$ anchor to one line rather than swallowing all.
  const multiline = store.compileMaskRules([{ pattern: '^内部.*?$', replacement: 'X', enabled: true }]);
  assert.equal(store.applyMaskRules('甲\n内部秘密\n乙', multiline), '甲\nX\n乙', '^/$ match each line with the m flag');
  const dotAll = store.compileMaskRules([{ pattern: '开始.*?结束', replacement: 'X', enabled: true }]);
  assert.equal(store.applyMaskRules('开始\n跨行\n结束', dotAll), 'X', '. matches newlines with the s flag');
  // Plain-text mode: regex metacharacters are matched literally.
  const literal = store.compileMaskRules([{ pattern: 'a.b[1]', replacement: 'LIT', enabled: true, regex: false }]);
  assert.equal(store.applyMaskRules('x a.b[1] y aZb1 y', literal), 'x LIT y aZb1 y', 'plain-text rule matches literally only');
  const regexMode = store.compileMaskRules([{ pattern: 'a.b[1]', replacement: 'LIT', enabled: true, regex: true }]);
  assert.equal(store.applyMaskRules('x a.b[1] y', regexMode), 'x a.b[1] y', 'regex mode treats the pattern as a regex');
  globalThis.localStorage.getItem = savedGet;
  globalThis.localStorage.setItem = savedSet;
}

// Reply mask core: applies rules only to assistant response rows.
{
  const core = update.createReplyMaskCore({
    isEnabled: () => true,
    rules: () => [{ pattern: '\\[内部[^\\]]*\\]', replacement: '', enabled: true, scope: 'global' }],
  });
  const textNode = { nodeType: 3, nodeValue: '你好 [内部提示] 世界' };
  const body = { querySelector: () => null };
  const doc = globalThis.document;
  globalThis.document = {
    ...doc,
    createTreeWalker: () => ({ nextNode: (() => { let done = false; return () => { if (done) return null; done = true; return textNode; }; })() }),
    querySelectorAll: () => [],
  };
  core.start();
  // Directly exercise the mask on a fake assistant row.
  const row = { getAttribute: (name) => ({ 'data-chat-flow-kind': 'assistant-step', 'data-chat-group-part': 'response' })[name] ?? null, querySelector: () => body };
  core.refreshRules();
  core.maskRow(row);
  assert.equal(textNode.nodeValue, '你好  世界', 'blank replacement removes the match in place');
  // A reasoning row must be left untouched.
  const reasoningText = { nodeType: 3, nodeValue: '[内部提示] 思考' };
  globalThis.document.createTreeWalker = () => ({ nextNode: (() => { let done = false; return () => { if (done) return null; done = true; return reasoningText; }; })() });
  const reasoningRow = { getAttribute: (name) => ({ 'data-chat-flow-kind': 'assistant-step', 'data-chat-group-part': 'reasoning' })[name] ?? null, querySelector: () => body };
  core.maskRow(reasoningRow);
  assert.equal(reasoningText.nodeValue, '[内部提示] 思考', 'reasoning rows are never masked');
  core.stop();
  globalThis.document = doc;
}

// Both install paths use the version in the dialog input, so reinstall and
// downgrade are allowed; only a concrete version enables the action.
assert.equal(update.installVersion({ version: '2.1.0' }), '2.1.0');
assert.equal(update.installVersion({ version: 'v1.2.3' }), '1.2.3');
assert.equal(update.installVersion({ version: '' }), '');
assert.equal(update.installVersion({ version: 'latest' }), '');
assert.equal(update.installVersion({}), '');
// Installing Power-Up itself is allowed: the primary button only needs a
// concrete version, because the work is handed to the Host route, which
// survives this plugin's unload. Only the manual confirmation is hidden.
assert.ok(!/view\.self !== true && quickVersion/u.test(source),
  'the primary install button is not disabled for Power-Up itself');
assert.ok(/const installReady = quickVersion !== ''/u.test(source),
  'the primary install button depends on the version alone');
assert.ok(/if \(typedName === MODULE_ID\)/u.test(source),
  'a typed spec naming Power-Up is handed to the Host instead of remove+install');
assert.ok(/const handOverSelfUpdate = async/u.test(source),
  'both self-install paths share one hand-over helper');
const usedUpdateKeys = new Set([...source.matchAll(/t\('(update\.[A-Za-z.]+)'/gu)].map((match) => match[1]));
for (const key of usedUpdateKeys) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}
const usedRestartKeys = new Set([...source.matchAll(/t\('(restart\.[A-Za-z.]+)'/gu)].map((match) => match[1]));
for (const key of usedRestartKeys) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}
for (const key of [
  'page.oneClickTitle', 'page.oneClickDesc', 'page.oneClickEnable', 'page.oneClickEnableHint',
  'page.oneClickRestart', 'page.oneClickRestartHint',
  'update.doneAutoClose', 'update.oneClickNoVersion',
  'update.oneClickEnableFailed', 'update.oneClickSkippedEnable', 'update.on', 'update.off',
  'update.installNow', 'update.askInstall', 'update.askHint', 'update.autoHint',
  'update.modeTitle', 'update.modeEnableLabel', 'update.modeRestartLabel',
  'update.modeNone', 'update.modeRestart', 'update.modeEnable', 'update.modeBoth',
  'update.modeRemembered', 'update.specVersionsHint', 'update.specUseLatest',
  'action.stepRef', 'action.stepRefHint', 'menu.stepRef', 'menu.noStepRef', 'toast.stepRefCopied',
]) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}
assert.deepEqual(
  update.sortVersions(['1.0.0', '1.10.0', '1.2.0', '1.2.0-beta.1', '1.2.0-beta.2', 'not-a-version']),
  ['1.10.0', '1.2.0', '1.2.0-beta.2', '1.2.0-beta.1', '1.0.0', 'not-a-version'],
);
assert.equal(update.versionTagKind('1.0.0', '1.0.0', '1.0.0'), 'current-latest', 'one combined tag when current is latest');
assert.equal(update.versionTagKind('1.0.0', '1.0.0', '2.0.0'), 'current');
assert.equal(update.versionTagKind('2.0.0', '1.0.0', '2.0.0'), 'latest');
assert.equal(update.versionTagKind('1.5.0', '1.0.0', '2.0.0'), null);

const belowAnchor = { getBoundingClientRect: () => ({ left: 100, top: 300, bottom: 338, width: 300, height: 38 }) };
const below = update.popoverPlacement(belowAnchor, 280, 260);
assert.equal(below.left, 100);
assert.equal(below.width, 300);
assert.equal(below.top, 344, 'panel sits 6px below the anchor');
assert.ok(below.maxHeight >= 120);
const aboveAnchor = { getBoundingClientRect: () => ({ left: 100, top: 800, bottom: 838, width: 300, height: 38 }) };
const above = update.popoverPlacement(aboveAnchor, 280, 260);
assert.equal(above.top, undefined, 'panel flips above near the viewport bottom');
assert.ok(above.bottom > 0);
// The composer prompt picker forces upward expansion even with room below.
const forcedUp = update.popoverPlacement(belowAnchor, 280, 260, { preferUp: true });
assert.equal(forcedUp.top, undefined, 'preferUp opens the panel upward');
assert.ok(forcedUp.bottom > 0);
assert.equal(update.normalizeRegistry('https://registry.example.com'), 'https://registry.example.com/');
assert.equal(update.registryHost('https://registry.npmmirror.com/'), 'registry.npmmirror.com');

const registryChoices = update.buildRegistryChoices(
  { registry: null, fallbackRegistries: ['https://registry.npmmirror.com/'], resolved: 'https://registry.npmjs.org/' },
  { kind: 'custom', url: 'https://npm.example.com' },
  null,
  translate,
);
assert.equal(registryChoices.length, 3);
assert.equal(registryChoices[0].value, null);
assert.equal(registryChoices[1].label, 'Mainland China mirror');
assert.equal(registryChoices[2].hint, 'npm.example.com');
const picked = update.pickRegistryChoice(registryChoices, { kind: 'custom', url: 'https://npm.example.com/' }, null);
assert.equal(picked.key, 'https://npm.example.com/');
assert.equal(update.lookupRegistries(registryChoices, registryChoices[1]).length, 3);

const starredDefault = { key: 'default', value: null, url: 'https://registry.npmjs.org/', label: 'Default registry', hint: 'registry.npmjs.org' };
const starredChoices = update.buildRegistryChoices(
  { registry: null, fallbackRegistries: ['https://registry.npmmirror.com/'], resolved: 'https://registry.npmjs.org/' },
  { kind: 'custom', url: 'https://npm.example.com' },
  starredDefault,
  translate,
);
const starredPick = update.pickRegistryChoice(starredChoices, { kind: 'custom', url: 'https://npm.example.com/' }, starredDefault);
assert.equal(starredPick.value, null, 'the starred default wins over the Add dialog memory');
assert.equal(update.matchStoredChoice(starredChoices, starredDefault)?.key, 'default');

globalThis.localStorage.getItem = () => '{"kind":"offered","registry":null}';
assert.deepEqual(update.readRememberedRegistry(), { kind: 'offered', registry: null });
globalThis.localStorage.getItem = () => JSON.stringify(starredDefault);
assert.deepEqual(update.readDefaultRegistry(), starredDefault);
update.writeDefaultRegistry(starredDefault);
globalThis.localStorage.getItem = () => 'not json';
assert.equal(update.readRememberedRegistry(), null);
assert.equal(update.readDefaultRegistry(), null);
globalThis.localStorage.getItem = () => null;

// Install mode: the dialog's own pair wins over the settings defaults, and it
// survives a reopen through localStorage.
assert.deepEqual(
  update.resolveInstallMode({ oneClickEnable: false, oneClickRestart: true }),
  { enable: false, restart: true },
  'with nothing remembered the settings defaults seed the mode',
);
const savedModeSet = globalThis.localStorage.setItem;
let storedMode = null;
globalThis.localStorage.setItem = (key, value) => { storedMode = [key, value]; };
update.writeInstallMode({ enable: false, restart: true });
assert.equal(storedMode[0], 'dsh-powerup:install-mode:v1');
globalThis.localStorage.setItem = savedModeSet;
globalThis.localStorage.getItem = () => JSON.stringify({ enable: false, restart: true });
assert.deepEqual(update.resolveInstallMode({ oneClickEnable: true, oneClickRestart: true }), { enable: false, restart: true }, 'the remembered pair beats the defaults');
assert.deepEqual(update.readInstallMode(), { enable: false, restart: true });
globalThis.localStorage.getItem = () => JSON.stringify({ enable: true, restart: false });
assert.deepEqual(update.readInstallMode(), { enable: true, restart: false }, 'the two halves are independent');
globalThis.localStorage.getItem = () => 'not json';
assert.equal(update.readInstallMode(), null);
globalThis.localStorage.getItem = () => null;

const originalFetch = globalThis.fetch;
let requestedUrl = null;
globalThis.fetch = async (url) => {
  requestedUrl = String(url);
  return {
    ok: true,
    async json() {
      return { versions: { '1.0.0': {}, '2.0.0': {} }, 'dist-tags': { latest: '2.0.0' } };
    },
  };
};
const fetchedVersions = await update.fetchRegistryVersions('https://registry.npmmirror.com', '@acme/widget', undefined);
assert.equal(requestedUrl, 'https://registry.npmmirror.com/@acme/widget');
assert.deepEqual(fetchedVersions.versions, ['2.0.0', '1.0.0']);
assert.equal(fetchedVersions.latest, '2.0.0');
globalThis.fetch = originalFetch;

assert.equal(update.packageDisplayTitle({ name: 'x', meta: { title: 'Widget' } }), 'Widget');
assert.equal(update.packageDisplayTitle({ name: '@acme/x' }), '@acme/x');
assert.equal(update.packageBaseName('@restregular/dsh-visual-browser'), 'dsh-visual-browser');
assert.equal(update.packageBaseName('dsh-disk-cleaner'), 'dsh-disk-cleaner');
assert.equal(update.packageShortName('@restregular/dsh-pocket'), 'pocket');
assert.equal(update.packageShortName('dsh-versions'), 'versions');

// Tile -> bundle matching drives a remove-then-reinstall of the matched
// package, so it is pinned as a pure function: the panel id (`sidebar.
// panellist` registration) is the stable identifier and wins over the label,
// which is locale copy. A tier answers only on a single candidate; several or
// none fall back to the generic install card.
const tileBundles = [
  { name: '@restregular/dsh-visual-browser', installed: true, meta: { title: { zh: '可视化浏览器', en: 'Visual Browser' } } },
  { name: '@restregular/dsh-versions', installed: true, meta: { title: { zh: '版本历史' } } },
  { name: 'dsh-disk-cleaner', installed: true, meta: { title: { zh: '磁盘清理' } } },
  { name: '@restregular/dsh-memory', installed: true, meta: { title: { zh: '记忆' } } },
  { name: '@restregular/dsh-powerup', installed: true, meta: { title: { zh: '能力增强' } } },
];
const tileName = (target, list = tileBundles) => update.matchTileBundle(list, target)?.name;
assert.equal(
  tileName({ label: '浏览器总览', key: '@restregular/dsh-visual-browser' }),
  '@restregular/dsh-visual-browser',
  'a panel id written as the full package name matches (the label never would)',
);
assert.equal(tileName({ label: '版本历史', key: 'versions' }), '@restregular/dsh-versions', 'a short id matches the package without its scope and dsh- prefix');
assert.equal(tileName({ label: '磁盘清理', key: 'dsh-disk-cleaner' }), 'dsh-disk-cleaner', 'a bare package-name id matches');
assert.equal(tileName({ label: '记忆', key: 'memory' }), '@restregular/dsh-memory', 'memory registers as `memory`');
assert.equal(tileName({ label: '能力增强', key: 'powerup' }), '@restregular/dsh-powerup');
assert.equal(tileName({ label: '不存在的标签', key: 'nope' }), undefined, 'no structural match falls back to the generic card');
assert.equal(tileName({ label: '可视化浏览器', key: '@restregular/dsh-visual-browser' }), '@restregular/dsh-visual-browser', 'the key outranks a mismatched label');
// A folder tile carries no panel id, so its name is the only thing to match on.
assert.equal(tileName({ label: '版本历史', key: '' }), '@restregular/dsh-versions', 'a folder falls back to the display title');
assert.equal(tileName({ label: '记忆', key: '' }), '@restregular/dsh-memory', 'a folder also matches a non-current locale title');
assert.equal(tileName({ label: 'nope', key: '' }), undefined);
assert.equal(update.matchTileBundle(tileBundles, null), undefined, 'no tile at all is not a match');
assert.equal(update.matchTileBundle(null, { key: 'versions' }), undefined, 'an empty bundle list is not a match');
// Several packages can answer the same id (an author shipping both `foo` and
// `@x/foo`); guessing would reinstall the wrong plugin, so it falls back.
const ambiguous = [
  { name: '@x/foo', installed: true },
  { name: 'foo', installed: true },
];
assert.equal(update.matchTileBundle(ambiguous, { label: 'Foo', key: 'foo' }), undefined, 'two candidates at one tier are ambiguous');
assert.equal(
  update.matchTileBundle([{ name: '@x/foo' }, { name: 'foo', installed: true }], { key: 'foo' })?.name,
  'foo',
  'the installed copy wins over a same-named package that is not installed',
);
assert.equal(update.normalizeVersionInput('v1.2.3'), '1.2.3');
assert.equal(update.normalizeVersionInput('1.2.3-beta.1'), '1.2.3-beta.1');
assert.equal(update.normalizeVersionInput('latest'), '');
assert.equal(update.normalizeVersionInput('@acme/x@1.0.0'), '');
assert.equal(update.inspectReason({ problem: 'not-found' }, translate), 'That version is not available from the registry.');
assert.equal(
  update.operationReason({ error: { code: 'management-required' } }, translate),
  'DSH manages this plugin; it cannot be installed here.',
);

// The update removes the old copy first; a later failure must reinstall it.
const restoreCalls = [];
const restoreManager = {
  async installBundle(spec, options) {
    restoreCalls.push({ spec, options });
    return { ok: true, value: { application: 'applied', version: '1.2.3' } };
  },
};
const restored = await update.restorePreviousBundle(
  restoreManager,
  { name: '@acme/dsh-widget', version: '1.2.3', enabled: false, registry: 'https://registry.example.com/' },
  translate,
);
assert.equal(restored.version, '1.2.3');
assert.equal(restored.restartRequired, false);
assert.equal(restoreCalls[0].spec, '@acme/dsh-widget@1.2.3');
assert.equal(restoreCalls[0].options.enabled, false, 'restores the pre-update enabled state');
assert.equal(restoreCalls[0].options.registry, 'https://registry.example.com/');
assert.equal(typeof restoreCalls[0].options.requestId, 'string');

await assert.rejects(
  () => update.restorePreviousBundle(restoreManager, { name: '@acme/dsh-widget', version: '' }, translate),
  /previous version is unknown/u,
  'a missing previous version cannot be rolled back silently',
);
await assert.rejects(
  () => update.restorePreviousBundle({ async installBundle() { return { ok: false, error: { message: 'registry down' } }; } }, { name: '@acme/dsh-widget', version: '1.2.3' }, translate),
  /registry down/u,
);
await assert.rejects(
  () => update.restorePreviousBundle({ async installBundle() { return { ok: true, value: { application: 'failed', error: { code: 'install-failed', diagnostic: 'disk full' } } }; } }, { name: '@acme/dsh-widget', version: '1.2.3' }, translate),
  /disk full/u,
);

// Automatic install mode: after installing, apply the dialog's enable/restart
// pair without any question, and close the completion panel when nothing
// restarts. All four combinations are reachable.
async function modeRun(mode, options = {}) {
  const applied = [];
  const pending = [];
  const calls = [];
  const manager = {
    async setBundleEnabled(name, enabled) {
      calls.push(['enable', name, enabled]);
      if (options.enableError !== undefined) return { ok: false, error: { message: options.enableError } };
      return { ok: true, value: options.enableResult ?? { application: 'applied' } };
    },
  };
  await update.runInstallMode({
    manager,
    name: '@acme/dsh-widget',
    installedVersion: '1.3.0',
    restartRequired: options.restartRequired === true,
    mode,
    apply: (delta) => applied.push(delta),
    isCurrent: () => options.current ?? true,
    recordPending: (entry) => pending.push(entry),
    readRestartCapability: async () => options.capability ?? { supported: true, reason: '' },
    requestRestart: async () => {
      calls.push(['restart']);
      if (options.restartError !== undefined) throw new Error(options.restartError);
    },
    t: translate,
  });
  return { applied, pending, calls };
}

// Combination 1: enable + restart, with a restart the Host asks for.
const bothRun = await modeRun({ enable: true, restart: true }, { restartRequired: true });
assert.deepEqual(bothRun.calls, [['enable', '@acme/dsh-widget', true], ['restart']], 'enable+restart enables then restarts');
assert.equal(bothRun.applied.at(-1).phase, 'restarting', 'the panel shows the restart, not a question');

// Combination 2: enable only.
const enableOnlyRun = await modeRun({ enable: true, restart: false }, { restartRequired: true });
assert.deepEqual(enableOnlyRun.calls, [['enable', '@acme/dsh-widget', true]], 'enable-only enables but never restarts');
assert.equal(enableOnlyRun.applied.at(-1).restartSkipped, true);
assert.equal(enableOnlyRun.applied.at(-1).autoClose, true);

// Combination 3: restart only, without enabling.
const restartOnlyRun = await modeRun({ enable: false, restart: true }, { restartRequired: true });
assert.deepEqual(restartOnlyRun.calls, [['restart']], 'restart-only restarts without enabling');
assert.deepEqual(restartOnlyRun.pending, [{ name: '@acme/dsh-widget', version: '1.3.0', reason: '' }], 'the restart-only path still marks the card');
assert.equal(restartOnlyRun.applied.at(-1).phase, 'restarting');
const restartOnlyIdleRun = await modeRun({ enable: false, restart: true });
assert.deepEqual(restartOnlyIdleRun.calls, [], 'restart-only skips a restart nothing needs');
assert.equal(restartOnlyIdleRun.applied.at(-1).skippedEnable, true);
assert.equal(restartOnlyIdleRun.applied.at(-1).autoClose, true);

// Combination 4: neither.
const noneRun = await modeRun({ enable: false, restart: false });
assert.deepEqual(noneRun.calls, [], 'install-only neither enables nor restarts');
assert.equal(noneRun.applied.at(-1).enabled, false);
assert.equal(noneRun.applied.at(-1).skippedEnable, true);
assert.equal(noneRun.applied.at(-1).autoClose, true, 'a completion panel that does not restart closes itself');

// A restart the Host applies in place is skipped even when the mode asks for it.
const inPlaceRun = await modeRun({ enable: true, restart: true });
assert.deepEqual(inPlaceRun.calls, [['enable', '@acme/dsh-widget', true]], 'no restart when the Host applied in place');
assert.equal(inPlaceRun.applied.at(-1).restartSkipped, true);
assert.equal(inPlaceRun.applied.at(-1).autoClose, true);

const unsupportedRun = await modeRun(
  { enable: true, restart: true },
  { restartRequired: true, capability: { supported: false, reason: 'dsh web owns the process' } },
);
assert.equal(unsupportedRun.applied.at(-1).restartUnsupported, 'dsh web owns the process');
assert.equal(unsupportedRun.applied.at(-1).autoClose, true);

const enableFailRun = await modeRun({ enable: true, restart: true }, { restartRequired: true, enableError: 'plugin manager busy' });
assert.equal(enableFailRun.applied.at(-1).enableError, 'plugin manager busy');
assert.equal(enableFailRun.applied.at(-1).autoClose, false, 'an enable failure stays on screen');
assert.deepEqual(enableFailRun.calls, [['enable', '@acme/dsh-widget', true]], 'a failed enable never restarts');

const restartFailRun = await modeRun({ enable: true, restart: true }, { restartRequired: true, restartError: 'restart refused' });
assert.equal(restartFailRun.applied.at(-1).restartError, 'restart refused');
assert.equal(restartFailRun.applied.at(-1).autoClose, false, 'a restart failure stays on screen');

const pendingRun = await modeRun(
  { enable: true, restart: false },
  { enableResult: { application: 'restart-required', restartReason: 'new bundle files' } },
);
assert.deepEqual(pendingRun.pending, [{ name: '@acme/dsh-widget', version: '1.3.0', reason: 'new bundle files' }], 'restart-required keeps the card marker');

const staleRun = await modeRun({ enable: true, restart: true }, { restartRequired: true, current: false });
assert.deepEqual(staleRun.calls, [['enable', '@acme/dsh-widget', true]], 'a dialog replaced mid-flight stops before restarting');
assert.equal(staleRun.applied.some((delta) => delta.phase === 'restarting'), false);

resetHooks();
assert.equal(update.PluginUpdateOverlay({ manager: pluginManager, remote, ctx }), null, 'update overlay is inert until opened');

// ---------------------------------------------------------------------------
// Background-job stop reason
// ---------------------------------------------------------------------------
resetHooks();
assert.equal(update.JobStopOverlay({ jobs: fakeJobs, ctx }), null, 'stop overlay is inert until a stop button is pressed');

const labelNode = { textContent: 'sleep 600', getAttribute: (name) => name === 'title' ? 'sleep 600' : null };
const stopButton = {
  getAttribute: (name) => name === 'aria-label' ? '停止任务 sleep 600' : null,
  closest: (selector) => selector === 'li' ? { querySelectorAll: () => [labelNode, stopButton] } : null,
};
assert.equal(update.stopButtonLabel(stopButton), 'sleep 600', 'row label comes from the DOM, not the localized aria-label');
for (const key of ['page.jobStopTitle', 'page.jobStopDesc', 'page.jobStopHow', 'jobStop.title', 'jobStop.subtitle', 'jobStop.close', 'jobStop.reasonLabel', 'jobStop.reasonPlaceholder', 'jobStop.reasonNote', 'jobStop.cancel', 'jobStop.confirm', 'jobStop.stopping', 'jobStop.failed']) {
  assert.ok(DICT.zh[key] !== undefined, `zh dictionary has ${key}`);
  assert.ok(DICT.en[key] !== undefined, `en dictionary has ${key}`);
}

const originalQuerySelectorAll = document.querySelectorAll;
document.querySelectorAll = () => [stopButton];
const resolvedStop = update.resolveStopTarget(fakeJobs, stopButton, 'session-1');
document.querySelectorAll = originalQuerySelectorAll;
assert.equal(resolvedStop?.sessionId, 'session-1');
assert.equal(resolvedStop?.job.id, 'bash-live', 'the first stop button maps to the first running row');
assert.equal(update.resolveStopTarget(fakeJobs, stopButton, 'session-1'), undefined, 'unresolvable DOM leaves the host flow alone');
assert.equal(update.resolveStopTarget({ state: { getSnapshot: () => ({ rows: { 'session-1': [] } }) } }, stopButton, 'session-1'), undefined);

// The stop panel is portaled to the document body, so a slot's stacking
// context cannot cap it under the host jobs menu (which is itself a body portal
// at z-index 100).
const portaled = update.renderInBody('panel');
assert.deepEqual(portaled, { portal: 'panel', container: document.body }, 'floating panels render through the body portal');
assert.equal(portalCalls.at(-1), document.body, 'the portal target is document.body');

// The DOM injection: one icon button in the card's action area, idempotent,
// and clicking it opens that package. React owns these nodes, so the helper is
// re-run by the observer; a second run must not duplicate the button.
class FakeElement {
  constructor(tag) {
    this.tag = tag;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.parent = null;
    this.title = '';
    this.className = '';
    this.innerHTML = '';
    this.textContent = '';
    this.isConnected = true;
  }

  appendChild(child) {
    child.parent = this;
    child.isConnected = true;
    this.children.push(child);
    return child;
  }

  insertBefore(child, reference) {
    child.parent = this;
    child.isConnected = true;
    const index = reference === null ? -1 : this.children.indexOf(reference);
    this.children.splice(index < 0 ? this.children.length : index, 0, child);
    return child;
  }

  remove() {
    this.isConnected = false;
    if (this.parent !== null) {
      const index = this.parent.children.indexOf(this);
      if (index >= 0) this.parent.children.splice(index, 1);
      this.parent = null;
    }
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
  }

  addEventListener(type, listener) {
    this.listeners[type] = listener;
  }

  click() {
    this.listeners.click?.({ preventDefault() {}, stopPropagation() {} });
  }

  get firstElementChild() {
    return this.children[0] ?? null;
  }

  get lastElementChild() {
    return this.children[this.children.length - 1] ?? null;
  }

  querySelector(selector) {
    const match = /^\[(data-[a-z-]+)\]$/u.exec(selector);
    if (match === null) return null;
    const attribute = match[1];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.getAttribute(attribute) !== null) return child;
        const found = walk(child);
        if (found !== null) return found;
      }
      return null;
    };
    return walk(this);
  }
}

function fakeCard(name) {
  const card = new FakeElement('li');
  card.setAttribute('data-plugin-package', name);
  const head = new FakeElement('div');
  const icon = new FakeElement('span');
  const main = new FakeElement('div');
  const titleRow = new FakeElement('div');
  const end = new FakeElement('div');
  main.appendChild(titleRow);
  head.appendChild(icon);
  head.appendChild(main);
  head.appendChild(end);
  card.appendChild(head);
  return { card, end, titleRow };
}

const firstCard = fakeCard('@acme/dsh-widget');
const cardDocument = {
  querySelectorAll: () => [firstCard.card],
  createElement: (tag) => new FakeElement(tag),
};
const injected = new Set();
const opened = [];
update.ensureUpdateButtons(cardDocument, (name) => opened.push(name), [], translate, injected);
assert.equal(injected.size, 1, 'one update button injected');
const injectedButton = firstCard.end.firstElementChild;
assert.equal(injectedButton.getAttribute('data-dsh-powerup-update'), '');
assert.equal(injectedButton.className, 'dsh-powerup-update-button');
assert.equal(injectedButton.title, 'Install · @acme/dsh-widget');
injectedButton.click();
assert.deepEqual(opened, ['@acme/dsh-widget'], 'click opens that package');
update.ensureUpdateButtons(cardDocument, () => {}, [], translate, injected);
assert.equal(firstCard.end.children.length, 1, 'injection is idempotent');

update.ensureUpdateButtons(cardDocument, () => {}, ['@acme/dsh-widget'], translate, injected);
const restartTag = firstCard.titleRow.querySelector('[data-dsh-powerup-restart-tag]');
assert.equal(restartTag?.textContent, 'Restart needed', 'pending card carries a restart tag');
update.ensureUpdateButtons(cardDocument, () => {}, [], translate, injected);
assert.equal(firstCard.titleRow.querySelector('[data-dsh-powerup-restart-tag]'), null, 'tag clears when the plugin is no longer pending');

const selfCard = fakeCard('@restregular/dsh-powerup');
const selfDocument = {
  querySelectorAll: () => [selfCard.card],
  createElement: (tag) => new FakeElement(tag),
};
update.ensureUpdateButtons(selfDocument, () => {}, [], translate, new Set());
assert.equal(selfCard.end.firstElementChild.title, 'Install · @restregular/dsh-powerup', 'self install uses the normal entry');

const group = new FakeElement('section');
group.setAttribute('data-plugin-group', 'bundles');
const groupHead = new FakeElement('div');
group.appendChild(groupHead);
const groupDocument = {
  querySelector: (selector) => selector === '[data-plugin-group="bundles"]' ? group : group.querySelector(selector),
  querySelectorAll: () => [],
  createElement: (tag) => new FakeElement(tag),
};
let restartClicks = 0;
update.ensureRestartBar(groupDocument, 2, () => { restartClicks += 1; }, translateParams);
const restartBar = group.querySelector('[data-dsh-powerup-restart-bar]');
assert.ok(restartBar, 'restart bar injected beside the group heading');
assert.equal(restartBar.firstElementChild.textContent, '2 plugins need a restart');
assert.equal(restartBar.lastElementChild.textContent, 'Restart DSH');
restartBar.lastElementChild.click();
assert.equal(restartClicks, 1, 'restart bar button opens the confirmation');
update.ensureRestartBar(groupDocument, 0, () => {}, translateParams);
const idleBar = group.querySelector('[data-dsh-powerup-restart-bar]');
assert.ok(idleBar, 'restart bar stays visible with no pending plugins');
assert.equal(idleBar.firstElementChild.textContent, 'No plugins need a restart');
assert.equal(idleBar.lastElementChild.textContent, 'Restart DSH');

// ---------------------------------------------------------------------------
// Host half: restart capability route
// ---------------------------------------------------------------------------
const host = await import(new URL('../index.js', import.meta.url).href);
assert.equal(host.__test.isLoopback({ socket: { remoteAddress: '127.0.0.1' } }), true);
assert.equal(host.__test.isLoopback({ socket: { remoteAddress: '10.0.0.9' } }), false);
assert.equal(host.__test.sameOrigin({ headers: { origin: 'http://127.0.0.1:1', host: '127.0.0.1:1' } }), true);
assert.equal(host.__test.sameOrigin({ headers: { origin: 'http://evil.test', host: '127.0.0.1:1' } }), false);
assert.equal(host.__test.sameOrigin({ headers: {} }), true);

function fakeResponse() {
  return {
    status: 0,
    body: '',
    headersSent: false,
    writeHead(status) { this.status = status; this.headersSent = true; },
    end(body) { this.body = String(body ?? ''); },
  };
}

const statusResponse = fakeResponse();
await host.__test.handle({
  method: 'GET',
  url: '/dsh-powerup/api/restart',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, statusResponse);
const statusBody = JSON.parse(statusResponse.body);
assert.equal(statusBody.ok, true);
assert.equal(statusBody.supported, false, 'plain Node is not the Electron desktop host');
assert.equal(typeof statusBody.reason, 'string');

const selfGetResponse = fakeResponse();
await host.__test.handle({
  method: 'GET',
  url: '/dsh-powerup/api/self-update',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, selfGetResponse);
assert.equal(selfGetResponse.status, 405, 'self-update only accepts POST');

const auditResponse = fakeResponse();
await host.__test.handle({
  method: 'GET',
  url: '/dsh-powerup/api/audit',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, auditResponse, { get: () => ({ async listBundles() { return []; } }) });
assert.equal(auditResponse.status, 200);
assert.deepEqual(JSON.parse(auditResponse.body).entries, []);

const restartResponse = fakeResponse();
await host.__test.handle({
  method: 'POST',
  url: '/dsh-powerup/api/restart',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, restartResponse);
assert.equal(restartResponse.status, 409);
assert.equal(JSON.parse(restartResponse.body).code, 'restart-unsupported');

// ---------------------------------------------------------------------------
// Host half: stop a background job with an optional reason
// ---------------------------------------------------------------------------
function fakeJsonRequest(url, payload) {
  return {
    method: 'POST',
    url,
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify(payload));
    },
  };
}

// The quick-replies switch route: the Client POSTs set-enabled when the
// settings toggle changes, and GET reads it back.
const enabledGet = fakeResponse();
await host.__test.handle({
  method: 'GET',
  url: '/dsh-powerup/api/quick-replies',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, enabledGet);
assert.equal(JSON.parse(enabledGet.body).enabled, host.__test.getQuickRepliesEnabled());
const enabledOff = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/quick-replies', { action: 'set-enabled', enabled: false }),
  enabledOff,
);
assert.deepEqual(JSON.parse(enabledOff.body), { ok: true, enabled: false });
assert.equal(host.__test.getQuickRepliesEnabled(), false);
const enabledBack = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/quick-replies', { action: 'set-enabled', enabled: true }),
  enabledBack,
);
assert.equal(JSON.parse(enabledBack.body).enabled, true);
// The retired mode action is rejected instead of silently accepted.
const modeGone = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/quick-replies', { action: 'set-mode', mode: 'text' }),
  modeGone,
);
assert.equal(modeGone.status, 400, 'the retired trigger-mode action is refused');
assert.equal(JSON.parse(modeGone.body).ok, false);

// The shared settings document: one file the desktop app and every browser
// read, so a switch flipped in one place is not lost in another. The route is
// exercised against a throwaway DSH_HOME so the real profile is untouched.
{
  const savedHome = process.env.DSH_HOME;
  const home = mkdtempSync(path.join(tmpdir(), 'powerup-settings-'));
  process.env.DSH_HOME = home;
  try {
    const fresh = fakeResponse();
    await host.__test.handle({
      method: 'GET', url: '/dsh-powerup/api/settings', headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    }, fresh);
    assert.equal(fresh.status, 200);
    const freshBody = JSON.parse(fresh.body);
    assert.equal(freshBody.ok, true);
    assert.equal(freshBody.stored, false, 'a fresh profile reports nothing stored, so a client knows to seed it');
    assert.equal(freshBody.settings.quickReplies, true, 'the defaults come back complete');
    assert.equal('quickRepliesMode' in freshBody.settings, false, 'the retired trigger mode is gone from the document');

    const saved = fakeResponse();
    await host.__test.handle(
      fakeJsonRequest('/dsh-powerup/api/settings', { settings: { quickReplies: false, dualSend: true } }),
      saved,
    );
    assert.equal(saved.status, 200);
    const savedBody = JSON.parse(saved.body);
    assert.equal(savedBody.ok, true);
    assert.equal(savedBody.settings.quickReplies, false);
    assert.equal(savedBody.settings.dualSend, true);
    // The Host keeps its own quick-reply registration in step with the document.
    assert.equal(host.__test.getQuickRepliesEnabled(), false, 'the Host follows the stored switch');

    // Another browser (or a restart) reads the same values back.
    const reread = fakeResponse();
    await host.__test.handle({
      method: 'GET', url: '/dsh-powerup/api/settings', headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    }, reread);
    const rereadBody = JSON.parse(reread.body);
    assert.equal(rereadBody.stored, true);
    assert.equal(rereadBody.settings.quickReplies, false, 'the switch survives a fresh read');
    assert.equal(rereadBody.settings.dualSend, true);
    assert.equal(rereadBody.settings.taskProgress, true, 'a patch merges instead of replacing');
    assert.ok(existsSync(path.join(home, 'dsh-powerup', 'settings.json')), 'the document lives in the central store');

    const wrongMethod = fakeResponse();
    await host.__test.handle({
      method: 'PUT', url: '/dsh-powerup/api/settings', headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    }, wrongMethod);
    assert.equal(wrongMethod.status, 405, 'only GET and POST are accepted');

    // Restore the Host's in-memory switch so later assertions see the default.
    await host.__test.handle(
      fakeJsonRequest('/dsh-powerup/api/settings', { quickReplies: true }),
      fakeResponse(),
    );
    assert.equal(host.__test.getQuickRepliesEnabled(), true);
  } finally {
    if (savedHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHome;
    rmSync(home, { recursive: true, force: true });
  }
}

const killCalls = [];
const killJobs = {
  kill(jobId, sessionId, reason) {
    killCalls.push({ jobId, sessionId, reason });
    return 'requested';
  },
};
const killResponse = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/job-kill', { jobId: 'bash-1', sessionId: 'session-1', reason: '  改方案\n了  ' }),
  killResponse,
  { get: (name) => name === 'jobs' ? killJobs : undefined },
);
assert.equal(killResponse.status, 200);
assert.deepEqual(JSON.parse(killResponse.body), { ok: true, outcome: 'requested' });
assert.deepEqual(killCalls, [
  { jobId: 'bash-1', sessionId: 'session-1', reason: 'cancelled by the user: 改方案 了' },
], 'the typed reason is appended to the core phrase and stays one line');

const blankKillResponse = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/job-kill', { jobId: 'bash-2', sessionId: 'session-1', reason: '   ' }),
  blankKillResponse,
  { get: (name) => name === 'jobs' ? killJobs : undefined },
);
assert.equal(JSON.parse(blankKillResponse.body).ok, true);
assert.equal(killCalls[1].reason, 'cancelled by the user', 'an empty reason keeps the host behavior');

const invalidKillResponse = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/job-kill', { jobId: '', sessionId: 'session-1' }),
  invalidKillResponse,
  { get: () => undefined },
);
assert.equal(invalidKillResponse.status, 400);
assert.equal(JSON.parse(invalidKillResponse.body).code, 'invalid-request');

const unavailableKillResponse = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/job-kill', { jobId: 'bash-1', sessionId: 'session-1' }),
  unavailableKillResponse,
  { get: () => undefined },
);
assert.equal(unavailableKillResponse.status, 503);
assert.equal(JSON.parse(unavailableKillResponse.body).code, 'jobs-unavailable');

const getKillResponse = fakeResponse();
await host.__test.handle({
  method: 'GET',
  url: '/dsh-powerup/api/job-kill',
  headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, getKillResponse, { get: () => undefined });
assert.equal(getKillResponse.status, 405, 'job-kill only accepts POST');

const failedKillResponse = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/job-kill', { jobId: 'missing', sessionId: 'session-1' }),
  failedKillResponse,
  { get: () => ({ kill() { throw new Error('job not visible to session'); } }) },
);
assert.equal(failedKillResponse.status, 404);
assert.equal(JSON.parse(failedKillResponse.body).code, 'kill-failed');

// ---------------------------------------------------------------------------
// Host half: task-aware restart / close gate and forced resume
// ---------------------------------------------------------------------------
const runningAgents = {
  list() {
    return [
      { id: 'session-running', status: 'running', session: { titleText: 'Build feature', title: () => 'legacy' }, cancel: () => {} },
      { id: 'session-idle', status: 'idle', session: { title: () => 'idle' }, cancel: () => {} },
    ];
  },
};
const sessionTitles = {
  get(session) { return { title: session?.titleText ?? 'plain' }; },
};
const ctxWithTasks = {
  get: (name) => name === 'agents' ? runningAgents : name === 'sessionTitle' ? sessionTitles : undefined,
};

const gatedGet = fakeResponse();
await host.__test.handle({
  method: 'GET', url: '/dsh-powerup/api/restart', headers: {},
  socket: { remoteAddress: '127.0.0.1' },
}, gatedGet, ctxWithTasks);
const gatedGetBody = JSON.parse(gatedGet.body);
assert.equal(gatedGetBody.hasRunningTasks, true);
assert.deepEqual(gatedGetBody.runningTasks.map((task) => task.id), ['session-running']);
assert.equal(gatedGetBody.runningTasks[0].title, 'Build feature', 'task title comes from sessionTitle service');

const gatedPost = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/restart', { action: 'restart' }),
  gatedPost,
  ctxWithTasks,
);
assert.equal(gatedPost.status, 409);
assert.equal(JSON.parse(gatedPost.body).code, 'tasks-running', 'normal restart refuses unfinished tasks');

let cancelled = 0;
const forceAgents = {
  list() {
    return [{ id: 'session-running', status: 'running', session: { title: () => 'build' }, cancel: () => { cancelled += 1; } }];
  },
};
const forcedPost = fakeResponse();
await host.__test.handle(
  fakeJsonRequest('/dsh-powerup/api/close', { action: 'close', force: true, resume: true, resumePrompt: '  继续任务  ' }),
  forcedPost,
  { get: (name) => name === 'agents' ? forceAgents : undefined },
);
const forcedBody = JSON.parse(forcedPost.body);
assert.equal(forcedBody.ok, false, 'plain Node cannot schedule a shutdown');
assert.equal(forcedBody.code, 'shutdown-unsupported');
assert.equal(cancelled, 1, 'forced action cancels the running agent before the runtime guard');

// Progress requirements / history / direct-ask routes.
{
  const { storePath, PROGRESS_REQUIREMENTS_FILE, PROGRESS_HISTORY_FILE, readJsonObject } = host.__test;
  assert.ok(storePath(PROGRESS_REQUIREMENTS_FILE).endsWith('progress-requirements.json'));
  assert.ok(storePath(PROGRESS_HISTORY_FILE).endsWith('progress-history.json'));
  assert.deepEqual(readJsonObject(storePath(PROGRESS_HISTORY_FILE + '.missing')), {});

  // GET requirements on an absent file returns an empty object.
  const reqGet = fakeResponse();
  await host.__test.handle({
    method: 'GET', url: '/dsh-powerup/api/progress-requirements', headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, reqGet, { get: () => undefined });
  assert.equal(reqGet.status, 200);
  assert.equal(JSON.parse(reqGet.body).ok, true);

  // direct-ask with no llm service reports unavailable.
  const askNoLlm = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask', { question: 'hi' }),
    askNoLlm,
    { get: () => undefined },
  );
  assert.equal(askNoLlm.status, 503);
  assert.equal(JSON.parse(askNoLlm.body).code, 'llm-unavailable');

  // direct-ask with an empty question is rejected before any model call.
  const askEmpty = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask', { question: '   ' }),
    askEmpty,
    { get: () => undefined },
  );
  assert.equal(askEmpty.status, 400);
  assert.equal(JSON.parse(askEmpty.body).code, 'invalid-request');

  // A session's open conversation is stored in the workspace that owns it; a
  // session no workspace claims (and every archive write) stays central, so a
  // reload, another browser and a profile move all still find it.
  assert.ok(storePath(host.__test.DIRECT_ASK_HISTORY_FILE_NAME).endsWith('direct-ask-history.json'));
  const historyGet = fakeResponse();
  await host.__test.handle({
    method: 'GET', url: '/dsh-powerup/api/direct-ask-history', headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, historyGet, { get: () => undefined });
  assert.equal(historyGet.status, 200);
  const historyBody = JSON.parse(historyGet.body);
  assert.equal(historyBody.ok, true);
  assert.equal(typeof historyBody.current, 'object', 'the route reports the open conversation per session');
  assert.ok(Array.isArray(historyBody.conversations), 'the route reports the archive');
  const historyNoSession = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask-history', { current: null }),
    historyNoSession,
    { get: () => undefined },
  );
  assert.equal(historyNoSession.status, 400, 'a save without a session id is rejected');
  assert.equal(JSON.parse(historyNoSession.body).code, 'invalid-request');
  // An archive-only write (the legacy browser migration) carries no session id.
  const historyArchiveOnly = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask-history', { conversations: [] }),
    historyArchiveOnly,
    { get: () => undefined },
  );
  assert.equal(historyArchiveOnly.status, 200, 'an archive-only save needs no session id');
  assert.equal(JSON.parse(historyArchiveOnly.body).ok, true);
  const historyGetMethod = fakeResponse();
  await host.__test.handle({
    method: 'PUT', url: '/dsh-powerup/api/direct-ask-history', headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, historyGetMethod, { get: () => undefined });
  assert.equal(historyGetMethod.status, 405, 'only GET and POST are accepted');

  // The two caps travel with the request and the Host clamps them, so a
  // hand-crafted value can never ask for an unbounded document.
  const historyTuned = fakeResponse();
  await host.__test.handle({
    method: 'GET', url: '/dsh-powerup/api/direct-ask-history?conversations=7&turns=9', headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, historyTuned, { get: () => undefined });
  assert.deepEqual(JSON.parse(historyTuned.body).limits, { conversations: 7, turns: 9 }, 'the caps are echoed back');
  const historyClamped = fakeResponse();
  await host.__test.handle({
    method: 'GET', url: '/dsh-powerup/api/direct-ask-history?conversations=0&turns=999999', headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, historyClamped, { get: () => undefined });
  assert.deepEqual(JSON.parse(historyClamped.body).limits, { conversations: 1, turns: 2000 },
    'an out-of-range cap is clamped on the Host');
  const historyTunedSave = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask-history', {
      sessionId: 'session-tuned',
      conversationsLimit: 5,
      turnsLimit: 6,
      current: { id: 'c-t', turns: Array.from({ length: 10 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` })) },
    }),
    historyTunedSave,
    { get: () => undefined },
  );
  const tunedBody = JSON.parse(historyTunedSave.body);
  assert.deepEqual(tunedBody.limits, { conversations: 5, turns: 6 }, 'a POST carries its own caps');
  assert.equal(tunedBody.current['session-tuned'].turns.length, 6, 'the save trims to the posted turn cap');

  // --- per-workspace storage ------------------------------------------------
  // A session owned by a workspace reads and writes that workspace's own
  // `.dsh/dsh-powerup/direct-ask-history.json`; the archive stays central.
  const workspaceDir = mkdtempSync(path.join(tmpdir(), 'powerup-ws-'));
  const workspaceId = 'ws-test';
  const workspaceCtx = {
    get: (name) => (name === 'workspaceRegistry'
      ? {
        list: () => [{
          id: workspaceId,
          path: workspaceDir,
          title: 'test',
          sessionIds: ['session-in-ws'],
        }],
      }
      : undefined),
  };
  const wsFile = path.join(workspaceDir, '.dsh', 'dsh-powerup', 'direct-ask-history.json');
  assert.equal(
    host.__test.workspaceStorePath(workspaceCtx, 'session-in-ws', host.__test.DIRECT_ASK_HISTORY_FILE_NAME),
    wsFile,
    'a session resolves to its own workspace directory',
  );
  assert.equal(
    host.__test.workspaceStorePath(workspaceCtx, 'session-elsewhere', host.__test.DIRECT_ASK_HISTORY_FILE_NAME),
    storePath(host.__test.DIRECT_ASK_HISTORY_FILE_NAME),
    'a session no workspace owns falls back to the central store',
  );
  const wsSave = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask-history', {
      sessionId: 'session-in-ws',
      current: { id: 'c-ws', title: 'ws chat', turns: [{ question: 'q', answer: 'a' }] },
    }),
    wsSave,
    workspaceCtx,
  );
  assert.equal(wsSave.status, 200);
  assert.ok(existsSync(wsFile), 'the open conversation is written into the workspace');
  assert.equal(JSON.parse(fs.readFileSync(wsFile, 'utf8')).current['session-in-ws'].title, 'ws chat');
  // The data directory carries its own ignore rule: several repositories do not
  // ignore `.dsh/`, and a transcript must never become a commit.
  const wsIgnore = path.join(workspaceDir, '.dsh', 'dsh-powerup', '.gitignore');
  assert.ok(existsSync(wsIgnore), 'the workspace store writes its own .gitignore');
  assert.match(fs.readFileSync(wsIgnore, 'utf8'), /^\*$/mu, 'the ignore rule covers every file in the directory');
  const wsIgnoreBefore = fs.readFileSync(wsIgnore, 'utf8');
  const wsSaveAgain = fakeResponse();
  await host.__test.handle(
    fakeJsonRequest('/dsh-powerup/api/direct-ask-history', {
      sessionId: 'session-in-ws',
      current: { id: 'c-ws', title: 'ws chat 2', turns: [{ question: 'q', answer: 'a' }] },
    }),
    wsSaveAgain,
    workspaceCtx,
  );
  assert.equal(fs.readFileSync(wsIgnore, 'utf8'), wsIgnoreBefore, 'an existing .gitignore is never overwritten');
  // The central file must not gain that session.
  const centralDoc = JSON.parse(fs.readFileSync(storePath(host.__test.DIRECT_ASK_HISTORY_FILE_NAME), 'utf8'));
  assert.equal(centralDoc.current['session-in-ws'], undefined, 'the workspace copy does not leak into the central file');
  // A GET for that session reads it back from the workspace, not from central.
  const wsGet = fakeResponse();
  await host.__test.handle({
    method: 'GET',
    url: '/dsh-powerup/api/direct-ask-history?sessionId=session-in-ws',
    headers: {},
    socket: { remoteAddress: '127.0.0.1' },
  }, wsGet, workspaceCtx);
  assert.equal(JSON.parse(wsGet.body).current['session-in-ws'].title, 'ws chat 2', 'a GET reads the workspace document');

  // --- one-time distribution ------------------------------------------------
  // Pre-0.19.34 releases kept every session centrally; the first request moves
  // each owned session into its workspace and leaves the archive behind.
  const distHome = mkdtempSync(path.join(tmpdir(), 'powerup-dist-'));
  const distWorkspace = mkdtempSync(path.join(tmpdir(), 'powerup-dist-ws-'));
  const distFile = path.join(distWorkspace, '.dsh', 'dsh-powerup', 'direct-ask-history.json');
  const distCtx = {
    get: (name) => (name === 'workspaceRegistry'
      ? { list: () => [{ id: 'ws-dist', path: distWorkspace, sessionIds: ['session-owned'] }] }
      : undefined),
  };
  const savedHomeForDist = process.env.DSH_HOME;
  process.env.DSH_HOME = distHome;
  try {
    const centralDist = path.join(distHome, 'dsh-powerup', 'direct-ask-history.json');
    fs.mkdirSync(path.dirname(centralDist), { recursive: true });
    fs.writeFileSync(centralDist, JSON.stringify({
      version: 2,
      current: {
        'session-owned': { id: 'c-owned', title: 'owned', turns: [{ question: 'q', answer: 'a' }] },
        'session-orphan': { id: 'c-orphan', title: 'orphan', turns: [{ question: 'q2', answer: 'a2' }] },
      },
      conversations: [{ id: 'c-arch', title: 'archived', turns: [{ question: 'q3', answer: 'a3' }] }],
    }, null, 2), 'utf8');
    const distGet = fakeResponse();
    await host.__test.handle({
      method: 'GET', url: '/dsh-powerup/api/direct-ask-history?sessionId=session-owned', headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    }, distGet, distCtx);
    const distBody = JSON.parse(distGet.body);
    assert.equal(distBody.current['session-owned'].title, 'owned', 'the owned session is visible from its workspace');
    assert.ok(existsSync(distFile), 'distribution wrote the workspace document');
    const wsDoc = JSON.parse(fs.readFileSync(distFile, 'utf8'));
    assert.equal(wsDoc.current['session-owned'].id, 'c-owned', 'the owned session moved into the workspace');
    assert.equal(wsDoc.current['session-orphan'], undefined, 'an unowned session stays central');
    assert.deepEqual(wsDoc.conversations, [], 'the archive is not copied into a workspace');
    // A workspace file that already carried its own archive is folded into the
    // shared one instead of being dropped.
    assert.equal(distBody.conversations.length, 1, 'the shared archive survives distribution');
    // The unowned session survives, so nothing was dropped by the move.
    const afterDoc = JSON.parse(fs.readFileSync(centralDist, 'utf8'));
    assert.equal(afterDoc.current['session-orphan'].id, 'c-orphan', 'an unowned session is left in the central store');
    assert.equal(afterDoc.current['session-owned'], undefined, 'a moved session is removed from the central store');
    assert.equal(afterDoc.conversations.length, 1, 'the archive stays central');
    assert.equal(distBody.conversations.length, 1, 'every workspace lists the shared archive');
    // The marker stops a second pass, and the archive is readable from any
    // other workspace without duplicating it.
    assert.ok(existsSync(centralDist + '.distributed'), 'the distribution leaves a marker');
    const otherGet = fakeResponse();
    await host.__test.handle({
      method: 'GET', url: '/dsh-powerup/api/direct-ask-history?sessionId=session-unknown', headers: {},
      socket: { remoteAddress: '127.0.0.1' },
    }, otherGet, distCtx);
    assert.equal(JSON.parse(otherGet.body).conversations.length, 1, 'another workspace sees the same archive');
    assert.equal(JSON.parse(otherGet.body).current['session-orphan'].id, 'c-orphan',
      'an unowned session still reads back from the central store');
  } finally {
    if (savedHomeForDist === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = savedHomeForDist;
    rmSync(distHome, { recursive: true, force: true });
    rmSync(distWorkspace, { recursive: true, force: true });
  }
  rmSync(workspaceDir, { recursive: true, force: true });
}

// Prompts and mask rules live in one central ~/.dsh/dsh-powerup file holding
// every workspace's records; no per-workspace path lookup is needed.
{
  const { promptStorePath, storePath, PROMPTS_FILE, MASK_RULES_FILE, STORE_DIR_NAME } = host.__test;
  const path = promptStorePath();
  assert.ok(path.endsWith(STORE_DIR_NAME + '\\prompts.json') || path.endsWith(STORE_DIR_NAME + '/prompts.json'), 'prompt store is under ~/.dsh/dsh-powerup');
  assert.equal(path, storePath(PROMPTS_FILE), 'promptStorePath delegates to the central storePath');
  assert.ok(storePath(MASK_RULES_FILE).endsWith('mask-rules.json'), 'mask rules use the same central directory');
  // Settings are shared too: one document on disk, so the desktop app and every
  // browser read the same switches instead of each keeping its own copy.
  assert.ok(storePath(host.__test.SETTINGS_FILE_NAME).endsWith('settings.json'), 'settings use the same central directory');
}

assert.equal(host.__test.normalizeStopReason('  a\nb\tc  '), 'a b c');
assert.equal(host.__test.normalizeStopReason(null), '');
assert.equal(host.__test.normalizeStopReason('x'.repeat(300)).length, 200);
assert.equal(host.__test.killReasonFor(''), 'cancelled by the user');
assert.equal(host.__test.killReasonFor('换方案'), 'cancelled by the user: 换方案');

assert.equal(host.__test.normalizeVersion('v1.2.3'), '1.2.3');
assert.equal(host.__test.normalizeVersion('latest'), '');
assert.equal(host.__test.normalizeVersion('@acme/x@1.0.0'), '');

const selfUpdateCalls = [];
const fakeSelfManager = {
  async removeBundle(name) {
    selfUpdateCalls.push(['remove', name]);
    return { application: 'applied' };
  },
  async inspect(spec) {
    selfUpdateCalls.push(['inspect', spec]);
    return { status: 'accepted', bundle: true };
  },
  async installBundle(spec, options) {
    selfUpdateCalls.push(['install', spec, options]);
    return { application: 'applied', version: '0.3.0' };
  },
};
const selfUpdateResult = await host.__test.performSelfUpdate(
  { get: () => fakeSelfManager },
  '0.3.0',
  'https://registry.npmjs.org/',
  { log: () => {} },
);
assert.equal(selfUpdateResult.ok, true);
assert.deepEqual(selfUpdateCalls.map((call) => call[0]), ['remove', 'inspect', 'install']);
assert.equal(selfUpdateCalls[2][2].enabled, true, 'self-update installs enabled');

const refusedCalls = [];
const refusedSelfManager = {
  async removeBundle() { refusedCalls.push('remove'); return { application: 'applied' }; },
  async inspect() { refusedCalls.push('inspect'); return { status: 'refused', problem: 'not-found', reason: 'missing' }; },
  async installBundle(spec, options) { refusedCalls.push(['install', spec, options]); return { application: 'applied' }; },
};
const refusedSelfResult = await host.__test.performSelfUpdate(
  { get: () => refusedSelfManager },
  '9.9.9',
  null,
  { log: () => {}, previousVersion: '0.4.0' },
);
assert.equal(refusedSelfResult.ok, false);
assert.equal(refusedSelfResult.stage, 'inspect');
assert.equal(refusedSelfResult.rolledBack, true, 'a failed self-update reinstalls the previous version');
assert.deepEqual(refusedCalls.map((call) => Array.isArray(call) ? call[0] : call), ['remove', 'inspect', 'install'], 'the old copy is put back');
assert.deepEqual(refusedCalls[2], ['install', '@restregular/dsh-powerup@0.4.0', refusedCalls[2][2]]);
assert.equal(refusedCalls[2][2].enabled, true, 'the restored self keeps its enabled state');

const rollbackFailureManager = {
  async removeBundle() { return { application: 'applied' }; },
  async inspect() { return { status: 'refused', problem: 'not-found', reason: 'missing' }; },
  async installBundle() { return { error: { code: 'install-failed', diagnostic: 'registry down' } }; },
};
const rollbackFailureResult = await host.__test.performSelfUpdate(
  { get: () => rollbackFailureManager },
  '9.9.9',
  null,
  { log: () => {}, previousVersion: '0.4.0' },
);
assert.equal(rollbackFailureResult.ok, false);
assert.equal(rollbackFailureResult.rolledBack, false);
assert.match(rollbackFailureResult.rollbackError, /registry down/u, 'a failed rollback surfaces its own reason');

const removeFailureManager = {
  async removeBundle() { return { error: { code: 'remove-failed', diagnostic: 'locked' } }; },
  async inspect() { throw new Error('must not inspect after a failed remove'); },
  async installBundle() { throw new Error('must not roll back when nothing was removed'); },
};
const removeFailureResult = await host.__test.performSelfUpdate(
  { get: () => removeFailureManager },
  '9.9.9',
  null,
  { log: () => {}, previousVersion: '0.4.0' },
);
assert.equal(removeFailureResult.ok, false);
assert.equal(removeFailureResult.rolledBack, false);
assert.equal(removeFailureResult.rollbackError, undefined);
assert.equal(host.__test.SELF_VERSION, JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
  'the Host half reports the package version it was loaded from');

const installFailSpecs = [];
const installFailManager = {
  async removeBundle() { return { application: 'applied' }; },
  async inspect() { return { status: 'accepted', bundle: true }; },
  async installBundle(spec) {
    installFailSpecs.push(spec);
    if (spec === '@restregular/dsh-powerup@9.9.9') return { application: 'failed' };
    return { application: 'applied', version: '0.4.1' };
  },
};
const installFailResult = await host.__test.performSelfUpdate(
  { get: () => installFailManager },
  '9.9.9',
  null,
  { log: () => {}, previousVersion: '0.4.1' },
);
assert.equal(installFailResult.ok, false);
assert.equal(installFailResult.stage, 'install');
assert.equal(installFailResult.rolledBack, true, 'a failed target install also restores the old version');
assert.deepEqual(installFailSpecs, ['@restregular/dsh-powerup@9.9.9', '@restregular/dsh-powerup@0.4.1']);

let hostRoute = null;
host.apply({
  inject(_deps, callback) {
    callback({
      get(name) {
        if (name === 'webServer') {
          return { register(definition) { hostRoute = definition; return () => {}; } };
        }
        return undefined;
      },
      effect(fn) { return fn(); },
    });
  },
});
assert.equal(hostRoute.path, '/dsh-powerup/api');
assert.equal(hostRoute.kind, 'prefix');
assert.equal(typeof hostRoute.handler, 'function');

// App-control routes: close mirrors restart, and both share the capability
// probe. The offline test runtime has no Electron parent, so both actions are
// refused with a 409 and an explanatory code.
const callHost = async (method, pathname) => {
  const req = { method, url: pathname, headers: {}, socket: { remoteAddress: '127.0.0.1' } };
  let payload = '';
  const res = {
    headersSent: false,
    writeHead(status) { this.status = status; },
    end(text) { payload = text; },
  };
  await host.__test.handle(req, res, {});
  return { status: res.status, body: JSON.parse(payload) };
};
const closeCapability = await callHost('GET', '/dsh-powerup/api/close');
assert.equal(closeCapability.status, 200);
assert.equal(closeCapability.body.ok, true);
assert.equal(closeCapability.body.action, 'close');
assert.equal(typeof closeCapability.body.supported, 'boolean');
const restartCapability = await callHost('GET', '/dsh-powerup/api/restart');
assert.equal(restartCapability.body.action, 'restart');
const refusedClose = await callHost('POST', '/dsh-powerup/api/close');
assert.equal(refusedClose.status, 409);
assert.equal(refusedClose.body.ok, false);
assert.match(String(refusedClose.body.code), /shutdown|close/u, 'close reports its own unsupported code');
assert.equal((await callHost('GET', '/dsh-powerup/api/nope')).status, 404);

// ---------------------------------------------------------------------------
// Manifest and display metadata
// ---------------------------------------------------------------------------
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
assert.equal(pkg.name, '@restregular/dsh-powerup');
assert.equal(pkg.version, host.__test.SELF_VERSION, 'the Host half reports the manifest version');
assert.equal(pkg.icon, './icon.svg');
assert.equal(pkg.exports['./client'], './client.js');
assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
assert.equal(pkg.dsh.client.platform, 'web');
assert.ok(pkg.files.includes('client.js'));
assert.ok(pkg.files.includes('lib/restart.js'));
assert.ok(pkg.files.includes('lib/restart-helper.cjs'));
assert.ok(pkg.files.includes('lib/step-reference.js'));
assert.ok(pkg.files.includes('lib/step-tool.js'));
assert.ok(pkg.files.includes('lib/direct-ask-history.js'), 'the persisted light-Q&A history ships with the package');
assert.ok(pkg.files.includes('locale/*.json'));
for (const localeFile of ['en.json', 'zh.json']) {
  const dict = JSON.parse(fs.readFileSync(path.join(root, 'locale', localeFile), 'utf8'));
  assert.ok(dict.meta.title.length > 0);
  assert.ok(dict.meta.description.length > 20);
}
const iconSvg = fs.readFileSync(path.join(root, 'icon.svg'), 'utf8');
assert.ok(iconSvg.includes('viewBox="0 0 256 256"'));
assert.ok(!iconSvg.includes('<script'));

console.log('smoke ok: 7 slots, icons, page, overlays, job stop reason, prompt store, install flow, bridge, helpers, theme tokens, manifest, host routes');
