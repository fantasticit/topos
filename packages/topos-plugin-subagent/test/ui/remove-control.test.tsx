import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { RemoveControl } from '@/ui/RemoveControl.js';
afterEach(cleanup);
it.each(['asset', 'summon', 'kernel'] as const)(
  '%s删除须确认，可取消与Escape恢复焦点',
  async (scope) => {
    const confirm = vi.fn(async () => undefined);
    const outer = vi.fn();
    render(
      <div onClick={outer}>
        <RemoveControl id="a" label="item" message="remove" scope={scope} onConfirm={confirm} />
      </div>,
    );
    const trigger = document.querySelector(`[data-${scope}-remove]`)!;
    fireEvent.click(trigger);
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
    expect(outer).not.toHaveBeenCalled();
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.keyDown(document.querySelector('[role="alertdialog"]')!, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(trigger);
    fireEvent.click(document.querySelector(`[data-${scope}-remove-cancel]`)!);
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    fireEvent.click(document.querySelector(`[data-${scope}-remove-confirm]`)!);
    await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
    expect(confirm).toHaveBeenCalledOnce();
  },
);
it('失败回执和拒绝都保留错误，可重试后关闭', async () => {
  const confirm = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(new Error('failed'))
    .mockResolvedValueOnce(true);
  render(<RemoveControl id="a" label="item" message="remove" scope="summon" onConfirm={confirm} />);
  const trigger = document.querySelector('[data-summon-remove]')!;
  fireEvent.click(trigger);
  const submit = () =>
    act(async () => {
      fireEvent.click(document.querySelector('[data-summon-remove-confirm]')!);
    });
  await submit();
  await waitFor(() => expect(document.querySelector('[data-summon-remove-error]')).not.toBeNull());
  await submit();
  await waitFor(() => expect(confirm).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(document.querySelector('[data-summon-remove-error]')).not.toBeNull());
  await submit();
  await waitFor(() => expect(trigger.getAttribute('aria-expanded')).toBe('false'));
  expect(confirm).toHaveBeenCalledTimes(3);
});
