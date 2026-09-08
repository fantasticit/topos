/**
 * **重新连上来的客户端，未决请求以宿主为准。**
 *
 * ## 用户报的现象
 *
 * 退出应用再打开，一条早就答过的审批**又摆到面前等着点**：转录里那张卡回到「等你
 * 作答」，底部输入区也被它占住。用户没有再发过任何消息，一打开就是这样。
 *
 * ## 根因
 *
 * 壳退出时后台服务是**故意活下来的**（`topos-desktop` 的 `shutdown` 只丢掉会话凭证，
 * 那一轮买到的正是"关掉应用之后定时任务继续跑"）。于是重开客户端走的是 `attach`
 * 补发内存帧那条路，而**内存帧表从不清空**——当初那次审批的 `request` 帧原样重放
 * 一遍。客户端那侧唯一挡这件事的闸是 `AgentEnvelope.replay`，而它只有
 * `replayHistoryInto` 打，`attach` 补发时**一个标记都不打**。
 *
 * 更根本的错在判据本身：**"还等不等人答"的真相在 `RequestHub` 手里**（槽兑现了就
 * 从 Map 里删了），客户端却在用"我收到过这一帧"去猜。猜的那一侧还丢了记忆——
 * `requestOutcomes` 只活在界面进程里，重连即空。
 *
 * ## 判据落在哪
 *
 * `attach` 末尾那条 `status` 信封要带上**此刻真正停着的那些槽**，一条不多一条不少。
 * 两个方向缺一不可：
 *
 *  1. 答过的不许在里面——多一条，用户就被同一个审批问第二次；
 *  2. 没答的必须在里面——少一条，一个**活着的**提问在重连后就再也没人作答，
 *     那次运行永远停在那儿。
 */
import { describe, expect, it } from 'vitest';

import type { RunDriver } from '@/host.js';
import type { AgentEnvelope } from '@/types.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const ANSWERED = 'approval-answered';
const STILL_PARKED = 'approval-parked';

/**
 * 一次**照着产线形状走完**的审批：发 `request` 帧、把槽停下来、等人答。
 *
 * 帧与槽是两件事（`run-driver.ts` 的 `permissionResponder` 也是这么两步），
 * 而这份用例要的正是它们在重连之后各自还剩什么。
 */
function approvalDriver(): RunDriver {
  return async (host, submit) => {
    host.runBudget.acquire(submit.budgetLease);
    const runId = `run-${submit.text}`;
    const journal = host.journalOf(submit.sessionId, runId);
    host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
    host.emitStatus(submit.sessionId, 'running');
    const id = submit.text === '第一句' ? ANSWERED : STILL_PARKED;
    const request = {
      type: 'permission' as const,
      violation: {
        kind: 'path.outside' as const,
        path: '/tmp/外面',
        workspaceRoot: '/w1',
        access: 'write' as const,
        enforcedBy: 'policy' as const,
      },
      callId: `call-${id}`,
      toolName: 'file_write',
    };
    host.emitFrame(submit.sessionId, journal.request(id, request));
    host.emitStatus(submit.sessionId, 'needs-input');
    const parked = host.requests.parkPermission(submit.sessionId, id, request);
    if (id === ANSWERED) {
      // 用户当场点了同意，这一槽就此兑现——**它不该再出现在任何一次重连里**。
      host.answerRequest(submit.sessionId, id, { type: 'permission', decision: 'allowed-once' });
      await parked;
      host.emitFrame(
        submit.sessionId,
        journal.event({ type: 'message.delta', channel: 'answer', text: '写完了。' }),
      );
      host.emitFrame(submit.sessionId, journal.event({ type: 'message.end', channel: 'answer' }));
      host.runBudget.release(submit.budgetLease);
      host.dropJournal(submit.sessionId);
      host.emitStatus(submit.sessionId, 'idle');
      return;
    }
    /*
     * 第二次没有人答：槽**继续停着**，会话停在 `needs-input`。
     * 这一路刻意不收场——它就是"活着的提问"，重连后必须还找得回来。
     */
    void parked;
    host.runBudget.release(submit.budgetLease);
  };
}

/** 这个监听器收到的最后一条 `status`。`attach` 末尾那一条就是它。 */
function lastStatus(seen: readonly AgentEnvelope[]): Extract<AgentEnvelope, { type: 'status' }> {
  const statuses = seen.filter(
    (envelope): envelope is Extract<AgentEnvelope, { type: 'status' }> =>
      envelope.type === 'status',
  );
  const last = statuses[statuses.length - 1];
  if (last === undefined) {
    throw new Error('这次 attach 一条 status 都没发出来');
  }
  return last;
}

describe('重连时的未决请求', () => {
  it('答过的不再摆出来，没答的仍然找得回来', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s', 'w1');
        host.attach(() => undefined, 's', 0);
        await host.submit('s', '第一句', 'workspace-write');
        await host.submit('s', '第二句', 'workspace-write');

        // 退出应用再打开：新的连接、新的监听器，同一个后台服务。
        const seen: AgentEnvelope[] = [];
        const reopened = (envelope: AgentEnvelope): void => {
          seen.push(envelope);
        };
        host.onEnvelope(reopened);
        host.attach(reopened, 's', 0);

        expect(lastStatus(seen).pending?.map((one) => one.id)).toEqual([STILL_PARKED]);
      },
      { driver: approvalDriver() },
    );
  });

  it('一个槽都没停着时给的是空表，不是"没说"', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s', 'w1');
        host.attach(() => undefined, 's', 0);
        await host.submit('s', '第一句', 'workspace-write');

        const seen: AgentEnvelope[] = [];
        const reopened = (envelope: AgentEnvelope): void => {
          seen.push(envelope);
        };
        host.onEnvelope(reopened);
        host.attach(reopened, 's', 0);

        /*
         * **空表与缺席是两件事**：缺席的意思是"这个后台服务说不出来"（老版本），
         * 那时客户端只能维持原样；空表的意思是"我确认一个都没有"，客户端据此清干净。
         * 答过那一张卡能不能从屏幕上撤下来，全看这个区别。
         */
        expect(lastStatus(seen).pending).toEqual([]);
      },
      { driver: approvalDriver() },
    );
  });
});
