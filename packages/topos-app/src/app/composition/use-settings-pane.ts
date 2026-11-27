import { useEffect, useRef, useState } from 'react';

import {
  settledSettingsPane,
  type SettingsNavItem,
  type SettingsNavSection,
  type SettingsPane,
} from '@/app/composition/settings-nav.js';

/** 一次性提示的措辞：标题由插件界面声明，平台不写能力名（design §23.13 裁决）。 */
export function removedPaneNoticeOf(item: SettingsNavItem): string {
  return `${item.title}已停用，相关设置已从此处移除。如需重新使用，请在「插件」页启用。`;
}

/**
 * 设置壳当前停在哪一格，外加「那一格消失了」时的回落与一次性提示；`open` 由关到开时回到 `initial`。
 *
 * 判据只读 `settledSettingsPane` 一处：导航变化（插件停用让一格整格撤下）时，右栏立刻按
 * 回落后的那一格画，不等下一帧；提示留到用户自己再点一格为止。
 */
export function useSettingsPane(
  initial: SettingsPane,
  nav: readonly SettingsNavSection[],
  open = true,
): {
  readonly pane: SettingsPane;
  readonly item: SettingsNavItem | undefined;
  readonly notice: string | undefined;
  pick(pane: SettingsPane): void;
} {
  const [picked, setPicked] = useState<SettingsPane>(initial);
  const [requested, setRequested] = useState(initial);
  if (requested !== initial) {
    setRequested(initial);
    setPicked(initial);
  }
  const [notice, setNotice] = useState<string | undefined>(undefined);
  /*
   * 外壳首次打开后常驻（S3），初值不再随挂载重读：每一次由关到开都重新落到这次打开
   * 指定的那一格，并清掉上一次的提示。在渲染期调整状态，避免先按旧栏目画一帧。
   */
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setPicked(initial);
      setNotice(undefined);
    }
  }
  const previous = useRef(nav);
  const settled = settledSettingsPane(picked, previous.current, nav);
  useEffect(() => {
    previous.current = nav;
    if (settled.pane !== picked) {
      setPicked(settled.pane);
      if (settled.removed !== undefined) {
        setNotice(removedPaneNoticeOf(settled.removed));
      }
    }
  }, [nav, picked, settled.pane, settled.removed]);
  return {
    pane: settled.pane,
    item: nav.flatMap((group) => group.items).find((item) => item.key === settled.pane),
    notice,
    pick(pane) {
      setNotice(undefined);
      setPicked(pane);
    },
  };
}
