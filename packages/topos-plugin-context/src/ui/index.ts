import type { UiOwnerRegistrar, UiRowProjector } from '@topos/ui-extension';
import { mountUsage } from './mount-usage.js';

export { CONTEXT_PRESENTATION as presentation } from '../presentation.js';
export const owner = '@topos/plugin-context';

/** 只投影该插件自己的压力事件；历史用量来自事件，不从当前配置补写。 */
export const projectPressure: UiRowProjector = (event, context) => {
  const used = event.estimatedTokens;
  const limit = event.limitTokens;
  if (typeof used !== 'number' || typeof limit !== 'number') {
    return [];
  }
  const text = `上下文已使用约 ${used.toLocaleString('en-US')} / ${limit.toLocaleString('en-US')} token，接近上限。`;
  return [
    {
      op: 'insert',
      row: {
        id: `${owner}:pressure:${context.runId ?? ''}:${context.seq}`,
        kind: 'notice',
        status: 'warn',
        name: 'topos.context.pressure',
        text,
      },
    },
  ];
};

export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('composer.action', {
    id: `${owner}:usage`,
    label: '上下文用量',
    scope: 'session',
    mount: mountUsage,
  });
  registrar.register('transcript.row', {
    id: `${owner}:pressure`,
    key: 'context.pressure',
    project: projectPressure,
    mount: () => undefined,
  });
}
