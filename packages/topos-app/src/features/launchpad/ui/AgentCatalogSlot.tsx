import type { SummonRef } from '@topos/core/protocol';
import type { AgentCatalogSlotProps } from '@topos/ui/surface.js';
import { useEffect, useMemo, useRef } from 'react';

import type { SummonCard } from '../model/summon-catalog.js';
import { SummonCatalogPane } from './SummonCatalog.js';

/**
 * **「智能体 → Agent」那一档的整片目录**（`topos-agent-modal-builders` D2）。
 *
 * 随应用提供的与这个工作区自建的**进同一片网格**：宿主那份 `summon.list` 本来就
 * 把两者摆在同一批栏位上（`summon.ts` 的 `agentProfileListingOf`），从前却在界面上
 * 被劈成两节——上节卡片、下节一张表，同一位于是可能在一屏上出现两次。
 *
 * ## 为什么要这一层，而不是把 `SummonCatalogPane` 直接塞进那个位置
 *
 * 与 `TeamCatalogSlot` 逐字同一个理由，外加一条：**「这一位是运行时的影子，不列」
 * 这件事只有页面答得出来。** 判据要看档案的运行方式与 agent 名，而宿主这份清单上
 * 没有这两栏（整段依据在 `@topos/plugin-team` 的 `isRuntimeShadow` 上）。
 *
 * 另外两件同样只有页面知道：改这一位要读回一整份档案再开表单，删这一位走的是
 * `agent.remove`（它还要连带清掉那份专家资产）。**宿主那条 `summon.remove` 不认自建
 * Agent**——所以这里一律走页面递来的那两个动作，不用卡面上的 `onRemove`。
 */
export function AgentCatalogSlot(props: {
  cards: readonly SummonCard[];
  /** 页面在那一屏上改过几次东西。**变了就重新取一次清单。** */
  revision: number;
  /** 重新取一次可召唤目录。**不给即不刷新**，不是"点了没反应"。 */
  onRefresh?: (() => void) | undefined;
  omits?: AgentCatalogSlotProps['omits'] | undefined;
  editActionOf?: AgentCatalogSlotProps['editActionOf'] | undefined;
  removeActionOf?: AgentCatalogSlotProps['removeActionOf'] | undefined;
  onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
  /**
   * **卸载提供这张卡的那个插件**（`summon.remove`）。与上面那个
   * `removeActionOf` 是两件事，不是两种写法：
   *
   *  - 这一个只对**随插件装进来的**那些成立（它们带着 `removable`），
   *    后果是整个插件下架，提示语也不一样；
   *  - `removeActionOf` 只对**这个工作区自建的**那些成立，走 `agent.remove`。
   *
   * 两者在同一张卡上不会同时出现：宿主给自建档案的清单**刻意不带**
   * `removable`（`summon.ts` 的 `agentProfileListingOf` 上写着为什么）。
   */
  onRemove?: ((ref: SummonRef) => Promise<boolean | void>) | undefined;
}) {
  /*
   * **刷新函数进 ref，依赖里只留 `revision`**（与 `TeamCatalogSlot` 同一条）：
   * `summon.onOpen` 每次父组件重渲都是一个新闭包，写进依赖数组会让这个 effect
   * 每一帧发一次网络请求，而模型流式输出时这棵子树每一帧都重渲。
   */
  const refresh = useRef(props.onRefresh);
  refresh.current = props.onRefresh;
  useEffect(() => {
    refresh.current?.();
  }, [props.revision]);
  const omits = props.omits;
  /*
   * **挡掉的那些在进网格之前就没了。** 交给 `SummonCatalogPane` 自己过滤的话，
   * 分类页签上的计数、空态那一条判据都要各自再想一遍"算不算那一张"。
   */
  const cards = useMemo(
    () => (omits === undefined ? props.cards : props.cards.filter((card) => !omits(card))),
    [omits, props.cards],
  );
  const editActionOf = props.editActionOf;
  const removeActionOf = props.removeActionOf;
  const detailActionsOf = useMemo(() => {
    if (editActionOf === undefined && removeActionOf === undefined) {
      return undefined;
    }
    return (card: SummonCard) => {
      const onEdit = editActionOf?.(card);
      const onRemove = removeActionOf?.(card);
      /* **两件都给不出即整条动作条不摆**，不是摆一条空的。 */
      if (onEdit === undefined && onRemove === undefined) {
        return undefined;
      }
      return {
        ...(onEdit === undefined ? {} : { onEdit }),
        ...(onRemove === undefined ? {} : { onRemove }),
      };
    };
  }, [editActionOf, removeActionOf]);
  return (
    <SummonCatalogPane
      cards={cards}
      query=""
      {...(detailActionsOf === undefined ? {} : { detailActionsOf })}
      {...(props.onSummon === undefined ? {} : { onSummon: props.onSummon })}
      {...(props.onRemove === undefined ? {} : { onRemove: props.onRemove })}
    />
  );
}
