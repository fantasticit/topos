/**
 * **重开时回到上次那个工作区**，以及在 app 里新建工作区。
 *
 * 此前启动时硬取 `workspaces[0]`：用户有三个空间，每次重开都被扔回第一个，
 * 而"他上一次在哪儿"这件事本可以记下来。这份记忆是**桌面端自己的**——
 * 它不读命令行的 `cli/selection.json`，两个客户端各记各的。
 */
import { describe, expect, it } from 'vitest';

import {
  bootstrapHost,
  createWorkspace,
  loadWorkspaceScope,
} from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

import { createFakeHost } from '../fake-host.js';

/** 一个有三个空间、且记着上次选了 `ws-c` 的宿主。 */
function hostWithMemory(remembered?: string): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const inner = host.call.bind(host);
  host.call = async (method: string, params?: Record<string, unknown>) => {
    // **先让内层记账再改返回值**：直接短路的话这次调用不进 `calls`，
    // 而"有没有重新问一遍"正是要断言的东西。
    await inner(method, params);
    if (method === 'workspace.list') {
      return [
        { id: 'ws-a', name: 'A' },
        { id: 'ws-b', name: 'B' },
        { id: 'ws-c', name: 'C' },
      ];
    }
    if (method === 'desktop.settings') {
      return remembered === undefined ? {} : { workspaceId: remembered };
    }
    if (method === 'expert.list') {
      return [{ name: 'memory-expert', description: '来自当前工作区' }];
    }
    return inner(method, params);
  };
  return host;
}

describe('重开时回到上次那个工作区', () => {
  it('记着 ws-c 就开 ws-c，不是列表里的第一个', async () => {
    const host = hostWithMemory('ws-c');

    await bootstrapHost(host, () => undefined);

    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-c');
  });

  it('首轮打开只拉仍有消费者的工作区事实，不调用旧 Workflow RPC', async () => {
    const host = hostWithMemory('ws-c');
    const hydrates: Array<Record<string, unknown>> = [];
    let state = emptyLive();

    await bootstrapHost(host, (action) => {
      state = reduceLive(state, action);
      if (action.type === 'hydrate') {
        hydrates.push(action);
      }
    });

    const methods = host.calls.map((call) => call.method);
    expect(methods).toContain('session.list');
    expect(methods).toContain('expert.list');
    expect(methods).not.toContain('workflow.list');
    expect(methods).not.toContain('workflow.read');
    expect(methods).not.toContain('workflow.write');
    expect(hydrates.some((action) => Object.hasOwn(action, 'workflows'))).toBe(false);
    expect(state.experts).toEqual([{ name: 'memory-expert', description: '来自当前工作区' }]);
  });

  it('没记过就开第一个——那是合理的开场，不是错误', async () => {
    const host = hostWithMemory();

    await bootstrapHost(host, () => undefined);

    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-a');
  });

  it('记着的那个已经不存在时**退回第一个**，而不是打开一个空壳', async () => {
    const host = hostWithMemory('已经删掉的');

    await bootstrapHost(host, () => undefined);

    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-a');
  });

  it('切一次就记一次——不记的话这份记忆永远是空的', async () => {
    const host = hostWithMemory();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    const remember = host.calls.find((call) => call.method === 'desktop.remember-workspace');
    expect(remember?.params?.workspaceId).toBe('ws-b');
  });
});

describe('在 app 里新建工作区', () => {
  it('建完立刻打开它——建了却停在旧的那个，用户会以为没建成', async () => {
    const host = hostWithMemory();

    await createWorkspace(host, 'ws-new', () => undefined);

    const created = host.calls.find((call) => call.method === 'workspace.create');
    expect(created?.params?.workspaceId).toBe('ws-new');
    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-new');
  });

  /**
   * **挑了文件夹就得把它发出去。**
   *
   * 这是那条链的最后一格：界面挑路径 → 这一层发 `workspace.create` → 宿主
   * `createWorkspaceFrom` 读 `root` → `ToposHost.createWorkspace` 第三参 →
   * `composition/workspace.ts` 落点登记表。**中间任何一格丢掉它，落点都会静默
   * 退回 `~/topos/<id>`**——实测形态是用户在 Windows 上挑了 D 盘一个目录，
   * 产物仍旧写进 `C:\Users\<他>\topos\<id>`，而没有任何一处报错。
   */
  it('挑了文件夹时把它作为 root 一起发出去', async () => {
    const host = hostWithMemory();

    await createWorkspace(host, 'myproject', () => undefined, 'D:\\work\\myproject');

    const created = host.calls.find((call) => call.method === 'workspace.create');
    expect(created?.params?.root).toBe('D:\\work\\myproject');
  });

  /** 没挑文件夹时**不带这个键**——送一个 undefined 与"用缺省"在协议上不是一回事。 */
  it('没挑文件夹时不带 root 这个键', async () => {
    const host = hostWithMemory();

    await createWorkspace(host, 'ws-new', () => undefined);

    const created = host.calls.find((call) => call.method === 'workspace.create');
    expect(created?.params !== undefined && 'root' in created.params).toBe(false);
  });

  it('新建之后工作区列表要重新问一遍，否则侧栏里看不到它', async () => {
    const host = hostWithMemory();

    await createWorkspace(host, 'ws-new', () => undefined);

    expect(host.calls.filter((call) => call.method === 'workspace.list')).not.toHaveLength(0);
  });
});
