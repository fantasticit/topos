// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AutomationPane } from '@/surface/ui/AutomationPane.js';
import type { AutomationPort } from '@/surface/application/use-automation.js';

afterEach(cleanup);
it('锁屏偏好保存期间禁止重复提交，失败保留已确认值', async () => {
  let reject: (cause: Error) => void = () => undefined;
  const write = vi.fn(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  render(<AutomationPane keepAwake={{ enabled: false, onChange: write }} />);
  const toggle = screen.getByRole('switch');
  fireEvent.click(toggle);
  expect(toggle).toHaveProperty('disabled', true);
  fireEvent.click(toggle);
  expect(write).toHaveBeenCalledOnce();
  await act(async () => reject(new Error('offline')));
  await screen.findByRole('alert');
  await waitFor(() => expect(toggle).toHaveProperty('disabled', false));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
});
const task = {
  taskId: 'one',
  name: '资料整理',
  enabled: true,
  timeZone: 'UTC',
  trigger: { kind: 'interval', every: 1, unit: 'hours' },
  nextRun: { state: 'unknown' },
  approvedMode: 'read-only',
} as const;
it('筛选不会改变宿主列表，并能清除搜索恢复任务', () => {
  const port: AutomationPort = {
    service: { state: 'running', detail: '' },
    tasks: [task],
    runs: [],
    error: '',
  };
  const { container } = render(<AutomationPane automation={port} />);
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: '不存在' } });
  expect(container.querySelector('[data-automation-task]')).toBeNull();
  fireEvent.change(search, { target: { value: '' } });
  expect(container.querySelector('[data-automation-task]')).not.toBeNull();
  expect(port.tasks).toHaveLength(1);
});
it('后台不可用不能立即运行，恢复后调用真实运行端口', () => {
  const run = vi.fn();
  const port: AutomationPort = {
    service: { state: 'stopped', detail: '' },
    tasks: [task],
    runs: [],
    error: '',
    onRunNow: run,
  };
  const { container, rerender } = render(<AutomationPane automation={port} />);
  const button = () => container.querySelector<HTMLButtonElement>('[data-automation-run="one"]')!;
  expect(button().disabled).toBe(true);
  fireEvent.click(button());
  expect(run).not.toHaveBeenCalled();
  rerender(<AutomationPane automation={{ ...port, service: { state: 'running', detail: '' } }} />);
  fireEvent.click(button());
  expect(run).toHaveBeenCalledWith('one');
});
