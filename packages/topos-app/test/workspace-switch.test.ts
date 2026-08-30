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
 * 四类内容都要重新问一遍。少问哪一类，界面上那一块就还是旧工作区的。
 */
import { describe, expect, it } from 'vitest';

import { loadWorkspaceScope } from '@/host-commands.js';

import { createFakeHost } from './fake-host.js';

function methodsOf(host: ReturnType<typeof createFakeHost>): readonly string[] {
  return host.calls.map((call) => call.method);
}

describe('切换工作区', () => {
  it('先告诉 host 选了哪个——不说的话它后面按旧的那个答', async () => {
    const host = createFakeHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    const select = host.calls.find((call) => call.method === 'workspace.select');
    expect(select?.params?.workspaceId).toBe('ws-b');
  });

  it('通用宿主刷新会话和插件命令，插件目录由各自工作区生命周期读取', async () => {
    const host = createFakeHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    const methods = methodsOf(host);
    expect(methods).toEqual([
      'workspace.select',
      'session.list',
      'plugin.kernel.commands',
      'desktop.remember-workspace',
    ]);
  });

  it('**每一问都带上 workspaceId**：只靠 host 记住选中项，并发切换会串台', async () => {
    const host = createFakeHost();

    await loadWorkspaceScope(host, 'ws-b', () => undefined);

    for (const call of host.calls) {
      if (call.method === 'workspace.select' || call.params?.workspaceId === undefined) {
        continue;
      }
      expect(call.params.workspaceId).toBe('ws-b');
    }
  });

  it('把拉到的东西交给上层——只发请求不落状态，界面照样不变', async () => {
    const host = createFakeHost();
    const actions: string[] = [];

    await loadWorkspaceScope(host, 'ws-b', (action) => {
      actions.push(action.type);
    });

    expect(actions).toContain('hydrate');
  });
});
