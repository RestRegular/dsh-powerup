import assert from 'node:assert/strict';
import { describeSystemTheme, setSystemTheme } from '../lib/system-theme.js';

// Capability is Windows-only.
assert.deepEqual(describeSystemTheme({ platform: 'win32' }), { supported: true });
assert.equal(describeSystemTheme({ platform: 'linux' }).supported, false);
assert.equal(describeSystemTheme({ platform: 'darwin' }).supported, false);

// Invalid scheme is rejected before any command runs.
{
  let calls = 0;
  const result = await setSystemTheme({ scheme: 'blue' }, {
    platform: 'win32',
    run: async () => { calls++; return { code: 0 }; },
  });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
}

// A successful switch writes both DWORD values and broadcasts the change.
{
  const calls = [];
  const result = await setSystemTheme({ scheme: 'light' }, {
    platform: 'win32',
    run: async (command, args) => { calls.push([command, args]); return { code: 0 }; },
  });
  assert.deepEqual(result, { ok: true, supported: true, scheme: 'light', broadcast: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[0][0], 'reg.exe');
  assert.deepEqual(calls[0][1].slice(0, 2), ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize']);
  assert.ok(calls[0][1].includes('AppsUseLightTheme'));
  assert.ok(calls[0][1].includes('1'));
  assert.ok(calls[1][1].includes('SystemUsesLightTheme'));
  assert.ok(calls[1][1].includes('1'));
  assert.equal(calls[2][0], 'powershell.exe');
  assert.ok(calls[2][1].some((part) => part.includes('ImmersiveColorSet')));
}

// A dark switch writes 0 for both values.
{
  const calls = [];
  const result = await setSystemTheme({ scheme: 'dark' }, {
    platform: 'win32',
    run: async (command, args) => { calls.push(args); return { code: 0 }; },
  });
  assert.equal(result.ok, true);
  assert.ok(calls[0].includes('0'));
  assert.ok(calls[1].includes('0'));
}

// A failed registry write stops before broadcasting.
{
  const calls = [];
  const result = await setSystemTheme({ scheme: 'dark' }, {
    platform: 'win32',
    run: async (command, args) => { calls.push(command); return { code: 1, stderr: 'access denied' }; },
  });
  assert.equal(result.ok, false);
  assert.match(result.reason, /access denied/u);
  assert.deepEqual(calls, ['reg.exe']);
}

// Broadcast failure is best-effort and still reports success.
{
  const result = await setSystemTheme({ scheme: 'light' }, {
    platform: 'win32',
    run: async (command) => ({ code: command === 'powershell.exe' ? 1 : 0 }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.broadcast, false);
}

// Non-Windows hosts are reported as unsupported without running commands.
{
  let calls = 0;
  const result = await setSystemTheme({ scheme: 'dark' }, {
    platform: 'darwin',
    run: async () => { calls++; return { code: 0 }; },
  });
  assert.deepEqual(result, {
    ok: false,
    supported: false,
    reason: 'OS theme switching is only available on Windows.',
  });
  assert.equal(calls, 0);
}

console.log('system-theme: ok');
