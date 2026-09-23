/**
 * **一条在这个宿主进程里跑过的会话，重新连上去时必须看得见发起它的那句话。**
 *
 * ## 用户报的现象
 *
 * 一条定时任务跑完，点开那条会话，转录里第一条就是助手的回复——发起的那句提示词
 * 不在；侧栏那一行写着占位的「新建任务」。范围比定时任务大：宿主是常驻进程、活得比
 * 客户端长，所以**重开应用、刷新 webview、开第二个窗口**看同一条会话都是这个样子。
 *
 * ## 根因（这份用例把它钉在原地）
 *
 * 用户那句话**从来没进过实时帧流**：它只变成会话日志里的 `user.message`，
 * 而协议里没有"用户消息"这种 agent 事件。于是内存帧表（`session-table.ts` 的
 * `record.frames`，**从不清空**）里少了它。
 *
 * 旧版 `replayHistory` 的闸建立在「有帧 ⊇ 有日志」上——内存里有帧就不投影日志。
 * 这条前提当时是假的，所以凡是在本进程里跑过的会话，重新连上去拿到的都是一份
 * **缺了用户那一轮**的内存帧。交互式会话平时看得见，是因为客户端打字那一刻本地
 * 乐观加了一行，而那一行只活在那个客户端进程里。
 *
 * ## 判据落在哪
 *
 * 断的是**帧流里有没有那一轮**（`REPLAY_NOTICE_CODES.user` 那条码 + 原文），不是
 * 界面画成什么样：客户端的用户气泡与侧栏标题都由这一条推出来（`transcript-model.ts`
 * 的 `appendUserTurn`、`session-title.ts`），所以这一条缺席就是那两个症状的全部来源。
 *
 * ## 后来变了一半
 *
 * 上面说的「用户那句话从来没进过**实时**帧流」在会话队列那一轮之后不再成立：它现在
 * 记完就发（`session-frames.ts` 的规矩一，理由是排队的句子不再本地乐观画行，
 * 不发就永远不出现）。**补进内存帧表这一半一个字没变**，本文件开头那个缺陷仍然由
 * 它挡着；变的是下面第二、三条的判据——从"在线的人一条都收不到"翻成"恰好一条"。
 */
import { openSessionLog } from '@topos/core';
import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import { describe, expect, it } from 'vitest';

import type { RunDriver } from '@/host.js';
import { attachFrames, userTurnFrame } from '@/session-frames.js';
import { createServerJournal } from '@topos/core/protocol';

import { framesIn, openWorkspace, provisionModel, withHost } from './support.js';

const PROMPT = '告诉我几点了';
const ANSWER = '现在是下午五点。';

/**
 * 一次**照着产线形状走完**的运行：会话日志里落下用户那一句与助手那一句，
 * 实时帧流里只有助手那一段。
 *
 * 后半句正是根因：`run-driver.ts` 把文本喂进 `agent.start({ input })`，它只变成日志里的
 * `user.message`，**从不变成 agent 事件**。夹具里若顺手发一条用户帧，测的就是一条
 * 产线上不存在的路。
 */
const loggingDriver: RunDriver = async (host, submit) => {
  host.runBudget.acquire(submit.budgetLease);
  const runId = `run-${submit.sessionId}`;
  const journal = host.journalOf(submit.sessionId, runId);
  host.sessions.setPhase(submit.sessionId, 'running', { runId, lastSeq: 0 });
  host.emitStatus(submit.sessionId, 'running');
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId: submit.sessionId }).append([
    { type: 'session.started', sessionId: submit.sessionId },
    { type: 'user.message', text: submit.text },
    { type: 'assistant.message', text: ANSWER, toolCalls: [] },
  ] as never);
  host.emitFrame(
    submit.sessionId,
    journal.event({ type: 'message.delta', channel: 'answer', text: ANSWER }),
  );
  host.emitFrame(submit.sessionId, journal.event({ type: 'message.end', channel: 'answer' }));
  host.runBudget.release(submit.budgetLease);
  host.dropJournal(submit.sessionId);
  host.emitStatus(submit.sessionId, 'idle');
};

/** 收到的信封原样拼成一串：断言只看内容，不看结构。 */
function textOf(seen: readonly unknown[]): string {
  return seen.map((envelope) => JSON.stringify(envelope)).join('');
}

/**
 * 帧流里那条"用户当初说的话"。**按码取**，不按文案找。
 *
 * 走 `framesIn` 把信封摊平：装帧的信封有 `frame` 与 `frames` 两档，而这份用例问的是
 * **帧流里有没有这一句**，与它装在几条信封里无关。
 */
function userTurnsOf(seen: readonly unknown[]): readonly string[] {
  return framesIn(seen).flatMap((frame) => {
    const event = (frame as { event?: Record<string, unknown> }).event;
    if (event?.code !== REPLAY_NOTICE_CODES.user) {
      return [];
    }
    return typeof event.message === 'string' ? [event.message] : [];
  });
}

describe('重新连上一条本进程里跑过的会话', () => {
  it('回答生成中才连上的客户端同时补到用户问题与当前回答', () => {
    const journal = createServerJournal({ runId: 'running', now: () => 2 });
    const answer = journal.event({ type: 'message.delta', channel: 'answer', text: ANSWER });
    const question = userTurnFrame(PROMPT, 1);

    expect(
      attachFrames({ journal, remembered: [question, answer], fromSeq: 0, resent: false }),
    ).toEqual([question, answer]);
  });

  it('帧流里有发起这次运行的那句话——少了它，转录第一条就是助手的回复', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s1', 'w1');
        await host.submit('s1', PROMPT, 'read-only');

        // 根因的正面证据：**日志里那句话一直都在**，坏的是帧流那一侧。
        const workspace = await host.workspaceOf('w1');
        const records = await openSessionLog({
          store: workspace.events,
          sessionId: 's1',
        }).records();
        expect(JSON.stringify(records)).toContain(PROMPT);

        // 重新连上去：一个全新的监听器，与刚才提交那一路毫无关系
        // （重开应用、刷新 webview、开第二个窗口，走的都是这一条）。
        const seen: unknown[] = [];
        const listener = (envelope: unknown): void => {
          seen.push(envelope);
        };
        host.attach(listener as never, 's1', 0);
        await host.replayHistory(listener as never, 's1');

        expect(userTurnsOf(seen)).toEqual([PROMPT]);
        // 助手那一段照旧只有一份：修法不许把内容变成两倍。
        expect(textOf(seen).split(ANSWER)).toHaveLength(2);
      },
      { driver: loggingDriver },
    );
  });

  /**
   * **在线的客户端也收得到这一轮，恰好一条。**
   *
   * ## 这条规格是被换掉的，不是被放宽的
   *
   * 从前这里断言 `[]`：那时提交的客户端已经本地乐观画过一行用户气泡，补一帧过去就是
   * 两条一模一样的并排，而客户端那侧认不出它们是同一条（本地那行的标识是 `local-N`，
   * 帧那行是 `rowIdOf(...)`，插入不按标识合并）。
   *
   * **会话队列那一轮移除了那个前提**（`openspec/changes/topos-session-queue` 的 D4）：
   * 客户端提交时不再乐观画进对话流——排着的那一句进队列条，真正开跑的那一句等这一帧。
   * 不发的话，一句排过队的话轮到它执行时在屏幕上**永远不会出现**。
   *
   * 判据因此从"一条都不许有"翻成"**恰好一条**"。「恰好」那一半仍然承载着原来的理由：
   * 多一条就是并排两个气泡。
   */
  it('提交时在线的那些客户端也收得到这一轮，恰好一条', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s2', 'w1');

        const live: unknown[] = [];
        const listener = (envelope: unknown): void => {
          live.push(envelope);
        };
        const stop = host.onEnvelope(listener as never);
        host.attach(listener as never, 's2', 0);
        await host.submit('s2', PROMPT, 'read-only');
        stop();

        expect(userTurnsOf(live)).toEqual([PROMPT]);
        expect(textOf(live)).toContain(ANSWER);
      },
      { driver: loggingDriver },
    );
  });

  /**
   * **同一条连接重复 attach 也只有一份。**
   *
   * 客户端换个工作区再换回来，会对同一条会话再 attach 一次（`host-commands.ts` 的
   * `loadWorkspaceScope`），而那条连接是同一个监听器。它已经逐帧收过这条会话的全部
   * 广播，此时再补一遍就是**同一句话的第二条气泡**。
   *
   * 这条规矩没有因为「记而且发」而失效，反而更要紧了：从前补发多出来的那一条是与
   * 本地乐观行重复，现在是与刚广播出去的那一帧重复——两种都是并排两个一模一样的气泡。
   */
  it('同一个监听器再 attach 一次，不会再冒出一条用户气泡', async () => {
    await withHost(
      async (host) => {
        await openWorkspace(host);
        await provisionModel(host);
        await host.createSession('s3', 'w1');

        const live: unknown[] = [];
        const listener = (envelope: unknown): void => {
          live.push(envelope);
        };
        const stop = host.onEnvelope(listener as never);
        host.attach(listener as never, 's3', 0);
        await host.submit('s3', PROMPT, 'read-only');
        host.attach(listener as never, 's3', 0);
        stop();

        // 提交时广播的那一条；第二次 attach **不许**再补一条。
        expect(userTurnsOf(live)).toEqual([PROMPT]);
      },
      { driver: loggingDriver },
    );
  });
});
