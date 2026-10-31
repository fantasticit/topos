import type { ProcessRunRequest } from '@topos/core';
import { expect, it, vi } from 'vitest';
import { createLocalOutlookReader } from '@/node/outlook/local.js';

it('完整读取本机快照并保留独立重复实例及提醒', async () => {
  const events = [0, 1].map((day) => ({
    externalId: `series:${day}`,
    title: '会议',
    notes: '',
    startAt: 1800000000000 + day * 86400000,
    endAt: 1800003600000 + day * 86400000,
    allDay: false,
    cancelled: false,
    remindAt: 1799999100000 + day * 86400000,
  }));
  const run = vi.fn(async (_request: ProcessRunRequest) => ({
    exitCode: 0,
    stdout: JSON.stringify({ account: 'local:store:folder', meetings: events }),
    stderr: '',
    timedOut: false,
    outputTruncated: false,
  }));
  const read = createLocalOutlookReader({ runner: { run }, platform: 'win32', cwd: '.', env: {} });
  const signal = new AbortController().signal;
  expect(await read(1799990000000, 1801000000000, signal)).toEqual({
    account: 'local:store:folder',
    meetings: events,
  });
  expect(run.mock.calls[0]?.[0]).toMatchObject({ signal, timeoutMs: 120000 });
});

it.each([
  { exitCode: 1 },
  { timedOut: true },
  { outputTruncated: true },
  { stdout: '{}' },
  { stdout: '{' },
  { stdout: JSON.stringify({ account: 'local:folder', meetings: [{ externalId: 'bad' }] }) },
])('失败或不完整的读取不能伪装成空日历：%j', async (failure) => {
  const runner = {
    run: vi.fn(async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ account: 'local:folder', meetings: [] }),
      stderr: '',
      timedOut: false,
      outputTruncated: false,
      ...failure,
    })),
  };
  await expect(
    createLocalOutlookReader({ runner, cwd: '.', platform: 'win32' })(
      0,
      1,
      new AbortController().signal,
    ),
  ).rejects.toThrow();
});
it('非 Windows 和已取消的请求不启动读取进程', async () => {
  const run = vi.fn();
  await expect(
    createLocalOutlookReader({ runner: { run }, cwd: '.', platform: 'darwin' })(
      0,
      1,
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  const controller = new AbortController();
  controller.abort();
  await expect(
    createLocalOutlookReader({ runner: { run }, cwd: '.', platform: 'win32' })(
      0,
      1,
      controller.signal,
    ),
  ).rejects.toThrow();
  expect(run).not.toHaveBeenCalled();
});
