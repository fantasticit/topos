import { useEffect, useRef, useState } from 'react';

/**
 * 「持续超过阈值才亮」的标志。
 *
 * ## 它解决的是**闪烁**，不是等待本身
 *
 * 桌面端启动时要等后台服务起来，那段等待长短完全取决于这台机器：热启动几十毫秒就好了，
 * 冷启动、杀毒软件扫过、机械盘上则要好几秒。两端各有各的坏处——
 *
 *  - 一亮就画过渡页：快的那些机器上它只闪一下，比不画更糟（用户看到的是一次没来由的
 *    跳动，而不是"正在准备"）；
 *  - 永远不画：慢的那些机器上界面在那儿、数据是空的，看起来就是卡住了，而这个产品
 *    没有任何一处说得出它其实在等什么。
 *
 * 阈值把两端分开：**短于阈值的等待当作没发生过**，长于阈值的才值得解释一句。
 *
 * ## 熄灭不延迟
 *
 * `active` 一转假就立刻返回假，不做第二次延迟。过渡页要盖住的是"还没准备好"，
 * 而准备好那一刻用户该立刻看到真正的界面——为了动画顺滑再压几百毫秒，等于用一次
 * 确定的延迟去换一个视觉偏好。
 */
export function useDelayedFlag(active: boolean, delayMs: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => {
      setShown(true);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [active, delayMs]);
  return shown;
}

/**
 * 该不该画启动过渡页。
 *
 * ## 判据是「**还没连上过第一次**」，不是「此刻没连上」
 *
 * 两者的差别全在**断线之后**。`useHostRuntime` 在连接掉了的时候会把桥置回
 * `undefined`（`use-host.ts` 里 `onBridge(undefined)` 那一支），此刻界面上已经有东西
 * 了——上一次拿到的工作区、会话、转录都还在屏幕上。用「此刻没连上」当判据，就会因为
 * 一次可能几百毫秒就恢复的抖动，把用户正在读的内容整个盖掉。
 *
 * 断线该走的是通报那条路：壳会重启后台服务并派一条消息过来，那条消息说得出「是还没
 * 连上、崩了、还是正在重启」，而这张幕布一个字都说不出。
 *
 * ## 为什么把两件事合成一个 hook
 *
 * "连上过没有"与"等够久没有"分开写，调用点就要自己把它们与起来——而那一句合取是
 * 这块能力**唯一**的判定，散在渲染函数里就没有任何一层测得到它。合起来之后，判定
 * 有了自己的名字，也有了自己的用例。
 */
export function useStartupCurtain(connected: boolean, delayMs: number): boolean {
  const everConnected = useRef(false);
  if (connected) {
    everConnected.current = true;
  }
  return useDelayedFlag(!everConnected.current, delayMs);
}
