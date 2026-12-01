import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { Profiler } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@/app/App.js';
import { createFakeHost } from '@/../test/fake-host.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('R35 真实应用连续切换后目标呈现且提交次数有界', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  const sessions = ['s1', 's2', 's3'].map((sessionId) => ({
    sessionId,
    workspaceId: 'main',
    phase: 'idle',
    preview: sessionId,
  }));
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return sessions;
    }
    return original(method, params);
  };
  let commits = 0;
  const view = render(
    <Profiler
      id="r35"
      onRender={() => {
        commits++;
      }}
    >
      <App bridge={host} />
    </Profiler>,
  );
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  for (const sessionId of ['s1', 's2', 's3', 's1']) {
    const row = await waitFor(() => {
      const found = view.container.querySelector(`[data-session="${sessionId}"]`);
      expect(found).not.toBeNull();
      return found!;
    });
    const before = commits;
    fireEvent.click(row);
    await waitFor(() => expect(host.attached).toContain(sessionId));
    act(() => host.emit({ type: 'status', sessionId, phase: 'idle', pending: [] }));
    await waitFor(() =>
      expect(
        view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id'),
      ).toBe(sessionId),
    );
    expect(commits - before).toBeLessThan(100);
  }
  console.info('R35_APP', JSON.stringify({ commits, attached: host.attached }));
});
