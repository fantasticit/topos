/**
 * **点开一张子代理卡片时，读的必须是它自己那条日志。**
 *
 * 这一步是整条链上最容易悄悄坏掉的一处：父会话与子会话的标识只差一段前缀
 * （`<父会话>--sub-<子代理>`），拼错了照样是一个合法的会话标识，`session.replay`
 * 照样答得出话——答的是**父会话的全文**，也就是用户此刻正看着的那一屏。屏幕上没有
 * 任何破绽，而"这个子代理到底干了什么"这个问题永远得不到回答。
 *
 * 因此判据钉在 `childSessionIdOf` 本身上，不写字面量：那个函数是格式的唯一定义处
 * （`@topos/plugin-subagent/session-id`），抄一份 `--sub-` 过来的话，这条用例会在
 * 格式改动那天继续绿着。
 */
import { childSessionIdOf, SUBAGENT_PLUGIN_ID } from '@topos/plugin-subagent/session-id';
import { describe, expect, it, vi } from 'vitest';

import { subagentLogPortOf } from '@/app/composition/subagent-log.js';
import { subagentSessionIdOf } from '@/features/conversation/model/transcript/subagent-log.js';
import { subagentRowIdOf } from '@/features/conversation/model/transcript/transcript-subagent.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

const PARENT = '7f1c0b52-2f2e-4a5b-9d3c-6a0e1b2c3d4e';
const SUBAGENT = '1391874d-6d2c-492a-b09e-f47ecf18f77a';

describe('子代理卡片指向哪条日志', () => {
  it('指向子代理自己那条，而不是用户正开着的这条', () => {
    const target = subagentSessionIdOf(PARENT, subagentRowIdOf(SUBAGENT));

    expect(target).toBe(childSessionIdOf(PARENT, SUBAGENT));
    // 同一条断言的另一半：**它不能等于父会话**——拼错前缀时那正是会拿到的东西。
    expect(target).not.toBe(PARENT);
  });

  it('不是子代理的行、或还不知道自己在哪条会话里时，算不出落点', () => {
    expect([
      // 工具行、成员行的行标识都不该被误认成子代理。
      subagentSessionIdOf(PARENT, 'tool-c1'),
      subagentSessionIdOf(PARENT, `member::${SUBAGENT}::wi-1`),
      // 前缀在、标识是空的：那是一条拼不出落点的行，不许交出一个指向父会话的标识。
      subagentSessionIdOf(PARENT, 'subagent-'),
      // 还没有当前会话（刚起的界面）：同样算不出来，而不是落到某个默认值上。
      subagentSessionIdOf('', subagentRowIdOf(SUBAGENT)),
    ]).toEqual([undefined, undefined, undefined, undefined]);
  });
});

describe('组合根装配这个入口', () => {
  it('回读时带上工作区与来处，不让宿主靠"当前选中哪个"去猜', async () => {
    const call = vi.fn(async () => ({ replay: { events: 0, runs: [] } }));
    const bridge = { call } as unknown as HostBridge;

    const port = subagentLogPortOf(bridge, 'w2', PARENT).subagentLog;
    await port?.load(childSessionIdOf(PARENT, SUBAGENT));

    /*
     * **工作区必须在这一问里。** 宿主那边确实记着一个"当前工作区"，但靠它推断等于
     * 把顺序当成状态——用户快速切两下，这一问会落在另一个工作区上，而回来的是一句
     * "没有这条会话"（`use-observability.ts` 上写着一字不差的理由）。
     */
    expect(call.mock.calls).toEqual([
      [
        'session.replay',
        {
          sessionId: childSessionIdOf(PARENT, SUBAGENT),
          workspaceId: 'w2',
          // 执行记录入口声明来处：宿主据此核对它确是这条对话派生出的、归这个插件的会话。
          parentSessionId: PARENT,
          ownerPluginId: SUBAGENT_PLUGIN_ID,
        },
      ],
    ]);
  });

  it('没连上后台服务、或者还没有当前会话时整个不给这个入口', () => {
    const bridge = { call: vi.fn() } as unknown as HostBridge;

    // 两档都摆一个点了只会说"读不到"的按钮，比不摆糟——所以给的是"没有这个键"。
    expect([
      subagentLogPortOf(undefined, 'w2', PARENT),
      subagentLogPortOf(bridge, 'w2', null),
    ]).toEqual([{}, {}]);
  });
});
