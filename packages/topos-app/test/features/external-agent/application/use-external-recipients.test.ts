import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useExternalRecipients } from '@/features/external-agent/application/use-external-recipients.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const CONTROL_OWNER = '@fixture/external-agent';

function ownerCall(
  handle: (method: string) => unknown | Promise<unknown>,
): ReturnType<typeof vi.fn> {
  return vi.fn((method: string, params?: unknown) => {
    if (method === 'plugin.list') {
      return Promise.resolve([{ id: CONTROL_OWNER, controls: ['external-agent.list'] }]);
    }
    if (method === 'plugin.call') {
      return handle((params as { readonly method: string }).method);
    }
    throw new Error(`非预期调用：${method}`);
  });
}

it('候选消费检测结果且重新检查后解除禁用，认证未知仍能尝试', async () => {
  const profiles = ['claude', 'codex', 'gemini'].map((id) => ({
    id,
    name: id,
    provider: id,
    command: id,
    enabled: true,
  }));
  let catalog = {
    profiles,
    checks: [
      { profileId: 'claude', state: 'incompatible' },
      { profileId: 'codex', state: 'not-authenticated' },
      { profileId: 'gemini', state: 'auth-unknown' },
    ],
  };
  const call = ownerCall(() => catalog);
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  const { result } = renderHook(() =>
    useExternalRecipients({
      port,
      workspaceId: 'w',
      sessionId: 's',
      tasks: [],
      lastInput: { text: '' },
      onConfigure: vi.fn(),
    }),
  );
  await waitFor(() => expect(result.current?.status).toBe('ready'));
  expect(
    result.current?.options.filter((item) => item.unavailableReason).map((item) => item.id),
  ).toEqual(['claude', 'codex']);
  catalog = { profiles, checks: [{ profileId: 'claude', state: 'ready' }] };
  act(() => result.current?.onOpen());
  await waitFor(() =>
    expect(result.current?.options.filter((item) => item.unavailableReason)).toEqual([]),
  );
});

it('区分加载与读取失败，重试后恢复外部候选', async () => {
  let reject!: (error: Error) => void;
  const first = new Promise<unknown>((_, failure) => {
    reject = failure;
  });
  let attempt = 0;
  const call = ownerCall(() => {
    attempt += 1;
    return attempt === 1
      ? first
      : {
          profiles: [
            { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
          ],
        };
  });
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  const { result } = renderHook(() =>
    useExternalRecipients({
      port,
      workspaceId: 'workspace',
      sessionId: 'parent',
      tasks: [],
      lastInput: { text: '' },
      onConfigure: vi.fn(),
    }),
  );
  expect(result.current?.status).toBe('loading');
  await act(async () => reject(new Error('读取失败')));
  await waitFor(() => expect(result.current?.status).toBe('failed'));
  act(() => result.current?.onOpen());
  await waitFor(() => expect(result.current?.status).toBe('ready'));
  expect(result.current?.options.some((item) => item.id === 'codex')).toBe(true);
});

/**
 * **这张表的顺序与每一项的身份。**
 *
 * 顺序不是排版偏好：内置那一位是缺省执行者、永远可用，把它压在几个外部命令行下面，
 * 等于让“我就想让小搭来干”这条最常走的路排在最后。
 *
 * `provider` 那一格是**给图标用的**。少了它，菜单里每一行只能挂同一枚通用终端图标
 * ——四行一模一样的 `>_`，图标不承担任何区分（那正是这次要修的形态）。
 */
it('内置执行者排第一，外部各项带得出自己是哪一家', async () => {
  const call = ownerCall(() => ({
    profiles: [
      { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      { id: 'claude', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
      { id: 'off', name: '停用的', provider: 'gemini', command: 'gemini', enabled: false },
    ],
  }));
  const port = createExternalAgentPort({ call } as unknown as HostBridge)!;
  const { result } = renderHook(() =>
    useExternalRecipients({
      port,
      workspaceId: 'workspace',
      sessionId: 'parent',
      tasks: [],
      lastInput: { text: '' },
      onConfigure: vi.fn(),
    }),
  );

  await waitFor(() => expect(result.current?.status).toBe('ready'));

  const options = result.current?.options ?? [];
  expect(options[0]?.id).toBe('');
  expect(options.map((item) => item.id)).toEqual(['', 'codex', 'claude']);
  expect(options.map((item) => item.provider)).toEqual([undefined, 'codex', 'claude']);
});
