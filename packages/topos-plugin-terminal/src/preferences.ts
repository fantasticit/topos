import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
import { scopedDocuments, type PluginControlContext } from '@topos/plugin-node-api';
export const PREFERENCE_METHODS = [
  'terminal.shells',
  'terminal.preferences.read',
  'terminal.preferences.save',
] as const;
const NAMES =
  process.platform === 'win32' ? ['pwsh', 'powershell', 'cmd'] : ['zsh', 'bash', 'fish', 'sh'];
export async function availableShells(c: PluginControlContext) {
  const dirs = [
    ...(c.environment?.PATH ?? '').split(path.delimiter),
    ...(process.platform === 'win32' ? [] : ['/bin', '/usr/bin']),
  ];
  const shells = [];
  for (const id of NAMES) {
    for (const dir of dirs.filter(Boolean)) {
      const command = path.join(dir, id + (process.platform === 'win32' ? '.exe' : ''));
      if (!path.isAbsolute(command)) {
        continue;
      }
      try {
        await access(command, constants.X_OK);
        shells.push({ id, command });
        break;
      } catch {
        /* 未安装的候选不进入可用集合。 */
      }
    }
  }
  return shells;
}
export async function resolveShell(c: PluginControlContext) {
  const stored = await scopedDocuments<{ shellId: string }>(c, 'terminal-preferences').read(
    'settings',
  );
  const preference = stored?.value.shellId ?? 'auto';
  const shells = await availableShells(c);
  const selected = shells.find((x) => x.id === preference) ?? shells[0];
  if (selected === undefined) {
    throw new ControlError('SHELL_UNAVAILABLE', '尚未发现可用 Shell，请安装后重新检测。');
  }
  return {
    id: selected.id,
    preference,
    fallback: preference !== 'auto' && preference !== selected.id,
  };
}
export async function terminalPreferences(
  c: PluginControlContext,
  method: string,
  p: Record<string, unknown>,
) {
  if (method === 'terminal.shells') {
    return availableShells(c);
  }
  const store = scopedDocuments<{ shellId: string }>(c, 'terminal-preferences');
  if (method === 'terminal.preferences.read') {
    return { document: await store.read('settings'), shells: await availableShells(c) };
  }
  if (typeof p.shellId !== 'string' || !['auto', ...NAMES].includes(p.shellId)) {
    throw new ControlError('INVALID_PARAMS', 'Shell 选择无效，请重新选择。');
  }
  return store.write('settings', Number(p.expectedRevision), { shellId: p.shellId });
}
