/**
 * **Wire**：会话键变化时工作栏始终只有一份，且显示的是当前会话。
 *
 * 路径：对话页（会话 a）→「新建任务」进入起始页（宿主新建会话，会话键在起始页期间变化）
 * → 侧栏点开会话 b。对话侧的抬头与起始页正文是同级节点，各自按会话键重挂；两者键相同时
 * React 会把旧抬头留成脱离树的 DOM，工作栏随之累积。
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost } from '../fake-host.js';

afterEach(() => cleanup());

function hostWithSessions() {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'model.list') {
      return { currentId: 'p1', profiles: [{ id: 'p1', displayName: '主模型' }] };
    }
    if (method === 'desktop.settings') {
      return { nameSkipped: true, workspaceId: 'main' };
    }
    if (method === 'session.list' || method === 'session.list-all') {
      return ['a', 'b'].map((sessionId) => ({
        sessionId,
        workspaceId: 'main',
        phase: 'idle',
        pendingRequests: [],
      }));
    }
    return original(method, params);
  };
  return host;
}

const workbars = () => document.querySelectorAll('[data-workbar]');
const mainSession = () => document.querySelector('[data-main]')?.getAttribute('data-session-id');

describe('会话键变化时工作栏不残留', () => {
  it('a →「新建任务」起始页（会话键变化）→ 侧栏点 b：工作栏始终只有一份且跟随当前会话', async () => {
    render(
      <App
        bridge={hostWithSessions()}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 'a' }}
      />,
    );
    await waitFor(() => expect(document.querySelector('[data-new-task]')).not.toBeNull());
    expect(workbars()).toHaveLength(1);

    fireEvent.click(document.querySelector('[data-new-task]') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('launchpad'),
    );
    // 起始页期间宿主新建会话，会话键从 a 变成新会话。
    await waitFor(() => expect(mainSession()).not.toBe('a'));
    expect(workbars()).toHaveLength(1);

    await waitFor(() => expect(document.querySelector('[data-session="b"]')).not.toBeNull());
    fireEvent.click(document.querySelector('[data-session="b"]') as HTMLElement);
    await waitFor(() =>
      expect(document.querySelector('[data-main]')?.getAttribute('data-main')).toBe('transcript'),
    );
    expect(mainSession()).toBe('b');
    expect(workbars()).toHaveLength(1);
    const thread = workbars()[0]?.querySelector('[data-workbar-thread]');
    expect(thread?.getAttribute('data-session-id')).toBe('b');
  });
});
