// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TerminalPane } from '@/surface/terminal-workspace.js';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
const io = vi.hoisted(() => ({
  instances: [] as {
    data(text: string): void;
    resize(size: { cols: number; rows: number }): void;
    key(event: KeyboardEvent): boolean;
    selection: string;
    paste: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    options = {};
    cols = 91;
    rows = 32;
    data = (_text: string) => undefined;
    resize = (_size: { cols: number; rows: number }) => undefined;
    write = vi.fn();
    dispose = vi.fn();
    constructor() {
      io.instances.push(this);
    }
    loadAddon() {}
    open() {}
    focus() {}
    selection = '';
    key = (_event: KeyboardEvent) => true;
    getSelection() {
      return this.selection;
    }
    paste = vi.fn();
    attachCustomKeyEventHandler(handler: typeof this.key) {
      this.key = handler;
    }
    onData(listener: typeof this.data) {
      this.data = listener;
      return { dispose() {} };
    }
    onResize(listener: typeof this.resize) {
      this.resize = listener;
      return { dispose() {} };
    }
  },
}));
vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit() {}
  },
}));
beforeEach(() => {
  io.instances.length = 0;
});
const descriptor = {
  id: 'terminal',
  generation: 'generation',
  workspaceId: 'workspace',
  sessionId: 'session',
  state: 'running',
};
function fixture(authorized = true, restored = false) {
  let list = restored ? [descriptor] : [];
  const call = vi.fn(async () => ({ authorized }));
  const callControl = vi.fn(
    async (method: string, params?: Record<string, unknown>): Promise<unknown> => {
      if (method === 'terminal.list') {
        return list;
      }
      if (method === 'terminal.preferences.read') {
        return {
          document: { value: { shellId: 'bash' } },
          shells: [{ id: 'bash', command: '/bin/bash' }],
        };
      }
      if (method === 'terminal.read') {
        return {
          ...descriptor,
          id: params!.id,
          chunks: [{ sequence: 1, text: '\u001b[32mPTY\u001b[0m' }],
          sequence: 1,
          gap: false,
        };
      }
      if (method === 'terminal.open') {
        const next = { ...descriptor, id: `opened-${list.length}` };
        list = [...list, next];
        return next;
      }
      return descriptor;
    },
  );
  const client = {
    call,
    callControl,
    report: vi.fn(async () => undefined),
  } as unknown as PluginSurfaceClient;
  const view = render(
    <TerminalPane
      client={client}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="session"
    />,
  );
  return { ...view, client, call, callControl };
}
it.each([false, true])('用户主动操作且授权结果为 %s 时才启动', async (authorized) => {
  const f = fixture(authorized);
  await waitFor(() => expect(f.callControl).toHaveBeenCalledWith('terminal.list'));
  expect(f.call).not.toHaveBeenCalled();
  const create = screen.getAllByRole('button', { name: '新建终端' })[0]!;
  await waitFor(() => expect(create).toHaveProperty('disabled', false));
  fireEvent.click(create);
  await waitFor(() =>
    expect(f.call).toHaveBeenCalledWith('process-grants.authorize', {
      requests: [{ requestId: 'interactive', executableId: 'shell-bash', command: '/bin/bash' }],
    }),
  );
  await waitFor(() =>
    expect(f.callControl.mock.calls.some(([method]) => method === 'terminal.open')).toBe(
      authorized,
    ),
  );
});
it('逐键输入与尺寸绑定当前代，ANSI 输出不剥离，卸载回收渲染器', async () => {
  const f = fixture(true, true);
  await waitFor(() => expect(io.instances).toHaveLength(1));
  const terminal = io.instances[0]!;
  for (const text of [' ', '\t', '\r', '\u001b[A', '\u0003', '粘贴\r第二行']) {
    act(() => terminal.data(text));
    await waitFor(() =>
      expect(f.callControl).toHaveBeenCalledWith('terminal.write', {
        workspaceId: 'workspace',
        sessionId: 'session',
        id: 'terminal',
        generation: 'generation',
        text,
      }),
    );
  }
  act(() => terminal.resize({ cols: 123, rows: 45 }));
  await waitFor(() =>
    expect(f.callControl).toHaveBeenCalledWith('terminal.resize', {
      workspaceId: 'workspace',
      sessionId: 'session',
      id: 'terminal',
      generation: 'generation',
      columns: 123,
      rows: 45,
    }),
  );
  await waitFor(() => expect(terminal.write).toHaveBeenCalledWith('\u001b[32mPTY\u001b[0m'));
  f.unmount();
  expect(terminal.dispose).toHaveBeenCalledOnce();
});
it('关闭只作用于指定实例，切换不会启动或关闭后台进程', async () => {
  const f = fixture(true, true);
  await screen.findByRole('tab');
  fireEvent.click(screen.getByRole('button', { name: '新建终端' }));
  await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(2));
  fireEvent.click(screen.getAllByRole('tab')[0]!);
  expect(f.callControl.mock.calls.filter(([method]) => method === 'terminal.open')).toHaveLength(1);
  expect(f.callControl.mock.calls.filter(([method]) => method === 'terminal.close')).toHaveLength(
    0,
  );
  fireEvent.click(screen.getByRole('button', { name: '关闭终端 2' }));
  await waitFor(() =>
    expect(f.callControl).toHaveBeenCalledWith('terminal.close', {
      workspaceId: 'workspace',
      sessionId: 'session',
      id: 'opened-1',
      generation: 'generation',
    }),
  );
  await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(1));
});
it('切换作用域后，旧读取不能写入新实例', async () => {
  const f = fixture(true, true);
  await waitFor(() => expect(io.instances).toHaveLength(1));
  let release!: (value: unknown) => void;
  f.callControl.mockImplementation(async (method) => {
    if (method === 'terminal.read') {
      return new Promise((resolve) => {
        release = resolve;
      });
    }
    if (method === 'terminal.list') {
      return [{ ...descriptor, sessionId: 'next' }];
    }
    return descriptor;
  });
  await waitFor(() => expect(release).toBeTypeOf('function'));
  const oldRelease = release;
  const old = io.instances[0]!;
  const count = old.write.mock.calls.length;
  f.rerender(
    <TerminalPane
      client={f.client}
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="next"
    />,
  );
  await waitFor(() => expect(io.instances).toHaveLength(2));
  await act(async () =>
    oldRelease({ ...descriptor, chunks: [{ sequence: 2, text: 'OLD' }], sequence: 2, gap: false }),
  );
  expect(old.write).toHaveBeenCalledTimes(count);
  expect(old.dispose).toHaveBeenCalledOnce();
});

it('失败与退出实例禁止输入，恢复动作重新授权并使用新请求', async () => {
  let attempt = 0;
  const requests: unknown[] = [];
  const call = vi.fn(async () => ({ authorized: true }));
  const failed = {
    ...descriptor,
    state: 'failed',
    failureKind: 'authorization',
    failureReason: '授权已失效，请重新授权。',
  };
  const callControl = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'terminal.list') {
      return [failed];
    }
    if (method === 'terminal.preferences.read') {
      return { document: null, shells: [{ id: 'bash', command: '/bin/bash' }] };
    }
    if (method === 'terminal.open') {
      requests.push(params!.requestId);
      attempt++;
      return { ...descriptor, id: `retry-${attempt}`, state: attempt === 1 ? 'exited' : 'running' };
    }
    return { ...descriptor, id: `retry-${attempt}`, chunks: [], sequence: 0, gap: false };
  });
  render(
    <TerminalPane
      client={
        {
          call,
          callControl,
          report: vi.fn(async () => undefined),
        } as unknown as PluginSurfaceClient
      }
      workspaceId="workspace"
      workspaceName="研发"
      sessionId="session"
    />,
  );
  const authorize = await screen.findByRole('button', { name: '重新授权' });
  expect(io.instances).toHaveLength(0);
  expect(callControl.mock.calls.some(([method]) => method === 'terminal.write')).toBe(false);
  fireEvent.click(authorize);
  fireEvent.click(await screen.findByRole('button', { name: /^重\s*试$/ }));
  await waitFor(() => expect(requests).toHaveLength(2));
  expect(requests[0]).not.toBe(requests[1]);
  expect(call).toHaveBeenCalledTimes(2);
});

it('复制使用非空选区，快捷键只消费一次，空选区不拦截中断', async () => {
  const f = fixture(true, true);
  await waitFor(() => expect(io.instances).toHaveLength(1));
  const terminal = io.instances[0]!;
  const writeText = vi.fn(async () => undefined);
  const readText = vi.fn(async () => '粘贴\n内容');
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText, readText },
  });
  terminal.selection = '选区\n第二行';
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true, shiftKey: true }]) {
    const event = new KeyboardEvent('keydown', { key: 'c', cancelable: true, ...modifiers });
    expect(terminal.key(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(terminal.selection));
  }
  expect(writeText).toHaveBeenCalledTimes(2);
  terminal.key(new KeyboardEvent('keyup', { key: 'c', metaKey: true }));
  expect(writeText).toHaveBeenCalledTimes(2);
  terminal.selection = '';
  const empty = new KeyboardEvent('keydown', { key: 'c', metaKey: true, cancelable: true });
  expect(terminal.key(empty)).toBe(true);
  expect(empty.defaultPrevented).toBe(false);
  expect(terminal.key(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))).toBe(true);
  const paste = new KeyboardEvent('keydown', { key: 'v', metaKey: true, cancelable: true });
  expect(terminal.key(paste)).toBe(false);
  expect(paste.defaultPrevented).toBe(true);
  await waitFor(() => expect(terminal.paste).toHaveBeenCalledWith('粘贴\n内容'));
  expect(terminal.paste).toHaveBeenCalledTimes(1);
  const clipboardData = { setData: vi.fn() };
  terminal.selection = '系统编辑复制';
  const nativeCopy = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(nativeCopy, 'clipboardData', { value: clipboardData });
  screen.getByLabelText('交互式终端').dispatchEvent(nativeCopy);
  expect(clipboardData.setData).toHaveBeenCalledWith('text/plain', terminal.selection);
  expect(nativeCopy.defaultPrevented).toBe(true);
  writeText.mockRejectedValueOnce(new Error('NotAllowedError'));
  act(() => {
    terminal.key(new KeyboardEvent('keydown', { key: 'c', metaKey: true }));
  });
  await screen.findByRole('alert');
  act(() => terminal.data('x'));
  await waitFor(() =>
    expect(f.callControl).toHaveBeenCalledWith(
      'terminal.write',
      expect.objectContaining({ text: 'x' }),
    ),
  );
});
