import path from 'node:path';
import type { ToposHost } from './host.js';
import { HostError } from './errors.js';
export interface TaskIslandPreferences {
  schemaVersion: 1;
  enabled: boolean;
  position: 'top' | 'bottom-right';
  display: 'main' | { id: string };
}
function key(host: ToposHost) {
  return path.join(
    host.process.layout.user(host.userId).dataDir('task-island'),
    'preferences.json',
  );
}
export async function readTaskIslandPreferences(host: ToposHost): Promise<TaskIslandPreferences> {
  const raw = await host.process.docs.read(key(host));
  return raw === null
    ? { schemaVersion: 1, enabled: false, position: 'top', display: 'main' }
    : validate(JSON.parse(raw));
}
function validate(value: unknown): TaskIslandPreferences {
  const input = value as TaskIslandPreferences | null;
  if (
    !input ||
    typeof input.enabled !== 'boolean' ||
    !['top', 'bottom-right'].includes(input.position) ||
    !(
      input.display === 'main' ||
      (typeof input.display === 'object' &&
        input.display !== null &&
        typeof input.display.id === 'string' &&
        input.display.id.length < 256)
    )
  ) {
    throw new HostError('INVALID_PARAMS', '浮窗设置无效。请重新选择位置后保存。');
  }
  return {
    schemaVersion: 1,
    enabled: input.enabled,
    position: input.position,
    display: input.display,
  };
}
export async function saveTaskIslandPreferences(
  host: ToposHost,
  value: unknown,
): Promise<TaskIslandPreferences> {
  const preferences = validate(value);
  await host.process.docs.write(key(host), JSON.stringify(preferences));
  host.emitCatalog('task-island');
  return preferences;
}
