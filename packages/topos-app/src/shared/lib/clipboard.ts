/** 对话复制按钮的成功反馈时长（毫秒）。 */
export const COPIED_MS = 1600;

/**
 * 写一段文本进剪贴板，**并如实回答写进去了没有**。
 *
 * 非安全上下文的 webview 里 `navigator.clipboard` 整个不在，某些平台上写入还会被拒；
 * 两种情况都得让调用方知道，因为一个骗人的"已复制"会让用户带着空剪贴板去粘贴，
 * 而屏幕上没有任何东西说得出为什么。
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  const clipboard: Clipboard | undefined = navigator.clipboard;
  if (clipboard === undefined) {
    return false;
  }
  try {
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
