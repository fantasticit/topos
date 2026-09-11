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
const cleanups: (() => void)[] = [];

afterEach(async () => {
  // 断言一抛也要把拦截器从进程级总线上摘下来，别留给下一条用例。
  for (const cleanup of cleanups.splice(0)) {
    cleanup();
  }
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
  cleanups.push(() => {
    for (const off of detach) {
      off();
    }
    first.dispose();
    second.dispose();
  });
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
          claim: { inputs: [{ type: 'user.message', text: '帮我看一下这个' }] },
          owesTools: false,
        },
        async () => ({ kind: 'proceed' as const, claim: { inputs: [] } }),
      ),
  };
}

/** 一条会话日志里的语言提醒，按 seq 顺序取出它们声明的归属运行。 */
async function reminderOwnersOf(log: SessionLog): Promise<readonly unknown[]> {
  return (await reminderRecordsOf(log)).map((event) => event.payload.runId);
}

async function reminderRecordsOf(log: SessionLog): Promise<readonly LanguageReminderEvent[]> {
  const records = await log.records();
  return records
    .map((record) => record.value)
    .filter(
      (event): event is LanguageReminderEvent =>
        event.type === 'extension' && event.extType === LANGUAGE_REMINDER_EVENT,
    );
}

/** 插在两步之间的**时间标尺**。是哪种事件不重要，只要它按 seq 落在两步中间。 */
const MARK_TEXT = '时间标尺';

/**
 * 日志按 seq 顺序读出来的形态，只区分"提醒"与那条时间标尺。
 *
 * **这不是在断生产环境的消息次序**（那条性质由 `test/integration/language-reminder-wire.test.ts`
 * 守，真实次序是提醒紧挨在用户原话之前）。标尺在这里只回答一个问题：**提醒是哪一步
 * 写下的**——排在标尺之后就是本运行自己那一步写的，排在之前就是别人那一步替它写的。
 */
async function orderAroundMarkOf(log: SessionLog): Promise<readonly string[]> {
  const records = await log.records();
  return records
    .map((record) => record.value)
    .filter(
      (event) =>
        (event.type === 'user.message' && event.text === MARK_TEXT) ||
        (event.type === 'extension' && event.extType === LANGUAGE_REMINDER_EVENT),
    )
    .map((event) => (event.type === 'user.message' ? 'mark' : 'reminder'));
}

describe('语言提醒归属于触发它的那一次运行', () => {
  it('另一次运行的那一步不往本运行的日志里写提醒', async () => {
    const runs = await twoRuns();

    await runs.fireStep('r1', 's1', 0);

    expect(await reminderOwnersOf(runs.first.session.log)).toEqual(['r1']);
    expect(await reminderOwnersOf(runs.second.session.log)).toEqual([]);
  });

  /**
   * **漏写那一头，判据是位置不是条数。**
   *
   * 两次运行的 `turnIndex` 都从 0 起，这在并发里是常态而不是巧合。没有卫兵时别人的
   * 第一步就把本运行的 `writtenTurn` 设成了 0，于是本运行真正该写的那一条被去重挡掉
   * ——但日志里并不空着：那一条早在别人那一步就已经写进去了，**写在本运行这一轮的
   * 用户消息之前**。条数一模一样，位置全错。
   *
   * **这就是为什么不能拿条数当判据**：第一版这条用例断的是"两边各有一条、归属各自
   * 对得上"，而去掉卫兵之后两条拦截器完全镜像（各写自己的日志、各带自己的 runId），
   * 终局与有卫兵时逐字节相同——独立评审实测它单独跑照样绿，在卫兵这件事上完全哑。
   *
   * 而"提醒紧挨着这一轮的用户原话"正是整条改动的意义（那条性质由
   * `test/integration/language-reminder-wire.test.ts` 守），所以判据落在**它是哪一步
   * 写下的**：在两步之间插一条时间标尺，提醒排在标尺之后才说明它出自本运行那一步。
   */
  it('提醒由本运行自己那一步写下，不是由别人的那一步提前写好', async () => {
    const runs = await twoRuns();

    await runs.fireStep('r1', 's1', 0);
    await runs.second.session.log.append([{ type: 'user.message', text: MARK_TEXT }]);
    await runs.fireStep('r2', 's2', 0);

    expect(await orderAroundMarkOf(runs.second.session.log)).toEqual(['mark', 'reminder']);
    expect(await reminderOwnersOf(runs.second.session.log)).toEqual(['r2']);
  });
});
