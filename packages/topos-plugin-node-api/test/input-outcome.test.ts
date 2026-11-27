import { describe, expect, it } from 'vitest';

import { projectInputOutcome } from '@/input-outcome.js';

describe('插件平台输入结果投影', () => {
  it('只投影目标输入到下一次用户输入之间的最终结果', () => {
    expect(
      projectInputOutcome(
        [
          { type: 'assistant.message', text: '旧结果' },
          { type: 'user.message', inputId: 'target' },
          { type: 'assistant.message', text: '目标结果' },
          { type: 'run.settled', status: 'ok' },
          { type: 'user.message', inputId: 'next' },
          { type: 'assistant.message', text: '后续结果' },
        ],
        'target',
        { failureText: '运行失败' },
      ),
    ).toEqual({ seen: true, settled: true, status: 'ok', text: '目标结果', attachments: [] });
  });

  it('按定位符去重有效附件并用平台提供的失败文案覆盖结果', () => {
    expect(
      projectInputOutcome(
        [
          { type: 'user.message', inputId: 'target' },
          {
            type: 'tool.result',
            attachments: [
              { locator: 'blob:image', mediaType: 'image/png', bytes: 7, name: '图.png' },
              { locator: 'blob:invalid' },
            ],
          },
          {
            type: 'tool.result',
            attachments: [
              { locator: 'blob:image', mediaType: 'image/png', bytes: 7, name: '图.png' },
            ],
          },
          { type: 'assistant.message', text: '未完成的文本' },
          { type: 'run.settled', status: 'error' },
        ],
        'target',
        { failureText: '运行失败' },
      ),
    ).toEqual({
      seen: true,
      settled: true,
      status: 'error',
      text: '运行失败',
      attachments: [{ locator: 'blob:image', mediaType: 'image/png', bytes: 7, name: '图.png' }],
    });
  });

  it('保留中断归因、真实结束时刻与运行身份，不从文本推断终态', () => {
    const result = projectInputOutcome(
      [
        { type: 'user.message', inputId: 'target' },
        { type: 'assistant.message', text: '完成' },
        { type: 'run.settled', status: 'interrupted', runId: 'r1', at: 123, interruptedBy: 'user' },
      ],
      'target',
      { failureText: '未完成' },
    );
    expect(result).toMatchObject({
      status: 'interrupted',
      runId: 'r1',
      settledAt: 123,
      interruptedBy: 'user',
    });
  });
});

it('终态用量只来自目标输入，不把下一轮用量计入当前轮，也不伪造缺失值', () => {
  const usage = { inputTokens: 8, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 1 };
  const result = projectInputOutcome(
    [
      { type: 'user.message', inputId: 'a' },
      { type: 'run.settled', status: 'ok', usage },
      { type: 'user.message', inputId: 'b' },
      { type: 'run.settled', status: 'ok', usage: { ...usage, inputTokens: 99 } },
    ],
    'a',
    { failureText: '运行未完成' },
  );
  expect(result.usage).toEqual(usage);
  expect(
    projectInputOutcome(
      [
        { type: 'user.message', inputId: 'a' },
        { type: 'run.settled', status: 'ok' },
      ],
      'a',
      { failureText: '运行未完成' },
    ).usage,
  ).toBeUndefined();
});
