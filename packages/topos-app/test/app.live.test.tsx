import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import { bootstrapHost } from '@/host-commands.js';
import { emptyLive, reduceLive } from '@/live-state.js';

import { createFakeHost } from './fake-host.js';

afterEach(() => {
  cleanup();
});

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

describe('界面接线宿主', () => {
  it('发送一句会经控制面建工作区、开会话并 submit', async () => {
    const host = createFakeHost();
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'workspace.list'));
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = 'hello';
    fireEvent.submit(form);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.submit'));
    const methods = host.calls.map((item) => item.method);
    expect([
      methods.includes('workspace.create'),
      methods.includes('session.create'),
      host.calls.find((item) => item.method === 'session.submit')?.params?.text,
    ]).toEqual([true, true, 'hello']);
  });

  it('发送后转录立刻出现用户回合，不必等 agent 帧', async () => {
    const host = createFakeHost();
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'workspace.list'));
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = 'hello';
    fireEvent.submit(form);
    await waitUntil(
      () => document.querySelector('[data-view="transcript"] [data-row="text"]') !== null,
    );
    expect(document.querySelector('[data-row="text"]')?.getAttribute('data-preview')).toBe('hello');
    expect(document.querySelector('[data-row="text"]')?.getAttribute('data-role')).toBe('user');
  });

  it('控制面 submit 失败时主栏露出宿主错误，不必打开设置', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'session.submit') {
        throw new Error('MODEL_NOT_CONFIGURED');
      }
      return original(method, params);
    };
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'workspace.list'));
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = 'hello';
    fireEvent.submit(form);
    await waitUntil(() => document.querySelector('[data-host-error]') !== null);
    expect(document.querySelector('[data-overlay="settings"]')).toBeNull();
  });

  it('无宿主通道时发送会记下未连接错误', async () => {
    render(<App />);
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = 'hello';
    fireEvent.submit(form);
    await waitUntil(() => document.querySelector('[data-host-error]') !== null);
    expect(document.querySelector('[data-host="down"]')).not.toBeNull();
  });

  it('agent 帧进入当前会话转录，卡片只读且队列仍在', async () => {
    const host = createFakeHost();
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.list'));
    document
      .querySelector('[data-nav="new"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => host.calls.some((item) => item.method === 'session.create'));
    const sessionId = host.calls.find((item) => item.method === 'session.create') ? 's1' : '';
    host.emit({
      type: 'frame',
      sessionId,
      frame: {
        v: 1,
        runId: 'r1',
        seq: 1,
        ts: 1,
        kind: 'request',
        id: 'apx',
        request: {
          type: 'permission',
          violation: { kind: 'path.outside', path: '/x', workspaceRoot: '/w', access: 'write' },
        },
      },
    });
    await waitUntil(() => document.querySelector('[data-request="apx"]') !== null);
    expect(document.querySelector('[data-approval-allow]')).toBeNull();
    expect(document.querySelector('[data-request="apx"] button')).toBeNull();
    expect(
      document.querySelector('[data-request="apx"]')?.getAttribute('data-request-status'),
    ).toBe('pending');
    expect(document.querySelector('[data-session="s1"]')?.getAttribute('data-needs-input')).toBe(
      'true',
    );
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'session.answer') {
        const result = original(method, params);
        await gate;
        return result;
      }
      return original(method, params);
    };
    await waitUntil(() => document.querySelector('[data-answer-allow]') !== null);
    fireEvent.click(document.querySelector('[data-answer-allow]')!);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.answer'));
    expect(host.calls.find((item) => item.method === 'session.answer')?.params?.requestId).toBe(
      'apx',
    );
    expect(document.querySelector('[data-answer-allow]')).not.toBeNull();
    release();
    await waitUntil(() => document.querySelector('[data-answer-allow]') === null);
    expect(document.querySelector('[data-request="apx"] button')).toBeNull();
  });

  it('选完之后转录里的提问卡片写上用户选了什么', async () => {
    const host = createFakeHost();
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.list'));
    document
      .querySelector('[data-nav="new"]')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await waitUntil(() => host.calls.some((item) => item.method === 'session.create'));
    host.emit({
      type: 'frame',
      sessionId: 's1',
      frame: {
        v: 1,
        runId: 'r1',
        seq: 1,
        ts: 1,
        kind: 'request',
        id: 'q1',
        request: {
          type: 'input',
          prompt: '往哪走？',
          choices: [
            { id: 'e', label: '东' },
            { id: 'w', label: '西' },
          ],
        },
      },
    });
    await waitUntil(() => document.querySelector('[data-answer-choice="e"]') !== null);
    fireEvent.click(document.querySelector('[data-answer-choice="e"]')!);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.answer'));
    await waitUntil(
      () => document.querySelector('[data-request="q1"] [data-request-answer]') !== null,
    );
    expect(
      document
        .querySelector('[data-request="q1"] [data-request-answer]')
        ?.getAttribute('data-request-answer'),
    ).toBe('东');
    expect(document.querySelector('[data-request="q1"]')?.getAttribute('data-request-status')).toBe(
      'answered',
    );
  });

  it('打开本地文件夹经系统选目录后 workspace.create', async () => {
    const host = createFakeHost();
    window.__TOPOS_PICK_FOLDER = async () => '/tmp/local-ws';
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-workspace-pick]') !== null);
    fireEvent.click(document.querySelector('[data-workspace-pick]')!);
    await waitUntil(() => document.querySelector('[data-workspace-open-folder]') !== null);
    fireEvent.click(document.querySelector('[data-workspace-open-folder]')!);
    await waitUntil(() =>
      host.calls.some(
        (item) => item.method === 'workspace.create' && item.params?.workspaceId === 'local-ws',
      ),
    );
    expect(host.calls.find((item) => item.method === 'workspace.create')?.params?.workspaceId).toBe(
      'local-ws',
    );
    delete window.__TOPOS_PICK_FOLDER;
  });

  it('思考中点发送钮走 session.interrupt，不再 submit', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'session.list') {
        return [{ sessionId: 's1', workspaceId: 'main', phase: 'running' }];
      }
      return original(method, params);
    };
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), currentSessionId: 's1', route: 'transcript' }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-composer-send="stop"]') !== null);
    (document.querySelector('[data-composer-send="stop"]') as HTMLButtonElement).click();
    await waitUntil(() => host.calls.some((item) => item.method === 'session.interrupt'));
    expect(host.calls.some((item) => item.method === 'session.submit')).toBe(false);
  });
});

describe('bootstrap 解析', () => {
  it('列出资产并 attach 已有会话', async () => {
    const host = createFakeHost();
    let state = emptyLive();
    await bootstrapHost(host, (action) => {
      state = reduceLive(state, action);
    });
    expect([state.connected, host.calls[0]?.method]).toEqual([true, 'workspace.list']);
  });

  it('session.list 带来的 pendingRequests 不被清空', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'main', name: 'main' }];
      }
      if (method === 'session.list') {
        return [
          {
            sessionId: 's1',
            workspaceId: 'main',
            phase: 'needs-input',
            pendingRequests: [{ id: 'q1', request: { type: 'input', prompt: 'x' } }],
          },
        ];
      }
      return original(method, params);
    };
    let state = emptyLive();
    await bootstrapHost(host, (action) => {
      state = reduceLive(state, action);
    });
    expect(state.sessions[0]?.pendingRequests.map((item) => [item.id, item.request.type])).toEqual([
      ['q1', 'input'],
    ]);
  });
});

describe('控制面响应解析', () => {
  it('忽略残缺行并保留合法工作区/会话/模型/资料库', async () => {
    const { ensureWorkspace, modelListOf, startSession } = await import('@/host-commands.js');
    const host = createFakeHost();
    host.calls.length = 0;
    const original = host.call.bind(host);
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 1 }, { id: 'w1', name: 'one' }, null];
      }
      if (method === 'session.list') {
        return [{ sessionId: 'sx', workspaceId: 'w1', phase: 'idle' }, { sessionId: 'bad' }];
      }
      if (method === 'model.list') {
        return {
          currentId: 'p1',
          profiles: [
            {
              id: 'p1',
              displayName: 'd',
              baseUrl: 'http://127.0.0.1',
              model: 'm',
              apiKeySet: true,
            },
            'nope',
          ],
        };
      }
      if (method === 'library.search-all') {
        return [
          { id: 'a1', name: 'n', kind: 'blob', status: 'cleaned', bytes: 3, createdAt: 1 },
          9,
        ];
      }
      if (method === 'plugin.list') {
        return [{ id: 'pl', enabled: true, error: 'x' }, {}];
      }
      if (method === 'skill.list' || method === 'expert.list') {
        return ['alpha', 2];
      }
      return original(method, params);
    };
    let state = emptyLive();
    await bootstrapHost(host, (action) => {
      state = reduceLive(state, action);
    });
    expect([
      state.workspaces[0]?.id,
      state.sessions[0]?.sessionId,
      state.models[0]?.apiKeySet,
      state.library[0]?.status,
    ]).toEqual(['w1', 'sx', true, 'cleaned']);
    const selected = await ensureWorkspace(host, 'w1', state.workspaces);
    const session = await startSession(host, selected.id);
    const models = modelListOf({ currentId: 'p1', profiles: [{ id: 'p1' }] });
    expect([selected.id, session.workspaceId, models.currentModelId]).toEqual([
      'w1',
      selected.id,
      'p1',
    ]);
  });
});
