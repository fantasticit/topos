import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, waitFor } from '@testing-library/react';
import { createUiExtensionRegistry, type UiServices } from '@topos/ui-extension';
import { activateUi, owner } from '@/ui/index.js';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

it('结果仍待落盘时卸载会清除活跃补读定时器，后续时间推进不再请求', async () => {
  vi.useFakeTimers();
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn().mockResolvedValue({ panels: [], pending: ['unfinished'] });
  const services = { control: { call } } as unknown as UiServices;
  let handle: { dispose(): void };
  await act(async () => {
    handle = slot.mount(
      container,
      { workspaceId: 'ws', sessionId: 's' },
      { owner, services },
    ) as typeof handle;
  });
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(call).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBeGreaterThan(0);

  await act(async () => handle.dispose());
  expect(vi.getTimerCount()).toBe(0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(16_000);
  });
  expect(call).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it('中止后结果延迟落盘仍条件补读，结果出现与卸载都停止定时器', async () => {
  vi.useFakeTimers();
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn().mockResolvedValue({ panels: [], pending: ['c'] });
  const services = { control: { call } } as unknown as UiServices;
  let handle: { dispose(): void };
  await act(async () => {
    handle = slot.mount(
      container,
      { workspaceId: 'ws', sessionId: 's' },
      { owner, services },
    ) as typeof handle;
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(call.mock.calls.length).toBeGreaterThan(1);
  call.mockResolvedValue({
    pending: [],
    panels: [
      { id: 'c', document: { items: [{ type: 'input', id: 'x', label: '字段', value: 'late' }] } },
    ],
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8000);
  });
  expect(container.querySelector('input')?.value).toBe('late');
  const count = call.mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(8000);
  });
  expect(call).toHaveBeenCalledTimes(count);
  await act(async () => handle.dispose());
  expect(vi.getTimerCount()).toBe(0);
});

it('真实围栏座位把表单动作送回所属会话，撤销释放根', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.keyed('markdown.fence', 'topos-ui', 'session');
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn().mockResolvedValue({ accepted: true });
  const services = { control: { call } } as unknown as UiServices;
  const data = {
    items: [
      { type: 'input', id: 'topic', label: '主题' },
      { type: 'button', label: '确认', action: '分析' },
    ],
  };
  let handle: unknown;
  await act(async () => {
    handle = slot!.mount(
      container,
      {
        code: JSON.stringify(data),
        language: 'topos-ui',
        live: false,
        workspaceId: 'ws',
        sessionId: 's',
      },
      { owner, services },
    );
  });
  fireEvent.change(container.querySelector('input')!, { target: { value: '统计' } });
  fireEvent.click(container.querySelector('button')!);
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith(`${owner}.submit`, {
      workspaceId: 'ws',
      sessionId: 's',
      document: data,
      action: '分析',
      values: { topic: '统计' },
    }),
  );
  await act(async () => {
    (handle as { dispose(): void }).dispose();
  });
  expect(container.childElementCount).toBe(0);
});

it('缺少提交端口时保留本地输入，显示可访问原因并禁用提交', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.keyed('markdown.fence', 'topos-ui')!;
  const container = document.createElement('div');
  document.body.append(container);
  let handle: { dispose(): void };
  await act(async () => {
    handle = slot.mount(
      container,
      {
        code: JSON.stringify({
          items: [
            { type: 'input', id: 'x', label: '字段' },
            { type: 'button', label: '提交', action: '继续' },
          ],
        }),
        live: false,
      },
      { owner, services: {} },
    ) as typeof handle;
  });
  expect(container.querySelector('input')?.disabled).toBe(false);
  expect(container.querySelector('button')?.disabled).toBe(true);
  expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
  await act(async () => handle.dispose());
});

it('会话侧栏读取历史并订阅新结果，切换后迟到响应不能污染当前会话', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  let resolveOld: (value: unknown) => void = () => {};
  const call = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    )
    .mockResolvedValue({
      panels: [
        {
          id: 'c2',
          document: {
            title: '第二会话',
            items: [{ type: 'input', id: 'field', label: '字段', value: 'new' }],
          },
        },
      ],
    });
  const off = vi.fn();
  const subscribe = vi.fn().mockReturnValue(off);
  const services = { control: { call }, events: { subscribe } } as unknown as UiServices;
  let handle: { update(value: unknown): void; dispose(): void };
  await act(async () => {
    handle = slot.mount(
      container,
      { workspaceId: 'ws', sessionId: 'old' },
      { owner, services },
    ) as typeof handle;
  });
  await act(async () => handle.update({ workspaceId: 'ws', sessionId: 'new' }));
  await waitFor(() => expect(container.querySelector('input')?.value).toBe('new'));
  await act(async () => resolveOld({ panels: [] }));
  expect(container.querySelector('input')?.value).toBe('new');
  expect(off).toHaveBeenCalledTimes(1);
  await act(async () => handle.dispose());
  expect(off).toHaveBeenCalledTimes(2);
});

it('成功工具通过持久历史显示完整界面，而失败工具不会变成可操作表单', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.keyed('transcript.tool', 'genui_render')!;
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn().mockResolvedValue({
    panels: [
      {
        id: 'c1',
        document: { items: [{ type: 'input', id: 'x', label: '数据', value: '完整' }] },
      },
    ],
  });
  let handle: { update(value: unknown): void; dispose(): void };
  const services = { control: { call } } as unknown as UiServices;
  await act(async () => {
    handle = slot.mount(
      container,
      { workspaceId: 'ws', sessionId: 's', row: { callId: 'c1', frozen: true } },
      { owner, services },
    ) as typeof handle;
  });
  await waitFor(() => expect(container.querySelector('input')?.value).toBe('完整'));
  await act(async () =>
    handle.update({
      workspaceId: 'ws',
      sessionId: 's',
      row: { callId: 'c1', frozen: true, status: 'failed', preview: 'invalid' },
    }),
  );
  expect(container.querySelector('input')).toBeNull();
  await act(async () => handle.dispose());
});

it('工具结束早于日志落盘时，在运行落定后再次读取成功结果', async () => {
  const registry = createUiExtensionRegistry();
  await registry.activate(owner, activateUi);
  const slot = registry.list('transcript.aside')[0]!;
  const container = document.createElement('div');
  document.body.append(container);
  const call = vi.fn().mockResolvedValue({ panels: [] });
  let listener: (frame: unknown) => void = () => {};
  const services = {
    control: { call },
    events: {
      subscribe: (_id: string, fn: typeof listener) => {
        listener = fn;
        return () => {};
      },
    },
  } as unknown as UiServices;
  let handle: { dispose(): void };
  await act(async () => {
    handle = slot.mount(
      container,
      { workspaceId: 'ws', sessionId: 's' },
      { owner, services },
    ) as typeof handle;
  });
  await act(async () =>
    listener({ event: { type: 'tool.finished', name: 'genui_render' }, replay: false }),
  );
  call.mockResolvedValue({
    panels: [
      {
        id: 'c',
        document: { items: [{ type: 'input', id: 'x', label: '字段', value: 'persisted' }] },
      },
    ],
  });
  await act(async () => listener({ event: { type: 'run.finished' }, replay: false }));
  await waitFor(() => expect(container.querySelector('input')?.value).toBe('persisted'));
  await act(async () => handle.dispose());
});
