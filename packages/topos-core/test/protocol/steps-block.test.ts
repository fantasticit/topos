import { describe, expect, it } from 'vitest';

import { DISPLAY_STEPS_LIMIT } from '@/protocol/presentation';
import { extensionDisplayOf } from '@/protocol/projection-materialization';

const block = {
  kind: 'steps',
  steps: [
    { kind: 'text', text: '先摸清那份模型' },
    { kind: 'text', text: '想一想', thinking: true },
    {
      kind: 'tool',
      id: 't1',
      frames: [
        {
          type: 'tool.started',
          callId: 't1',
          name: 'Bash',
          kind: 'exec',
          input: { command: 'ls' },
        },
        { type: 'tool.progress', callId: 't1', text: 'a', omitted: 12 },
        { type: 'tool.finished', callId: 't1', name: 'Bash', kind: 'exec', status: 'ok' },
      ],
    },
    { kind: 'status', text: '预览未生成', level: 'warn' },
  ],
  omitted: 3,
} as const;

describe('过程步骤块（C8-6 第七种块）', () => {
  it('合规的步骤块随描述一起封存，原样保留工具帧与截掉的步数', () => {
    expect(extensionDisplayOf({ title: '卡', blocks: [block] })?.blocks).toEqual([block]);
  });

  it('步数超限、未知键、工具帧不是工具帧、截掉的步数不是非负整数时整份拒收', () => {
    const many = Array.from({ length: DISPLAY_STEPS_LIMIT + 1 }, () => ({
      kind: 'text',
      text: 'x',
    }));
    const rejected = [
      { ...block, steps: many },
      { ...block, href: 'https://127.0.0.1/' },
      { ...block, steps: [{ kind: 'tool', id: 't1', frames: [{ type: 'message.delta' }] }] },
      { ...block, steps: [{ kind: 'tool', id: '', frames: block.steps[2].frames }] },
      { ...block, steps: [{ kind: 'status', text: 'x', level: 'error' }] },
      { ...block, steps: [{ kind: 'text', text: 'x', thinking: 'yes' }] },
      { ...block, omitted: -1 },
    ];
    for (const one of rejected) {
      expect(extensionDisplayOf({ title: '卡', blocks: [one] })).toBeUndefined();
    }
  });
});

describe('卡的表面（C8-6）', () => {
  it('只认 card；别的值整份拒收', () => {
    expect(extensionDisplayOf({ title: '卡', surface: 'card' })).toEqual({
      title: '卡',
      surface: 'card',
    });
    expect(extensionDisplayOf({ title: '卡', surface: 'glass' })).toBeUndefined();
  });
});
