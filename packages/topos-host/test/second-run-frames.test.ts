/**
 * **同一个会话的第二次运行，帧不许被当成重复丢掉。**
 *
 * ## 推断从哪儿来
 *
 * `journalOf` 是**按运行**建的（`createServerJournal({ runId })`，序号从头数），
 * run 结束时 `dropJournal` 把它扔掉；而 `rememberFrame` 的去重集合
 * `emittedSeqs` 挂在**会话**上，从创建到销毁**从不清空**。
 *
 * 两者对不上：第二次运行的第 1 号帧，撞上第一次运行留下的第 1 号，
 * 于是 `rememberFrame` 返回 false，`emitFrame` 直接 return——**一帧都发不出去**。
 * 用户在同一个会话里说第二句话，界面上不会有任何反应。
 *
 * 每次都点"新建任务"就撞不上，所以它能一直藏着。
 */
import { describe, expect, it } from 'vitest';

import { openWorkspace, withHost } from './support.js';

/**
 * 造一帧：`seq` 是运行内的序号，第二次运行同样从 1 开始。
 *
 * **帧头带 `runId`**：真帧一律带（`protocol/seq.ts` 的 `makeHead` 逐帧写），而它正是
 * 去重分桶的依据——去掉它，这里造的就不是一帧真帧了。
 */
function frameAt(runId: string, seq: number): never {
  return { v: 1, runId, seq, ts: seq, kind: 'event', event: { type: 'run.started' } } as never;
}

describe('第二次运行的帧', () => {
  it('照样送得到订阅者——序号在运行内计数，不是会话内', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s1', 'w1');
      // **只数帧**：状态信封是广播的（`emitStatus` 不按订阅过滤），
      // 把它们算进来，这条断言测的就不是帧了。
      const seen: { type?: string }[] = [];
      const listener = (envelope: { type?: string }): void => {
        if (envelope.type === 'frame') {
          seen.push(envelope);
        }
      };
      const stop = host.onEnvelope(listener);
      host.attach(listener, 's1', 0);

      // 第一次运行：两帧。
      host.journalOf('s1', 'run-1');
      host.emitFrame('s1', frameAt('run-1', 1));
      host.emitFrame('s1', frameAt('run-1', 2));
      const afterFirst = seen.length;
      host.dropJournal('s1');

      // 第二次运行：新 journal，序号又从 1 开始。
      host.journalOf('s1', 'run-2');
      host.emitFrame('s1', frameAt('run-2', 1));
      host.emitFrame('s1', frameAt('run-2', 2));
      stop();

      expect(afterFirst).toBe(2);
      // 去重集合不跟着运行走的话，这里还是 2——第二轮对话在界面上什么都不会出现。
      expect(seen.length).toBe(4);
    });
  });

  it('同一次运行内重复的序号仍然要挡住——断线续传会重发', async () => {
    await withHost(async (host) => {
      await openWorkspace(host);
      await host.createSession('s2', 'w1');
      const seen: { type?: string }[] = [];
      const listener = (envelope: { type?: string }): void => {
        if (envelope.type === 'frame') {
          seen.push(envelope);
        }
      };
      const stop = host.onEnvelope(listener);
      host.attach(listener, 's2', 0);

      host.journalOf('s2', 'run-1');
      host.emitFrame('s2', frameAt('run-1', 1));
      host.emitFrame('s2', frameAt('run-1', 1));
      stop();

      // 挡不住的话，续传会让同一段内容在转录里出现两次。
      expect(seen.length).toBe(1);
    });
  });
});
