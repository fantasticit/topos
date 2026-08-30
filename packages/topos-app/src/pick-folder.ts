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

export async function pickFolderPath(globals: FolderPickerGlobals): Promise<string | undefined> {
  if (globals.__TOPOS_PICK_FOLDER !== undefined) {
    return globals.__TOPOS_PICK_FOLDER();
  }
  const picked = await invokePickPath(globals);
  if (picked !== 'missing') {
    return picked;
  }
  return undefined;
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

declare global {
  interface Window {
    __TOPOS_PICK_FOLDER?: () => Promise<string | undefined>;
    __TAURI__?: { core?: { invoke?: InvokeFn } };
    __TAURI_INTERNALS__?: { invoke?: InvokeFn };
  }
}
