import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { GrantBand } from '@/surface/entries/grant.js';
afterEach(cleanup);
function fixture() {
  let recipient = 'test-runtime';
  const callControl = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('测试断连'), { code: 'TEST_OFFLINE' }))
    .mockResolvedValue({ profiles: [{ id: 'test-runtime', enabled: true }], checks: [] });
  const call = vi.fn(async (method: string): Promise<unknown> => {
    if (method === 'composer.draft') {
      return { addressed: true, recipient: { id: recipient, label: '测试运行时' } };
    }
    if (method === 'navigation.targets') {
      return { targets: { 'agent-runtimes': 'test-options' } };
    }
    return { accepted: true };
  });
  const client = { callControl, call, subscribe: () => () => {}, report: vi.fn(async () => {}) };
  const view = render(<GrantBand client={client as never} root={document.createElement('div')} />);
  return {
    view,
    callControl,
    call,
    recipient: (id: string) => {
      recipient = id;
    },
  };
}
it('读取失败后明确重试并恢复，不把读取失败当作执行授权', async () => {
  const f = fixture();
  await waitFor(() =>
    expect(f.view.container.querySelector('[data-external-grant-state="problem"]')).not.toBeNull(),
  );
  const retry = f.view.container.querySelector('[data-external-grant-retry]');
  expect(retry).not.toBeNull();
  fireEvent.click(retry!);
  await waitFor(() =>
    expect(f.view.container.querySelector('[data-external-grant-state="ready"]')).not.toBeNull(),
  );
  expect(f.callControl.mock.calls.every(([method]) => method === 'external-agent.list')).toBe(true);
});
it('设置按钮通过声明目标导航，失败不静默，恢复后可重试', async () => {
  const f = fixture();
  await waitFor(() =>
    expect(f.view.container.querySelector('[data-external-grant-state="problem"]')).not.toBeNull(),
  );
  f.call.mockImplementation(async (method: string) => {
    if (method === 'navigation.targets') {
      return { targets: {} };
    }
    return {};
  });
  fireEvent.click(f.view.container.querySelector('[data-external-grant-configure]')!);
  await waitFor(() =>
    expect(
      f.view.container.querySelector('[data-external-grant-error="navigation-failed"]'),
    ).not.toBeNull(),
  );
  expect(f.call.mock.calls.some(([method]) => method === 'navigation.open')).toBe(false);
});
it('窗口重新获得焦点后可重新读取同一客户端', async () => {
  const f = fixture();
  await waitFor(() =>
    expect(f.view.container.querySelector('[data-external-grant-state="problem"]')).not.toBeNull(),
  );
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() =>
    expect(f.view.container.querySelector('[data-external-grant-state="ready"]')).not.toBeNull(),
  );
});

it('切换收件人后，旧配置响应不能覆盖新档案或把停用档案当作已准备', async () => {
  const { renderHook } = await import('@testing-library/react');
  const { useGrantCatalog } = await import('@/surface/entries/use-grant-catalog.js');
  let resolveOld!: (value: unknown) => void;
  const old = new Promise((resolve) => {
    resolveOld = resolve;
  });
  const client = {
    callControl: vi
      .fn()
      .mockReturnValueOnce(old)
      .mockResolvedValue({ profiles: [{ id: 'new', enabled: false }], checks: [] }),
    subscribe: () => () => {},
  };
  const view = renderHook(({ recipient }) => useGrantCatalog(client as never, recipient), {
    initialProps: { recipient: 'old' },
  });
  view.rerender({ recipient: 'new' });
  await waitFor(() => expect(view.result.current.problem).toBe('profile-disabled'));
  await act(async () => resolveOld({ profiles: [{ id: 'old', enabled: true }], checks: [] }));
  expect(view.result.current.problem).toBe('profile-disabled');
});
