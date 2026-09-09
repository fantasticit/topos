import type { SkillCatalogService } from '@/features/skill-catalog/model/skill-catalog-service.js';
/**
 * **召唤在界面上的全部状态**：召唤得动谁、这一段带着谁、以及用户刚点的那一下。
 *
 * 形状照抄 `use-team-picker.ts`，因为它们是同一件事的两个取值——「这一段带着谁」
 * 在宿主那边落在同一个字段上，专家与团队互斥（D4）。照抄的不只是结构，还有那份
 * 用三次实测换来的纪律，逐条说明：
 *
 *  1. **两个 state，不是一个。** `hostSummon` 是宿主报的事实，`pendingSummon` 是用户
 *     在会话建出来之前选的那个（`undefined` = 没选过，`null` = 显式取消）。合成一个
 *     的后果实测过：刷新一次清单会把宿主报的值写进同一个格子，随后那个"落盘"的副作用
 *     把它原样发回宿主——一次没有任何人要求的写入，而且它会盖掉用户同一时刻选的东西。
 *  2. **护栏住在 `refresh` 自己身上**，不住在调用点上。`onOpen` 触发得极易（`+` 菜单、
 *     输入框里敲一个 `/`、目录页），任何一个调用点漏掉那道挡板，用户在会话建出来之前
 *     的选择就会被随手一次刷新顶回去。
 *  3. **两头都看**：发请求那一刻有待落的选择固然不能写，回话那一刻有也不能——那次读
 *     可能先于写被宿主处理（读到旧值）却晚于写才回话，把刚落下去的选择盖回去。
 *  4. **失败之后停在终点**，不留一个永远重试的待落项。留着它有两笔账：那枚芯片会一直
 *     显示一个其实没落下去的专家（运行时压根不带他），而第 2 条那道护栏被它永久按住，
 *     从此再也问不出宿主的真相。实测过一次落不下去的写在 300ms 内发了 5832 次。
 */
import type { SummonRef } from '@topos/core/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';

import { flushPendingSummon } from '@/features/skill-catalog/application/flush-pending-summon.js';
import {
  emptySummonCatalog,
  type SummonCard,
  type SummonCatalog,
} from '../model/summon-catalog.js';

export interface SummonPortInput {
  readonly service: SkillCatalogService | undefined;
  readonly workspaceId: string;
  readonly sessionId: string | null;
  readonly onError: (error: unknown) => void;
}

/**
 * 界面拿它做三件事：画目录页、填 `/` 与 `+` 里那两档、挂输入框下方那枚芯片。
 *
 * **三处共用同一份**，谁都不许自己再存一份——两份必然漂移，而漂移的表现是
 * 「这里看得见那里看不见」，或者更糟：芯片说带着甲，`/` 里标着当前是乙。
 */
export interface SummonPort {
  readonly experts: readonly SummonCard[];
  readonly teams: readonly SummonCard[];
  /** 屏幕上标成「当前」的那位：还没落盘的选择优先，否则跟宿主报的走。 */
  readonly summoned: SummonRef | null;
  /** 选择器要露面了，重新取一次目录。**不给即不刷新**，不是"点了没反应"。 */
  readonly onOpen?: (() => void) | undefined;
  readonly onSummon?: ((ref: SummonRef) => void) | undefined;
  readonly onSummonInSession?: ((ref: SummonRef, sessionId: string) => Promise<void>) | undefined;
  readonly onClear?: (() => void) | undefined;
}

export function useSummon(input: SummonPortInput): SummonPort {
  const { service, workspaceId, sessionId, onError } = input;
  const [catalog, setCatalog] = useState<SummonCatalog>(emptySummonCatalog);
  const [hostSummon, setHostSummon] = useState<SummonRef | null>(null);
  const [pending, setPending] = useState<SummonRef | null | undefined>(undefined);

  const pendingRef = useRef<SummonRef | null | undefined>(pending);
  pendingRef.current = pending;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const refresh = useCallback(
    async (host: SkillCatalogService, workspace: string, session: string | null): Promise<void> => {
      const atCall = pendingRef.current;
      const [listed, current] = await Promise.all([
        host.listSummonable({ workspaceId: workspace }),
        // 会话还没建出来时问不出"当前带谁"，那时屏幕上以本地选的为准。
        session === null
          ? Promise.resolve<SummonRef | null>(null)
          : host.currentSummon({ sessionId: session, workspaceId: workspace }),
      ]);
      setCatalog(listed);
      const untouched = atCall === undefined && pendingRef.current === undefined;
      if (session !== null && untouched) {
        setHostSummon(current);
      }
    },
    [],
  );

  /*
   * **工作区还没定下来时一次都不问。** 空的 `workspaceId` 发过去宿主会拒
   * （`workspaceId 必须是非空字符串`），那不是一次查询是一次噪音，而它被 `catch`
   * 吞掉之后与「这台机器上一个都没装」不可分辨——团队那一路为这件事挨过三次报告。
   */
  useEffect(() => {
    if (service === undefined || workspaceId === '' || pending !== undefined) {
      return;
    }
    void refresh(service, workspaceId, sessionId).catch((error: unknown) => {
      onErrorRef.current(error);
    });
  }, [service, workspaceId, sessionId, pending, refresh]);

  useEffect(() => {
    if (pending === undefined || sessionId === null) {
      return;
    }
    void flushPendingSummon({ service, workspaceId, sessionId, chosen: pending })
      .then(() => {
        setHostSummon(pending);
        setPending(undefined);
      })
      .catch((error: unknown) => {
        onErrorRef.current(error);
        setPending(undefined);
      });
  }, [service, workspaceId, sessionId, pending]);

  const ready = service !== undefined;
  return {
    experts: catalog.experts,
    teams: catalog.teams,
    /*
     * **`undefined` 才叫「没选过」**，`null` 是一个真的选择（显式取消）。写成
     * `pending ?? hostSummon` 的话这两者被 `??` 合成一类，于是用户点「取消召唤」
     * 之后屏幕上那位又冒回来。
     */
    summoned: pending === undefined ? hostSummon : pending,
    ...(ready
      ? {
          onOpen: () => {
            if (pendingRef.current !== undefined) {
              return;
            }
            void refresh(service, workspaceId, sessionId).catch((error: unknown) => {
              onErrorRef.current(error);
            });
          },
          onSummon: (ref: SummonRef) => {
            setPending(ref);
          },
          onSummonInSession: async (ref: SummonRef, targetSessionId: string) => {
            await service.selectSummon({ workspaceId, sessionId: targetSessionId, ref });
            setHostSummon(ref);
            setPending(undefined);
          },
          onClear: () => {
            setPending(null);
          },
        }
      : {}),
  };
}
