import { expect, it, vi } from 'vitest';
import { openOverlayCount, registerOpenOverlay } from '@/overlay-registry.js';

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
  const { confirmOverlay } = await import('@/AppOverlay.js');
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
  const { confirmOverlay } = await import('@/AppOverlay.js');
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
