import { cleanup, fireEvent, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import { bootstrapHost } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

import { createFakeHost, FAKE_FILE_METHODS } from '../fake-host.js';
import { FILE_OWNER } from '@/../test/fixtures/file-frames';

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

  /**
   * **这条规格是被换掉的，不是被放宽的。**
   *
   * 从前它断言「发送后转录立刻出现用户回合，不必等 agent 帧」——那一行由客户端本地
   * 乐观加。会话队列那一轮撤掉了它：排队中的句子不该出现在对话流里，而客户端在提交
   * 那一刻**判不出**这一句会不会排队（宿主的回执要等整条 run 附件装配完）。
   *
   * 两条路因此统一交给宿主说：排了就发队列快照进排队条，跑了就发用户轮次帧进对话流
   * （`session-frames.ts` 的规矩一）。这里的假宿主两样都不发，所以屏幕上应当**什么都
   * 没有**——而那一句确实已经交出去了。
   */
  it('发送后先把这一句交给宿主；用户气泡等宿主那一帧，不本地乐观画', async () => {
    const host = createFakeHost();
    render(<App bridge={host} />);
    await waitUntil(() => host.calls.some((item) => item.method === 'workspace.list'));
    const form = document.querySelector('form') as HTMLFormElement;
    const input = document.querySelector('[name="text"]') as HTMLInputElement;
    input.value = 'hello';
    fireEvent.submit(form);
    await waitUntil(() => host.calls.some((item) => item.method === 'session.submit'));

    expect(host.calls.find((item) => item.method === 'session.submit')?.params?.text).toBe('hello');
    expect(document.querySelector('[data-row="text"][data-role="user"]')).toBeNull();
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

  it('默认模型选择被宿主拒绝时不提前改写界面状态', async () => {
    const host = createFakeHost();
    const original = host.call.bind(host);
    let selectAttempted = false;
    const profile = (id: string) => ({
      id,
      channelId: 'c1',
      channelDisplayName: '模型渠道',
      displayName: id,
      remoteModelId: id,
      purpose: 'chat',
      inputModalities: ['text'],
      outputModalities: ['text'],
      defaults: { purpose: 'chat' },
      references: [],
      available: true,
    });
    host.call = async (method, params) => {
      if (method === 'workspace.list') {
        return [{ id: 'w1', name: '工作区' }];
      }
      if (method === 'desktop.settings') {
        return { displayName: '用户', workspaceId: 'w1' };
      }
      if (method === 'model.list') {
        return {
          currentId: 'm1',
          channels: [],
          profiles: [profile('m1'), profile('m2')],
        };
      }
      if (method === 'model.select') {
        selectAttempted = true;
        throw new Error('MODEL_INCOMPATIBLE');
      }
      return original(method, params);
    };
    render(<App bridge={host} />);
    await waitUntil(
      () => document.querySelector('[data-composer-model]')?.getAttribute('data-model-id') === 'm1',
    );
    const user = userEvent.setup();

    await user.click(document.querySelector('[data-composer-model]') as Element);
    await user.click(document.querySelector('[data-model-option="m2"]') as Element);
    await waitUntil(() => selectAttempted);

    expect(document.querySelector('[data-composer-model]')?.getAttribute('data-model-id')).toBe(
      'm1',
    );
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

  it('agent 帧进入当前会话转录，当前请求在输入区作答且队列仍在', async () => {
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
        v: 2,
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
    expect(document.querySelector('[data-composer="true"] [data-answer-allow]')).not.toBeNull();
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
    // 展开正文那枚键不算作答控件：判据是除它以外转录里一个可点的东西都没有。
    expect(
      document.querySelector('[data-request="apx"] button:not([data-request-disclosure])'),
    ).toBeNull();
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
        v: 2,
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
    expect(
      document.querySelector('[data-composer="true"] [data-composer-answer="q1"]'),
    ).not.toBeNull();
    expect(document.querySelectorAll('[data-composer-answer="q1"]')).toHaveLength(1);
    expect(document.querySelector('[data-request="q1"] [data-composer-answer]')).toBeNull();
    fireEvent.click(document.querySelector('[data-answer-choice="e"]')!);
    expect(host.calls.some((item) => item.method === 'session.answer')).toBe(false);
    fireEvent.click(document.querySelector('[data-answer-submit]')!);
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
    const { ensureWorkspace } = await import('@/features/workspaces/data/workspace-commands.js');
    const { loadAllArtifacts } = await import('@/features/library/data/library-commands.js');
    const { modelListOf } = await import('@/features/models/data/model-list.js');
    const { startSession } = await import('@/features/conversation/data/session-commands.js');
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
          channels: [
            {
              id: 'c1',
              displayName: 'one',
              baseUrl: 'http://127.0.0.1',
              protocol: 'openai-compatible',
              auth: 'bearer',
              apiKeySet: true,
            },
          ],
          profiles: [
            {
              id: 'p1',
              channelId: 'c1',
              channelDisplayName: 'one',
              displayName: 'd',
              remoteModelId: 'm',
              purpose: 'chat',
              inputModalities: ['text'],
              outputModalities: ['text'],
              defaults: { purpose: 'chat' },
              references: [],
              available: false,
            },
            'nope',
          ],
        };
      }
      if (method === 'plugin.call' && params?.method === 'library.search-all') {
        return [
          { id: 'a1', name: 'n', kind: 'blob', status: 'cleaned', bytes: 3, createdAt: 1 },
          9,
        ];
      }
      if (method === 'expert.list') {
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
      state.modelChannels[0]?.apiKeySet,
      state.models[0]?.available,
    ]).toEqual(['w1', 'sx', true, false]);
    /*
     * **资料库那一栏单问一次。**
     *
     * 启动路径不再顺手拉一份全量（那一次实测答出 32532 行、13.4 MB，且在开场没有任何
     * 消费者，见 `library-on-demand.test.tsx`）。而这条用例要守的是**逐字段重建**——
     * 残缺行整条丢掉、合法行原样留下——那件事发生在 `asLibrary` 里，与谁在什么时候
     * 调它无关。所以判据照旧，只是不再假装它发生在开场那几问里。
     */
    expect((await loadAllArtifacts(host)).rows.map((row) => row.status)).toEqual(['cleaned']);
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

/**
 * **两个 hook 真的挂在 `App` 上了。**
 *
 * 它们是整条修复的唯一落点：`useSessionAttach` 没接上，点开任何一条会话都是一片
 * 空白（那正是被撤掉的"开场订全部"原本在掩盖的事）；`useSessionLibrary` 没接上，
 * 输入区与转录里这条会话的产物全部消失。
 *
 * 而它们各自那份用例测的是 **hook 本身**，一条都不经过 `App`——把 `App.tsx` 里那两行
 * 删掉，产品彻底坏掉而全仓一条用例都不会红。这正是 CLAUDE.md 点名的那个形状
 * （有实现、有用例、零调用者），所以判据必须落在**渲染出来的 `App` 发了什么**上。
 *
 * `createFakeHost` 的 `emit` 不看订阅，所以别处那些"帧进转录"的用例绕过了 attach，
 * 指望它们兜住这条接线是指望不上的。
 */
describe('会话订阅与产物接在 App 上', () => {
  async function openFirstSession(): Promise<ReturnType<typeof createFakeHost>> {
    const host = createFakeHost();
    const original = host.call.bind(host);
    host.call = async (method, params) =>
      method === 'session.list'
        ? [{ sessionId: 'sa', workspaceId: 'main', phase: 'idle' }]
        : original(method, params);
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-session="sa"]') !== null);
    fireEvent.click(document.querySelector('[data-session="sa"]') as Element);
    return host;
  }

  it('点开一条任务就订它的帧——不订的话点进去是一片空白', async () => {
    const host = await openFirstSession();

    await waitUntil(() => host.attached.includes('sa'));
    expect(host.attached).toEqual(['sa']);
  });

  it('同时只问这条任务自己那几份文件，且带着 owner 与会话问文件来源', async () => {
    const host = await openFirstSession();

    await waitUntil(() =>
      host.calls.some(
        (item) =>
          item.method === 'plugin.call' &&
          item.params?.pluginId === FILE_OWNER &&
          item.params?.method === FAKE_FILE_METHODS.list &&
          (item.params.params as Record<string, unknown> | undefined)?.sessionId === 'sa',
      ),
    );
    // 开场那次不带条件的全量必须仍然不发——它才是那 13.4 MB。
    expect(
      host.calls.filter(
        (item) =>
          item.method === 'plugin.call' &&
          item.params?.method === FAKE_FILE_METHODS.list &&
          (item.params.params as Record<string, unknown> | undefined)?.sessionId === undefined,
      ),
    ).toEqual([]);
  });
});
