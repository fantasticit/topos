/**
 * 选一个本地目录。顺序：
 * 1. 测试/壳注入的 `__TOPOS_PICK_FOLDER`
 * 2. Tauri `pick_path`（`__TAURI__.core` 或 `__TAURI_INTERNALS__`）
 *
 * 浏览器的 `showDirectoryPicker` 只返回目录句柄与 basename，拿不到宿主需要的绝对路径，
 * 因此不能作为降级路径。把 `handle.name` 当路径会把 `/Users/me/project` 错交成 `project`。
 */
export interface FolderPickerGlobals {
  readonly __TOPOS_PICK_FOLDER?: (() => Promise<string | undefined>) | undefined;
  readonly __TAURI__?: { readonly core?: { readonly invoke?: InvokeFn } | undefined } | undefined;
  readonly __TAURI_INTERNALS__?: { readonly invoke?: InvokeFn } | undefined;
}

type InvokeFn = (command: string) => Promise<unknown>;

interface FolderPickerOptions {
  readonly onFailure?: 'cancel' | 'throw';
}

export async function pickFolderPath(
  globals: FolderPickerGlobals,
  options: FolderPickerOptions = {},
): Promise<string | undefined> {
  if (globals.__TOPOS_PICK_FOLDER !== undefined) {
    return globals.__TOPOS_PICK_FOLDER();
  }
  const picked = await invokePickPath(globals, options.onFailure === 'throw');
  if (picked !== 'missing') {
    return picked;
  }
  return undefined;
}

/**
 * **这台机器上该用哪一条：原生优先，降级顶上。**
 *
 * 两条路的形状一模一样（`() => Promise<string | undefined>`），因此消费方只该拿到
 * 一个答案。把这条裁决写成函数而不是在每个装配点各判一次：判两次的东西迟早会
 * 判出两个结果，而那时屏幕上的表现是"同一件事在这一页能点、在那一页不能点"。
 *
 * `fallback` 是浏览器里那条（问宿主要目录，见 `use-folder-browser.ts`）。**两条都
 * 没有时返回 `undefined`**——那一档界面上不该摆那个按钮，交一个必然失败的实现
 * 等于让它摆一个填出错路径的按钮。
 */
export function folderPickerOf(
  globals: FolderPickerGlobals,
  fallback: (() => Promise<string | undefined>) | undefined,
  options: FolderPickerOptions = {},
): (() => Promise<string | undefined>) | undefined {
  return canPickFolderPath(globals) ? () => pickFolderPath(globals, options) : fallback;
}

export function canPickFolderPath(globals: FolderPickerGlobals): boolean {
  return (
    globals.__TOPOS_PICK_FOLDER !== undefined ||
    globals.__TAURI__?.core?.invoke !== undefined ||
    globals.__TAURI_INTERNALS__?.invoke !== undefined
  );
}

async function invokePickPath(
  globals: FolderPickerGlobals,
  propagateFailure: boolean,
): Promise<string | undefined | 'missing'> {
  const invoke = globals.__TAURI__?.core?.invoke ?? globals.__TAURI_INTERNALS__?.invoke;
  if (invoke === undefined) {
    return 'missing';
  }
  try {
    const picked = await invoke('pick_path');
    return typeof picked === 'string' && picked !== '' ? picked : undefined;
  } catch (error) {
    if (propagateFailure) {
      throw error;
    }
    return 'missing';
  }
}

declare global {
  interface Window {
    __TOPOS_PICK_FOLDER?: () => Promise<string | undefined>;
    __TAURI__?: { core?: { invoke?: InvokeFn } };
    __TAURI_INTERNALS__?: { invoke?: InvokeFn };
  }
}
