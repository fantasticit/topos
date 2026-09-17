/**
 * 「执行时机」那一段此刻是**展开着还是收着**。
 *
 * ## 为什么记在本机浏览存储里，而不是宿主偏好里
 *
 * 宿主那条既有的路子（`topos-app` 的 `rememberDesktopPreference` → `desktop.remember-*`）
 * **不是一个通用的键值口**：`@topos/host` 的 `control.ts` 上每一个 `desktop.remember-*`
 * 都是一条手写的方法，配的是桌面配置文档上一个具名字段。为这一段说明开一条，要同时动
 * 宿主的控制面、桌面配置的形状与两个组合根的装配——而这里要记的只是**这台设备上的这个
 * 人读没读过这段话**，它既不需要跟着账号走，也不需要被后台服务读到。
 *
 * 因此走 `localStorage`，与 `topos-app` 的 `shortcut-storage.ts` 同一条路（那一份记的是
 * 同一类东西：纯界面偏好）。页面跑在 webview 里，这份存储**跨会话、跨应用重启有效**。
 *
 * ## 它记不住的两种情况，都要如实承认
 *
 *  1. **换一台设备 / 换一个 webview 数据目录，它不跟着走**——那时这段说明会重新展开一次。
 *     这是可以接受的一档：重新读一遍这条契约不会有任何损失，而"悄悄少显示一条硬契约"
 *     才是不可接受的那一侧。
 *  2. **WebView 禁用本地存储时写不进去**（读写都被包在 try 里）。那一档下**关掉只在
 *     本次会话有效**：这一页关掉之后不再冒出来，但下次重新打开编辑页它还在。
 *     这里不假装记住了，也不为这一档另摆一句提示——那句提示本身会比它要解释的问题更吵。
 */
const STORAGE_KEY = 'topos.automation.lifecycle-notice.v1';

const COLLAPSED = 'collapsed';
const EXPANDED = 'expanded';

/**
 * **取到那本存储，取不到就算了。**
 *
 * `typeof` 与实际访问要分两步：私密窗口与禁用了站点数据的 WebView 里，`localStorage`
 * 这个名字在、碰一下才抛。只判前者的代码会在那一档下整页白屏。
 */
function bookOf(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/**
 * 这一段现在该展开吗。**缺省是展开**——一个从没表过态的用户必须读到这条契约，
 * 而"读过一次"这件事只有他自己说了算。
 */
export function lifecycleNoticeOpen(): boolean {
  try {
    return bookOf()?.getItem(STORAGE_KEY) !== COLLAPSED;
  } catch {
    return true;
  }
}

/** 记下这一次的展开 / 收起。**两个方向都记**：否则"展开"会是一个下次就被忘掉的动作。 */
export function rememberLifecycleNoticeOpen(open: boolean): void {
  try {
    bookOf()?.setItem(STORAGE_KEY, open ? EXPANDED : COLLAPSED);
  } catch {
    // 写不进去时本次会话照旧按用户这一下来，见文件头第 2 种情况。
  }
}
