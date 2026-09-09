/**
 * **隐藏了当前工作区之后，宿主不该还把它当成缺省去处。**
 *
 * 「当前是哪个工作区」记在两处：界面自己的状态，以及宿主的 `selectedWorkspaceId`
 * ——后者是二十一处读取的兜底目标，跨十二个文件；其中十六处是各 RPC 入口的
 * 「不带 `workspaceId` 就用它，再没有就 `failWorkspace()`」。
 * 隐藏这件事此前只改了配置里的 `hidden`，两处于是分了岔：用户在列表上再也看不到
 * 这个工作区，而下一条不指定去处的请求仍然落在它里面。
 *
 * 收场应当是**明确的"请先选一个"**（`failWorkspace`），不是安静地用一个用户
 * 已经收起来的工作区。
 */
import { describe, expect, it } from 'vitest';

import { openWorkspace, withHost } from './support.js';

describe('隐藏工作区与宿主的当前去处', () => {
  it('隐藏的正是当前那个：当前去处随之清空', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w1');

      await host.removeWorkspace('w1');

      expect(host.selectedWorkspaceId).toBeNull();
    });
  });

  /*
   * **隐藏别的那个不许动它**：清空是有代价的（下一条请求会被拦下来要求先选一个），
   * 这个代价只该由"当前这个被收起来了"来付。
   */
  it('隐藏的是另一个：当前去处一个字不动', async () => {
    await withHost(async (host) => {
      await openWorkspace(host, 'w2');
      await openWorkspace(host, 'w1');

      await host.removeWorkspace('w2');

      expect(host.selectedWorkspaceId).toBe('w1');
    });
  });
});
