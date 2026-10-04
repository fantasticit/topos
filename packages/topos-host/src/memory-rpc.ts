/** 长期记忆与候选箱控制面。会话级、运行级记忆不从全局设置页修改。 */
import { MEMORY_CONTROL_METHODS, memoryControl } from '@topos/plugin-memory/node';

import type { ToposHost } from './host.js';
import { createPluginPlatformContext } from './plugin-platform-context.js';

export const MEMORY_METHODS = MEMORY_CONTROL_METHODS;

export async function handleMemory(
  host: ToposHost,
  method: string,
  params: Record<string, unknown>,
): Promise<unknown> {
  return memoryControl.handle(createPluginPlatformContext(host), method, params);
}
