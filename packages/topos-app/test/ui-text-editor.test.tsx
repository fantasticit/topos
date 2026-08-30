import { act } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { createUiServices } from '@/ui-services.js';

describe('通用文本编辑控件端口', () => {
  it('挂载和更新保留 mention 节点，释放幂等且不再接受更新', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    const editor = createUiServices(undefined, () => undefined)('fixture').textEditor;
    expect(editor).toBeDefined();
    const input = { text: '@skill{research}', label: '输入', onChange: vi.fn() };
    let handle: ReturnType<NonNullable<typeof editor>['mount']> | undefined;
    await act(async () => {
      handle = editor?.mount(container, input);
    });
    expect(container.querySelector('[data-mention-kind="skill"]')).not.toBeNull();
    await act(async () => {
      handle?.update({ ...input, text: '@expert{reviewer}' });
    });
    expect(container.querySelector('[data-mention-kind="expert"]')).not.toBeNull();
    await act(async () => {
      handle?.dispose();
      handle?.dispose();
    });
    expect(container.childElementCount).toBe(0);
    expect(() => handle?.update(input)).toThrow();
    container.remove();
  });
});
