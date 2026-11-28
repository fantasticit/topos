import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Button } from '@topos/ui/controls.js';

afterEach(cleanup);
it('禁用操作的原因可由键盘访问，说明入口不能执行操作', async () => {
  const execute = vi.fn();
  const view = render(
    <Button type="primary" disabled disabledReason="请先选择工作区。" onClick={execute}>
      创建
    </Button>,
  );
  const button = view.getByRole('button');
  const hint = button.parentElement!;
  const reasonId = hint.getAttribute('aria-describedby');
  expect(reasonId).not.toBeNull();
  expect(document.getElementById(reasonId!)?.textContent?.length).toBeGreaterThan(0);
  hint.focus();
  expect(document.activeElement).toBe(hint);
  expect(await view.findByRole('tooltip')).toBeDefined();
  fireEvent.click(button);
  fireEvent.keyDown(hint, { key: 'Enter' });
  expect(execute).not.toHaveBeenCalled();
  view.rerender(
    <Button type="primary" onClick={execute}>
      创建
    </Button>,
  );
  expect(view.container.querySelector('[aria-describedby]')).toBeNull();
  fireEvent.click(view.getByRole('button'));
  expect(execute).toHaveBeenCalledOnce();
});
