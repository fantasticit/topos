import { describe, expect, it } from 'vitest';
import { fabricatedStrings } from '@topos/core/extension';
import { projectExternalResult } from '@/delivery.js';

describe('外部结果投影', () => {
  it('模型只看到已落盘的完整包裹文本', () => {
    const event = {
      type: 'extension' as const,
      extType: 'topos.external-agent.result',
      payload: { text: '外部执行结果：\n已修改文件', taskId: 'task-1' },
    };
    const projection = projectExternalResult(event);
    expect(projection).toEqual({
      kind: 'message',
      role: 'user',
      content: [{ kind: 'text', text: event.payload.text }],
    });
    expect(fabricatedStrings(event, projection)).toEqual([]);
  });
});
