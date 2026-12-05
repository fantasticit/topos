/**
 * 浏览到了哪一条。`index` 为 `undefined` 即「没在浏览」；`draft` 是第一次按上键时
 * 输入框里那段还没发出去的话，翻回最新之后原样还给用户。
 */
export interface InputHistoryCursor {
  readonly index: number | undefined;
  readonly draft: string;
}

export const IDLE_INPUT_HISTORY: InputHistoryCursor = { index: undefined, draft: '' };

/**
 * 按一次上 / 下键之后该显示什么。返回 `undefined` 表示**不接管**这次按键——交还给
 * 编辑器照常移动光标（没有历史、已到最早一条、没在浏览时按下）。
 */
export function stepInputHistory(
  history: readonly string[],
  cursor: InputHistoryCursor,
  direction: 'up' | 'down',
  current: string,
): { readonly cursor: InputHistoryCursor; readonly text: string } | undefined {
  if (direction === 'up') {
    const next = cursor.index === undefined ? history.length - 1 : cursor.index - 1;
    if (next < 0) {
      return undefined;
    }
    const draft = cursor.index === undefined ? current : cursor.draft;
    return { cursor: { index: next, draft }, text: history[next] ?? '' };
  }
  if (cursor.index === undefined) {
    return undefined;
  }
  const next = cursor.index + 1;
  if (next >= history.length) {
    return { cursor: IDLE_INPUT_HISTORY, text: cursor.draft };
  }
  return { cursor: { index: next, draft: cursor.draft }, text: history[next] ?? '' };
}
