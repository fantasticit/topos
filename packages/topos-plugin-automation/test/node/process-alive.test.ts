import { afterEach, expect, it, vi } from 'vitest';

import { isAutomationProcessAlive } from '@/node/process-alive.js';

afterEach(() => vi.restoreAllMocks());

it('非正安全整数不查询系统，存在的进程返回真', () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true);

  expect(isAutomationProcessAlive(0)).toBe(false);
  expect(isAutomationProcessAlive(-1)).toBe(false);
  expect(isAutomationProcessAlive(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
  expect(kill).not.toHaveBeenCalled();
  expect(isAutomationProcessAlive(42)).toBe(true);
  expect(kill).toHaveBeenCalledWith(42, 0);
});

it('无权探测仍视为存活，进程不存在则为假', () => {
  const kill = vi.spyOn(process, 'kill');
  kill.mockImplementationOnce(() => {
    throw Object.assign(new Error('forbidden'), { code: 'EPERM' });
  });
  kill.mockImplementationOnce(() => {
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  });

  expect(isAutomationProcessAlive(42)).toBe(true);
  expect(isAutomationProcessAlive(43)).toBe(false);
});
