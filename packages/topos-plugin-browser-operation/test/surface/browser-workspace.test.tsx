import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { BrowserTask } from '@/surface/BrowserTask.js';
import { BrowserSettings } from '@/surface/BrowserSettings.js';
afterEach(cleanup);

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const AVAILABLE = {
  available: true,
  name: 'Google Chrome',
  executable: CHROME,
  source: 'standard',
};
const view = (executable: string, status: unknown, extra: Record<string, unknown> = {}) => ({
  revision: 3,
  executable,
  status,
  ...extra,
});
const statusOf = () =>
  document.querySelector('[data-browser-status]')?.getAttribute('data-browser-status');
const pathInput = () => screen.getByRole('textbox', { name: '浏览器路径' });
const saveButton = () => screen.getByRole('button', { name: /保\s*存/ });

describe('浏览器设置页', () => {
  it('状态块按后端判据显示；重新检测问后端并换成新状态', async () => {
    const callControl = vi.fn(async (method: string) =>
      method.endsWith('.redetect')
        ? view('', { ...AVAILABLE, version: '158.0.1' })
        : view('', { available: false, reason: 'not-found' }),
    );
    render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    fireEvent.click(document.querySelector('[data-browser-redetect]')!);
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(callControl).toHaveBeenCalledWith('browser-operation.settings.redetect');
  });

  it('保存被拒不改状态并标出原因；有效路径保存后显示已保存与新状态；清空即保存空值', async () => {
    const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method.endsWith('.read')) {
        return view('', { available: false, reason: 'not-found' });
      }
      if (params?.executable === 'chrome') {
        return view('', { available: false, reason: 'not-found' }, { rejected: 'not-absolute' });
      }
      return {
        revision: 4,
        executable: params?.executable,
        status:
          params?.executable === ''
            ? { available: false, reason: 'not-found' }
            : { ...AVAILABLE, executable: params?.executable, source: 'configured' },
      };
    });
    render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
    fireEvent.change(await screen.findByRole('textbox', { name: '浏览器路径' }), {
      target: { value: 'chrome' },
    });
    fireEvent.click(saveButton());
    await waitFor(() =>
      expect(
        document.querySelector('[data-browser-rejected]')?.getAttribute('data-browser-rejected'),
      ).toBe('not-absolute'),
    );
    expect(pathInput().getAttribute('aria-invalid')).toBe('true');
    expect(statusOf()).toBe('not-found');
    fireEvent.change(pathInput(), { target: { value: ' /opt/browsers/chrome ' } });
    expect(document.querySelector('[data-browser-rejected]')).toBeNull();
    fireEvent.click(saveButton());
    await waitFor(() => expect(statusOf()).toBe('available'));
    expect(document.querySelector('[data-browser-saved]')).not.toBeNull();
    expect(callControl).toHaveBeenCalledWith('browser-operation.settings.save', {
      expectedRevision: 3,
      executable: '/opt/browsers/chrome',
    });
    fireEvent.click(screen.getByRole('button', { name: /清\s*空/ }));
    await waitFor(() => expect(statusOf()).toBe('not-found'));
    expect(callControl).toHaveBeenLastCalledWith('browser-operation.settings.save', {
      expectedRevision: 4,
      executable: '',
    });
    expect((pathInput() as HTMLInputElement).value).toBe('');
  });

  it('保存失败保留输入，重试继续使用同一版本', async () => {
    let attempt = 0;
    const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) => {
      if (method.endsWith('.read')) {
        return view('/opt/browser', AVAILABLE);
      }
      if (attempt++ === 0) {
        throw new Error('conflict');
      }
      return view(String(params?.executable), AVAILABLE, { revision: 4 });
    });
    render(<BrowserSettings client={{ callControl } as unknown as PluginSurfaceClient} />);
    fireEvent.change(await screen.findByRole('textbox', { name: '浏览器路径' }), {
      target: { value: '/opt/chromium' },
    });
    fireEvent.click(saveButton());
    await screen.findByRole('alert');
    expect((pathInput() as HTMLInputElement).value).toBe('/opt/chromium');
    fireEvent.click(saveButton());
    await waitFor(() => expect(callControl).toHaveBeenCalledTimes(3));
    expect(callControl.mock.calls[1]).toEqual([
      'browser-operation.settings.save',
      { expectedRevision: 3, executable: '/opt/chromium' },
    ]);
    expect(callControl.mock.calls[2]).toEqual(callControl.mock.calls[1]);
  });
});

function taskClient(status: unknown) {
  let ready = false;
  let authorized = false;
  const call = vi.fn().mockResolvedValue({ workspaceId: 'w', sessionId: 't', title: '整理资料' });
  const report = vi.fn(async () => undefined);
  const callControl = vi.fn(async (method: string) => {
    if (method === 'browser-operation.settings.read') {
      return view('', status);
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
  const client = { call, callControl, report } as unknown as PluginSurfaceClient;
  return { client, callControl, report };
}

describe('任务工作面', () => {
  it('侦测到浏览器时可打开，不向后端传路径；明确授权导航，停止撤销当前任务', async () => {
    const { client, callControl, report } = taskClient(AVAILABLE);
    render(<BrowserTask client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: '打开独立浏览器' }));
    const navigate = await screen.findByRole('button', { name: '允许并打开' });
    // 连上后的下一步是填网址，焦点应已在网址框里。
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '页面地址' })),
    );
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
    expect(callControl).toHaveBeenCalledWith('browser-operation.open', { taskId: 't' });
    expect(report).toHaveBeenCalledWith({ active: true });
  });

  it.each([
    [{ available: false, reason: 'not-found' }, false],
    [{ available: false, reason: 'configured-invalid' }, false],
    [{ available: false, reason: 'cannot-run' }, true],
  ])('侦测结果 %o：能否打开 = %s，与填没填路径无关', async (status, openable) => {
    const { client, report } = taskClient(status);
    render(<BrowserTask client={client} />);
    const open = await screen.findByRole('button', { name: '打开独立浏览器' });
    await waitFor(() =>
      expect(
        document.querySelector('[data-browser-openable]')?.getAttribute('data-browser-openable'),
      ).toBe(String(openable)),
    );
    expect(open).toHaveProperty('disabled', !openable);
    expect(report).toHaveBeenCalledWith({ active: openable });
  });
});
