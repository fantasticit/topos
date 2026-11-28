// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CompanionApp } from '@/surface/CompanionApp.js';
import { createPort } from '@/surface/port.js';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';
afterEach(cleanup);
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
vi.stubGlobal('ResizeObserver', ResizeObserverStub);
const computed = window.getComputedStyle.bind(window);
window.getComputedStyle = (element) => computed(element);
Object.defineProperty(window, 'matchMedia', {
  value: () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  }),
});
it('侧栏路由通过真实控制面打开固定平台会话，不再维护第二份输入与消息', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const callControl = vi.fn(
    async (method: string, params: Readonly<Record<string, unknown>> = {}) =>
      control.handle(f.context, method, params as Record<string, unknown>),
  );
  const one = (await callControl('companions.create', {
    name: '核对助理',
    definitionId: 'role',
    requestId: 'create',
  })) as Companion;
  const call = vi.fn(async () => ({ accepted: true }));
  const port = createPort({ call, callControl }, 'w1');
  const view = render(
    <CompanionApp
      port={port}
      input={{ view: 'conversation', conversationId: one.conversationId }}
    />,
  );
  await waitFor(() =>
    expect(call).toHaveBeenCalledWith('conversation.open', {
      workspaceId: 'w1',
      sessionId: one.canonicalSessionId,
    }),
  );
  expect(view.queryByRole('textbox')).toBeNull();
  expect(f.submit).not.toHaveBeenCalled();
  expect(callControl.mock.calls.some(([method]) => method === 'companions.ensure-main')).toBe(true);
});

it('管理入口保留位置历史，恢复位置不创建伙伴或打开会话', async () => {
  const call = vi.fn(async (_method: string, _input?: Readonly<Record<string, unknown>>) => null);
  const callControl = vi.fn(async (_method: string) => []);
  let restore: ((value: string | null) => void) | undefined;
  const port = createPort(
    {
      call,
      callControl,
      onLocation: (listener) => {
        restore = listener;
        return () => undefined;
      },
    },
    'w1',
  );
  const view = render(<CompanionApp port={port} input={{}} />);
  const create = await view.findByRole('button', { name: '新建伙伴' });
  fireEvent.click(create);
  await view.findByRole('dialog');
  expect(call).toHaveBeenCalledWith('navigation.location', {
    value: JSON.stringify({ view: 'create', selected: '' }),
  });
  act(() => restore?.(JSON.stringify({ view: 'list', selected: '' })));
  await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  expect(callControl.mock.calls.map(([method]) => method)).toEqual(['companions.list']);
  expect(call.mock.calls.some(([method]) => method === 'conversation.open')).toBe(false);
});

it('列表行打开失败后重试重新执行目标准备与会话导航', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const callControl = vi.fn(
    async (method: string, params: Readonly<Record<string, unknown>> = {}) =>
      control.handle(f.context, method, params as Record<string, unknown>),
  );
  const one = (await callControl('companions.create', {
    name: '核对助理',
    definitionId: 'role',
    requestId: 'create',
  })) as Companion;
  let failed = true;
  const call = vi.fn(async (method: string) => {
    if (method === 'conversation.open' && failed) {
      throw new Error('unavailable');
    }
    return { accepted: true };
  });
  const view = render(<CompanionApp port={createPort({ call, callControl }, 'w1')} input={{}} />);
  fireEvent.click(await view.findByRole('button', { name: one.name }));
  await view.findByRole('alert');
  failed = false;
  fireEvent.click(view.getByRole('alert').querySelector('button')!);
  await waitFor(() =>
    expect(call.mock.calls.filter(([method]) => method === 'conversation.open')).toHaveLength(2),
  );
  await waitFor(() => expect(view.queryByRole('alert')).toBeNull());
  expect(
    callControl.mock.calls.filter(([method]) => method === 'companions.ensure-main'),
  ).toHaveLength(2);
});

it('列表页头搜索筛选真实伙伴，查询与清除不创建或打开对话', async () => {
  const f = fixture();
  const control = createCompanionControl();
  const callControl = vi.fn(
    async (method: string, params: Readonly<Record<string, unknown>> = {}) =>
      control.handle(f.context, method, params as Record<string, unknown>),
  );
  await callControl('companions.create', {
    name: 'alpha-person',
    definitionId: 'role',
    requestId: 'alpha',
  });
  await callControl('companions.create', {
    name: 'beta-person',
    definitionId: 'role',
    requestId: 'beta',
  });
  const call = vi.fn(async () => null);
  const view = render(<CompanionApp port={createPort({ call, callControl }, 'w1')} input={{}} />);
  const trigger = await view.findByRole('button', { name: '搜索伙伴' });
  call.mockClear();
  expect(trigger.closest('header')).not.toBeNull();
  fireEvent.click(trigger);
  fireEvent.change(view.getByRole('searchbox'), { target: { value: 'alpha-person' } });
  expect(view.getByRole('button', { name: 'alpha-person' })).toBeDefined();
  expect(view.queryByRole('button', { name: 'beta-person' })).toBeNull();
  fireEvent.keyDown(view.getByRole('searchbox'), { key: 'Escape' });
  expect(view.getByRole('button', { name: 'beta-person' })).toBeDefined();
  expect(callControl.mock.calls.filter(([method]) => method === 'companions.create')).toHaveLength(
    2,
  );
  expect(callControl.mock.calls.some(([method]) => method === 'companions.ensure-main')).toBe(
    false,
  );
  expect(call).not.toHaveBeenCalled();
});
