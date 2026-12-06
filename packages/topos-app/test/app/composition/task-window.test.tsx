import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  taskWindowAction,
  taskWindowGone,
  taskWindowState,
  taskWindowTargetOf,
} from '@/app/composition/task-window.js';
import { createFakeHost } from '@/../test/fake-host.js';

/**
 * U20 在新窗口打开任务（N8）。
 *
 * 判据只看结构与原生命令：哪条任务挂在转录区、侧栏在不在、横幅与输入锁在不在、向原生壳
 * 发了哪条命令带了什么参数。不看文案与颜色。
 */
type Invoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
type Globals = { __TAURI_INTERNALS__?: { invoke: Invoke } };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as Globals).__TAURI_INTERNALS__;
});

const target = { workspaceId: 'w', sessionId: 's1' };
const ANSWERED = new Set([
  'desktop_task_window_open',
  'desktop_task_window_title',
  'open_task_window',
  'desktop_window_identity_read',
  'desktop_window_identity_remember',
]);

function nativeShell() {
  const invoked: { command: string; args?: Record<string, unknown> | undefined }[] = [];
  (window as Globals).__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      invoked.push({ command, args });
      if (ANSWERED.has(command)) {
        return null;
      }
      throw new Error('本用例只提供任务窗口相关的原生命令');
    },
  };
  return { invoked, commands: () => invoked.map((one) => one.command) };
}

function hostWith(listed: { sessions: Record<string, unknown>[] }) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    // 下面几条在这里直接应答，到不了假宿主自己的调用记录，所以先记一笔。
    if (method.startsWith('desktop.windows.')) {
      host.calls.push(params === undefined ? { method } : { method, params });
    }
    if (method === 'workspace.list') {
      return [{ id: 'w', name: '工作区' }];
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return listed.sessions;
    }
    if (method === 'desktop.lifecycle.inspect') {
      return { epoch: 'e1', barrierId: null };
    }
    if (method === 'desktop.windows.register') {
      return { windowId: 'win-1', recoveryKey: 'k1', hostEpoch: 'e1' };
    }
    return original(method, params);
  };
  return host;
}

const two = () => ({
  sessions: [
    { sessionId: 's1', workspaceId: 'w', phase: 'idle', title: '整理安装文档' },
    { sessionId: 's2', workspaceId: 'w', phase: 'idle', title: '周报' },
  ],
});

async function openTaskWindow(listed: ReturnType<typeof two>) {
  const host = hostWith(listed);
  const view = render(<App bridge={host} taskWindow={target} />);
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  await waitFor(() => expect(host.attached).toContain('s1'));
  act(() => host.emit({ type: 'status', sessionId: 's1', phase: 'idle', pending: [] }));
  const mounted = () =>
    view.container.querySelector('[data-main="transcript"]')?.getAttribute('data-session-id');
  await waitFor(() => expect(mounted()).toBe('s1'));
  return { host, view, mounted };
}

it('页面地址里的任务位置：只认 desktopSurface=task 且两项齐全', () => {
  expect(taskWindowTargetOf('?desktopSurface=task&workspaceId=w&sessionId=s1')).toEqual(target);
  expect(taskWindowTargetOf('?desktopSurface=task&workspaceId=%E6%88%91&sessionId=a%26b')).toEqual({
    workspaceId: '我',
    sessionId: 'a&b',
  });
  expect(taskWindowTargetOf('?desktopSurface=task&workspaceId=w')).toBeUndefined();
  expect(taskWindowTargetOf('?desktopSurface=content&workspaceId=w&sessionId=s1')).toBeUndefined();
  expect(taskWindowTargetOf('')).toBeUndefined();
});

it('任务窗口只留它那一条：换任务、离开对话页、新建、展开侧栏、打开设置都被丢掉', () => {
  const state = taskWindowState(target, initialState());
  expect(state).toMatchObject({
    currentSessionId: 's1',
    route: 'transcript',
    sidebarCollapsed: true,
  });
  const keep = (action: Parameters<typeof taskWindowAction>[1]) => taskWindowAction(target, action);
  expect(keep({ type: 'select-session', sessionId: 's2' })).toBeUndefined();
  expect(keep({ type: 'select-session', sessionId: 's1' })).toBeDefined();
  expect(keep({ type: 'route', route: 'launchpad' })).toBeUndefined();
  expect(keep({ type: 'route', route: 'transcript' })).toBeDefined();
  expect(keep({ type: 'workspace', workspaceId: 'other' })).toBeUndefined();
  expect(keep({ type: 'begin', sessionId: 's9', workspaceId: 'w' })).toBeUndefined();
  expect(keep({ type: 'sidebar', collapsed: false })).toBeUndefined();
  expect(keep({ type: 'open-settings' })).toBeUndefined();
  expect(keep({ type: 'open-palette' })).toBeUndefined();
  // 填输入框原本会跳到起始页；任务窗口里改成留在原地。
  expect(keep({ type: 'compose-prompt', text: 'x' })).toEqual({
    type: 'compose-prompt',
    text: 'x',
    keepRoute: true,
  });
});

it('任务没了的判据：拉到清单之后不在才算；没连上、没拉完不算', () => {
  const listed = { connected: true, bootstrapped: true, sessions: [{ sessionId: 's2' }] };
  expect(taskWindowGone(target, listed)).toBe(true);
  expect(taskWindowGone(target, { ...listed, sessions: [{ sessionId: 's1' }] })).toBe(false);
  expect(taskWindowGone(target, { ...listed, connected: false })).toBe(false);
  expect(taskWindowGone(target, { ...listed, bootstrapped: false })).toBe(false);
  expect(taskWindowGone(undefined, listed)).toBe(false);
});

it('U20 任务窗口：只有这条任务的对话与输入框，没有侧栏；「在主窗口中显示」交给原生导航', async () => {
  const shell = nativeShell();
  const { host, view, mounted } = await openTaskWindow(two());
  expect(view.container.querySelector('[data-sidebar="true"]')).toBeNull();
  expect(view.container.querySelector('[data-composer]')).not.toBeNull();
  // 登记给宿主的窗口种类是任务窗口，退出检查据此认得它。
  await waitFor(() =>
    expect(host.calls.find((one) => one.method === 'desktop.windows.register')?.params).toEqual({
      kind: 'task',
    }),
  );
  // 窗口标题跟着任务名。
  await waitFor(() =>
    expect(shell.invoked.find((one) => one.command === 'desktop_task_window_title')?.args).toEqual({
      title: '整理安装文档',
    }),
  );
  fireEvent.click(view.container.querySelector('[data-task-window-show-main]')!);
  await waitFor(() =>
    expect(shell.invoked.find((one) => one.command === 'open_task_window')?.args).toEqual(target),
  );
  // ⌘N、经原生壳转来的「打开别的任务」都不让这扇窗口离开它那一条。
  fireEvent.keyDown(window, { code: 'KeyN', ctrlKey: true, metaKey: true });
  act(() => {
    window.dispatchEvent(
      new CustomEvent('desktop-open-task', { detail: { workspaceId: 'w', sessionId: 's2' } }),
    );
  });
  await act(async () => Promise.resolve());
  expect(mounted()).toBe('s1');
  expect(host.calls.some((one) => one.method === 'session.create')).toBe(false);
  // 主窗口专属的原生动作，任务窗口一条都不碰。
  expect(shell.commands()).not.toContain('desktop_navigation_ready');
  expect(shell.commands()).not.toContain('desktop_set_badge');
});

async function openMainWindow(listed: { sessions: Record<string, unknown>[] }) {
  const host = hostWith(listed);
  const view = render(<App bridge={host} />);
  fireEvent.click(await view.findByRole('button', { name: '退出引导' }));
  const row = (id: string) => view.container.querySelector<HTMLElement>(`[data-session="${id}"]`);
  await waitFor(() => expect(row('s1')).not.toBeNull());
  return { host, view, row };
}

// 关掉的菜单节点会留在文档里，取最后打开的那一份。
const menuAction = (key: string) =>
  [...document.querySelectorAll<HTMLElement>(`[data-task-row-action="${key}"]`)].at(-1) ?? null;

it('U19/U22 主窗口：右键「在新窗口打开」与 ⇧⌘O 都把这条任务交给原生壳开窗', async () => {
  const shell = nativeShell();
  const { host, row } = await openMainWindow(two());
  fireEvent.contextMenu(row('s2')!);
  await waitFor(() => expect(menuAction('open-window')).not.toBeNull());
  fireEvent.click(menuAction('open-window')!);
  const opened = () => shell.invoked.filter((one) => one.command === 'desktop_task_window_open');
  await waitFor(() => expect(opened()).toHaveLength(1));
  expect(opened()[0]?.args).toEqual({ workspaceId: 'w', sessionId: 's2', title: '周报' });

  fireEvent.click(row('s1')!);
  await waitFor(() => expect(host.attached).toContain('s1'));
  fireEvent.keyDown(window, { code: 'KeyO', ctrlKey: true, metaKey: true, shiftKey: true });
  await waitFor(() => expect(opened()).toHaveLength(2));
  expect(opened()[1]?.args).toMatchObject({ workspaceId: 'w', sessionId: 's1' });
});

it('U19 不在桌面壳里（没有原生窗口能力）时，菜单里没有「在新窗口打开」', async () => {
  const { row } = await openMainWindow(two());
  fireEvent.contextMenu(row('s1')!);
  await waitFor(() => expect(document.querySelector('[data-task-row-action]')).not.toBeNull());
  expect(menuAction('open-window')).toBeNull();
});

it('U18 开着任务窗口的任务正被看着：跑完不记未查看；没开窗口的照常记', async () => {
  nativeShell();
  const { host, row } = await openMainWindow(two());
  act(() => {
    window.dispatchEvent(
      new CustomEvent('desktop-task-windows', { detail: { sessionIds: ['s1'] } }),
    );
  });
  for (const sessionId of ['s1', 's2']) {
    act(() => host.emit({ type: 'status', sessionId, phase: 'running', pending: [] }));
    act(() => host.emit({ type: 'status', sessionId, phase: 'idle', pending: [] }));
  }
  const dot = (id: string) => row(id)?.querySelector('[data-unviewed-dot]') ?? null;
  await waitFor(() => expect(dot('s2')).not.toBeNull());
  expect(dot('s1')).toBeNull();
});

it('U20 任务在别处被归档：横幅出现、输入整块停用、正文仍在；恢复后回落', async () => {
  const listed = two();
  const { host, view, mounted } = await openTaskWindow(listed);
  const banner = () => view.container.querySelector('[data-task-window-gone]');
  const locked = () => view.container.querySelector('[data-composer-lock="input"]');
  expect(banner()).toBeNull();
  expect(locked()).toBeNull();

  listed.sessions = listed.sessions.filter((one) => one.sessionId !== 's1');
  act(() => host.emit({ type: 'catalog', change: 'sessions' }));
  await waitFor(() => expect(banner()).not.toBeNull());
  expect(locked()).not.toBeNull();
  // 读屏经横幅那段文字读到停用的原因。
  const reason = banner()!.querySelector('[id]')!.id;
  expect(locked()!.querySelector(`[aria-describedby="${reason}"]`)).not.toBeNull();
  expect(view.container.querySelector('[data-task-window-show-main]')).toBeNull();
  expect(mounted()).toBe('s1');

  listed.sessions = two().sessions;
  act(() => host.emit({ type: 'catalog', change: 'sessions' }));
  await waitFor(() => expect(banner()).toBeNull());
  expect(locked()).toBeNull();
});
