// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CompanionApp } from '@/surface/CompanionApp.js';
import { createPort } from '@/surface/port.js';
import { createCompanionControl } from '@/control.js';
import { fixture } from '@/../test/fixture.js';
import type { Companion } from '@/types.js';
afterEach(cleanup);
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
