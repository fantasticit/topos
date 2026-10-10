import type { LaunchpadService } from '@/features/launchpad/model/launchpad-service.js';
/**
 * `/` 里那一分区的**团队清单**。
 *
 * ## 「这一段带着谁」不在这里，只有一份，在 `use-summon.ts`
 *
 * 这个 hook 曾经自己存一份「当下带哪个团队」（`hostTeam` / `pendingTeam`），而
 * `use-summon.ts` 同时存着另一份（`hostSummon` / `pending`）。两份读的是**宿主同一个
 * 字段**（`session-team.ts` 那份判别联合，专家与团队互斥落在同一个位置上），
 * 之间没有任何互相通知——`use-summon.ts` 的头注释逐字写下过这个失败形态：
 *
 * > 芯片说带着甲，`/` 里标着当前是乙。
 *
 * 实测出来的两个形态，两边都零报错：
 *
 *  1. 在已有会话里召唤一个专家团 → 成员卡照常出现（那来自 agent 事件），而**看板的
 *     「留言」区一直是空的**，直到用户碰巧敲一次 `/`（那是唯一会让另一份重取的入口）；
 *  2. 先召唤专家、再从 `/` 选团队 → 芯片仍挂着那位专家，而这一轮真正装的是团章。
 *
 * 因此这一份**退化成只喂 `/` 的清单**：谁在场（`currentTeam`）与选中谁
 * （`onPickTeam` 那次写）都交给召唤那一份。选一个团队与召唤一个专家团本来就是同一件事
 * ——选中即按那一项的召唤来源（`provider`）落同一个会话字段，装配那一刻读的也是它。
 *
 * ## 清单每次打开都重新取
 *
 * 每次打开都重新取：模型可以在会话中途 `team_create` 出一个新团队，而一份开场缓存里
 * 没有它——用户刚让它建完，选择器里却找不到。（工作区打开时那一份 `live.teams` 已经
 * 撤了，见 `topos-agent-ia` 第 3 步；这条路本来就不吃它。）
 */
import { EXPERT_PACKAGE_SUMMON_PROVIDER } from '@topos/core/protocol';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { TeamChoice } from '../model/slash-picker.js';
import type { SummonPort } from './use-summon.js';

export interface TeamPickerInput {
  readonly service: LaunchpadService | undefined;
  readonly workspaceId: string;
  /**
   * 「这一段带着谁」的**唯一出处**。这里只借它的两个动作，不再自己存一份。
   */
  readonly summon: SummonPort;
  readonly onError: (error: unknown) => void;
}

export interface TeamPicker {
  readonly teamChoices: readonly TeamChoice[];
  readonly onOpenTeams?: (() => void) | undefined;
  /**
   * 选中一个团队；`null` = 显式选「不带」。
   *
   * **不给即那一分区点了没反应**，因此没有召唤能力（没连上宿主）时它整个缺席，
   * 调用方据此不摆那一档。
   */
  readonly onPickTeam?: ((name: string | null) => void) | undefined;
}

export function useTeamPicker(input: TeamPickerInput): TeamPicker {
  const { service, workspaceId, summon, onError } = input;
  const [teamChoices, setTeamChoices] = useState<readonly TeamChoice[]>([]);

  /*
   * `onError` 用 ref 拿：调用方每次渲染都新造一个（`reportTo(dispatchLive)`），
   * 进依赖数组就是"取一次 → setState → 重渲染 → 再取一次"的死循环。
   */
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const refresh = useCallback(async (host: LaunchpadService, workspace: string): Promise<void> => {
    setTeamChoices(await host.listTeamOptions({ workspaceId: workspace }));
  }, []);

  /*
   * **工作区还没定下来时一次都不问。**
   *
   * 空的 `workspaceId` 发过去，宿主会拒 `workspaceId 必须是非空字符串`——那不是
   * 一次查询，是一次噪音，而它被 `catch` 吞掉之后与"这个工作区里没有团队"不可分辨。
   * 用户连着三次报「还是选不到团队」，最后这一次的根因就是它。
   */
  useEffect(() => {
    if (service === undefined || workspaceId === '') {
      return;
    }
    void refresh(service, workspaceId).catch((error: unknown) => {
      onErrorRef.current(error);
    });
  }, [service, workspaceId, refresh]);

  const onSummon = summon.onSummon;
  const onClear = summon.onClear;
  return {
    teamChoices,
    ...(service === undefined
      ? {}
      : {
          onOpenTeams: () => {
            void refresh(service, workspaceId).catch((error: unknown) => {
              onErrorRef.current(error);
            });
          },
        }),
    /*
     * **这一次写走召唤那条路**，不再另发一次 `team.select`。
     *
     * 两条路落的是宿主同一个字段（`team.select` 内部就是
     * `applySummon(..., { kind: 'team', id })`），但只有召唤那一份在界面上留下了状态——
     * 从这里发的话，芯片与看板都不知道刚刚换过人，而两处都不会报错。
     *
     * 顺带接上了宿主那道能力闸：`summon.select` 会在「团队」这一块关着时当场拒并说出
     * 去哪一格打开它（`assertSummonCapable`），而 `team.select` 那条路上用户得到的是
     * 一个召集不起来、也不解释为什么的团队。
     */
    ...(onSummon === undefined || onClear === undefined
      ? {}
      : {
          onPickTeam: (name: string | null) => {
            if (name === null) {
              onClear();
              return;
            }
            const choice = teamChoices.find((one) => one.id === name);
            onSummon({ provider: choice?.provider ?? EXPERT_PACKAGE_SUMMON_PROVIDER, id: name });
          },
        }),
  };
}
