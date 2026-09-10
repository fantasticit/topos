import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useExternalRecipients } from '@/features/external-agent/application/use-external-recipients.js';
import { createExternalAgentPort } from '@/features/external-agent/data/port.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

it('区分加载与读取失败，重试后恢复外部候选', async () => {
  let reject!: (error: Error) => void;
  const first = new Promise<unknown>((_, failure) => {
    reject = failure;
  });
  const call = vi
    .fn()
    .mockReturnValueOnce(first)
    .mockResolvedValue({
      profiles: [
        { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      ],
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
