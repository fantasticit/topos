import { describe, expect, it } from 'vitest';
import { fabricatedStrings, type ExtensionEvent } from '@topos/core/extension';
import { externalModelProjection } from '@/session-events.js';

describe('外部结果的模型判定', () => {
  it('模型只看到已落盘的完整包裹文本', () => {
    const event: ExtensionEvent = {
      type: 'extension',
      extType: 'fixture',
      payload: { text: '外部执行结果：\n已修改文件', taskId: 'task-1' },
    };
    const projection = externalModelProjection(event.payload.text);
    expect(projection).toEqual({
      version: 1,
      kind: 'operation',
      operation: {
        kind: 'message',
        role: 'user',
        content: [{ kind: 'text', text: event.payload.text }],
      },
    });
    if (projection.kind === 'operation') {
      expect(fabricatedStrings(event, projection.operation as never)).toEqual([]);
    }
  });
});
