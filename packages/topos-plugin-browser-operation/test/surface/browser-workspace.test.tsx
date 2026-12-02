import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { BrowserTask } from '@/surface/BrowserTask.js';
import { BrowserSettings } from '@/surface/BrowserSettings.js';
afterEach(cleanup);
it('设置保存失败保留程序路径，重试继续使用同一版本', async () => {
  let attempt = 0;
  const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method.endsWith('.read')) {
      return { revision: 3, executable: '/opt/browser' };
    }
    if (attempt++ === 0) {
      throw new Error('conflict');
    }
    return { revision: 4, executable: params?.executable };
  });
  render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
  fireEvent.change(await screen.findByRole('textbox', { name: '浏览器程序' }), {
    target: { value: '/opt/chromium' },
  });
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: /保\s*存/ }));
  await waitFor(() => expect(callControl).toHaveBeenCalledTimes(3));
  expect(callControl.mock.calls[1]).toEqual([
    'browser-operation.settings.save',
    { expectedRevision: 3, executable: '/opt/chromium' },
  ]);
  expect(callControl.mock.calls[2]).toEqual(callControl.mock.calls[1]);
});
it('任务工作面从真实上下文启动、明确授权导航，停止撤销当前任务', async () => {
  let ready = false;
  let authorized = false;
  const call = vi.fn().mockResolvedValue({ workspaceId: 'w', sessionId: 't', title: '整理资料' });
  const callControl = vi.fn(async (method: string) => {
    if (method === 'browser-operation.settings.read') {
      return { executable: '/opt/chromium' };
    }
    if (method === 'browser-operation.open') {
      ready = true;
    }
    if (method === 'browser-operation.grant') {
      authorized = true;
    }
    if (method === 'browser-operation.cancel') {
      ready = false;
      authorized = false;
    }
    return { ready, authorized };
  });
  render(
    <BrowserTask
      client={
        {
          call,
          callControl,
          report: vi.fn(async () => undefined),
        } as unknown as PluginSurfaceClient
      }
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '打开独立浏览器' }));
  const navigate = await screen.findByRole('button', { name: '允许并打开' });
  fireEvent.change(screen.getByRole('textbox', { name: '页面地址' }), {
    target: { value: 'http://127.0.0.1/project' },
  });
  await waitFor(() => expect(navigate).toHaveProperty('disabled', false));
  fireEvent.click(navigate);
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('browser-operation.execute', {
      taskId: 't',
      action: { kind: 'navigate', url: 'http://127.0.0.1/project' },
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '读取页面' })).toHaveProperty('disabled', false),
  );
  fireEvent.click(screen.getByRole('button', { name: '停止并关闭浏览器' }));
  await waitFor(() =>
    expect(callControl).toHaveBeenCalledWith('browser-operation.cancel', { taskId: 't' }),
  );
  expect(callControl).toHaveBeenCalledWith('browser-operation.open', {
    taskId: 't',
    executable: '/opt/chromium',
  });
});
