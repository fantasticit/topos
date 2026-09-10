import { expect, it, vi } from 'vitest';
import { directMessageAuthorizer } from '@/authorization.js';
import type { TaskAuthorization } from '@/task-types.js';

it('直接用户授权记录冻结请求；无人值守与取消不能借用此入口', async () => {
  const controller = new AbortController();
  const request = { fingerprint: 'frozen-task' } as TaskAuthorization;
  const record = vi.fn(async () => undefined);
  expect(await directMessageAuthorizer(record, controller.signal, true)(request)).toBe(false);
  expect(record).not.toHaveBeenCalled();
  expect(await directMessageAuthorizer(record, controller.signal, false)(request)).toBe(true);
  expect(record).toHaveBeenCalledWith(request);
  const cancelDuringRecord = vi.fn(async () => {
    controller.abort();
  });
  expect(await directMessageAuthorizer(cancelDuringRecord, controller.signal, false)(request)).toBe(
    false,
  );
  record.mockClear();
  expect(await directMessageAuthorizer(record, controller.signal, false)(request)).toBe(false);
  expect(record).not.toHaveBeenCalled();
});
