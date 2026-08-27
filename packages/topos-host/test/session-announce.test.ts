/**
 * **一条会话建起来了，连着的客户端要当场知道。**
 *
 * 会话不只由用户在界面上新建：定时任务到点触发时，是**后台服务自己**开一条
 * （`automation/dispatch.ts` 的 `host.createSession`）。而在这份用例之前，协议里
 * 根本没有一条信封说得出"多了一条会话"——`createSession` 只发一条 `status`，
 * 而客户端拿它去更新**它已经知道的**那些会话，认不出来的就丢掉。
 *
 * 后果是用户报的那个现象：**定时任务触发之后，任务列表里什么都不出现，重启客户端
 * 才看得见**（重启会重新 `session.list` 一次）。那条会话一直在跑、模型在动、文件在改，
 * 而屏幕上一个字都没有。
 *
 * 这一条守的是**宿主那一半**：它到底说没说。客户端那一半在 `@topos/app` 的
 * `live-state` 用例里。
 */
import { describe, expect, it } from 'vitest';

import { openWorkspace, withHost } from './support.js';

interface SeenEnvelope {
  readonly type: string;
  readonly session?: { readonly sessionId?: unknown; readonly workspaceId?: unknown };
}

describe('新建会话要广播出去', () => {
  it('建一条会话时发一条 session 信封，带着它的标识与工作区', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const seen: SeenEnvelope[] = [];
      host.onEnvelope(((envelope: SeenEnvelope) => seen.push(envelope)) as never);

      await host.createSession('auto-task-1', 'w1');

      const announced = seen.filter((one) => one.type === 'session');
      expect(announced).toHaveLength(1);
      expect(announced[0]?.session).toMatchObject({
        sessionId: 'auto-task-1',
        workspaceId: 'w1',
      });
    });
  });

  /**
   * **广播给所有人，不只是订阅了这条会话的人。**
   *
   * 这正是与 `frame` 那一条的区别：帧只发给 `attach` 过的监听器，而任务列表要显示的
   * 那条会话**恰恰是没人打开过的**——按帧那套规矩发，它永远到不了任何一个客户端。
   */
  it('没有 attach 过任何会话的客户端照样收得到', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const types: string[] = [];
      host.onEnvelope(((envelope: SeenEnvelope) => types.push(envelope.type)) as never);

      await host.createSession('never-attached', 'w1');

      expect(types).toContain('session');
    });
  });

  /**
   * **顺序：先说"多了一条"，再说"它此刻什么相位"。**
   *
   * 反过来的话，那条 `status` 到达时客户端手里还没有这条会话——它会被原样丢掉
   * （客户端只更新已知的会话），于是列表里那条新任务的相位停在建起来时的样子，
   * 一直到下一次相位变化才对上。
   */
  it('session 排在它那条 status 之前', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      const types: string[] = [];
      host.onEnvelope(((envelope: SeenEnvelope) => types.push(envelope.type)) as never);

      await host.createSession('ordered', 'w1');

      // **整串逐字比**，不比两个 `indexOf` 的先后：两边都取不到时那种写法照样绿
      //（-1 小于 0），而"两条都没发"正是这一条要挡的情形。
      expect(types).toEqual(['session', 'status']);
    });
  });
});
