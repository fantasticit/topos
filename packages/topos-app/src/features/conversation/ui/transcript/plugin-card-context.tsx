/**
 * 插件转录卡在转录里的**处境**（U6，design §23.9）：它是不是该插件最新的那张卡（焦点只认
 * 最新那张）、所属插件此刻停没停用、条目的导航锚点怎么生成。
 *
 * 处境由平台从行与目录算出，插件说不了、也改不了。
 */
import { createContext, useContext, type ReactNode } from 'react';

import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

export { activityAnchorOf } from '@/features/conversation/model/activity/activity-anchor.js';

/** 每个插件**最新一张转录卡**的到达次序（只喂活动面板的描述符不算卡）。 */
export function latestCardArrivalOf(rows: readonly GuiRow[]): ReadonlyMap<string, number> {
  const latest = new Map<string, number>();
  for (const row of rows) {
    if (
      row.kind !== 'view' ||
      row.pluginOwner === undefined ||
      row.view?.placement === 'activity' ||
      row.viewArrival === undefined
    ) {
      continue;
    }
    latest.set(row.pluginOwner, Math.max(latest.get(row.pluginOwner) ?? 0, row.viewArrival));
  }
  return latest;
}

/** 所属插件此刻停用了哪些（插件标识）。宿主没接目录时为空。 */
const DisabledOwners = createContext<ReadonlySet<string>>(new Set());
const LatestCards = createContext<ReadonlyMap<string, number>>(new Map());

export function PluginPresenceProvider(props: {
  disabledOwners: ReadonlySet<string>;
  children: ReactNode;
}) {
  return (
    <DisabledOwners.Provider value={props.disabledOwners}>{props.children}</DisabledOwners.Provider>
  );
}

export function LatestCardsProvider(props: {
  latest: ReadonlyMap<string, number>;
  children: ReactNode;
}) {
  return <LatestCards.Provider value={props.latest}>{props.children}</LatestCards.Provider>;
}

export function useDisabledOwners(): ReadonlySet<string> {
  return useContext(DisabledOwners);
}

export function useLatestCards(): ReadonlyMap<string, number> {
  return useContext(LatestCards);
}
