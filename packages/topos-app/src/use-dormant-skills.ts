/**
 * **技能页上那句「另有 N 个技能随已装专家提供」**（`topos-expert-market` 第 5 步）。
 *
 * ## 它是一条裁决的必要配套，不是装饰
 *
 * 自带技能带命名空间、跟着主人走（召唤了谁，谁的技能才进目录）。那条裁决的代价
 * design.md 逐字预言过：
 *
 * > 用户会问「我装了这个专家，为什么技能页上没有他的技能」。**详情弹窗那一栏不够**
 * > ——用户的动作是去技能页找，不是去专家详情里找。
 *
 * 装了 15 个专家包、32 份自带技能，技能页一份都不出现、也没有任何一句话说得出它们
 * 在哪：屏幕上那是**一片正常的空白**，没有任何一处会报错。
 *
 * ## 为什么另起一次 RPC，而不是从召唤目录里数
 *
 * `summon.list` 每一条上确实有一份 `skills`（清单声明的那几个目录翻成的名字），
 * 在界面上把它们减一减也能凑出一个数。**那是第二处判定**：宿主那一份是真的去磁盘上
 * 列了一遍（`dormantSkillNames` → `expertSkillLayer.list()`），一个声明了目录却没有
 * 正文的包在两处会给出不同的答案，而对不上的时候屏幕上看不出区别。
 *
 * ## 失败往上抛
 *
 * 与 `summon-commands.ts` 同一条：`catch { return [] }` 让一次失败与「一个都没有」
 * 在屏幕上完全同形。这两批方法是同一轮落地的，认得 `summon.list` 的 sidecar 必然
 * 也认得 `skill.dormant`——真答不出话时那是一次故障，不是一句"没有"。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import type { HostBridge } from './host-bridge.js';

/** 装着、但技能页上这一刻一条都看不见的那些自带技能。 */
export interface DormantSkills {
  /** 「另有 N 个」里的那个 N。 */
  readonly count: number;
  /** 带命名空间的名字（`<插件id>/<技能名>`）。**谁带来的**就写在前缀里。 */
  readonly names: readonly string[];
}

export interface DormantSkillsPort extends DormantSkills {
  /** 这一页要露面了，重新取一次。**不给即不刷新**，不是"点了没反应"。 */
  readonly onOpen?: (() => void) | undefined;
}

const NONE: DormantSkills = Object.freeze({ count: 0, names: Object.freeze([]) });

/** 宿主的应答 → 这一份。**读不出名字就当没有**，不编一个数出来。 */
function dormantOf(reply: unknown): DormantSkills {
  const names = (reply as { names?: unknown } | null)?.names;
  if (!Array.isArray(names)) {
    return NONE;
  }
  const listed = names.filter((one): one is string => typeof one === 'string' && one !== '');
  return { count: listed.length, names: Object.freeze(listed) };
}

/**
 * **`count` 取名字的条数，不取应答里那个 `count`。**
 *
 * 宿主两样都报，而句子里那个数与「跳过去能看到什么」必须是同一批东西——各取各的话，
 * 界面会说「另有 3 个」却一个名字都列不出来，且不报错。
 */
export async function readDormantSkills(bridge: HostBridge): Promise<DormantSkills> {
  return dormantOf(await bridge.call('skill.dormant', {}));
}

export function useDormantSkills(input: {
  readonly bridge: HostBridge | undefined;
  readonly onError: (error: unknown) => void;
}): DormantSkillsPort {
  const { bridge, onError } = input;
  const [dormant, setDormant] = useState<DormantSkills>(NONE);
  /*
   * `onError` 走 ref：调用方每次渲染都新造一个（`reportTo(dispatchLive)`），进依赖
   * 数组就是"取一次 → setState → 重渲染 → 再取一次"的死循环。这条教训在
   * `use-team-picker.ts` 与 `use-summon.ts` 上各写过一遍。
   */
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const refresh = useCallback(async (host: HostBridge): Promise<void> => {
    setDormant(await readDormantSkills(host));
  }, []);

  useEffect(() => {
    if (bridge === undefined) {
      return;
    }
    void refresh(bridge).catch((error: unknown) => {
      onErrorRef.current(error);
    });
  }, [bridge, refresh]);

  return {
    ...dormant,
    ...(bridge === undefined
      ? {}
      : {
          onOpen: () => {
            void refresh(bridge).catch((error: unknown) => {
              onErrorRef.current(error);
            });
          },
        }),
  };
}
