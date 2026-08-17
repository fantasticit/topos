/**
 * 选一个本地目录。顺序：
 * 1. 测试/壳注入的 `__TOPOS_PICK_FOLDER`
 * 2. Tauri `pick_path`（`__TAURI__.core` 或 `__TAURI_INTERNALS__`）
 * 3. 浏览器 `showDirectoryPicker`（Vite 里没有 Tauri 时也能弹出系统选目录）
 *
 * 缺任何一层都不得静默空返回——那就是「打开本地文件夹点了没反应」。
 */
export interface FolderPickerGlobals {
  readonly __TOPOS_PICK_FOLDER?: (() => Promise<string | undefined>) | undefined;
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
  readonly showDirectoryPicker?: (() => Promise<{ readonly name: string }>) | undefined;
}

type InvokeFn = (command: string) => Promise<unknown>;

export async function pickFolderPath(globals: FolderPickerGlobals): Promise<string | undefined> {
  if (globals.__TOPOS_PICK_FOLDER !== undefined) {
    return globals.__TOPOS_PICK_FOLDER();
  }
  const picked = await invokePickPath(globals);
  if (picked !== 'missing') {
    return picked;
  }
  return pickViaDirectoryPicker(globals);
}

async function invokePickPath(
  globals: FolderPickerGlobals,
): Promise<string | undefined | 'missing'> {
  const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
  if (invoke === undefined) {
    return 'missing';
  }
  try {
    const picked = await invoke('pick_path');
    return typeof picked === 'string' && picked !== '' ? picked : undefined;
  } catch {
    return 'missing';
  }
}

async function pickViaDirectoryPicker(globals: FolderPickerGlobals): Promise<string | undefined> {
  if (globals.showDirectoryPicker === undefined) {
    return undefined;
  }
  try {
    const handle = await globals.showDirectoryPicker();
    return handle.name === '' ? undefined : handle.name;
  } catch {
    return undefined;
  }
}

declare global {
  interface Window {
    __TOPOS_PICK_FOLDER?: () => Promise<string | undefined>;
    __TAURI__?: { core?: { invoke?: InvokeFn } };
    __TAURI_INTERNALS__?: { invoke?: InvokeFn };
    /**
     * 文件系统访问 API。**这一条不能省**：`lib.dom` 里没有它（提案阶段的 API），
     * 少了声明，用例里 `window.showDirectoryPicker = …` 是一个类型错误——
     * 而 vitest 不做类型检查，于是它只在 `tsc` 那一步才显形。
     */
    showDirectoryPicker?: () => Promise<{ name: string }>;
  }
}
