/** 原生取消与能力缺席必须区分；取消后不触发第二个选择器或修改草稿。 */
export interface FileDialogGlobals {
  readonly __TAURI__?: { readonly core?: { readonly invoke?: DialogInvoke } } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: DialogInvoke } | undefined;
}
type DialogInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;
export function fileDialogInvoke(globals: FileDialogGlobals): DialogInvoke | undefined {
  return globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
}
export async function chooseJsonFile(globals: FileDialogGlobals): Promise<File | undefined> {
  const invoke = fileDialogInvoke(globals);
  if (!invoke) {
    throw new Error('当前环境不支持系统文件选择。');
  }
  const value = await invoke('read_json_file');
  if (value === null) {
    return undefined;
  }
  const result = value as { name?: unknown; text?: unknown };
  if (typeof result?.name !== 'string' || typeof result.text !== 'string') {
    throw new Error('文件读取未完成。请重新选择。');
  }
  return new File([result.text], result.name, { type: 'application/json' });
}
/** 桌面端等待真实落盘；浏览器保留下载路径。不向宿主传任意写入路径。 */
export async function saveTextFile(
  globals: FileDialogGlobals,
  name: string,
  text: string,
): Promise<'saved' | 'cancelled' | 'downloaded'> {
  const invoke = fileDialogInvoke(globals);
  if (invoke) {
    const saved = await invoke('save_text_file', { name, text });
    if (saved !== true && saved !== false) {
      throw new Error('无法确认文件保存结果，请重试。');
    }
    return saved ? 'saved' : 'cancelled';
  }
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return 'downloaded';
}
export async function openDirectory(
  globals: FileDialogGlobals,
  path: string,
  parent = false,
): Promise<void> {
  const invoke = fileDialogInvoke(globals);
  if (!invoke) {
    throw new Error('当前环境不支持打开本机目录。请复制路径后在文件管理器中打开。');
  }
  await invoke('open_directory', { path, parent });
}
