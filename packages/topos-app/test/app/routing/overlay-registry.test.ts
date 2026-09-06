import { openOverlayCount, registerOpenOverlay } from '@/shared/ui/overlay-registry.js';
import { fireEvent } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  document.body.replaceChildren();
});

it('浮层开合计数，叠开叠关都对得上', () => {
  expect(openOverlayCount()).toBe(0);
  const first = registerOpenOverlay();
  const second = registerOpenOverlay();
  expect(openOverlayCount()).toBe(2);
  first();
  expect(openOverlayCount()).toBe(1);
  second();
  expect(openOverlayCount()).toBe(0);
});

it('同一个释放函数调第二次不会把计数拖到负数', () => {
  const release = registerOpenOverlay();
  release();
  release();
  expect(openOverlayCount()).toBe(0);
});

/**
 * 命令式确认框的释放**不许**挂在 `afterClose` 上：那条回调由 rc-dialog 的 `CSSMotion`
 * 驱动，而对话框那个 `CSSMotion` 没有 `motionDeadline`——离场动画事件不来时它永远不到，
 * 账本就再也回不到零，整个应用的快捷键随之永久失效。正是这次要修的那条病。
 */
it('确认框在用户点下按钮那一刻就销账，不等关闭动画', async () => {
  const { Modal } = await import('antd');
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  const captured: Record<string, unknown>[] = [];
  const spy = vi.spyOn(Modal, 'confirm').mockImplementation((config) => {
    captured.push(config as Record<string, unknown>);
    return { destroy: () => undefined, update: () => undefined };
  });

  confirmOverlay({ title: '删除' });
  expect(openOverlayCount()).toBe(1);
  await (captured[0]?.onCancel as () => void | Promise<void>)?.();
  expect(openOverlayCount()).toBe(0);

  confirmOverlay({ title: '删除' });
  await (captured[1]?.onOk as () => void | Promise<void>)?.();
  expect(openOverlayCount()).toBe(0);
  spy.mockRestore();
});

it('确认动作被拒时浮层还开着，账不能提前销掉', async () => {
  const { Modal } = await import('antd');
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  const captured: Record<string, unknown>[] = [];
  const spy = vi.spyOn(Modal, 'confirm').mockImplementation((config) => {
    captured.push(config as Record<string, unknown>);
    return { destroy: () => undefined, update: () => undefined };
  });

  confirmOverlay({ title: '删除', onOk: () => Promise.reject(new Error('拒绝')) });
  await expect((captured[0]?.onOk as () => Promise<void>)()).rejects.toThrow();
  expect(openOverlayCount()).toBe(1);
  await (captured[0]?.onCancel as () => void)?.();
  expect(openOverlayCount()).toBe(0);
  spy.mockRestore();
});

/*
 * 上面两条把 antd 换成了桩——它们只问「包装往 config 里塞了会销账的回调」，不问真实的
 * antd 会不会调用它们。这三条补的正是后半句：驱动真实的确认框，走用户真会走的三条关闭
 * 路径。实测 Esc 那条上 antd 会把我们传进去的 `onCancel` **硬覆盖**掉
 * （`ConfirmDialog` 渲染 `Modal` 时 `onCancel` 写在 `...modalProps` 之后），我们那份要等
 * `afterClose` 之后才被 `destroy` 回调——也就是整条挂在没有 `motionDeadline` 的动画链上。
 */
const settleFrames = async () => {
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
};

it('按 Esc 关掉确认框时当场销账，不等关闭动画', async () => {
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  confirmOverlay({ title: '删除' });
  await settleFrames();
  expect(openOverlayCount()).toBe(1);

  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape', keyCode: 27 });
  expect(openOverlayCount()).toBe(0);
});

it('点取消按钮时当场销账', async () => {
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  confirmOverlay({ title: '删除' });
  await settleFrames();
  const cancel = document.querySelectorAll('.ant-btn')[0];
  fireEvent.click(cancel as Element);
  expect(openOverlayCount()).toBe(0);
});

it('确认框不接受键盘关闭时，Esc 不销账', async () => {
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  const handle = confirmOverlay({ title: '删除', keyboard: false });
  await settleFrames();
  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape', keyCode: 27 });
  expect(openOverlayCount()).toBe(1);
  handle.destroy();
  expect(openOverlayCount()).toBe(0);
});

/**
 * antd 看 `onOk.length` 决定语义：声明了参数就是「手动关闭」，antd 传一个 `close` 给它
 * 并且不自动收起浮层（`ActionButton` 里的 `actionFn.length` 分支）。包装若一律写成剩余
 * 参数，`Function.length` 是 0，任何按文档写 `onOk: (close) => …` 的调用方都会拿到
 * 「点一下就关了、`close` 是 undefined」的怪相。
 */
it('保住 onOk 的参数个数，不把手动关闭的语义压平', async () => {
  const { Modal } = await import('antd');
  const { confirmOverlay } = await import('@/shared/ui/AppOverlay.js');
  const captured: Record<string, unknown>[] = [];
  const spy = vi.spyOn(Modal, 'confirm').mockImplementation((config) => {
    captured.push(config as Record<string, unknown>);
    return { destroy: () => undefined, update: () => undefined };
  });

  confirmOverlay({ title: '删除', onOk: (close) => void close });
  expect((captured[0]?.onOk as () => void).length).toBe(1);

  confirmOverlay({ title: '删除', onOk: () => undefined });
  expect((captured[1]?.onOk as () => void).length).toBe(0);
  spy.mockRestore();
});
