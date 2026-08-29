/**
 * **提交那一下不再往对话流里画用户气泡。**
 *
 * ## 为什么
 *
 * 排队中的句子不该出现在对话流里——它还没执行。而客户端在提交那一刻**判不出**这一句
 * 会不会排队：宿主的回执要等整条 run 装配完（含拉起 MCP 子进程）才回来。
 *
 * 所以两条路统一交给宿主说：排了就发队列快照，跑了就发用户轮次帧
 * （`session-frames.ts` 的规矩一）。两者都在 `dispatchInput` 的头两个 `await` 之后
 * 就发得出来，比装配完早得多。
 *
 * 副作用是把一个既有隐患一并消掉：用户气泡此前有**两个**来源——本地乐观行
 * （`local-<n>`）与投影帧（`rowIdOf(runId,'replay-user',seq)`）——两套标识、两种形状、
 * 中间没有任何去重。现在只剩帧那一个，而帧走 `seenKeyOf` 的 runId+seq 去重。
 *
 * ## 但另外两样必须留下
 *
 * 这一条动作**不是**整个删掉：
 *
 *  - `lastUserText`：会话被别人锁住时那句「强制接管并重发」读的就是它
 *    （`app-flows.ts` 的 `takeoverAndResend`）。它必须在提交那一刻、任何 `await`
 *    之前就写好，否则重发会发一句空串。
 *  - `session.preview`：侧栏那一行的兜底标题（`session-title.ts` 先找最后一条用户行，
 *    找不到才退它）。撤掉的话，一条刚发出去、还没轮到执行的会话在侧栏上就是
 *    「新建任务」。
 */
import { describe, expect, it } from 'vitest';

import { emptyLive, reduceLive } from '@/live-state.js';

const submitted = () =>
  reduceLive(emptyLive(), {
    type: 'local-user',
    sessionId: 's1',
    text: '把这一段改写一下',
    at: 1234,
  });

describe('提交那一下', () => {
  it('对话流里一行都不多——那一句是排队还是开跑，只有宿主说得出', () => {
    const next = submitted();

    expect(next.transcripts.s1?.rows ?? []).toEqual([]);
  });

  it('仍然记住这一句：会话被占用后的「强制接管并重发」全靠它', () => {
    expect(submitted().lastUserText).toBe('把这一段改写一下');
  });

  it('仍然更新侧栏那行兜底标题', () => {
    const withSession = reduceLive(emptyLive(), {
      type: 'put-session',
      session: { sessionId: 's1', workspaceId: 'w1', phase: 'idle', pendingRequests: [] },
    });
    const next = reduceLive(withSession, {
      type: 'local-user',
      sessionId: 's1',
      text: '把这一段改写一下',
      at: 1234,
    });

    expect(next.sessions.find((one) => one.sessionId === 's1')?.preview).toBe('把这一段改写一下');
  });
});
