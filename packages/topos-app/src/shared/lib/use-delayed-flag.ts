import { useRef } from 'react';
import { useWaitIndicator } from '@topos/ui/shared/ui/use-wait-indicator.js';

/** 启动等硬门槛一旦就绪，立即交还界面。 */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  return useWaitIndicator(active, delayMs, 0);
}

/**
 * 该不该画启动过渡页。
 *
 * ## 判据是「**启动状态尚未落定**」
 *
 * 调用方在首轮数据全部就绪或首轮错误已可展示时传入 `ready`。记住第一次就绪后，
 * 后续断线只走错误提示；用户仍能看到上一轮拿到的工作区、会话与转录。
 *
 * 断线该走的是通报那条路：壳会重启后台服务并派一条消息过来，那条消息说得出「是还没
 * 连上、崩了、还是正在重启」，而这张幕布一个字都说不出。
 *
 * ## 为什么把两件事合成一个 hook
 *
 * "启动状态落定过没有"与"等够久没有"分开写，调用点就要自己把它们与起来——而那一句合取是
 * 这块能力**唯一**的判定，散在渲染函数里就没有任何一层测得到它。合起来之后，判定
 * 有了自己的名字，也有了自己的用例。
 */
export function useStartupCurtain(ready: boolean, delayMs: number): boolean {
  const everReady = useRef(false);
  if (ready) {
    everReady.current = true;
  }
  return useDelayedFlag(!everReady.current, delayMs);
}
