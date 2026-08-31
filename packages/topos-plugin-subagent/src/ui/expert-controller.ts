import type { UiControlProxy } from '@topos/ui-extension';
import { owner } from './projection.js';

export function createExpertController(control: UiControlProxy, workspaceId?: string) {
  const scope = workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  return {
    async read(name: string): Promise<string> {
      const raw = await control.call(`${owner}.expert-read`, { ...scope, name });
      if (
        typeof raw !== 'object' ||
        raw === null ||
        !('body' in raw) ||
        typeof raw.body !== 'string'
      ) {
        throw new Error('专家配置读取失败。请刷新目录后重试。');
      }
      return raw.body;
    },
    async write(name: string, body: string): Promise<void> {
      await control.call(`${owner}.expert-write`, { ...scope, name, body });
    },
  };
}
