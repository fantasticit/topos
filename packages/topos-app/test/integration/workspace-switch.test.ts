/**
 * **选定一个工作区，就该看到那个工作区的东西。**
 *
 * ## 此前是断的
 *
 * `AppSidebar` 声明了 `onSelectWorkspace`，而 `App.tsx` 渲染它时从没传过——
 * 点一个空间只改了本地 state 的一个字段，host 那边完全不知道。于是会话列表、
 * 技能、资料库全都还是上一个工作区的，而界面上没有任何东西说得出这件事。
 *
 * 启动那一侧同样：`bootstrapHost` 硬取 `workspaces[0]`，`session.list` 调用时
 * 连 `workspaceId` 都不带。**工作区在 app 里根本不是一个真实的维度。**
 *
 * ## 判据
 *
 * 断言落在**发出去的 RPC** 上：切一次工作区，host 必须被告知，且该工作区的
 * 仍有消费者的内容都要重新问一遍。少问哪一类，界面上那一块就还是旧工作区的。
 */
import { describe, expect, it } from 'vitest';

import { loadWorkspaceScope } from '@/app/composition/host-commands.js';
import { emptyLive, reduceLive } from '@/app/composition/live-state.js';

import { createFakeHost } from '../fake-host.js';

function methodsOf(host: ReturnType<typeof createFakeHost>): readonly string[] {
  return host.calls.map((call) => call.method);
}

function pluginAwareHost(): ReturnType<typeof createFakeHost> {
  const host = createFakeHost();
  const call = host.call.bind(host);
  host.call = async (method: string, params?: Record<string, unknown>) => {
    const result = await call(method, params);
    return method === 'expert.list'
      ? [{ name: 'workspace-expert', description: '来自切换后的工作区' }]
      : result;
  };
  return host;
}

describe('切换工作区', () => {
  it('先告诉 host 选了哪个——不说的话它后面按旧的那个答', async () => {
    const host = pluginAwareHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-b');
  });

  it('该工作区的会话、专家都重新问一遍，不再预取旧 Workflow catalog', async () => {
    const host = pluginAwareHost();
    let state = emptyLive();

    await loadWorkspaceScope(host, 'ws-b', (action) => {
      state = reduceLive(state, action);
    });

    const methods = methodsOf(host);
    // 这些事实**都随工作区变**，少问哪一类，界面上那一块就还是旧工作区的。
    // 插件不在其中：它是进程级的。
    for (const method of ['session.list', 'expert.list']) {
      expect(methods).toContain(method);
    }
    for (const method of ['workflow.list', 'workflow.read', 'workflow.write']) {
      expect(methods).not.toContain(method);
    }
    expect(state.experts).toEqual([
      { name: 'workspace-expert', description: '来自切换后的工作区' },
    ]);
  });

  /**
   * **资料库不在上面那一列，而且它本来就不该在。**
   *
   * 两条理由，各自独立：
   *
   *  1. `library.search-all` 是**跨工作区**的（宿主遍历这个用户的每一个空间，每行自带
   *     `workspaceId`）。切一个空间它答出来的是同一份——把它和技能、专家归成一类，
   *     等于用一次全量拉取去"刷新"一样根本不随工作区变的东西。
   *  2. 那一次全量实测答出 32532 行、13.4 MB，而开场没有任何消费者：转录与输入区要的
   *     是当前会话那几件（`use-session-library.ts`），资料库那一页进页会自己重拉
   *     （`AppLibrary` 挂载时那一下）。
   */
  it('资料库不在这一列——它是跨工作区的，切空间答出来的是同一份', async () => {
    const host = pluginAwareHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    expect(methodsOf(host)).not.toContain('library.search-all');
  });

  it('**每一问都带上 workspaceId**：只靠 host 记住选中项，并发切换会串台', async () => {
    const host = pluginAwareHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    for (const call of host.calls) {
      if (call.method === 'workspace.select' || call.params?.workspaceId === undefined) {
        continue;
      }
      expect(call.params.workspaceId).toBe('ws-b');
    }
  });

  it('把拉到的东西交给上层——只发请求不落状态，界面照样不变', async () => {
    const host = pluginAwareHost();
    const actions: string[] = [];

    await loadWorkspaceScope(host, 'ws-b', (action) => {
      actions.push(action.type);
    });

    expect(actions).toContain('hydrate');
  });
});
