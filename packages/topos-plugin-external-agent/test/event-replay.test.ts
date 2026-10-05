import { describe, expect, it } from 'vitest';

import { externalAgentReplayEntry } from '@/event-replay.js';

describe('External Agent 观察回放', () => {
  it('只暴露模型已读正文，不复制任务或展示字段', () => {
    expect(
      externalAgentReplayEntry({
        type: 'extension',
        extType: 'topos.external-agent.result',
        payload: {
          text: '模型已读正文',
          taskId: 'private-task',
          bodyText: 'private-body',
          displayText: 'private-display',
        },
      }),
    ).toEqual({
      kind: 'other',
      eventType: 'extension',
      extType: 'topos.external-agent.result',
      extensionPayload: { text: '模型已读正文' },
    });
  });

  it('正文不是字符串时不伪造可展示载荷', () => {
    expect(
      externalAgentReplayEntry({
        type: 'extension',
        extType: 'topos.external-agent.message',
        payload: { text: 7, displayText: '不得借用' },
      }),
    ).toBeUndefined();
  });
});
