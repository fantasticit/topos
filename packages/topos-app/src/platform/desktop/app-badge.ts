import { fileDialogInvoke } from './native-invoke.js';

/**
 * 程序坞角标（macOS）/ 任务栏覆盖图标（Windows）显示未查看任务的数量（U18）。
 *
 * 计数为 0 即撤掉角标。不在桌面壳里（浏览器开发页）时什么都不做；壳侧失败也不打扰用户
 * ——角标是提示，不是用户发起的操作，报错只会多一条与他此刻无关的消息。
 */
export async function setAppBadge(count: number): Promise<void> {
  try {
    await fileDialogInvoke(window)?.('desktop_set_badge', { count: Math.max(0, count) });
  } catch {
    // 见上：角标失败不出声。
  }
}
