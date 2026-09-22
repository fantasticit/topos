/**
 * 「后台进程」那一节的**取数**。
 *
 * ## 为什么是问答，不是订阅
 *
 * 后台进程的状态变化（退出、被收走、起不来）发生在**任何一次运行之外**——一条开了
 * 三小时的开发服务器崩掉的那一刻，多半没有活着的运行。要在那时发一帧，只能借一个
 * 已经 `dropJournal` 掉的 journal，而那是本仓已证实的泄漏形态（整段裁决在
 * `openspec/changes/topos-background-process-visibility/design.md` D2）。
 *
 * 所以这一块**不接帧**，它问宿主。两个触发点，各管各的一半：
 *
 *  - **新帧到了就问一次**（`pulse`，取转录的 `lastSeq`）：一条后台进程只可能由一次
 *    工具调用起起来，而那必然产生帧。这一条负责「刚起的那条立刻出现」。
 *  - **有东西在跑就按 tick 轮询**：进程**退出**不产生任何帧。这一条负责「退了的那条
 *    过一会儿消失」。一条都不在跑时**一个请求都不发**——没有任何东西会自己变。
 *
 * ## 三条边界
 *
 *  1. **拉失败不清空**。屏幕上「宿主没答复」与「一条后台进程都没有」同形，而清空会
 *     把前者说成后者。断线这件事已经有一处在说（外壳那条连接状态），这一节不重复
 *     报一遍，只是停在最后知道的那一份上。已知口子：一直失败下去它就一直停在那儿。
 *  2. **切会话先清空**。注册表挂在会话上，上一条会话的进程与这一条毫无关系；
 *     带过去等于在新对话里摆一条属于别人的进程。
 *  3. **`now` 跟着每一次拉取走**。"已经跑了多久"是派生层按 `now - startedAt` 算的，
 *     不在这里读钟就永远停在挂载那一刻——而这一节存在的全部理由就是让用户看出
 *     「这条早就该收了」。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  backgroundProcessViewOf,
  type BackgroundProcessPort,
  type BackgroundProcessSnapshot,
} from '@/features/conversation/model/activity/background-processes.js';
import type { ConversationService } from '@/features/conversation/model/conversation-service.js';

/**
 * 有东西在跑时的轮询间隔。
 *
 * **4 秒是个说得出来的值**：它要小到「我刚停掉的那条很快就不见了」不至于让人怀疑
 * 按钮没生效，又要大到不会为一条开着一整天的服务器每秒敲一次宿主。
 * 一条都不在跑时这个定时器压根不装（见文件头）。
 */
export const BACKGROUND_POLL_MS = 4_000;

const NO_ROWS: readonly BackgroundProcessSnapshot[] = [];

export function useBackgroundProcesses(
  /**
   * **收的是服务，不是桥**。这一层按分层拿不到 `data/`，也拿不到 `platform/host`
   * ——那不是形式主义：把"哪条方法名、回来的东西怎么过闸"留在 `data/`，这个 hook
   * 才在单测里换得掉（`module-boundaries.test.ts` 守着这条边）。
   */
  service: ConversationService | undefined,
  sessionId: string | null,
  /** 转录的 `lastSeq`。**它一动就重问一次**，见文件头第一个触发点。 */
  pulse: number,
): BackgroundProcessPort {
  const [rows, setRows] = useState<readonly BackgroundProcessSnapshot[]>(NO_ROWS);
  const [now, setNow] = useState<number>(() => Date.now());
  /**
   * **这一轮的号**。每次换会话（或收到新脉冲）作废上一轮，落在后面的答复据此丢掉。
   *
   * **不是一个 `alive` 布尔**：那种写法只挡得住"卸载之后"，挡不住**切会话**——
   * 切过去时 effect 会重跑并把它重新置回真，于是上一条会话那次还在飞的答复照样落地，
   * 屏幕上就是一条属于别人的进程。这两件事看起来是同一件，实际不是，而错的那一版
   * 在"卸载之后别再 setState"这条断言下完全测得过（本轮变异检验实测：`alive` 布尔
   * 那一版改坏之后一条用例都不红）。
   */
  const generationRef = useRef(0);

  const pull = useCallback((): void => {
    if (service === undefined || sessionId === null) {
      return;
    }
    const generation = generationRef.current;
    void service.listBackgroundProcesses(sessionId).then(
      (next) => {
        if (generationRef.current === generation) {
          setRows(next);
          setNow(Date.now());
        }
      },
      () => {
        /* 见文件头第 1 条：不清空，停在最后知道的那一份上。 */
      },
    );
  }, [service, sessionId]);

  useEffect(() => {
    // 只有作用域真的换了才清空；新帧触发的查询期间，原有列表必须留在屏幕上。
    setRows(NO_ROWS);
  }, [sessionId]);

  useEffect(() => {
    pull();
    // 这一轮作废：**卸载与切会话走的是同一条路**，落在后面的答复一律丢掉。
    return () => {
      generationRef.current += 1;
    };
  }, [pull, pulse]);

  /*
   * **一条都不在跑就不装定时器。** 判据读的是线上那个值，与派生层、与圆点的形状
   * 同一个字段——分成两处各判一次的下场是其中一处漏档，而屏幕上不会有任何东西
   * 说得出为什么。
   */
  const running = rows.some((entry) => entry.status === 'running');
  useEffect(() => {
    if (!running) {
      return undefined;
    }
    const timer = setInterval(pull, BACKGROUND_POLL_MS);
    return () => clearInterval(timer);
  }, [running, pull]);

  const view = useMemo(() => backgroundProcessViewOf(rows, now), [rows, now]);

  const stop = useCallback(
    async (processId: string): Promise<void> => {
      if (service === undefined || sessionId === null) {
        /*
         * 够不到宿主时**抛**，不静悄悄什么都不做：界面那一侧靠这次拒绝去摆那条
         * 三段式的话，吞掉的话用户点完「停止」屏幕上一动不动。
         */
        throw new Error('尚未连接到后台服务。');
      }
      await service.stopBackgroundProcess(sessionId, processId);
      // 停完立刻重问：此刻的事实以宿主手里那份为准，不拿回执就地改一行。
      pull();
    },
    [service, sessionId, pull],
  );

  return useMemo(() => ({ view, stop }), [view, stop]);
}
