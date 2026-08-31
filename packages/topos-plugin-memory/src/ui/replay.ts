import type { ReplayPresentation } from '@topos/ui-extension';
export const MEMORY_REPLAY: Readonly<Record<string, ReplayPresentation>> = {
  memory: {
    label: '旧版记忆记录',
    contextEffect: 'historical-only',
    body: { path: 'text' },
    summary: {
      kind: 'join',
      items: [
        { kind: 'literal', text: '仅供历史核对，不会用于新的回复' },
        {
          kind: 'map',
          value: { kind: 'field', path: 'scope' },
          labels: { run: '本次运行', session: '本条会话', workspace: '工作区', user: '用户' },
        },
        { kind: 'firstLine', value: { kind: 'field', path: 'text' } },
      ],
    },
  },
  'topos.memory.context': {
    label: '记忆',
    body: { path: 'extensionPayload.records', itemPath: 'text' },
    summary: {
      kind: 'join',
      separator: '',
      items: [
        {
          kind: 'when',
          path: 'extensionPayload.truncated',
          equals: true,
          then: { kind: 'literal', text: '部分记忆未载入，' },
          else: {
            kind: 'when',
            path: 'extensionPayload.degraded',
            equals: true,
            then: { kind: 'literal', text: '记忆检索已降级，' },
          },
        },
        { kind: 'literal', text: '本轮参考了 ' },
        { kind: 'count', path: 'extensionPayload.records', suffix: ' 条记忆' },
      ],
    },
  },
};
