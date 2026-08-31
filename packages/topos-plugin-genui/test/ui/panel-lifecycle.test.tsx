import { act, fireEvent, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
  createUiExtensionRegistry,
  type UiMountHandle,
  type UiServices,
} from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

it('没有生成内容的会话不显示侧栏入口，也不占用可用侧栏位置', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const panel = { isOpen: false, open: vi.fn(), close: vi.fn(), setAvailable: vi.fn() };
  let handle!: UiMountHandle;
  try {
    await act(async () => {
      handle = slot.launcher!(
        container,
        { workspaceId: '测试', sessionId: 's', panel },
        {
          owner,
          services: { control: { call: async () => ({ panels: [] }) } },
        },
      ) as UiMountHandle;
    });
    expect(container.querySelector('button')).toBeNull();
    expect(panel.setAvailable).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => handle?.dispose());
    container.remove();
  }
});

it('新结果到达后可反复打开关闭而不重读，切换会话时隐藏旧入口并释放订阅', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const panel = { isOpen: false, open: vi.fn(), close: vi.fn(), setAvailable: vi.fn() };
  const call = vi.fn().mockResolvedValue({ panels: [] });
  let listener!: Parameters<NonNullable<UiServices['events']>['subscribe']>[1];
  const off = vi.fn();
  const services: UiServices = {
    control: { call },
    events: {
      subscribe: (_id, receive) => {
        listener = receive;
        return off;
      },
    },
  };
  let handle!: UiMountHandle;
  try {
    await act(async () => {
      handle = slot.launcher!(
        container,
        { workspaceId: '测试', sessionId: 's', panel },
        {
          owner,
          services,
        },
      ) as UiMountHandle;
    });
    call.mockResolvedValue({
      panels: [{ id: 'c', document: { items: [{ type: 'text', content: '结果' }] } }],
    });
    await act(async () =>
      listener({ event: { type: 'run.finished' }, replay: false, seq: 1, runId: 'r' }),
    );
    fireEvent.click(within(container).getByRole('button', { name: '打开交互界面' }));
    expect(panel.open).toHaveBeenCalledOnce();
    expect(panel.setAvailable).toHaveBeenLastCalledWith(true);
    const reads = call.mock.calls.length;
    await act(async () =>
      handle.update({ workspaceId: '测试', sessionId: 's', panel: { ...panel, isOpen: true } }),
    );
    fireEvent.click(within(container).getByRole('button', { name: '关闭交互界面' }));
    expect(panel.close).toHaveBeenCalledOnce();
    await act(async () => handle.update({ workspaceId: '测试', sessionId: 's', panel }));
    expect(within(container).getByRole('button', { name: '打开交互界面' })).not.toBeNull();
    expect(call).toHaveBeenCalledTimes(reads);
    call.mockResolvedValue({ panels: [] });
    await act(async () => handle.update({ workspaceId: '测试', sessionId: 'new', panel }));
    expect(container.querySelector('button')).toBeNull();
    expect(panel.setAvailable).toHaveBeenLastCalledWith(false);
    expect(off).toHaveBeenCalledOnce();
  } finally {
    await act(async () => handle?.dispose());
    container.remove();
  }
  expect(off).toHaveBeenCalledTimes(2);
});

it('读取失败时仍可关闭侧栏，并可直接重试恢复内容', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const panel = { isOpen: true, open: vi.fn(), close: vi.fn(), setAvailable: vi.fn() };
  const call = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({
      panels: [
        {
          id: 'c',
          document: { items: [{ type: 'input', id: 'x', label: '字段', value: 'restored' }] },
        },
      ],
    });
  let handle!: UiMountHandle;
  try {
    await act(async () => {
      handle = slot.mount(
        container,
        { workspaceId: '测试', sessionId: 's', panel },
        {
          owner,
          services: { control: { call } },
        },
      ) as UiMountHandle;
    });
    fireEvent.click(within(container).getByRole('button', { name: '关闭交互界面' }));
    expect(panel.close).toHaveBeenCalledOnce();
    await act(async () => fireEvent.click(within(container).getByRole('button', { name: '重试' })));
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('input')?.value).toBe('restored');
  } finally {
    await act(async () => handle?.dispose());
    container.remove();
  }
});

it('首次读取失败后保留重试入口，不依赖新事件恢复', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  expect(slot.launcher).toBe(slot.mount);
  const container = document.createElement('div');
  document.body.append(container);
  const panel = { isOpen: false, open: vi.fn(), close: vi.fn(), setAvailable: vi.fn() };
  const call = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ panels: [] });
  let handle!: UiMountHandle;
  try {
    await act(async () => {
      handle = slot.launcher!(
        container,
        { workspaceId: '测试', sessionId: 's', panel },
        {
          owner,
          services: { control: { call } },
        },
      ) as UiMountHandle;
    });
    expect(panel.setAvailable).toHaveBeenLastCalledWith(true);
    await act(async () =>
      fireEvent.click(within(container).getByRole('button', { name: '重试交互界面' })),
    );
    expect(call).toHaveBeenCalledTimes(2);
    expect(container.querySelector('button')).toBeNull();
    expect(panel.setAvailable).toHaveBeenLastCalledWith(false);
  } finally {
    await act(async () => handle?.dispose());
    container.remove();
  }
});
