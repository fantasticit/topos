import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { EditorDialog } from '@topos/ui/shared/ui/TaskDialogs.js';
import { CollectionShell } from '@topos/ui/shared/ui/CollectionShell.js';

// 公共原语在实际组合包测试：守住异步提交与列表返回，不断言文案或样式。
describe('共享壳交互', () => {
  it('提交期间不重复执行，失败后保留输入并允许重试', async () => {
    let reject: (error: Error) => void = () => undefined;
    const submit = vi.fn(
      () =>
        new Promise<void>((_, fail) => {
          reject = fail;
        }),
    );
    const close = vi.fn();
    render(
      <EditorDialog open title="编辑" onClose={close} onSubmit={submit}>
        <input data-editor defaultValue="draft" />
      </EditorDialog>,
    );
    const input = document.querySelector<HTMLInputElement>('[data-editor]')!;
    await waitFor(() => expect(document.activeElement).toBe(input));
    fireEvent.change(input, { target: { value: 'changed' } });
    const confirm = document.querySelector<HTMLButtonElement>('[data-emphasis="primary"]')!;
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => {
      reject(new Error('failed'));
    });
    await waitFor(() => {
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
    });
    expect(input.value).toBe('changed');
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-emphasis="primary"]')!);
    expect(submit).toHaveBeenCalledTimes(2);
  });
  it('集合详情返回保留列表节点、筛选输入与滚动', () => {
    const onQuery = vi.fn();
    const props = {
      title: '资源',
      query: 'draft',
      onQuery,
      status: 'ready' as const,
      children: <button data-resource>资源</button>,
    };
    const view = render(<CollectionShell {...props} />);
    const input = view.container.querySelector<HTMLInputElement>('input')!;
    const list = view.container.querySelector('[data-resource]')!.parentElement!.parentElement!;
    list.scrollTop = 120;
    fireEvent.scroll(list);
    view.rerender(
      <CollectionShell {...props} detail={{ content: <article />, onBack: vi.fn() }} />,
    );
    view.rerender(<CollectionShell {...props} />);
    expect(list.scrollTop).toBe(120);
    expect(view.container.querySelector('input')).toBe(input);
    expect(input.value).toBe('draft');
    expect(onQuery).not.toHaveBeenCalled();
  });
});
