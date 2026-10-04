import type { SummonRef } from '@topos/core/protocol';
import { useEffect, useRef } from 'react';

import type { SummonCard } from '../model/summon-catalog.js';
import { SummonCatalogPane } from './SummonCatalog.js';

/**
 * **「智能体 → Agent 小队」那一档的目录**（`topos-agent-squad-ux` UX-01）。
 *
 * 它与「Agent」那一档是同一份实现（`SummonCatalogPane`），只是这一档还要接住页面
 * 递过来的两样东西：可编辑的那几支的编辑动作，与「页面刚在那一屏上改过小队」这个信号。
 *
 * ## 为什么要这一层，而不是把 `SummonCatalogPane` 直接塞进那个位置
 *
 * **因为「改过了」得有人去重新取一次清单。** 宿主那份 `summon.list` 没有推送：
 * 用户刚建完一支小队、回到目录里找不到它，而屏幕上没有任何一处说得出为什么。
 * 页面不认得 `summon.*` 那套端口（它是插件的），宿主不知道页面什么时候存了东西——
 * 两边各有一半，这一层把它们接上。
 */
export function TeamCatalogSlot(props: {
  cards: readonly SummonCard[];
  /** 页面在那一屏上改过几次小队。**变了就重新取一次清单。** */
  revision: number;
  /** 重新取一次可召唤目录。**不给即不刷新**，不是"点了没反应"。 */
  onRefresh?: (() => void) | undefined;
  editActionOf?: ((card: SummonCard) => (() => void) | undefined) | undefined;
  onSummon?: ((ref: SummonRef, prompt: string) => void) | undefined;
  onRemove?: ((ref: SummonRef) => Promise<boolean | void>) | undefined;
}) {
  /*
   * **刷新函数进 ref，依赖里只留 `revision`。**
   *
   * `summon.onOpen` 每次父组件重渲都是一个新闭包（`useSummon` 每次返回一个新对象），
   * 把它写进依赖数组会让这个 effect 每一帧都跑一次——而它做的事是发一次网络请求。
   * 模型流式输出时这棵子树每一帧都重渲。
   */
  const refresh = useRef(props.onRefresh);
  refresh.current = props.onRefresh;
  /*
   * **挂上就取一次，此后每次 `revision` 变再取一次。** 挂上那一次的理由与
   * `summon-commands.ts` 上那条同一个：模型可以在会话中途装上一个新的包。
   */
  useEffect(() => {
    refresh.current?.();
  }, [props.revision]);
  return (
    <SummonCatalogPane
      cards={props.cards}
      query=""
      emptyTitle="还没有 Agent 小队"
      emptyDescription="组建一支小队，或安装带小队的 Agent 包后在这里查看它的能力说明。"
      {...(props.editActionOf === undefined ? {} : { editActionOf: props.editActionOf })}
      {...(props.onSummon === undefined ? {} : { onSummon: props.onSummon })}
      {...(props.onRemove === undefined ? {} : { onRemove: props.onRemove })}
    />
  );
}
