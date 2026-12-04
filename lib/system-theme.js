/**
 * dsh-powerup — flip the Windows OS light/dark mode.
 *
 * The browser cannot change the operating system palette; only the Host half
 * can. On Windows the per-user preference lives under
 * `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize` with two
 * DWORD values: `AppsUseLightTheme` (app palette) and `SystemUsesLightTheme`
 * (taskbar/Start palette). After writing them, an `ImmersiveColorSet`
 * `WM_SETTINGCHANGE` broadcast tells running apps to re-read the preference.
 *
 * Both writes go through `reg.exe` / PowerShell `Add-Type`, launched via the
 * injected `run` callback so this module stays pure and testable. The caller
 * must guarantee the request came from the loopback Host origin.
 *
 * @module dsh-powerup/system-theme
 */

/** Registry key holding the per-user light/dark preference. */
export const PERSONALIZE_KEY = 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';

/**
 * Describe whether this Host can switch the OS theme.
 * @param {{ platform?: string, execPath?: string }} env runtime environment
 * @returns {{ supported: boolean, reason?: string }}
 */
export function describeSystemTheme(env = {}) {
  const platform = typeof env.platform === 'string' ? env.platform : process.platform;
  if (platform !== 'win32') {
    return { supported: false, reason: 'OS theme switching is only available on Windows.' };
  }
  return { supported: true };
}

/**
 * Apply the requested OS color scheme.
 * @param {{ scheme: 'light' | 'dark' }} request
 * @param {{ platform?: string, run: (command: string, args: string[]) => Promise<{ code: number, stdout?: string, stderr?: string }> }} deps
 * @returns {Promise<{ ok: boolean, supported: boolean, scheme?: string, reason?: string }>}
 */
export async function setSystemTheme(request, deps) {
  const capability = describeSystemTheme(deps ?? {});
  if (!capability.supported) return { ok: false, supported: false, reason: capability.reason };
  const scheme = request?.scheme === 'light' ? 'light' : request?.scheme === 'dark' ? 'dark' : null;
  if (scheme === null) return { ok: false, supported: true, reason: 'scheme must be light or dark' };
  const run = typeof deps?.run === 'function' ? deps.run : null;
  if (run === null) return { ok: false, supported: true, reason: 'no command runner available' };

  const value = scheme === 'light' ? '1' : '0';
  const key = `HKCU\\${PERSONALIZE_KEY}`;
  try {
    for (const name of ['AppsUseLightTheme', 'SystemUsesLightTheme']) {
      const result = await run('reg.exe', ['add', key, '/v', name, '/t', 'REG_DWORD', '/d', value, '/f']);
      if (result?.code !== 0) {
        return { ok: false, supported: true, reason: `failed to write ${name}: ${String(result?.stderr ?? '').trim()}` };
      }
    }
    // Broadcast the settings change so running apps pick up the new palette.
    // PowerShell is available on every supported Windows desktop; Add-Type is
    // scoped to this process so no file is written.
    const ps = [
      '-NoProfile', '-NonInteractive', '-Command',
      "Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class PowerupTheme{[DllImport(\"user32.dll\",SetLastError=true,CharSet=CharSet.Auto)]public static extern IntPtr SendMessageTimeout(IntPtr hWnd,uint Msg,UIntPtr wParam,string lParam,uint fuFlags,uint uTimeout,out UIntPtr lpdwResult);};';" +
      '$r=[UIntPtr]::Zero;[void][PowerupTheme]::SendMessageTimeout([IntPtr]0xffff,0x001A,[UIntPtr]::Zero,"ImmersiveColorSet",2,1000,[ref]$r)',
    ];
    const broadcast = await run('powershell.exe', ps);
    // The broadcast is best-effort: even if it fails the registry values are
    // written and will apply to apps that start afterwards.
    return { ok: true, supported: true, scheme, broadcast: broadcast?.code === 0 };
  } catch (error) {
    return { ok: false, supported: true, reason: String(error?.message ?? error) };
  }
}
