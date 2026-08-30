import { expect, it, vi } from 'vitest';
import { createBoardController } from '@/ui/board-controller.js';
import { createBoardEventListener } from '@/ui/board-events.js';

const board = (id: string) => ({
  topics: [id],
  entries: [{ seq: 1, by: 'member', topic: id, content: id, at: 1 }],
});
it('在途读取合并，同期新事件只补一次当前快照', async () => {
  let done!: (value: unknown) => void;
  const call = vi
    .fn()
    .mockResolvedValueOnce(board('base'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    )
    .mockResolvedValue(board('latest'));
  const controller = createBoardController({ call });
  await controller.setScope('w', 's');
  const first = controller.refresh();
  const second = controller.refresh();
  const third = controller.refresh();
  expect(call).toHaveBeenCalledTimes(2);
  done(board('old'));
  await Promise.all([first, second, third]);
  expect(call).toHaveBeenCalledTimes(3);
  expect(controller.snapshot()).toEqual(board('latest'));
});
it('失败保留当前板，下次触发重试，不能吞掉结论', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(board('base'))
    .mockRejectedValueOnce(new Error('断开'))
    .mockResolvedValue(board('recovered'));
  const controller = createBoardController({ call });
  await controller.setScope('w', 's');
  await expect(controller.refresh()).rejects.toThrow();
  expect(controller.snapshot()).toEqual(board('base'));
  await controller.refresh();
  expect(controller.snapshot()).toEqual(board('recovered'));
});
it('清空或切换会话替换旧板，空scope不读控制面', async () => {
  const call = vi.fn().mockResolvedValue(board('old'));
  const controller = createBoardController({ call });
  await controller.setScope('w', 's');
  await controller.setScope('w', '');
  expect(controller.snapshot()).toEqual({ topics: [], entries: [] });
  expect(call).toHaveBeenCalledOnce();
});
it('作用域切换不复用旧在途请求，迟到旧板无法污染新板', async () => {
  let done!: (value: unknown) => void;
  const call = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          done = resolve;
        }),
    )
    .mockResolvedValue(board('new'));
  const controller = createBoardController({ call });
  const old = controller.setScope('old', 's');
  await controller.setScope('new', 's');
  done(board('old'));
  await old;
  expect(controller.snapshot()).toEqual(board('new'));
});
it('释放中的读不通知已卸载订阅者', async () => {
  let done!: (value: unknown) => void;
  const controller = createBoardController({
    call: () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  });
  const notify = vi.fn();
  controller.subscribe(notify);
  const pending = controller.setScope('w', 's');
  notify.mockClear();
  controller.dispose();
  done(board('old'));
  await pending;
  expect(notify).not.toHaveBeenCalled();
});
it('成员只有到终态才触发读取，报告也能触发，无需黑板工具调用', () => {
  const refresh = vi.fn(async () => undefined);
  const listener = createBoardEventListener(refresh, vi.fn());
  listener({ type: 'member.status', status: 'running' });
  expect(refresh).not.toHaveBeenCalled();
  listener({ type: 'member.status', status: 'completed' });
  listener({ type: 'member.report' });
  expect(refresh).toHaveBeenCalledTimes(2);
});
it('只有写黑板工具结束触发读取，同callId在新运行仍独立', () => {
  const refresh = vi.fn(async () => undefined);
  const listener = createBoardEventListener(refresh, vi.fn());
  listener({ type: 'tool.started', callId: 'one', name: 'Read' }, 'r1');
  listener({ type: 'tool.finished', callId: 'one' }, 'r1');
  expect(refresh).not.toHaveBeenCalled();
  for (const run of ['r1', 'r2']) {
    listener({ type: 'tool.started', callId: 'one', name: 'blackboard_write' }, run);
    listener({ type: 'tool.finished', callId: 'one' }, run);
  }
  expect(refresh).toHaveBeenCalledTimes(2);
});
it('触发读取失败可观察，下一次报告仍可重试', async () => {
  const refresh = vi.fn().mockRejectedValueOnce(new Error('断开')).mockResolvedValue(undefined);
  const error = vi.fn();
  const listener = createBoardEventListener(refresh, error);
  listener({ type: 'member.report' });
  await vi.waitFor(() => expect(error).toHaveBeenCalledOnce());
  listener({ type: 'member.report' });
  expect(refresh).toHaveBeenCalledTimes(2);
});
