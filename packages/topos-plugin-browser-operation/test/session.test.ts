import { expect, it, vi } from 'vitest';
import { BrowserSession } from '@/session.js';

it('未授权不操作，授权不能越任务或跨域，取消阻止排队命令', async () => {
  let complete!: () => void;
  let started!: () => void;
  const begun = new Promise<void>((resolve) => {
    started = resolve;
  });
  const perform = vi.fn(async () => {
    started();
    await new Promise<void>((resolve) => {
      complete = resolve;
    });
    return {};
  });
  const stop = vi.fn();
  const session = new BrowserSession({ perform, close: stop }, 'workspace', 'task');
  await expect(session.execute('task', { kind: 'inspect' })).rejects.toThrow(
    'BROWSER_APPROVAL_REQUIRED',
  );
  session.grant('task', ['http://127.0.0.1'], ['inspect'], Date.now() + 60_000);
  await expect(session.execute('other', { kind: 'inspect' })).rejects.toThrow(
    'BROWSER_SCOPE_MISMATCH',
  );
  const first = session.execute('task', { kind: 'inspect' });
  await begun;
  const second = session.execute('task', { kind: 'inspect' });
  session.cancel();
  complete();
  await expect(first).rejects.toThrow();
  await expect(second).rejects.toThrow();
  expect(perform).toHaveBeenCalledTimes(1);
  expect(stop).toHaveBeenCalledTimes(1);
});
it('不同来源的导航、过期授权和扩张动作均需重新批准', async () => {
  const perform = vi.fn(async () => ({}));
  const session = new BrowserSession({ perform, close: vi.fn() }, 'workspace', 'task');
  session.grant('task', ['http://127.0.0.1'], ['navigate'], Date.now() + 60_000);
  await expect(
    session.execute('task', { kind: 'navigate', url: 'http://localhost' }),
  ).rejects.toThrow('BROWSER_APPROVAL_REQUIRED');
  expect(perform).not.toHaveBeenCalled();
  session.grant('task', ['http://127.0.0.1'], ['inspect'], 0);
  await expect(session.execute('task', { kind: 'inspect' })).rejects.toThrow(
    'BROWSER_APPROVAL_REQUIRED',
  );
});
