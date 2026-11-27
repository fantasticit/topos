import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import { createSecurityPort } from '@/features/security/data/index.js';
import { reloadSessions } from '@/app/composition/host-commands.js';
import type { LiveAction } from '@/app/composition/live-state.js';
import { createArchivedPort } from '@/features/archived/data/index.js';
import { createSystemPort } from '@/features/diagnostics/data/index.js';

/**
 * 设置弹窗那几格要的端口，外加它们共用的工作区名册。
 *
 * **名册也从这里出**：归档页要把工作区标识画成名字，而它与端口是同一件事的两半——
 * 调用点逐条列举的话，每加一格就多一行，而 `AppWorkspace.tsx` 贴着 500 行上限。
 */
/*
 * **缺省名册是一份常量。** 写成 `= []` 的话每次调用都新建一个数组，而它在下面那张 memo
 * 依赖表里——不传名册的调用点会因此逐帧换掉端口的身份，而归档页的取数正挂在端口上。
 */
const NO_WORKSPACES: readonly ListedWorkspace[] = [];

export function useSettingsPorts(
  bridge: HostBridge | undefined,
  workspaceId: string,
  /*
   * 归档页恢复一条任务之后要重拉任务列表——那一声由这里发出，不劳组合根自己拼。
   *
   * **必填，不给默认值。** 给成可选的话，"忘了接线"就是一个全绿的静默故障：实测把组合根
   * 传的 `dispatch` 换成 `undefined`，两包 2725 条一条都不红——而这个洞当初正是靠端到端
   * 才抓到的（`control/rules/tdd-workflow.md` 的 Wire 那一段、以及 `orphanJobsOf` 的前科）。
   * 必填之后同样的解线是一个编译错误。
   */
  dispatch: (action: LiveAction) => void,
  // 缺省一份空名册：没有名册时归档页把标识原样显示，而不是让调用点各传一个 `[]`。
  workspaces: readonly ListedWorkspace[] = NO_WORKSPACES,
) {
  /*
   * **`dispatch` 存进 ref，不进 memo 的依赖表。**
   *
   * 直接依赖它的话，这几个端口的身份就取决于调用方有没有把 `dispatch` 包稳
   * ——而 `ArchivedTasksPane` 的取数挂在端口上（`useCallback([port])` + `useEffect`），
   * 端口逐帧换身份就是每帧重取一次。那种依赖不该写成一条要靠调用方自律的约定：
   * 传一个内联箭头函数进来是再自然不过的写法。
   */
  const latest = useRef(dispatch);
  /*
   * **`useLayoutEffect` 而不是 `useEffect`**：它在 commit 时同步跑，连"已提交、passive
   * effect 还没 flush"那个窗口都不留。React 官方 `useEffectEvent` 的 polyfill 用的就是它。
   * 本仓当下的 `dispatch` 恒等（`AppWorkspace` 的 `useCallback([])`），所以这是纯防御。
   */
  useLayoutEffect(() => {
    latest.current = dispatch;
  }, [dispatch]);
  useEffect(
    () =>
      bridge?.subscribe((envelope) => {
        if (envelope.type === 'catalog' && envelope.change === 'storage' && workspaceId !== '') {
          void reloadSessions(bridge, workspaceId, (action) => latest.current(action));
        }
      }),
    [bridge, workspaceId],
  );
  return useMemo(
    () => ({
      workspaces,
      system: bridge === undefined ? undefined : createSystemPort(bridge),
      security: bridge === undefined ? undefined : createSecurityPort(bridge, workspaceId),
      /*
       * **没连上宿主就不给这个端口**：设置里那一格随之整个不画（`availablePanes`），
       * 而不是画一个取不到数、只会转圈的列表。
       */
      archived:
        bridge === undefined
          ? undefined
          : createArchivedPort(bridge, () => {
              void reloadSessions(bridge, workspaceId, (action) => {
                latest.current(action);
              });
            }),
    }),
    [bridge, workspaceId, workspaces],
  );
}
