/**
 * **任务列表上那一行得写得出这条任务是干什么的，而且不必先把它的历史拉过来。**
 *
 * ## 它是怎么冒出来的
 *
 * 界面从前给列表里**每一条**会话都 `attach`，于是每条都有转录，标题就从转录里那句
 * 用户话取。代价是开场把整个工作区的历史全拉过来（实测十一条会话两千零六十五帧）。
 * 订阅收窄到"用户打开的那一条"之后，其余那些没有转录了——列表上一整屏写的都是
 * 「新建任务」。
 *
 * ## 为什么答案在宿主这边
 *
 * 标题的唯一来源是会话日志里第一句用户说的话，而日志在宿主手里。`firstUserTextOf`
 * 早就为这件事写好了（诊断页那张清单在用）：`read()` 是迭代的，读到第一句就收手，
 * 代价与日志长度无关，且截到两百字——这正是"不把历史拉过来也说得出是哪一条"。
 *
 * ## 判据
 *
 * 落在 `session.list` 答出来的那一位上。落在"界面画了什么"上会把这条测成一个渲染
 * 用例，而真正断掉的是清单里少了一格。
 */
import { openSessionLog } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { openWorkspace, withHost } from './support.js';
import { writeSessionSummon } from '@/session-summon.js';

type Host = Parameters<Parameters<typeof withHost>[0]>[0];

async function seed(host: Host, sessionId: string, texts: readonly string[]): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  const log = openSessionLog({ store: workspace.events, sessionId });
  await log.append([
    { type: 'session.started', sessionId },
    ...texts.map((text) => ({ type: 'user.message', text, at: 1_700_000_000_000 })),
  ] as never);
}

describe('session.list 里的每一条', () => {
  it('带着会话实际召唤的那一位，协作目录才能按它归档原任务', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seed(host, 'team-task', ['制作产品发布演示']);
      await writeSessionSummon(await host.workspaceOf('w1'), 'team-task', {
        provider: '@fixture/roster',
        id: 'ppt-delivery',
      });

      const listed = await host.listSessions('w1');

      expect(listed.find((one) => one.sessionId === 'team-task')?.summon).toEqual({
        provider: '@fixture/roster',
        id: 'ppt-delivery',
      });
    });
  });

  it('带着第一句用户说的话——列表得说得出这条任务是干什么的', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seed(host, 'old', ['帮我把季度报告整理出来']);

      const listed = await host.listSessions('w1');

      expect(listed.find((one) => one.sessionId === 'old')?.title).toBe('帮我把季度报告整理出来');
    });
  });

  /**
   * **是第一句，不是最后一句。** 标题该说"这条任务是什么"，而不是"刚才说到哪了"；
   * 后者会让同一条任务在列表上随对话推进不停改名。
   */
  it('取的是第一句，后面说了什么都不改这一行', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await seed(host, 'many', ['第一问', '后来又问的', '最新那句']);

      const listed = await host.listSessions('w1');

      expect(listed.find((one) => one.sessionId === 'many')?.title).toBe('第一问');
    });
  });

  /**
   * **一句话都没说过的会话这一位缺席**，不是空串：缺席的意思是"这条还没有标题"，
   * 界面据此摆占位文案；空串会被当成"标题就是一个空字符串"。
   */
  it('还没说过话的会话不给这一位', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('fresh', 'w1');

      const listed = await host.listSessions('w1');

      expect(listed.find((one) => one.sessionId === 'fresh')?.title).toBeUndefined();
    });
  });
});
