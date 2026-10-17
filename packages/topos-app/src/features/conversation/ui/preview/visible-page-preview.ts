/**
 * **此刻该不该在预览区里立一格网页**（`topos-preview-open-url` D4，spec 场景 7）。
 *
 * 判据单独成一个纯函数，不摊在组件里：它有三个条件、其中两个是"不是这条会话 / 不是这
 * 一屏"这类容易漏掉的，而漏掉的表现是**别条会话的网页画在这条会话的右边**——没有任何
 * 一处会报错。`ux-design-principles` §2.1：状态判据只能有一处。
 */

/** 宿主推过来的那一格。`opened` 是"这是第几次打开"，不是时间戳。 */
export interface PagePreviewState {
  readonly sessionId: string;
  readonly url: string;
  readonly opened: number;
}

/**
 * 用户把这一格关掉之后，它不能自己回来——但**下一次打开要能立起来**，哪怕地址一模一样
 * （扩展能力重跑一遍是常事）。因此记的是"关掉的是第几次打开"，而不是"关掉了哪个地址"。
 *
 * @param dismissedOpened 已经被用户关掉的那一次打开的序号；0 即一次都没关过。
 */
/**
 * 断线时不该摆这一格。
 *
 * 那个网页由**本机服务**提供，而后台服务断了通常意味着这台机器上那一摊也不在了；
 * 继续立着的话，用户对着一格永远打不开的东西，不知道该等谁。判断落在装配点
 * （`AppWorkspace.tsx` 只在 `live.connected` 时把它递进来），这里不重复判一次——
 * 判据只能有一处。
 */
export function visiblePagePreview(
  page: PagePreviewState | null,
  dismissedOpened: number,
  sessionId: string | null,
  route: string,
): PagePreviewState | null {
  if (page === null || route !== 'transcript' || page.sessionId !== sessionId) {
    return null;
  }
  return page.opened > dismissedOpened ? page : null;
}
