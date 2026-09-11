/**
 * 语言提醒那条拦截器的**归属判据**：写进日志的那条提醒，属于触发它的那一次运行。
 *
 * ## 为什么这一份必须存在
 *
 * 拦截器挂在**进程级**总线上（`run.session.workspace.process.registry.events`），而
 * 一个进程里同时跑着多次运行是常态（桌面宿主的多会话、子代理派生运行）。`attach` 里
 * 那句 `payload.runId !== run.runId` 因此是载重件，不是防御性写法，它同时管着两个方向：
 *
 *  - **多写**：别人的那一步会让本运行也追一条，落进**本运行自己的**会话日志；
 *  - **漏写**：`writtenTurn` 被设成别人的 `turnIndex`，本运行这一轮真正该写的那一条
 *    就被那句去重挡掉了。
 *
 * 独立评审实测：删掉这句卫兵，`@topos/core` 全量 294 份文件 3265 条用例**一条都不红**
 * （`languageReminderEvent(run.runId)` 里那个 runId 改成别的字符串同样红 0 条）。
 * 断言因此挪到"同一进程两次并发运行"这一层——单运行路径上这句卫兵没有任何可观测后果。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/agent';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { attachRunInterceptors } from '@/composition/interceptors';
import { AGENT_PRE_STEP } from '@/loop/events';
import { LANGUAGE_REMINDER_EVENT, type LanguageReminderEvent } from '@/session/language-reminder';
import type { SessionLog } from '@/session/log';

import { dropHome, makeHome } from './support';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

/** 同一个进程上下文里开两次运行，各自一条会话。 */
async function twoRuns() {
  const home = await makeHome('language-reminder-runs');
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const first = beginRun(openSessionContext(workspace, { sessionId: 's1' }), { runId: 'r1' });
  const second = beginRun(openSessionContext(workspace, { sessionId: 's2' }), { runId: 'r2' });
  const config = {} as AgentConfig;
  const detach = [first, second].map((run) =>
    attachRunInterceptors({ run, config, cache: undefined }),
  );
  return {
    first,
    second,
    fireStep: (runId: string, sessionId: string, turnIndex: number) =>
      runtime.registry.events.run(
        AGENT_PRE_STEP,
        {
          runId,
          sessionId,
          turnIndex,
          stepIndex: 0,
          claim: { inputs: [{ type: 'user.message', text: '这一单的发货时间' }] },
          owesTools: false,
        },
        async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
      ),
    dispose: () => {
      for (const off of detach) {
        off();
      }
      first.dispose();
      second.dispose();
    },
  };
}

/** 一条会话日志里的语言提醒，按 seq 顺序取出它们声明的归属运行。 */
async function reminderOwnersOf(log: SessionLog): Promise<readonly unknown[]> {
  const records = await log.records();
  return records
    .map((record) => record.value)
    .filter(
      (event): event is LanguageReminderEvent =>
        event.type === 'extension' && event.extType === LANGUAGE_REMINDER_EVENT,
    )
    .map((event) => event.payload.runId);
}

describe('语言提醒归属于触发它的那一次运行', () => {
  it('另一次运行的那一步不往本运行的日志里写提醒', async () => {
    const runs = await twoRuns();

    await runs.fireStep('r1', 's1', 0);

    expect(await reminderOwnersOf(runs.first.session.log)).toEqual(['r1']);
    expect(await reminderOwnersOf(runs.second.session.log)).toEqual([]);
    runs.dispose();
  });

  /**
   * **漏写那一头**：两次运行的 `turnIndex` 都从 0 起，这在并发里是常态而不是巧合。
   * 没有卫兵时第一步会把两边的 `writtenTurn` 都设成 0，于是第二次运行的第 0 轮
   * 再也写不出它自己那一条——日志里空着，模型那一轮就没收到提醒。
   */
  it('两次运行的第 0 轮各自都要写到自己那一条', async () => {
    const runs = await twoRuns();

    await runs.fireStep('r1', 's1', 0);
    await runs.fireStep('r2', 's2', 0);

    expect(await reminderOwnersOf(runs.first.session.log)).toEqual(['r1']);
    expect(await reminderOwnersOf(runs.second.session.log)).toEqual(['r2']);
    runs.dispose();
  });
});
